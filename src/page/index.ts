import type { Mission } from "../simulation/index.ts";
import type { BuiltInMission } from "./types.ts";

export type { BuiltInMission, PageView } from "./types.ts";

export interface PageCallbacks {
  readonly onChooseMission: (entry: BuiltInMission) => void;
  readonly onRestart: () => void;
  readonly onBackToList: () => void;
}

export interface PageUi {
  showList(): void;
  showLoading(): void;
  showPlaying(mission: Mission): void;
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

export function mountPageUi(
  container: HTMLElement,
  canvas: HTMLCanvasElement,
  loadingDisplay: HTMLElement,
  missions: readonly BuiltInMission[],
  callbacks: PageCallbacks,
): PageUi {
  const listView = createElement("main", "mission-list-view");
  const inner = createElement("div", "mission-list-inner");
  inner.append(
    createElement("h1", undefined, "k-bot"),
    createElement("p", "mission-list-subtitle", "Choose a Mission"),
  );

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

  container.append(listView, hud);

  return {
    showList() {
      listView.hidden = false;
      hud.hidden = true;
      canvas.hidden = true;
      loadingDisplay.hidden = true;
    },
    showLoading() {
      listView.hidden = true;
      hud.hidden = true;
      canvas.hidden = true;
      loadingDisplay.hidden = false;
    },
    showPlaying(mission) {
      hudTitle.textContent = mission.title;
      hudGoal.textContent = mission.goal;
      listView.hidden = true;
      loadingDisplay.hidden = true;
      canvas.hidden = false;
      hud.hidden = false;
    },
  };
}
