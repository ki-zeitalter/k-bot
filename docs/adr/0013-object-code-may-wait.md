# 0013. Object Code May Wait in the Middle

Most behaviour in a Mission takes time: a door opens, stays open and closes, a guard walks from place to place. Object Code may pause there, as in `await wait(3)` or `await self.walkTo(place)`, so that it reads in the order in which things happen. In a prototype with the same door written both ways, the version without waiting needed 33 lines instead of 20, and had to remember by itself how far it had got.

- **Each object has at most one Routine.** `behave(routine)` ends the current one, wherever it is waiting, together with the movements it waits for, and starts the new one. So an alarm can close a door that is just opening.
- **Every wait lasts at least one Simulation Step**, so a loop that waits never blocks the game.
- **Code reads every object but changes only its own.** To change another object, it calls an Object Action. An object that asks itself does the same, so that the switch "available" is checked there, too.
- **A mistake ends only the piece of code in which it happens.** The object reacts again to the next event. Code that runs too long without a pause is stopped, and the object's code stays switched off for the rest of the game. The limit counts work, not milliseconds, so that results stay repeatable.
- **We run Object Code in `quickjs-wasi`**, because of the two libraries we tested, only this one can save code that is waiting. It also held its memory limit.

## Considered Options

- **No waiting, only timers and events such as "move finished"**: a saved game would be a few kilobytes of plain data and would go on with corrected code. But authors would have to manage phases and timers by hand, and every interruption is a chance to forget one.
- **`quickjs-emscripten`**: older and more widely used, but it cannot save waiting code, and in our test it grew to 2 GB despite a limit of 32 MB.
- **Switching an object off after any mistake**: clearer, but one small mistake would disable a whole guard.
- **Changing other objects directly**: shorter, but a door could change without its own code knowing.

## Consequences

- A Saved Game (ADR 0018) has to contain a copy of the interpreter's memory, 1.5 MB uncompressed in the prototype. It holds the Object Code from the time of saving, and probably cannot be loaded after an update of the interpreter.
- `quickjs-wasi` has existed only since March 2026. An interface of our own around it keeps it replaceable, but replacing it would cost the saving of waiting code.
- One object whose code fails can block others: if a siren never announces the end of an alarm, a door stays locked. The Mission Editor has to show errors clearly.
