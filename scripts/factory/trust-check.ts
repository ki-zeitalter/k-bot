// Decides whether a label event starts a run at all, before the run enters the ticket's queue.
// Needs the event and a checkout of `main`, but no access to GitHub. If the run must not start, it
// only says so in the log. Sets the step output `trusted` to `true` or `false`.
import { readLabelEvent, setOutput, TRIGGER_LABEL } from "./actions.ts";
import { findUntrustedStarter, readTrustedAuthors } from "./trusted-authors.ts";

function findObstacle(): string | undefined {
  const { action, label } = readLabelEvent();
  if (action !== "labeled" || label.name !== TRIGGER_LABEL)
    return `Only the label ${TRIGGER_LABEL} starts a run.`;
  return findUntrustedStarter(readTrustedAuthors());
}

const obstacle = findObstacle();
setOutput("trusted", String(!obstacle));
console.log(obstacle ? `No run: ${obstacle}` : "The run may start.");
