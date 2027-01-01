# 0016. Watchers Notice by Rules the Player Can See

Cameras and guards notice the android, and a player has to be able to plan around them. So we chose rules that can be drawn exactly, over realistic ones. The Simulation decides what a Watcher sees with the same calculation that Rendering draws on the Ground: filled where the android is seen, striped where it is seen only while standing. The player can switch this display off.

- **A Field of View is a wedge** with a width and a range, at any height. A camera also sees what is directly beneath it.
- **The android is seen if its head or chest is inside**, with a free straight line to the Watcher's eye. The line runs through space, so a camera looks over a crate, but not at somebody crouching behind it.
- **Each Part says whether it blocks the view**, separately from whether it blocks the way. A window stops the android but does not hide it. Characters never block the view.
- **Light plays no part.** Darkness does not hide the android.
- **Noticing builds up**, by default in 1.5 s at the far edge and faster the closer the android is. It shrinks back at half speed once the android is out of sight. A time of 0 means at once.
- **The game sends three Object Events for seeing**: "android glimpsed" when noticing begins, "android noticed" when it is complete, and "android lost" when a Watcher that had noticed the android has not seen it for 3 s. Object Code learns only where its Watcher last saw the android, never where it is behind a wall.
- **Guards hear Noises**, by straight distance only. How far steps carry depends on how the android moves and on the Floor Type. The Object Event "noise heard" names the place. Hearing is never noticing.
- **Each Watcher notices for itself**, and everything after that is Object Code: an alarm, a chase, a search. The ready-made guard fails the Mission when it catches the android; a Property switches this off.

## Considered Options

- **A beam of light as the display**: the most atmospheric, but it only roughly matches what a Watcher sees, and does not show where crouching helps.
- **Showing a Field of View only on request**: a cleaner picture, but a camera that the player has not checked comes as a surprise.
- **A round cone tilted downwards**: realistic, with a blind spot beneath cameras, but authors would have to set a tilt, and its edge is harder to read.
- **Noticing at once**: simpler, but every small mistake counts, and there is no moment to react.
- **Hiding in the dark**: a familiar idea, but the display would have to take every lamp into account, and light is only for display.
- **Walls that muffle Noises**: more realistic, but the player could no longer judge how far a step carries.

## Consequences

- The Simulation calculates lines of sight from the boxes of Parts, not from models. A model that is much smaller than its boxes hides more than it seems to.
- Floor Types now affect the game: changing one changes how far steps carry on it.
- A guard hears somebody in the next room through a closed wall.
- The android can hide on a platform that guards cannot reach, but they still see it there.
