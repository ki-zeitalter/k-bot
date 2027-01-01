# 0013. Object Code May Wait in the Middle

Most behaviour in a Mission takes time: a door opens, stays open and closes, a guard walks from place to place. Object Code may pause there, as in `await wait(3)` or `await self.walkTo(place)`, so that it reads in the order in which things happen. In a prototype with the same door written both ways, the version without waiting needed 33 lines instead of 20, and had to remember by itself how far it had got. This ADR also records what runs the code: one interpreter, shared by all objects of a Mission.

- **Each object has at most one Routine.** `behave(routine)` ends the current one, wherever it is waiting, together with the movements it waits for, and starts the new one. So an alarm can close a door that is just opening.
- **Every wait lasts at least one Simulation Step**, so a loop that waits never blocks the game.
- **Code reads every object but changes only its own.** To change another object, it calls an Object Action. An object that asks itself does the same, so that the switch "available" is checked there, too.
- **A mistake ends only the piece of code in which it happens.** The object reacts again to the next event. Code that runs too long without a pause is stopped, and the object's code stays switched off for the rest of the game. The limit counts rounds of loops and calls, not milliseconds, so that results stay repeatable. Built-in functions that go through a long list or text, such as `sort`, count at least as many rounds as it is long. Spreading a list, as in `[...list]`, does the same.
- **We run Object Code in `quickjs-wasi`**, because of the two libraries we tested, only this one can save code that is waiting. It also held its memory limit.
- **All objects of a Mission share one interpreter.** Separate ones would take about 0.5 MB each, and every Saved Game would have to copy them all. Each object's code runs in a function of its own, and built-in functions and the interface are frozen, so that no object can change them for others. If memory runs out, the object whose code is running is switched off, and what it held is released.

## What Was Measured

With `quickjs-wasi` 3.12.0 in Node 26.15.1, Chromium 161, Firefox 162 and Safari 27.2 ([#200](https://github.com/ki-zeitalter/k-bot/issues/200)):

- **Freezing and saving work together.** A Mission saved at 40 different Simulation Steps, while code was waiting, always went on exactly like one that was never interrupted. None of 17 ways to change built-in functions or the interface worked, before or after loading.
- **Memory is released for reuse inside the interpreter.** After seven kinds of code that used up 32 MB, at most 0.4 MB was still in use, and the other objects went on.
- **Endless loops stop at the same round each time** if the game took the same course before, also after loading, and at the same one in all four. Simple loops took about 20 ms, loops of promises up to 0.3 s.
- **Without counting by length, a loop around `sort` with 300,000 numbers would run for about 44 hours** (extrapolated), because one call counted as little as one round. With it, all loops tested stopped within 0.05 s, except one with huge `BigInt` numbers. Spreading and a few more functions were tested only in Node.

## Considered Options

- **No waiting, only timers and events such as "move finished"**: a saved game would be a few kilobytes of plain data and would go on with corrected code. But authors would have to manage phases and timers by hand, and every interruption is a chance to forget one.
- **`quickjs-emscripten`**: older and more widely used, but it cannot save waiting code, and in our test it grew to 2 GB despite a limit of 32 MB.
- **Switching an object off after any mistake**: clearer, but one small mistake would disable a whole guard.
- **One interpreter for each object**: nothing to freeze, and a memory limit for each. But it costs the memory and the larger Saved Games named above.
- **A time limit for slow built-in functions**: results would depend on the PC, and it would not even help, because the interpreter hardly ever asks whether to stop during such a loop.
- **Changing other objects directly**: shorter, but a door could change without its own code knowing.

## Consequences

- A Saved Game (ADR 0018) has to contain a copy of the interpreter's memory, 1.5 MB uncompressed in the prototype. It holds the Object Code from the time of saving, and probably cannot be loaded after an update of the interpreter.
- `quickjs-wasi` has existed only since March 2026. An interface of our own around it keeps it replaceable, but replacing it would cost the saving of waiting code.
- One object whose code fails can block others: if a siren never announces the end of an alarm, a door stays locked. The Mission Editor has to show errors clearly.
- A plain freeze also forbids common code such as `this.name = …` in an error class. The names concerned become accessors that set the value on the own object.
- If one object holds almost all the memory, another one that needs a little more is switched off in its place.
- Once memory has run out, the copy in a Saved Game stays at about 33 MB, because the interpreter's memory never shrinks. Compressed it was up to 5.4 MB, so Saved Games should be compressed.
- Every built-in function that goes through a long list or text has to be covered; one that is forgotten lets a loop around it block the page for hours. Operators and syntax cannot be made to count more, so some loops can block it in any case: calculations with huge `BigInt` numbers, and `+text`, `a === b`, `{ ...list }` or `for (const key in list)` with very long texts or lists.
- A single very large `sort`, for example of 300,000 numbers, switches its object off.
- Safari 27.2 lacks `Symbol.dispose`, which the library needs when code fails. The game has to add it before loading the library.
