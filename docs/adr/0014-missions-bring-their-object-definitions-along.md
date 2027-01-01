# 0014. Missions Bring Their Object Definitions Along

A Mission is one JSON file. It contains every Object Definition it uses, including the Object Code, even if the definition came with the game, such as the sliding door. So a Mission keeps behaving the way its author tested it, even if nobody looks after it any more. What it does not contain, it names, and the game promises to keep it:

- **Copied definitions remember where they came from**, such as "sliding door, version 3". The Mission Editor can offer a newer version, and the author decides. Only the android's definition stays in the game.
- **Assets and Floor Types come only from the game.** A Mission refers to them by name and cannot bring its own.
- **The game converts older files.** Each file has a format version. The game converts older ones step by step while loading, and we keep these conversions. It refuses files from a newer version.
- **What Missions rely on only grows.** Once Missions are published outside this repo, we neither remove nor rename Assets, Floor Types, built-in Properties, predefined Object Events or functions for Object Code, nor change what they mean. Object Code cannot be converted reliably. Until then, all published Missions are in `missions/` (ADR 0020), and a PR that breaks one has to repair it. Files that people keep only for themselves may break.
- **Object Code decides when a Mission is solved or failed**, by calling `mission.solve()` or `mission.fail(reason)`. The first call counts. The ready-made invisible area can do it through a Property, so a simple Mission needs no code of its own.
- **A wrong structure is refused, a wrong detail is not.** Without an android, or with two objects of the same id, a file does not load. With a missing Asset, a reference to a deleted object or a mistake in Object Code, the Mission starts and the mistake is logged.

## Considered Options

- **Only referring to ready-made definitions**: corrections would reach every Mission at once, but could also break Missions, and we could never test them all.
- **A folder or ZIP with separate code files**: code would be readable in a Git diff, but the file would be harder to open, save and upload in a browser. Authors read code in the Mission Editor.
- **Own Assets in a Mission**: more freedom for authors, but it raises questions of size, licences and harmful content.
- **A list of conditions for solving**: readable without code, but a system of rules beside Object Code, which ADR 0012 decided against.

## Consequences

- A mistake in a ready-made definition stays in every Mission that copied it until its author updates it.
- A change to the format needs a conversion and a test with an old file.
- A better Asset can replace an old one under the same name, but it must still fit the boxes stored in Missions.
