// Works only for someone who carries the right object.

action("press", ({ caller }) => {
  if (self.needs && !caller.carries(self.needs)) {
    self.playSound("denied");
    refuse(`needs the ${self.needs.name}`);
  }
  self.playSound("click");
  behave(blink);
});

async function blink() {
  self.parts.knob.light = { color: "green" };
  await wait(1);
  self.parts.knob.light = null;
}
