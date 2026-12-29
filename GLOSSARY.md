# k-bot

A browser game rendered in 3D. This glossary fixes the terms used in its code, issues and docs.

## Language

**Simulation**:
The game's state and the rules that change it, independent of how the game is displayed or controlled.
_Avoid_: Game logic, engine, model, world

**Simulation Step**:
One advance of the **Simulation** by a fixed amount of game time.
_Avoid_: Tick, frame, update

**Rendering**:
The visual presentation of the current **Simulation** state. It never changes that state.
_Avoid_: View, graphics, display

**Asset**:
A model, texture, image, sound or video that the game shows or plays, whether generated or handmade. Reference images and raw generator output are only material for making one.
_Avoid_: Resource, media, sample
