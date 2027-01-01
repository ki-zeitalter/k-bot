// Opens when its opener is pressed, and closes by itself.
// An alarm closes and locks it.

on(ACTION_PERFORMED, ({ sender, action }) => {
  if (sender === self.opener && action === "press") self.call("open");
});

action("open", open);
action("close", close);

on("alarm", () => {
  self.setAvailable("open", false);
  close();
});

on("alarm over", () => self.setAvailable("open", true));

function open() {
  self.phase = "opening";
  self.stopTimer("close");
  self.parts.leaf.moveTo({ x: 1.9 }, 1.5);
}

function close() {
  self.phase = "closing";
  self.stopTimer("close");
  self.parts.leaf.moveTo({ x: 0 }, 1.5);
}

self.on(MOVE_FINISHED, () => {
  if (self.phase === "opening") {
    self.phase = "open";
    send("opened");
    self.startTimer("close", self.staysOpen);
  } else {
    self.phase = "closed";
    send("closed");
  }
});

self.on(TIMER_ENDED, ({ timer }) => {
  if (timer === "close") close();
});
