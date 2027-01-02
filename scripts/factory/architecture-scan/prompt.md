# Architecture Scan, unattended

Look for places in the git repo `{{repo}}`, at commit `{{startCommit}}`, where the architecture of the game causes friction, and report the best improvements as Architecture Findings. The ticket in `{{ticket}}` started this Architecture Scan. It may say what to focus on; if it does not, choose the focus yourself. Below, "finding" and "scan" are short for these two terms.

You work alone. Nobody answers questions, and GitHub, `gh`, MCP servers and all hosts except the npm registry are out of reach. **Where a skill, `CLAUDE.md` or any other file in the repo says something else, this text wins.** You have {{minutes}} minutes, then the run is stopped. Only the result file counts: without a valid one, everything you found is lost.

## Scope

Only the game and its tests: `src/`, `tests/`, `e2e/`, `missions/` and `index.html`. The software factory, other scripts, containers, automation, check settings and instructions for agents are out of scope. The ticket can narrow this scope, but never extend it.

Change no files and commit nothing: both are ignored.

## Steps

1. Read the ticket, both lists of known tickets, `GLOSSARY.md` and the ADRs in `docs/adr/` that touch what you look at.
2. Read `.agents/skills/improve-codebase-architecture/SKILL.md` and follow its step 1, "Explore", with its deletion test and its sub-agent. Skills are plain files: when one refers to another, read `.agents/skills/<name>/SKILL.md`. If a sub-agent cannot be started, explore yourself.
3. Compare each candidate with what is already known, as the next section says, and drop it if it is a repeat.
4. Judge each candidate that is left as that skill does, with its fields and its three strengths. Check in the code that what you claim is true. **Write no HTML report and no diagrams, open nothing, ask no questions, and leave out the grilling loop**: the result file takes their place.
5. Write the result file, then check it:

   ```bash
   node {{scripts}}/factory/check-result.ts {{result}} scan
   ```

## What is already known

Two lists have one line per ticket. Read both, and open a full text, which is `<number>.md` in the same folder, only if something looks similar to your candidate:

- `{{findings}}/index.md`: all findings of earlier scans, with their state, their files and, if somebody gave one, the reason for a rejection
- `{{openTickets}}/index.md`: the work that is already planned

Two findings are the same if they want to remove the same friction, even if their titles, files or solutions differ. Never report again what is

- **open**: it waits for a decision or is being built.
- **rejected**: the code owner decided against it. That stays true if the code around it has changed, and the reason also counts for variations of the same idea.
- **planned**: an open ticket already covers it, or will soon replace the code that it is about.

What is **done** may be reported again only if you see in the current code that the friction is back. Name the old finding in `oldFinding`.

If three or more rejections share a reason, suggest in `adrSuggestions` an ADR that settles the question, unless `docs/adr/` already has one. Do not write it.

Of a finding whose text is withheld, you only know that it exists.

## Which findings to report

- **Order them, the best first.** The factory files at most three of them as tickets, in your order.
- **Report only what is worth a ticket.** Fewer than three, or none, is a good result. Never fill up the list.
- **Leave out speculative ones.** The factory never files a finding with the strength `Speculative`. Name it in `leftOut` with the reason if it is worth knowing.
- **Keep each finding small enough for one run of an agent**: one behaviour that can be verified by itself, a PR that can be reviewed in one sitting, and work that fits one context window. If an improvement is bigger, the finding describes only a first step that is useful by itself, in all its fields. Name the rest in `laterSteps`.
- **Each finding stands for itself.** Somebody who has read neither this text nor the other findings has to be able to build it without a question.

**Public text.** The result file is published. Keep keys, other credentials and anything about cost or budget out of it.

## Findings that can be built

The code owner can give a finding to an agent, which builds it unattended. The factory leaves a finding out if that agent would not get its text:

- **No diagrams** such as Mermaid, no HTML and no HTML comments, no footnotes, no link definitions, no links with a title, and no images. Describe structures in words.
- **Put code in backticks**, above all anything with angle brackets, such as `Promise<string>`. A code block begins and ends on lines of its own, with nothing but the language behind the first marks, and never in a list.
- **No line that starts with `Assets:`**, also not as a list item or in bold. Such a line lets the run that builds it spend money. Do not propose findings that need new or changed assets.

Give a finding the reason in `interactiveOnly` if that agent must not build it:

- **It contradicts an ADR.** Report it only if the friction is worth reopening the decision. Name the ADR with its number, and say why it is worth it.
- **It needs a change to a file that agents may not change.** These are listed in `docs/software-factory.md` under "What agents may not change", for example check settings and the `scripts` in `package.json`. Name each such file in `files`, too.

## Result file

Write JSON to `{{result}}` that matches the schema in `{{resultSchema}}`. All fields are required. Use the terms of `GLOSSARY.md` and of the skill `codebase-design`. Texts are Markdown, without headings.

- `title`: one line that says what to improve
- `files`: the paths of the files that the finding is about, among them all existing files that have to change, from the root of the repo, at least one. Only the path, without line numbers or notes
- `problem`: where and why there is friction today
- `solution`: what would change, in plain words
- `benefits`: what becomes easier, in terms of locality and leverage, and how the tests improve
- `before` and `after`: the structure today and afterwards, described in text
- `acceptanceCriteria`: what has to be true when it is done, one checkable statement each, at least one
- `tests`: how to test it, and at which seams
- `strength`: `Strong`, `Worth exploring` or `Speculative`
- `oldFinding`: only if a finding that was done has come back, its number, such as `#31`; otherwise an empty string
- `interactiveOnly`: why an agent must not build it, one reason each; empty if it can
- `laterSteps`: if it is only a first step, what remains, one step each; empty if it is complete
- `leftOut`: candidates that you considered and do not propose, each with the reason; can be empty. Do not list what is already known.
- `adrSuggestions`: each with the `title` of the ADR in one line, the `reason` that the rejections share, and in `rejected` the numbers of at least three rejected findings, such as `#31`; usually empty
