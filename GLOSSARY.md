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

**Draft**:
A **Mission** as the **Mission Editor** keeps it in the browser, with changes that may not be in a Mission file yet.
_Avoid_: Autosave, backup, working copy

**Saved Game**:
A **Mission** in progress, kept so that the player can continue it later from exactly that moment.
_Avoid_: Save, savegame, snapshot, Draft

**Ground**:
The surface that someone stands on at a given spot of a **Mission**: the floor or the top of a walkable object. Each spot has exactly one.
_Avoid_: Terrain, surface, level

**Floor Type**:
A kind of floor that the game offers, such as metal plate or carpet: how it looks, how steps on it sound and how far they carry. A **Mission** chooses one for each tile of its floor, and a walkable **Part** names one for the sound of steps.
_Avoid_: Floor material, floor texture, tile type, floor covering

**Object Definition**:
The description that all **Object Instances** of the same sort share: their **Parts**, their **Properties** with default values, and their **Object Code**.
_Avoid_: Template, prefab, kind, class, blueprint

**Object Instance**:
One particular object in a **Mission**, made from an **Object Definition**. It has its own id, name, place and **Property** values, but never its own Parts or **Object Code**.
_Avoid_: Copy, entity

**Part**:
A piece of an object that can move and block on its own, such as one leaf of a door. It shows at most one model.
_Avoid_: Mesh, component, node

**Area**:
An invisible **Part** that does not block, but notices which characters enter and leave it.
_Avoid_: Trigger, zone, region, sensor

**Save Point**:
An **Area** that makes the game save when the android first enters it.
_Avoid_: Checkpoint

**Watcher**:
An object with a **Field of View**, such as a camera or a guard, that can notice the android.
_Avoid_: Observer, enemy, sensor

**Field of View**:
The space in which a **Watcher** can see the android, as far as nothing blocks the view.
_Avoid_: Vision cone, sight, view area

**Noise**:
Something that guards within a certain distance hear, such as a step of the android. It is part of the **Simulation**, unlike **Sound**, which only the player hears.
_Avoid_: Sound, audio

**Property**:
A named value of an object that decides what it can do or how it behaves. The game knows the meaning of a **built-in** Property; an **own** Property is declared by the author of the **Object Definition** and gets its meaning from the **Object Code**.
_Avoid_: Attribute, setting, option, parameter

**Object Code**:
Code that belongs to an **Object Definition** and decides how all its **Object Instances** behave. It is part of the **Mission**, not of the game.
_Avoid_: Script, plugin, mod

**Routine**:
What an object is currently busy with, such as patrolling: a piece of its **Object Code** that may wait in the middle. An object has at most one, and a new Routine replaces the old one.
_Avoid_: Behaviour, process, task, coroutine

**Object Event**:
Something that happened to an object or that its **Object Code** announces, such as "accepted" or "alarm". It reaches the Object Code of every object interested in its name, but not **Rendering** or **Sound**, which get **Simulation Events**.
_Avoid_: Trigger, signal, message, bare "event"

**Object Action**:
Something that one particular object can be asked to do, such as "press" or "open", by the player, **Object Code** or an AI alike.
_Avoid_: Command, method, interaction, bare "action"

### Software factory

**Ticket**:
A GitHub issue that describes work to be done, by a person or by the software factory.
_Avoid_: Task, job, story

**Run**:
One pass of the software factory over a **Ticket**, which ends with a PR or a comment there unless it breaks off. A Ticket can have several Runs, and one that still waits to be started has none.
_Avoid_: Build, job, execution

**Architecture Scan**:
A **Run** that looks for **Architecture Findings** in the code of the game and changes none of it. Its **Ticket** can say what to focus on.
_Avoid_: Architecture review, audit, bare "scan"

**Architecture Finding**:
One place where the architecture of the game causes friction, with a proposed improvement, recorded as a **Ticket**. It is open, done or rejected.
_Avoid_: Issue, candidate, bare "finding", which code reviews and checks have, too
