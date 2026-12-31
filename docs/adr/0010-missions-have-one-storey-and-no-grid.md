# 0010. Missions Have One Storey and No Grid

A Mission has one storey with raised areas, and its objects have free positions in metres. We build collisions, routes and fields of view ourselves, without a physics engine, and the isometric camera cannot be turned. So we chose heights that make a Mission more interesting without the difficulties of floors above each other:

- **The grid belongs to the Mission Editor.** Positions and angles snap there, but Mission files and the Simulation know only coordinates. Objects turn to any angle around the vertical axis and are never tilted for collisions.
- **Each spot has exactly one ground height.** The floor lies at height 0, without pits. Platforms, ramps and stairs are ordinary objects, solid down to the floor, so nobody walks beneath them. Walls are ordinary objects, too.
- **Only objects marked as walkable can be stood on.** All others block, however high someone jumps, so that authors can rely on their barriers.
- **The android can do more than guards.** Both walk up ledges of up to 0.25 m, stairs, and ramps of up to 45°. Only the android jumps and walks off edges, so it has escape routes that guards lack.

## Considered Options

- **A strict grid**: simpler collisions and routes, but a button on a wall or a key card on a desk does not fit into cells, and changing the cell size would break Mission files.
- **A flat floor**: much simpler, and enough for the first Mission, but without vantage points, cover by height or a use for jumping.
- **Several storeys, or walkways to walk beneath**: a spot would have several ground heights, guards would need routes on several levels, and upper levels would hide the android from the fixed camera.
- **Raising and lowering the floor itself**: quick for large areas, but a second system beside objects, and it would bring the grid into Mission files.

## Consequences

- Movement, routes and fields of view must take height into account from the start.
- Adding storeys later means changing all three; Mission files already store heights.
- Rendering makes whatever covers the android see-through. For the Simulation, it still blocks the way and the view.
