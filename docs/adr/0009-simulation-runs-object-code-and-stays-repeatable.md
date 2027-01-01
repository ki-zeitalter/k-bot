# 0009. The Simulation Runs Object Code Itself and Stays Repeatable within One Browser

This replaces [ADR 0002](0002-simulation-separate-from-rendering.md), which was written before the game was designed. Two of its decisions stay: the Simulation is plain TypeScript that knows neither three.js nor Rendering nor browser APIs, and it advances in fixed steps, 60 per second. Now Object Code by Mission authors runs in the Simulation, and AI answers will arrive at unpredictable times. We chose the following so that a whole Mission can be tested in milliseconds without a browser, and a bug in one can be replayed:

- **Same result within the same browser or Node version.** The same Mission, start value for random numbers and inputs give the same result there, but not necessarily in another browser. Random numbers and time come only from the Simulation, for Object Code too.
- **Object Code reaches the world only through a defined API.** It sees neither three.js nor the page nor the inside of the Simulation. It names Assets by their ids, and moves parts of objects, not meshes.
- **Lasting effects are state, one-off effects are reported once.** A flashing light or a running siren is state that Rendering and Sound show. A single sound or a spark is reported like a landing. Whatever affects the game must be state: the Simulation moves a door, because the door blocks the way and the view. An animation clip is only decoration, and the game never waits for Rendering or Sound.
- **AI answers are input.** The Simulation reports a request and runs on. The answer comes in at the start of a later Simulation Step, like a key press, and a recording stores it with the number of that step. Whether an action is possible is checked when it is carried out, not when the AI was asked.
- **No Web Worker for now.** The Simulation and Object Code run on the page. Only plain data crosses the Simulation's boundary: inputs go in, state and reports come out.

## Considered Options

- **The same result in every browser**, as ADR 0002 can be read: functions such as `Math.sin` differ slightly between JavaScript engines, so we would have to replace them. Only multiplayer or recordings exchanged between players would need it.
- **No promise of repeatable results**: simplest, but tests become flaky and bugs in Missions hard to reproduce.
- **Object Code that changes three.js objects**: more freedom for authors, but what players see could differ from what blocks them, and Missions could not be tested without a browser.
- **Running in a Worker from the start**: slow Object Code could not freeze the page, but Rendering would get only copies of the state, and debugging would be harder. The interpreter stops endless loops anyway; the worst freeze measured was about half a second, from slow built-in functions.

## Consequences

- The Simulation needs its own geometry for collisions and fields of view, and cannot ask three.js for the size or pose of a model.
- On screens faster than 60 Hz, Rendering has to interpolate between two steps to look smooth.
- A lint rule rejects forbidden imports, and a separate TypeScript configuration without browser types rejects browser APIs. The lint rules for the Simulation also reject `Math.random` and `Date`.
- If Object Code in real Missions makes the game stutter, move the Simulation to a Worker. The plain data at its boundary keeps that possible.
