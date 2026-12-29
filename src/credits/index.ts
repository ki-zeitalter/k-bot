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
  body.append(
    notice,
    createElement("p", "credits-empty", "There are no assets yet."),
  );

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
