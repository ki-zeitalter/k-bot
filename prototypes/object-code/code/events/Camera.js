// Swivels from side to side. When it sees the android,
// it stops, stares and raises the alarm.

on(MISSION_STARTED, swivel);

self.on(ANDROID_NOTICED, () => {
  self.staring = true;
  self.stopTimer("turn");
  self.parts.head.turnTo(self.parts.head.rotation); // stop here
  self.parts.head.light = { color: "red" };
  send("alarm");
});

self.on(ANDROID_LOST, () => {
  self.staring = false;
  self.parts.head.light = null;
  swivel();
});

function swivel() {
  self.side = -self.side;
  self.parts.head.turnTo(self.side * self.swivel, 3);
}

self.on(MOVE_FINISHED, () => {
  if (!self.staring) self.startTimer("turn", 1);
});

self.on(TIMER_ENDED, swivel);
