// Opens when its opener is pressed, and closes by itself.
// An alarm closes and locks it.

on(ACTION_PERFORMED, ({ sender, action }) => {
  if (sender === self.opener && action === "press") self.call("open");
});

action("open", () => behave(open));
action("close", () => behave(close));

on("alarm", () => {
  self.setAvailable("open", false);
  behave(close);
});

on("alarm over", () => self.setAvailable("open", true));

async function open() {
  await self.parts.leaf.moveTo({ x: 1.9 }, 1.5);
  send("opened");
  await wait(self.staysOpen);
  await close();
}

async function close() {
  await self.parts.leaf.moveTo({ x: 0 }, 1.5);
  send("closed");
}
