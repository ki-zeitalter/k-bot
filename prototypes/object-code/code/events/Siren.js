// Flashes and sounds for a while when there is an alarm.

on("alarm", () => {
  self.parts.lamp.light = { color: "red", flashing: true };
  self.sound = "siren";
  self.startTimer("quiet", self.duration);
});

self.on(TIMER_ENDED, () => {
  self.parts.lamp.light = null;
  self.sound = null;
  send("alarm over");
});
