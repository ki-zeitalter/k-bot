# 0019. Missions Are Loaded and Simulated as a Whole

A Mission is always completely loaded, and the Simulation advances all of it, however far away the android is. The brainstorming notes suggested loading the next section at a door. We do without sections, because our rules reach across the whole Mission: an Object Event reaches every interested object (ADR 0012), Object Code reads every object (ADR 0013), guards may walk anywhere, and a Saved Game holds the whole state (ADR 0018).

- **The size to aim for** is 100 × 100 m with 1,000 objects, walls included, and 30 Watchers, running smoothly on an ordinary PC. These are starting values that nobody has measured yet. Tests with a generated Mission check them, and we correct them if necessary.
- **Size is never a reason to refuse a Mission.** The Mission Editor shows the size and says when a Mission is larger than tested. On a PC that is too slow, the game runs slower instead of skipping Simulation Steps, so results stay the same.
- **Rendering can show any place in the Mission**, not just the surroundings of the android. It may leave out what the current view does not show, but not what is far from the android. Later, a hacked camera at the other end should show what is really happening there.
- **Before a Mission starts, the game loads all Assets it uses, and only those**, including those written out in Object Code. An Asset that code names in another way is loaded when it is first needed. Background music may arrive late.

## Considered Options

- **Sections that load at a door**: no limit to the size, but every author would have to think about events, references and guards in sections that are not loaded, and a distant camera would have nothing to show.
- **Only reserving a field for sections in the Mission file**: no help, because the hard part is the rules, not the format. A field can still be added later, as older files are converted while loading (ADR 0014).
- **A fixed size limit**: predictable, but any number would be a guess, and PCs differ. Only published files have a limit, to protect the repo (ADR 0020).
- **Loading Assets during play**: starts sooner, but objects would pop up late and sounds would be missing at first.

## Consequences

- A much larger place has to become several Missions. Nothing connects them yet.
- Adding sections later would change what authors rely on, such as events that reach every object.
