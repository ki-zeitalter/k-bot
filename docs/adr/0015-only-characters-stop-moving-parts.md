# 0015. Only Characters Stop Moving Parts

Doors, gates and lifts move while characters stand in their way, and no physics engine sorts out the result. A moving Part stops in front of a character and continues once the way is free. It passes through everything else. We chose this so that nobody ever gets stuck inside an object, without rules for pushing or injuring, and so that a sliding door can disappear into its wall.

- **A Part blocks exactly where it is** in the current Simulation Step, so a half-open door leaves a real gap. Its shapes are boxes, or wedges for ramps and stairs, turned around the vertical axis. Characters are upright cylinders and slide along what they touch.
- **Waiting code simply waits longer.** `await moveTo(…)` ends when the Part has arrived. Each time a Part is stopped, the game also sends the Object Event "movement blocked" once, so that a door can open again. Each Part stops on its own.
- **Blocking never appears inside a character.** If Object Code switches it on, or moves a Part in 0 seconds, this takes effect only once nobody is in the way.
- **Object Code moves only Parts, never its whole object.** Only characters change their own place, by walking, so there is one rule for everything that moves.
- **Walkable Parts carry characters only up and down.** If one moves sideways or turns, whoever stands on it stays at their spot.
- **Guards and NPCs pass through each other**, so that they never jam in a corridor. The android and other characters block each other.
- **Routes lead through Parts that are marked for it**, such as door leaves. A guard waits at the closed door, and "movement blocked" tells the Object Code about it. Without any route, `walkTo` fails immediately.

## Considered Options

- **Pushing characters aside**: a door always closes on time, but it needs a rule for when there is no room.
- **Injuring or crushing them**: there is no health in the game yet.
- **Stopping at other objects, too**: a crate could hold a door open, but sliding doors and overlapping door leaves would need exceptions.
- **Carrying characters sideways**: allows moving bridges, and can be added later.
- **Treating closed doors as walls for routes**: no setting needed, but a guard would never walk towards an automatic door, so it would never open.

## Consequences

- The player can hold a door open by standing in it.
- A door visibly passes through a crate in the doorway. Authors have to avoid this.
- A lift stops if someone stands half on its edge.
- A guard waits at a locked door until its Object Code starts another Routine.
- Guards do not use lifts on their routes.
