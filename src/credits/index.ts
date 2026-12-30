import { readCredits, type CreditEntry } from "./credits-data.ts";

const NOTICE_LINES = [
  "k-bot is an unofficial fan project. It is not affiliated with or endorsed by Martha Wells, the publishers of the books, or Apple. World, names and main character are our own.",
  "Some of the art is AI-generated.",
];

function createElement<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function renderEntry(entry: CreditEntry): HTMLElement {
  const article = createElement("article", "credits-entry");
  article.append(createElement("h2", undefined, entry.title));

  const list = createElement("dl", "credits-details");
  for (const detail of entry.details) {
    list.append(createElement("dt", undefined, detail.label));
    const dd = createElement("dd");
    if (detail.href) {
      const link = createElement("a", undefined, detail.value);
      link.href = detail.href;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      dd.append(link);
    } else {
      dd.textContent = detail.value;
    }
    list.append(dd);
  }
  article.append(list);
  return article;
}

function renderAssets(entries: readonly CreditEntry[]): HTMLElement {
  if (entries.length === 0)
    return createElement("p", "credits-empty", "There are no assets yet.");
  const list = createElement("div", "credits-list");
  for (const entry of entries) list.append(renderEntry(entry));
  return list;
}

export function mountCredits(
  container: HTMLElement,
  onToggle: (open: boolean) => void,
): void {
  const trigger = createElement("button", "credits-trigger", "Credits");
  trigger.type = "button";

  const dialog = createElement("dialog", "credits-dialog");
  dialog.setAttribute("aria-labelledby", "credits-title");
  dialog.tabIndex = -1;

  const header = createElement("div", "credits-header");
  const title = createElement("h1", undefined, "Credits");
  title.id = "credits-title";
  const closeButton = createElement("button", "credits-close", "Close");
  closeButton.type = "button";
  header.append(title, closeButton);

  const body = createElement("div", "credits-body");
  const notice = createElement("section", "credits-notice");
  for (const line of NOTICE_LINES) {
    notice.append(createElement("p", undefined, line));
  }
  body.append(notice, renderAssets(readCredits()));

  dialog.append(header, body);

  trigger.addEventListener("click", () => {
    if (dialog.open) return;
    onToggle(true);
    dialog.showModal();
    // Focus the dialog rather than Close so Space does not immediately dismiss it.
    dialog.focus();
  });
  closeButton.addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener("close", () => {
    onToggle(false);
    // Keep focus off the trigger button so pressing Space afterwards jumps instead of reopening credits.
    if (document.activeElement instanceof HTMLElement)
      document.activeElement.blur();
  });

  container.append(trigger, dialog);
}
