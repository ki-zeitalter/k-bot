// Patrols its route, goes to look when there is an alarm,
// and follows the android as long as it sees it.

on(MISSION_STARTED, patrol);

on("alarm", ({ sender }) => {
  if (self.seesAndroid) return;
  self.doing = "looking";
  self.stopTimer("next");
  self.walkTo(sender);
});

self.on(ANDROID_NOTICED, ({ android }) => {
  self.playSound("hey");
  self.doing = "following";
  self.target = android;
  follow();
});

self.on(ANDROID_LOST, search);

self.on(ARRIVED, () => {
  if (self.doing === "patrolling") {
    self.nextPlace = (self.nextPlace + 1) % self.route.length;
    self.startTimer("next", 1);
  } else if (self.doing === "looking") {
    search();
  }
});

self.on(TIMER_ENDED, () => {
  if (self.doing === "following") follow();
  else patrol();
});

function patrol() {
  self.doing = "patrolling";
  self.walkTo(self.route[self.nextPlace]);
}

function follow() {
  if (self.distanceTo(self.target) > 1.2) self.walkTo(self.target);
  else self.stop();
  self.startTimer("next", 0.3);
}

function search() {
  self.doing = "searching";
  self.stop();
  self.playAnimation("look around");
  self.startTimer("next", 3);
}
