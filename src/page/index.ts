import type { Mission } from "../simulation/index.ts";
import type { BuiltInMission } from "./types.ts";

export type { BuiltInMission, PageView } from "./types.ts";

export interface PageCallbacks {
  readonly onChooseMission: (entry: BuiltInMission) => void;
  readonly onOpenFile: (file: File) => void;
  readonly onRestart: () => void;
  readonly onBackToList: () => void;
}

export interface PageUi {
  showList(): void;
  showLoading(): void;
  showPlaying(mission: Mission): void;
  showFileError(fileName: string, errors: readonly string[]): void;
}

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

function buildListView(
  missions: readonly BuiltInMission[],
  callbacks: Pick<PageCallbacks, "onChooseMission" | "onOpenFile">,
) {
  const listView = createElement("main", "mission-list-view");
  const inner = createElement("div", "mission-list-inner");
  inner.append(createElement("h1", undefined, "k-bot"));

  const listHeader = createElement("div", "mission-list-header");
  const fileInput = createElement("input");
  fileInput.type = "file";
  fileInput.accept = ".json,application/json";
  fileInput.hidden = true;
  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (file) callbacks.onOpenFile(file);
  });

  const openFileButton = createElement(
    "button",
    "open-file-button",
    "Open file",
  );
  openFileButton.type = "button";
  openFileButton.addEventListener("click", () => fileInput.click());

  listHeader.append(
    createElement("p", "mission-list-subtitle", "Choose a Mission"),
    openFileButton,
    fileInput,
  );
  inner.append(listHeader);

  const errorBox = createElement("section", "mission-file-error");
  errorBox.setAttribute("role", "alert");
  errorBox.hidden = true;
  const errorTitle = createElement("p", "mission-file-error-title");
  const errorList = createElement("ul", "mission-file-error-list");
  errorBox.append(errorTitle, errorList);
  inner.append(errorBox);

  const list = createElement("ul", "mission-list");
  list.setAttribute("aria-label", "Missions");
  for (const entry of missions) {
    const item = createElement("li");
    const button = createElement("button", "mission-item");
    button.type = "button";
    button.append(
      createElement("span", "mission-item-title", entry.mission.title),
      createElement(
        "span",
        "mission-item-description",
        entry.mission.description,
      ),
    );
    button.addEventListener("click", () => callbacks.onChooseMission(entry));
    item.append(button);
    list.append(item);
  }
  inner.append(list);
  listView.append(inner);

  return {
    listView,
    clearError: () => {
      errorBox.hidden = true;
      errorTitle.textContent = "";
      errorList.replaceChildren();
    },
    showFileError: (fileName: string, errors: readonly string[]) => {
      errorTitle.textContent = `Could not open "${fileName}":`;
      errorList.replaceChildren(
        ...errors.map((message) => createElement("li", undefined, message)),
      );
      errorBox.hidden = false;
    },
  };
}

function buildHud(
  callbacks: Pick<PageCallbacks, "onRestart" | "onBackToList">,
) {
  const hud = createElement("header", "mission-hud");
  hud.hidden = true;
  const hudTitle = createElement("h1", "mission-hud-title");
  const hudGoal = createElement("p", "mission-hud-goal");
  const actions = createElement("div", "mission-hud-actions");

  const restartButton = createElement(
    "button",
    "mission-hud-button",
    "Restart",
  );
  restartButton.type = "button";
  restartButton.addEventListener("click", () => {
    restartButton.blur();
    callbacks.onRestart();
  });

  const backButton = createElement(
    "button",
    "mission-hud-button",
    "Back to the list",
  );
  backButton.type = "button";
  backButton.addEventListener("click", () => {
    backButton.blur();
    callbacks.onBackToList();
  });

  const hudInfo = createElement("div", "mission-hud-info");
  hudInfo.append(hudTitle, hudGoal);
  actions.append(restartButton, backButton);
  hud.append(hudInfo, actions);

  return { hud, hudTitle, hudGoal };
}

export function mountPageUi(
  container: HTMLElement,
  canvas: HTMLCanvasElement,
  loadingDisplay: HTMLElement,
  missions: readonly BuiltInMission[],
  callbacks: PageCallbacks,
): PageUi {
  const { listView, clearError, showFileError } = buildListView(
    missions,
    callbacks,
  );
  const { hud, hudTitle, hudGoal } = buildHud(callbacks);

  container.append(listView, hud);

  return {
    showList() {
      clearError();
      listView.hidden = false;
      hud.hidden = true;
      canvas.hidden = true;
      loadingDisplay.hidden = true;
    },
    showLoading() {
      clearError();
      listView.hidden = true;
      hud.hidden = true;
      canvas.hidden = true;
      loadingDisplay.hidden = false;
    },
    showPlaying(mission) {
      clearError();
      hudTitle.textContent = mission.title;
      hudGoal.textContent = mission.goal;
      listView.hidden = true;
      loadingDisplay.hidden = true;
      canvas.hidden = false;
      hud.hidden = false;
    },
    showFileError,
  };
}
