// Works only for someone who carries the right object.

action("press", ({ caller }) => {
  if (self.needs && !caller.carries(self.needs)) {
    self.playSound("denied");
    refuse(`needs the ${self.needs.name}`);
  }
  self.playSound("click");
  self.parts.knob.light = { color: "green" };
  self.startTimer("light off", 1);
});

self.on(TIMER_ENDED, () => {
  self.parts.knob.light = null;
});
