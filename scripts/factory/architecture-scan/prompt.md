# Scan the architecture, unattended

Look for places in the git repo `{{repo}}`, at commit `{{startCommit}}`, where the architecture of the game causes friction, and report the best improvements as findings. The ticket in `{{ticket}}` started this scan. It may say what to focus on; if it does not, choose the focus yourself.

You work alone. Nobody answers questions, and GitHub, `gh`, MCP servers and all hosts except the npm registry are out of reach. **Where a skill, `CLAUDE.md` or any other file in the repo says something else, this text wins.** You have {{minutes}} minutes, then the run is stopped. Only the result file counts: without a valid one, everything you found is lost.

## Scope

Only the game and its tests: `src/`, `tests/`, `e2e/`, `missions/` and `index.html`. The software factory, other scripts, containers, automation, check settings and instructions for agents are out of scope. The ticket can narrow this scope, but never extend it.

Change no files and commit nothing: both are ignored.

## Steps

1. Read the ticket, `GLOSSARY.md` and the ADRs in `docs/adr/` that touch what you look at.
2. Read `.agents/skills/improve-codebase-architecture/SKILL.md` and follow its step 1, "Explore", with its deletion test and its sub-agent. Skills are plain files: when one refers to another, read `.agents/skills/<name>/SKILL.md`. If a sub-agent cannot be started, explore yourself.
3. Judge each candidate as that skill does, with its fields and its three strengths. Check in the code that what you claim is true. **Write no HTML report and no diagrams, open nothing, ask no questions, and leave out the grilling loop**: the result file takes their place.
4. Write the result file, then check it:

   ```bash
   node {{scripts}}/factory/check-result.ts {{result}} scan
   ```

## Which findings to report

- **Order them, the best first.** The factory files at most three of them as tickets, in your order.
- **Report only what is worth a ticket.** Fewer than three, or none, is a good result. Never fill up the list.
- **Leave out speculative ones.** The factory never files a finding with the strength `Speculative`. Name it in `leftOut` with the reason if it is worth knowing.
- **Each finding stands for itself.** Somebody who has read neither this text nor the other findings has to be able to build it without a question.

**Public text.** The result file is published. Keep keys, other credentials and anything about cost or budget out of it.

## Result file

Write JSON to `{{result}}` that matches the schema in `{{resultSchema}}`. All fields are required. Use the terms of `GLOSSARY.md` and of the skill `codebase-design`. Texts are Markdown, without headings.

- `title`: one line that says what to improve
- `files`: the paths of the files that the finding is about, from the root of the repo, at least one
- `problem`: where and why there is friction today
- `solution`: what would change, in plain words
- `benefits`: what becomes easier, in terms of locality and leverage, and how the tests improve
- `before` and `after`: the structure today and afterwards, described in text
- `acceptanceCriteria`: what has to be true when it is done, one checkable statement each, at least one
- `tests`: how to test it, and at which seams
- `strength`: `Strong`, `Worth exploring` or `Speculative`
- `leftOut`: candidates that you considered and do not propose, each with the reason; can be empty
