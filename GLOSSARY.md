# k-bot

A browser game rendered in 3D. This glossary fixes the terms used in its code, issues and docs.

## Language

### Game

**Simulation**:
The game's state and the rules that change it, independent of how the game is displayed or controlled.
_Avoid_: Game logic, engine, model, world

**Simulation Step**:
One advance of the **Simulation** by a fixed amount of game time.
_Avoid_: Tick, frame, update

**Simulation Event**:
Something that happened during a **Simulation Step**, such as a landing, reported by the **Simulation** so that **Rendering** and **Sound** can react to it.
_Avoid_: Trigger, signal, message

**Rendering**:
The visual presentation of the current **Simulation** state. It never changes that state.
_Avoid_: View, graphics, display

**Sound**:
The audible presentation of the **Simulation**. It never changes the Simulation's state.
_Avoid_: Audio

**Asset**:
A model, texture, image, sound or video that the game shows or plays, whether generated or handmade. Reference images and raw generator output are only material for making one.
_Avoid_: Resource, media, sample

**Mission**:
One playable place with its objects, their code and a goal to reach.
_Avoid_: Level, map, world

**Mission Editor**:
The tool in which people build and change a **Mission**, including the code of its objects.
_Avoid_: Level editor, map editor

**Ground**:
The surface that someone stands on at a given spot of a **Mission**: the floor or the top of a walkable object. Each spot has exactly one.
_Avoid_: Terrain, surface, level

**Object Code**:
Code that belongs to an object of a **Mission** and decides how the object behaves. It is part of the Mission, not of the game.
_Avoid_: Script, plugin, mod

### Software factory

**Ticket**:
A GitHub issue that describes work to be done, by a person or by the software factory.
_Avoid_: Task, job, story

**Run**:
One pass of the software factory over a **Ticket**, which ends with a PR or a comment there unless it breaks off. A Ticket can have several Runs, and one that still waits to be started has none.
_Avoid_: Build, job, execution
