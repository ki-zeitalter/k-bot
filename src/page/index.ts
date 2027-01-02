import type { Mission, MissionOutcome } from "../simulation/index.ts";
import type { BuiltInMission } from "./types.ts";

export type { BuiltInMission, PageView } from "./types.ts";

export type FinishedOutcome = Exclude<MissionOutcome, { status: "running" }>;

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
  showResult(mission: Mission, outcome: FinishedOutcome): void;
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

function buildActionButtons(
  buttonClass: string,
  callbacks: Pick<PageCallbacks, "onRestart" | "onBackToList">,
): [HTMLButtonElement, HTMLButtonElement] {
  const restartButton = createElement("button", buttonClass, "Restart");
  restartButton.type = "button";
  restartButton.addEventListener("click", () => {
    restartButton.blur();
    callbacks.onRestart();
  });

  const backButton = createElement("button", buttonClass, "Back to the list");
  backButton.type = "button";
  backButton.addEventListener("click", () => {
    backButton.blur();
    callbacks.onBackToList();
  });

  return [restartButton, backButton];
}

function buildHud(
  callbacks: Pick<PageCallbacks, "onRestart" | "onBackToList">,
) {
  const hud = createElement("header", "mission-hud");
  hud.hidden = true;
  const hudTitle = createElement("h1", "mission-hud-title");
  const hudGoal = createElement("p", "mission-hud-goal");
  const actions = createElement("div", "mission-hud-actions");

  const hudInfo = createElement("div", "mission-hud-info");
  hudInfo.append(hudTitle, hudGoal);
  actions.append(...buildActionButtons("mission-hud-button", callbacks));
  hud.append(hudInfo, actions);

  return { hud, hudTitle, hudGoal };
}

function buildResultView(
  callbacks: Pick<PageCallbacks, "onRestart" | "onBackToList">,
) {
  const resultView = createElement("section", "mission-result");
  resultView.setAttribute("aria-labelledby", "mission-result-title");
  resultView.hidden = true;

  const card = createElement("div", "mission-result-card");
  const missionTitle = createElement("p", "mission-result-mission");
  const heading = createElement("h1", "mission-result-heading");
  heading.id = "mission-result-title";
  const reason = createElement("p", "mission-result-reason");
  reason.hidden = true;

  const actions = createElement("div", "mission-result-actions");
  actions.append(...buildActionButtons("mission-result-button", callbacks));

  card.append(missionTitle, heading, reason, actions);
  resultView.append(card);

  return {
    resultView,
    clearResult: () => {
      resultView.hidden = true;
      missionTitle.textContent = "";
      heading.textContent = "";
      reason.textContent = "";
      reason.hidden = true;
      delete card.dataset["status"];
    },
    setResult: (mission: Mission, outcome: FinishedOutcome) => {
      missionTitle.textContent = mission.title;
      card.dataset["status"] = outcome.status;
      if (outcome.status === "solved") {
        heading.textContent = "Solved";
        reason.textContent = "";
        reason.hidden = true;
      } else {
        heading.textContent = "Failed";
        reason.textContent = outcome.reason;
        reason.hidden = false;
      }
    },
  };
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
  const { resultView, clearResult, setResult } = buildResultView(callbacks);

  container.append(listView, hud, resultView);

  return {
    showList() {
      clearError();
      clearResult();
      listView.hidden = false;
      hud.hidden = true;
      canvas.hidden = true;
      loadingDisplay.hidden = true;
    },
    showLoading() {
      clearError();
      clearResult();
      listView.hidden = true;
      hud.hidden = true;
      canvas.hidden = true;
      loadingDisplay.hidden = false;
    },
    showPlaying(mission) {
      clearError();
      clearResult();
      hudTitle.textContent = mission.title;
      hudGoal.textContent = mission.goal;
      listView.hidden = true;
      loadingDisplay.hidden = true;
      canvas.hidden = false;
      hud.hidden = false;
    },
    showResult(mission, outcome) {
      clearError();
      setResult(mission, outcome);
      listView.hidden = true;
      loadingDisplay.hidden = true;
      hud.hidden = true;
      canvas.hidden = false;
      resultView.hidden = false;
    },
    showFileError,
  };
}
