// The dashboard's page. It asks the server every two seconds and changes only what is different, so
// that opened outputs, the selection and the focus stay. Texts can be from the agent, so they are only
// ever set as text, never as HTML.
/** @import { RunSummary, RunView, Stage, State, Step } from "../view.ts" */

const POLL_MS = 2000;

/**
 * @param {string} tag
 * @param {Record<string, string>} [attributes]
 * @param {(Node | string | undefined)[]} children
 */
function el(tag, attributes = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes))
    element.setAttribute(name, value);
  element.append(...children.filter((child) => child !== undefined));
  return element;
}

/** What an element was made from. @type {WeakMap<Node, string>} */
const sources = new WeakMap();

/** @typedef {{ from: unknown, make: () => HTMLElement }} Item */

/**
 * Makes the children of an element those of the list, and keeps each one whose data is the same.
 * @param {Element} parent
 * @param {Item[]} items
 */
function update(parent, items) {
  for (const [index, { from, make }] of items.entries()) {
    const source = JSON.stringify(from);
    const old = parent.children[index];
    if (old && sources.get(old) === source) continue;
    const element = make();
    sources.set(element, source);
    if (!old) {
      parent.append(element);
      continue;
    }
    // For example, a command that goes on is still the same one.
    if (old instanceof HTMLDetailsElement && old.open)
      element.setAttribute("open", "");
    old.replaceWith(element);
  }
  while (parent.children.length > items.length)
    parent.lastElementChild?.remove();
}

/** @param {string} id */
function part(id) {
  const element = document.getElementById(id);
  if (!element) throw new Error(`The page has no ${id}.`);
  return element;
}
const servicePart = part("service");
const runsPart = part("runs");
const runPart = part("run");

/** @param {number} value */
const two = (value) => String(value).padStart(2, "0");

/** @param {number} seconds */
function formatSeconds(seconds) {
  if (seconds < 10) return `${seconds.toFixed(1)} s`;
  const whole = Math.round(seconds);
  if (whole < 60) return `${whole} s`;
  const minutes = Math.floor(whole / 60);
  return minutes < 60
    ? `${minutes}:${two(whole % 60)} min`
    : `${Math.floor(minutes / 60)}:${two(minutes % 60)} h`;
}

/** @param {string} at */
function formatTime(at) {
  const date = new Date(at);
  const isToday = date.toDateString() === new Date().toDateString();
  return date.toLocaleString("en-GB", {
    ...(!isToday && { day: "numeric", month: "short" }),
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * A time that goes on, kept up to date by `tick`.
 * @param {string} since
 */
const clock = (since) => el("span", { class: "time", "data-since": since });

function tick() {
  for (const element of document.querySelectorAll("[data-since]")) {
    const since = Date.parse(element.getAttribute("data-since") ?? "");
    const seconds = Math.max(0, Math.round((Date.now() - since) / 1000));
    element.textContent = formatSeconds(seconds).replace(/^(\d)\.0/, "$1");
  }
}

const ICONS = { good: "✓", done: "✓", warning: "!", bad: "✕", failed: "✕" };

/** @param {string} tone */
function icon(tone) {
  if (tone === "running") return el("i", { class: "pulse" });
  const sign = Object.entries(ICONS).find(([name]) => name === tone)?.[1];
  return sign ? el("span", { "aria-hidden": "true" }, sign) : undefined;
}

/**
 * @param {string} tone
 * @param {string} text
 */
const status = (tone, text) =>
  el("span", { class: `status ${tone}` }, icon(tone), text);

/**
 * @param {string} href
 * @param {string} text
 */
const link = (href, text) =>
  el("a", { href, target: "_blank", rel: "noreferrer" }, text);

// --- The bar at the top

/** @param {State} state */
function describeWork({ service, runs }) {
  const current = runs.find(({ tone }) => tone === "running");
  if (current) return status("running", `Working on #${current.ticket}`);
  if (service.building !== undefined)
    return status("running", `Starting #${service.building}`);
  if (service.problem)
    return status("warning", "Cannot start a run at the moment");
  return status("good", "Waiting for tickets");
}

/** @param {State} state */
function showService(state) {
  const { service, quota } = state;
  const { problem, problemLog, checkedAt } = service;
  /** @type {Item[]} */
  const items = [
    {
      from: "name",
      make: () => el("b", {}, "k-bot factory"),
    },
    {
      from: [service.building, problem, state.runs[0]],
      make: () => describeWork(state),
    },
  ];
  if (checkedAt)
    items.push({
      from: checkedAt,
      make: () =>
        el("span", { class: "dim" }, "Asked GitHub ", clock(checkedAt), " ago"),
    });
  if (quota)
    items.push({
      from: quota,
      make: () =>
        el(
          "span",
          { class: "dim" },
          `Quota left at ${formatTime(quota.at)}: ${quota.limits.map(({ name, left }) => `${left} (${name.replace(/ limit$/i, "").toLowerCase()})`).join(", ")}`,
        ),
    });
  if (problem)
    items.push({
      from: [problem, problemLog],
      make: () =>
        el(
          "details",
          { class: "step", open: "" },
          el(
            "summary",
            {},
            el(
              "span",
              { class: "cut" },
              `${problem.text}${problem.retryAt ? ` Next try at ${formatTime(problem.retryAt)}.` : ""}`,
            ),
          ),
          problemLog ? el("pre", {}, problemLog) : undefined,
        ),
    });
  update(servicePart, items);
}

// --- The list on the left

/** @param {string} text @returns {Item} */
const heading = (text) => ({ from: text, make: () => el("h2", {}, text) });

/** @param {State} state @param {string | undefined} selected */
function showRuns({ service, runs }, selected) {
  const waiting = service.waiting.map((ticket) => ({
    from: ticket,
    make: () =>
      el(
        "div",
        { class: "entry" },
        el("div", { class: "first" }, `#${ticket.number}`),
        ticket.title,
      ),
  }));
  const entries = runs.map((run) => ({
    from: [run, run.id === selected],
    make: () =>
      el(
        "a",
        {
          class: "entry",
          href: `#${run.id}`,
          ...(run.id === selected && { "aria-current": "true" }),
        },
        el(
          "div",
          { class: "first" },
          el(
            "span",
            {},
            `#${run.ticket}${run.kind === "scan" ? " · Architecture Scan" : ""}`,
          ),
          el("span", {}, formatTime(run.startedAt)),
        ),
        el("div", {}, run.title),
        status(run.tone, run.status),
      ),
  }));
  update(runsPart, [
    ...(waiting.length > 0 ? [heading("Waiting"), ...waiting] : []),
    heading("Runs"),
    ...entries,
    ...(entries.length > 0
      ? []
      : [
          {
            from: "no runs",
            make: () =>
              el("div", { class: "entry dim" }, "There are none yet."),
          },
        ]),
  ]);
}

// --- The selected run

/** @type {Record<string, (step: Step) => boolean>} */
const FILTERS = {
  All: () => true,
  Messages: ({ kind }) => kind === "message",
  Commands: ({ kind }) => kind === "command" || kind === "check",
  Files: ({ kind }) => kind === "read" || kind === "write",
  Errors: ({ state }) => state === "failed",
};
let filter = "All";

/**
 * The little Markdown that agents use in messages. Links become plain text: they lead to files in the
 * container, or to where the agent wants.
 * @param {string} text
 */
function formatMessage(text) {
  const parts = text
    .replaceAll(/^#+ (.*)$/gm, "**$1**")
    .split(/(\[[^\]\n]+\]\([^)\n]*\)|`[^`\n]+`|\*\*[^*\n]+\*\*)/);
  return parts.map((piece) => {
    const name = /^\[(.+)\]\(.*\)$/.exec(piece)?.[1];
    if (name) return el("code", {}, name.replaceAll("`", ""));
    if (/^`.+`$/.test(piece)) return el("code", {}, piece.slice(1, -1));
    if (/^\*\*.+\*\*$/.test(piece)) return el("b", {}, piece.slice(2, -2));
    return piece;
  });
}

/** @type {Record<Step["kind"], string>} */
const VERBS = {
  message: "",
  command: "Ran",
  read: "Read",
  write: "Wrote",
  tool: "Used",
  note: "Note",
  check: "",
};

/** @param {Step} step */
function showStep(step) {
  const { kind, text, state, output, seconds } = step;
  if (kind === "message")
    return el("div", { class: "message" }, ...formatMessage(text));
  const isCode = kind !== "check" && kind !== "note";
  const line = [
    VERBS[kind] ? el("span", { class: "dim" }, VERBS[kind]) : undefined,
    el(
      "span",
      { class: isCode ? "cut mono" : "cut" },
      ...(kind === "check" ? formatMessage(text) : [text]),
    ),
    state === "done"
      ? undefined
      : status(state, state === "failed" ? "failed" : "running"),
    seconds === undefined
      ? undefined
      : el("span", { class: "time" }, formatSeconds(seconds)),
  ];
  const attributes = { class: state === "failed" ? "step is-failed" : "step" };
  // A long command can be opened to read all of it.
  return output || text.length > 80 || text.includes("\n")
    ? el(
        "details",
        attributes,
        el("summary", {}, ...line),
        output ? el("pre", {}, output) : undefined,
      )
    : el("div", attributes, el("div", { class: "line" }, ...line));
}

/** @param {Step[]} reads */
function showReads(reads) {
  const names = reads.map(({ text }) => text.split("/").at(-1)).join(", ");
  return el(
    "details",
    { class: "step" },
    el(
      "summary",
      {},
      el("span", { class: "dim" }, "Read"),
      el("span", { class: "cut" }, `${reads.length} files: ${names}`),
    ),
    el(
      "pre",
      {},
      reads
        .map(({ text, state, output }) =>
          state === "failed" ? `${text}  (${output || "failed"})` : text,
        )
        .join("\n"),
    ),
  );
}

/**
 * Agents read many files in a row, which would hide the rest.
 * @param {Step[]} steps
 * @returns {Item[]}
 */
function listSteps(steps) {
  /** @type {Step[][]} */
  const groups = [];
  for (const step of steps) {
    const last = groups.at(-1);
    if (step.kind === "read" && last?.[0]?.kind === "read") last.push(step);
    else groups.push([step]);
  }
  return groups.flatMap((group) => {
    const [first] = group;
    if (!first) return [];
    return {
      from: group,
      make: () => (group.length > 1 ? showReads(group) : showStep(first)),
    };
  });
}

/** @param {Stage} stage */
function stageTime({ state, startedAt, seconds }) {
  if (state === "running" && startedAt) return clock(startedAt);
  if (seconds !== undefined)
    return el("span", { class: "time" }, formatSeconds(seconds));
  return el("span", { class: "time" }, state === "waiting" ? "not yet" : state);
}

/** @param {Stage[]} stages */
const showStageBar = (stages) =>
  el(
    "div",
    { class: "stages" },
    ...stages.map((stage) =>
      el(
        "div",
        { class: stage.state },
        el("b", {}, stage.name),
        icon(stage.state),
        " ",
        stageTime(stage),
      ),
    ),
  );

/** @param {RunView} run */
function showHead(run) {
  const { startedAt, endedAt, tone } = run;
  const duration = endedAt
    ? el(
        "span",
        { class: "time" },
        formatSeconds((Date.parse(endedAt) - Date.parse(startedAt)) / 1000),
      )
    : clock(startedAt);
  return el(
    "div",
    {},
    el("h1", {}, run.title),
    el(
      "div",
      { class: "facts" },
      status(tone, run.status),
      endedAt || tone === "running" ? duration : undefined,
      link(run.ticketUrl, `Ticket #${run.ticket}`),
      run.pullRequest
        ? link(run.pullRequest, `PR #${run.pullRequest.split("/").at(-1)}`)
        : undefined,
      ...(run.findings ?? []).map((url) =>
        link(url, `Architecture Finding #${url.split("/").at(-1)}`),
      ),
      link(`/api/runs/${run.id}/log`, "Raw log"),
    ),
    run.reason
      ? el("p", { class: "reason" }, ...formatMessage(run.reason))
      : undefined,
  );
}

function showFilters() {
  return el(
    "div",
    { class: "filters", role: "group", "aria-label": "Show" },
    ...Object.keys(FILTERS).map((name) => {
      const button = el(
        "button",
        { type: "button", "aria-pressed": String(name === filter) },
        name,
      );
      button.addEventListener("click", () => {
        filter = name;
        if (shownRun) showRun(shownRun);
        // The buttons are new now.
        for (const other of runPart.querySelectorAll("button"))
          if (other.textContent === name) other.focus();
      });
      return button;
    }),
  );
}

/** @type {RunView | undefined} */
let shownRun;

/** @param {RunView} run */
function showRun(run) {
  const isNew = shownRun?.id !== run.id;
  shownRun = run;
  const { scrollTop, scrollHeight, clientHeight } = runPart;
  const wasAtEnd = scrollHeight - scrollTop - clientHeight < 40;

  const { stages, lastSign } = run;
  /** @type {Item[]} */
  const items = [
    {
      from: [run.id, run.title, run.status, run.endedAt, run.pullRequest],
      make: () => showHead(run),
    },
    {
      from: stages.map((stage) => ({ ...stage, steps: undefined })),
      make: () => showStageBar(stages),
    },
    { from: ["filters", filter], make: showFilters },
  ];
  let count = 0;
  for (const { steps, name, state } of stages) {
    const shown = steps.filter(FILTERS[filter] ?? (() => true));
    count += shown.length;
    if (shown.length > 0)
      items.push(
        {
          from: [name, state],
          make: () =>
            el(
              "h2",
              { class: "stage" },
              el("span", { class: state }, icon(state)),
              name,
            ),
        },
        ...listSteps(shown),
      );
  }
  if (count === 0)
    items.push({
      from: "nothing",
      make: () =>
        el("p", { class: "now dim" }, "There is nothing to show here."),
    });
  if (lastSign)
    items.push({
      from: lastSign,
      make: () =>
        el(
          "p",
          { class: "now" },
          status("running", "The agent is working."),
          " ",
          el(
            "span",
            { class: "dim" },
            "Its last step was ",
            clock(lastSign),
            " ago.",
          ),
        ),
    });
  // What is open in one run says nothing about another.
  if (isNew) runPart.replaceChildren();
  update(runPart, items);
  tick();
  if (isNew) runPart.scrollTop = 0;
  else if (wasAtEnd && run.tone === "running")
    runPart.scrollTop = runPart.scrollHeight;
}

// --- Asking the server

/** @param {string} path */
async function ask(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return response.json();
}

/**
 * The run in the address, or else the one that is going on or was last.
 * @param {RunSummary[]} runs
 */
function findSelected(runs) {
  const id = location.hash.slice(1);
  return runs.find((run) => run.id === id) ?? runs[0];
}

async function refresh() {
  /** @type {State} */
  const state = await ask("/api/state");
  const selected = findSelected(state.runs);
  showService(state);
  showRuns(state, selected?.id);
  document.title = state.runs.some(({ tone }) => tone === "running")
    ? "● k-bot factory"
    : "k-bot factory";
  tick();
  if (!selected) {
    update(runPart, [
      {
        from: "empty",
        make: () =>
          el(
            "p",
            { class: "dim" },
            "Give a ticket the label factory:implement-mac or factory:scan-mac, and its run appears here.",
          ),
      },
    ]);
    return;
  }
  const isKnown =
    shownRun?.id === selected.id &&
    shownRun.tone !== "running" &&
    selected.tone !== "running";
  if (!isKnown) showRun(await ask(`/api/runs/${selected.id}`));
}

function showLost() {
  update(servicePart, [
    { from: "name", make: () => el("b", {}, "k-bot factory") },
    {
      from: "lost",
      make: () =>
        status(
          "bad",
          "The factory does not answer. It may be restarting, or the service was ended.",
        ),
    },
  ]);
}

/** Only the latest question counts, or a slow answer could show another run than the selected one. */
let isAsking = false;
let isAskedAgain = false;

async function poll() {
  if (isAsking) {
    isAskedAgain = true;
    return;
  }
  isAsking = true;
  try {
    await refresh();
  } catch (error) {
    console.error(error);
    showLost();
  }
  isAsking = false;
  if (isAskedAgain) {
    isAskedAgain = false;
    await poll();
  }
}

addEventListener("hashchange", () => void poll());
setInterval(() => void poll(), POLL_MS);
setInterval(tick, 1000);
void poll();
