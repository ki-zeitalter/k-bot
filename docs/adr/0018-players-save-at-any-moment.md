# 0018. Players Save at Any Moment, and Saved Games May Expire

A player can save a Mission at any moment, even while a door is moving, and load it as often as they like. Authors need no code for this. The price is that a Saved Game contains a copy of the interpreter's memory (ADR 0013), which an update of the game can make unreadable. We accept that: a Saved Game is a convenience, not a promise, and unlike Mission files (ADR 0014) we never convert old ones.

- **A Saved Game brings its own copy of the Mission.** If the Mission has changed since, the player continues in the old one, is told that the current one is different, and can start that from the beginning.
- **A version number says whether the game can still read it.** We raise it only when an update really makes older Saved Games unreadable. Those stay in the list, but can only be restarted or deleted.
- **The game also saves by itself**: every minute, on pausing and on leaving the tab. Authors can place Save Points for better moments; each saves once, when the android first enters it, and the save every minute never overwrites that.
- **Object Code neither notices nor influences saving.** A Save Point is a built-in Property of an Area.
- **Saved Games are kept in the player's browser** for now. Each is complete in itself, so that a backend can store them once the AI needs one.

## Considered Options

- **Saving only at fixed points**: Saved Games could be small, plain data and survive updates. But all Object Code would have to be able to start again from its Properties, and mistakes there would show only after loading.
- **Not saving at all**: simplest, and enough for short Missions, but tedious for longer ones.
- **Recording the player's inputs and replaying them**: small, and possible because results are repeatable (ADR 0009). But loading would take longer the longer the game has run, and any change to the Simulation would lead somewhere else.
- **Continuing in the changed Mission**: players would get corrections at once, but the saved memory holds the old Object Code, and objects may have been removed.

## Consequences

- Every piece of the Simulation's state has to be saveable from the start. A test has to show that a loaded game goes on exactly like one that was never interrupted.
- A request to an AI that is still open is saved as plain data and asked again after loading. The new answer may differ.
- Missions that allow saving only at Save Points can be added later without breaking existing ones.
