// Swivels from side to side. When it sees the android,
// it stops, stares and raises the alarm.

on(MISSION_STARTED, () => behave(swivel));

self.on(ANDROID_NOTICED, () => {
  behave(stare);
  send("alarm");
});

self.on(ANDROID_LOST, () => behave(swivel));

async function swivel() {
  self.parts.head.light = null;
  while (true) {
    await self.parts.head.turnTo(self.swivel, 3);
    await wait(1);
    await self.parts.head.turnTo(-self.swivel, 3);
    await wait(1);
  }
}

function stare() {
  self.parts.head.light = { color: "red" };
}
