# 0002. The Simulation Is Separate from Rendering and Advances in Fixed Steps

**Replaced by [ADR 0009](0009-simulation-runs-object-code-and-stays-repeatable.md)**, which keeps the separation and the fixed steps.

The Simulation (game state and rules) is plain TypeScript that imports neither three.js nor Rendering and uses no browser APIs; Rendering reads its state and draws it with three.js. The Simulation advances in fixed steps (initially 60 per second), however fast frames are drawn. We chose this so that agents and CI can test most behavior in milliseconds without a browser, and so that the same inputs always give the same result, even under slow software rendering.

## Considered Options

- **Game state held in three.js objects**: less code at first, but testing the rules would depend on three.js and invite mixing them with drawing code.
- **Advancing by the time since the last frame**: simpler loop, but results depend on frame rate, which makes tests flaky.

## Consequences

- The Simulation cannot use three.js math classes such as `Vector3`; Rendering copies state into three.js objects.
- A lint rule rejects forbidden imports, and a separate TypeScript configuration without browser types rejects browser APIs.
- Fixed steps were chosen before the game was designed. If the game needs a different time model, revisit that part; the separation does not depend on it.
