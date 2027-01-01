# 0010. Missions Have One Storey and No Grid

A Mission has one storey with raised areas, and its objects have free positions in metres. We build collisions, routes and fields of view ourselves, without a physics engine, and the isometric camera cannot be turned. So we chose heights that make a Mission more interesting without the difficulties of floors above each other:

- **The grid belongs to the Mission Editor.** Positions and angles snap there, but for objects, Mission files and the Simulation know only coordinates. Objects turn to any angle around the vertical axis and are never tilted for collisions.
- **Only the Floor Types lie on a grid.** The floor consists of tiles of 1 m, each with a Floor Type and turned in steps of 90°. They decide only how the floor looks, how steps on it sound and how far guards hear them (ADR 0016), never where something stands or whether it blocks.
- **Each spot has exactly one ground height.** The floor lies at height 0, without pits. Platforms, ramps and stairs are ordinary objects, solid down to the floor, so nobody walks beneath them. Walls are ordinary objects, too. Only beneath Parts that are not walkable, such as a half-raised gate, can someone pass if they fit, for example by crouching.
- **Only objects marked as walkable can be stood on.** All others block, however high someone jumps or climbs, so that authors can rely on their barriers.
- **The android can do more than guards.** Both walk up ledges of up to 0.25 m, stairs, and ramps of up to 45°. Only the android jumps, climbs and walks off edges, so it has escape routes that guards lack. One key does both: right in front of a walkable object it climbs, otherwise it jumps. Climbing reaches higher, jumping is faster and crosses gaps.
- **Each Mission can set what the android can do.** Its speeds, its reach and the heights it jumps and climbs are built-in Properties with default values. A Mission changes them on its android, like any other Property (ADR 0011).

## Considered Options

- **A strict grid**: simpler collisions and routes, but a button on a wall or a key card on a desk does not fit into cells, and changing the cell size would break Mission files.
- **A flat floor**: much simpler, and enough for the first Mission, but without vantage points, cover by height or a use for jumping.
- **Floor pieces as objects, or free rectangles**: both need no grid, but hundreds of objects would clutter a Mission, and rectangles are awkward for irregular shapes and for erasing.
- **Only jumping, or only climbing**: one rule less, but jumping alone limits how high platforms can be, and climbing alone cannot cross gaps.
- **Several storeys, or walkways to walk beneath**: a spot would have several ground heights, guards would need routes on several levels, and upper levels would hide the android from the fixed camera.
- **Raising and lowering the floor itself**: quick for large areas, but a second system beside objects, and it would tie heights to the grid.

## Consequences

- Movement, routes and fields of view must take height into account from the start.
- An author who changes how high the android climbs or how far it jumps also changes which places it can reach.
- Adding storeys later means changing all three; Mission files already store heights.
- Rendering makes whatever covers the android see-through. For the Simulation, it still blocks the way and the view.
