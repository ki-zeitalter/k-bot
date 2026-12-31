# 0011. Object Instances Differ Only in Their Properties

A Mission can contain many similar objects, such as twenty doors that each react to a different button. Parts, Properties and Object Code belong to the Object Definition. An Object Instance stores only its id, name, tags, position, rotation and the Property values changed on it, and follows its definition in everything else. We chose this so that a correction to a definition reaches every instance, and authors always know which objects run which code.

- **What differs is a Property, not code.** Code never contains the id of a particular object. A door has an own Property such as `opener` that refers to its button, and the code compares the sender of an event with it. The code can also read the id of the instance it runs for.
- **Different code or Parts mean a new definition.** The Mission Editor copies the definition and switches the instance to the copy.
- **Built-in Properties are a fixed list.** The game does the work behind them, such as picking up objects or calculating what a camera sees. Object Code decides what happens then.
- **Characters are ordinary objects.** Guards, NPCs and the android have definitions and instances, too. A built-in Property makes the game walk them and find their routes. The android's definition belongs to the game, and each Mission has exactly one android.
- **Code can remove instances, but not create them.** So every id is known before playing, and references can be checked in the Mission Editor.

## Considered Options

- **Code for each instance**, which is how the idea started: direct for a single door, but a correction would have to be repeated in every copy. In Roblox, a changed script cuts a copy off from updates.
- **Ready-made behaviours to combine**, such as "opens" or "sees": less code for authors, but a second concept beside Properties and code, and less programmatic than the game should be.
- **Fixed kinds of objects** built into the game, such as door or camera: simple, but authors could not invent objects.

## Consequences

- Properties need a type for references to other objects, stored as ids. If a door is copied together with its button, the new door must refer to the new button.
- Removing or renaming a Property in a definition affects values stored on instances, so the Mission Editor has to warn about it.
- A Mission that produces objects while playing, such as robots from a machine, needs a new decision about ids.
