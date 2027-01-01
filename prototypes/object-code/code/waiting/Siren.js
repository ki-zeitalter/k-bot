// Flashes and sounds for a while when there is an alarm.

on("alarm", () => behave(wail));

async function wail() {
  self.parts.lamp.light = { color: "red", flashing: true };
  self.sound = "siren";
  await wait(self.duration);
  self.parts.lamp.light = null;
  self.sound = null;
  send("alarm over");
}
