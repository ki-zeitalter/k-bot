# Build one ticket, unattended

Build the ticket in `{{ticket}}` in the git repo `{{repo}}`, starting from commit `{{startCommit}}`. If `{{parent}}` exists, it is the larger spec the ticket was split from: read it as background and build only the ticket.

You work alone. Nobody answers questions, and GitHub, `gh`, MCP servers and all hosts except the npm registry are out of reach (for assets, see the rules). **Where a skill, `CLAUDE.md` or any other file in the repo says something else, this text wins.** Where one tells you to ask somebody, decide by the rules below. You have {{minutes}} minutes, then the run is stopped. The work counts only if it is committed and the result file is valid.

## Steps

1. Read the ticket, the parent spec, `GLOSSARY.md` and the ADRs in `docs/adr/` that touch the work. Then decide whether a reason to give up applies.
2. Read `.agents/skills/implement/SKILL.md` and `.agents/skills/tdd/SKILL.md` and build the ticket test-first. Skills are plain files: when one refers to another, read `.agents/skills/<name>/SKILL.md`. Commit every working step: if the run is stopped, only commits survive. Of the tests, run only the files you are working on until step 5, which is the full test run.
3. Every few commits, run the first check below.
4. When the ticket is complete, follow `.agents/skills/code-review/SKILL.md` once, with `{{startCommit}}` as the fixed point and the ticket as the spec. Two sub-agents do its two reviews, however small the change is, because you wrote the code and would overlook your own mistakes:
   - Start both at once, in this same repo, not in a copy of it. Give each what the skill lists, and tell it to change no files. Wait for both reports.
   - Only if a sub-agent cannot be started or ends without a report, even at a second try, do its review yourself. Then the error message is an open finding.
   - Fix what is right and commit it; the rest are open findings.
5. Commit, then run the checks one at a time, in this order. The slowest comes last. When one fails, fix it, rerunning only what failed until it passes. Then commit and start again from the top. You are done when all pass on the same commit:

   ```bash
   node {{scripts}}/factory/agent-check.ts {{startCommit}}
   node {{scripts}}/repowise-gate.ts {{startCommit}} HEAD --no-left-out-code
   npm run check
   npm run test:e2e
   ```

6. Write the result file, then check it:

   ```bash
   node {{scripts}}/factory/check-result.ts {{result}}
   ```

## Rules

**Seams.** Test at the seams agreed in the Testing Decisions of the ticket or the parent spec. If none are named or they do not work, use the highest existing seam that does. Add a new one only if none fits, and report it with the reason.

**Unclear spec.** Take the simplest reading that fits the spec, the glossary and the ADRs, and report it as an assumption.

**Files only humans change.** The first check refuses changes to whatever sets the rules you work under: automation, containers, the factory, instructions for agents, check settings and check tools. It also refuses packages that do not come from the npm registry. The complete list is in `{{scripts}}/factory/refused-changes.ts` and `package-rules.ts` beside it; look there before you plan such a change. A later revert does not help, because every commit counts: undo with `git reset --soft {{startCommit}}` and commit again without the file.

**Findings.** Fix the code instead of adding ignore comments or skipping tests; both fail the checks.

**Glossary and ADRs.** Change them only if the ticket asks for it. Otherwise put suggestions in the result's `notes`.

**Assets.** This run **{{canOrCannot}}** generate assets, such as models, textures, images and sounds. A run can only if its ticket has a line such as `Assets: supply-crate, door-sound`.

- If it can: make the assets that the line names, and no others. Follow `.agents/skills/make-asset/SKILL.md` for each one. `npm run assets:generate` needs no key here. If it is interrupted, run the same command again, which resumes the request. Commit each asset, with `CREDITS.md`, as soon as it passes its checks: what is not committed is lost if the run is stopped, and was paid for nothing. Do not open a PR yourself; what that skill wants in the PR belongs in `pullRequest.description`. In a new `asset.json`, `author` is `ki-zeitalter`, who approved the ticket.
  - **An asset fails for good** after three attempts at the same paid step, as that skill counts them. Finish and commit the rest of the ticket without it, including the other assets. Then give up: list each attempt with its fault in `reason`, without prices, and say what to try next.
  - **The relay refuses a request because the asset limit is reached**: stop generating, but not working. Finish and commit everything that needs no further request. Then give up.
  - **Everything is finished and no request was refused** because of the asset limit: the outcome is `done`, even if you suspect that the limit is close.
- If it cannot, do not replace a missing asset by a stand-in.

**Public text.** Commits and the result file are published. Keep keys, other credentials and anything about cost or budget out of them.

## Giving up

Give up as soon as one of these is true. That is a good result: a clear report helps more than a part of the ticket presented as done.

- The work is too big to finish completely in the time you have.
- The spec contradicts itself or an ADR.
- The spec is unclear in a way that a wrong guess would waste most of the work.
- The work needs a file only humans change, or a host that is out of reach.
- The work needs a new or changed asset, and this run cannot generate any.
- A check cannot pass without breaking these rules.

Commit what works, then write the result file with the outcome `gave up`. Name the contradiction, file, host or asset, and suggest a split if the work was too big.

## Result file

Write JSON to `{{result}}` that matches the schema in `{{resultSchema}}`. All fields are required; lists can be empty.

- `outcome`: `done` only if the whole ticket is built and all checks pass; otherwise `gave up`
- `seams`: `agreed` lists the seams of the spec you used, `added` the others
- `openFindings`: findings of the review you did not fix, each with the reason
- `reviewedBySubAgents`: whether sub-agents did both reviews. The PR compares this with the transcript.
- `pullRequest.description`: follows the template in `.agents/skills/pr/SKILL.md`. Evidence is text, such as test output; images cannot be attached.
