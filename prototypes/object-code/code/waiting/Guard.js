// Patrols its route, goes to look when there is an alarm,
// and follows the android as long as it sees it.

on(MISSION_STARTED, () => behave(patrol));

on("alarm", ({ sender }) => {
  if (!self.seesAndroid) behave(() => lookAt(sender));
});

self.on(ANDROID_NOTICED, ({ android }) => {
  self.playSound("hey");
  behave(() => follow(android));
});

self.on(ANDROID_LOST, () => behave(search));

async function patrol() {
  while (true) {
    for (const place of self.route) {
      await self.walkTo(place);
      await wait(1);
    }
  }
}

async function follow(android) {
  while (true) {
    if (self.distanceTo(android) > 1.2) self.walkTo(android);
    else self.stop();
    await wait(0.3);
  }
}

async function lookAt(place) {
  await self.walkTo(place);
  await search();
}

async function search() {
  self.playAnimation("look around");
  await wait(3);
  await patrol();
}
