# Can Repowise act as a pass/fail check in CI?

Research for [#6](https://github.com/ki-zeitalter/k-bot/issues/6), as of 2026-12-25, Repowise 0.65.0.
Facts and trade-offs only; the decision is open.

## Short answer

- **Yes.** Repowise ships CI gates that need only git: no index, model, API key or account. They exit `0` pass, `1` fail, `2` could not evaluate. There is also a first-party GitHub Action.
- **Health and security suit a gate from the first commit.** Both judge only what a change adds.
- **Change risk works as a gate only after 8 non-merge commits**, and it measures diff size and spread, not danger. Before that it exits `2`.
- **Dead code has no gate.** The command exits `0` with findings, so failing on it means parsing its JSON.
- **The gates need no index cache.** Only dead code, test selection and dependency reach use an index. It took about 5 s to build on a tiny repo without a model.
- **Change risk alone is weak evidence for auto-merge.** A one-line infinite loop ranked at the 11th percentile. It can cap size, next to other signals.
- **A change can loosen some of its own gates** by editing files in the PR (see [below](#can-a-change-loosen-its-own-gate)).

## How this was checked

- **Source**: the public repo at tag `v0.65.0`, commit [`7a7801b`][src]. A recursive diff found the installed `cli` package identical, and `core/analysis` identical except for READMEs missing from the install.
- **Experiments**: throwaway git repos in a temp directory, with an empty `HOME`, no API keys, `REPOWISE_OFFLINE=1` and `DO_NOT_TRACK=1`. Marked "Observed" below.
- **Not run**: a real GitHub Actions job.

## Gates and exit codes

The [CI guide][ci] lists the gates and says they "need only git (no index, database, model or API key) and store nothing". The codes are constants in [`cli/ci.py`][cipy]: `EXIT_GATE_FAILED = 1`, `EXIT_CANNOT_EVALUATE = 2`.

| Signal | Command | Fails when | Needs |
|---|---|---|---|
| Code health | `repowise health check origin/main...HEAD` | the change adds a code-shape finding at `high` or above (`--fail-at`, `--fail-on`) | merge-base |
| Security | `repowise security check origin/main...HEAD` | the change adds a secret or risky call at `high` (`--fail-on`) | every commit of the change |
| Change risk | `repowise risk origin/main...HEAD --fail-above-percentile P` | the change ranks above P% of recent commits | at least 8 recent commits |
| Doc drift | `repowise doc-drift --check` | docs name missing files, links or commands (confidence 0.7 and up) | none; checks the whole tree unless `--since` is set |
| Patch coverage | `repowise coverage check --report ... --fail-under P` | tests miss the changed lines | a coverage report |
| Policy file | `repowise check` | a `fail` rule in `.repowise/policies.yaml` fails | that file |
| Dead code | `repowise dead-code` | never on findings | the index, or a live parse |

Observed:

| Case | Exit |
|---|---|
| `health check`, clean change / function with CCN 69, nested 12 deep | 0 / 1 |
| `security check`, clean change / fake AWS key added / same key added, then deleted in a later commit | 0 / 1 / 1 |
| `risk --fail-above-percentile 95`, 1 or 7 earlier commits | 2 |
| Same, 8 earlier commits: largest change so far / one-line change | 1 / 0 |
| `health check`, `security check`, `risk` in a depth-1 clone without the base branch | 2 |
| `dead-code` with 35 findings | 0 |
| `repowise check` with no policy file | 0 ("nothing to evaluate") |

Two consequences:

- The job needs `fetch-depth: 0`, or the Action, which [fetches missing history itself][fetch].
- `repowise check` passes when its policy file is missing. Its [schema][policy] wraps `security`, `coverage`, `doc_drift` and `health`. It has no dead-code gate and states "No risk-score condition".

## The GitHub Action

[`action.yml`][action] is a composite action. It sets up Python, installs Repowise from PyPI, runs the chosen gates, and exits `1` if any failed, else `2` if any could not evaluate ([`run-gates.sh`][gates]).

```yaml
- uses: actions/checkout@v7
  with: { fetch-depth: 0 }
- uses: repowise-dev/repowise@v0.65.0
  with:
    version: "0.65.0"
    checks: health,security
```

- `checks` defaults to `doc-drift,security`; health, risk and coverage are opt-in.
- The action tag does not pin the package. `version` does, and empty means latest.
- Without `risk-fail-above-percentile`, the risk gate reports the rank and passes.
- `contents: read` is enough. The optional PR comment needs `pull-requests: write`.
- Repowise's own CI [uses this action][own] with `health,security` at `high`, not `risk`.

**Network.** The install needs PyPI (or a mirror), which matters if the job runs under a default-deny allowlist. The [release][rel] has a wheel on GitHub, but its dependencies still come from PyPI. The gates themselves ran with `REPOWISE_OFFLINE=1`. Telemetry is [on by default][tel]; `DO_NOT_TRACK=1` turns it off.

## What the scores mean

### Change risk

- `risk_percentile` is the change's mid-rank among up to 200 recent non-merge commits ([ranking][norm], [sampling][base]). The docs call it "size, not danger" ([change risk][risk]).
- The 0-10 `score` is a logistic model dominated by lines added. It never decides the gate.
- Test lines count a quarter. Docs, lockfiles, generated, vendored and data lines count zero. Observed: a 500-line Markdown file ranked at percentile 0.
- "At percentile P roughly (100 - P)% of changes fail by construction." The docs say a failure asks for a split or a second reviewer, not a code fix.
- By the ranking formula, with fewer than 10 sampled commits P=95 fails every change that outranks them all. One extra commit moves the rank by about 100/n points.

### Code health

- Files score 1-10, where 10 is best: 8.5 and up excellent, under 4.0 at risk ([code health][health]). The published accuracy is AUC 0.737, a tie with plain line count (0.742).
- **`health check` does not use that score.** It compares findings at base and head, so git history and coverage cannot change the verdict.
- High / critical thresholds in the [detector roster][roster]: cyclomatic complexity 15 / 25, nesting 5 / 7, function length 120 / 200 lines.
- No option of `repowise health` fails on the file or repo score. That would need custom parsing of its JSON.

### Dead code

- Confidence runs 0-1, with 0.7 and up as the high tier. The docs say to "treat every finding as a candidate" ([dead code][dead]).
- There is no allowlist file for findings, so a homemade gate would need its own way to accept false positives.

## Behaviour on a nearly empty repo

| Signal | Observed |
|---|---|
| Health check, security | Work from the second commit |
| Change risk | Exit 2 until 8 non-merge commits exist, then noisy |
| Health score | 10.0 for every file, marked "Short history (under 5 commits)" |
| Dead code, unconnected modules | Every export (60%) and file (40%) reported: noise |
| Dead code, Vite-style skeleton (`index.html` loading `src/main.ts`, one test) | Entry file, config and tested code not reported; one unused export found at 100% |

An exit `2` fails the job. Making risk a required check on day one would therefore block every PR until 8 commits exist, unless it runs report-only.

## Index on a fresh runner

- **Not needed for the gates.**
- **Build**: `repowise init --yes --no-prose` makes [no model calls][offline], even when a key is set. Observed: exit 0, about 5 s and 1.7 MB for 9 files; a following `update --index-only` took about 4.5 s.
- **Side effects**: by default `init` also writes editor config and a git hook. `REPOWISE_SKIP_EDITOR_SETUP=1` and `--no-hook` prevent that. With both set, `.repowise/` showed up as untracked, so a job that commits must ignore it.
- **Cache**: the [CI guide][ci] documents caching `.repowise` with `actions/cache`, keyed by commit, saved from the default branch and restored in PRs. It sets `REPOWISE_COMMIT_HEALTH_BACKGROUND: "0"` so nothing writes while the cache saves.
- **Trade-off**: at this size a rebuild costs seconds, while a cache adds a workflow and stale-index cases.

## Can a change loosen its own gate?

This matters when an agent both writes the change and must pass the gate.

| Edit inside the PR | Observed effect |
|---|---|
| `.riskignore` naming the big file | Risk gate flips from exit 1 to 0 |
| `action: fail` to `warn` in `.repowise/policies.yaml` | `repowise check` flips from exit 1 to 0 |
| `// repowise-security-ignore` on the secret's line | Security gate passes; the finding is counted as suppressed |
| Disabling detectors in `.repowise/health-rules.json` | No effect: still exit 1, with a warning. Rules are read from the base |

Code-owner review of these files, or a check that rejects edits to them, would cover the first two. The inline comment can sit in any file. Calling the gates directly avoids the policy file. As with any `pull_request` check, the workflow file itself can also be edited in the PR.

## Could change risk support auto-merge later?

**What speaks against using it alone**

- The docs report that on 47 pairs of a small dangerous change and a large boring one, the score picked the dangerous one 0 times ([limits][risk]).
- Observed: replacing a function body with `while(true){}` scored 1.5 at percentile 11.1 and passed.
- It is relative: the same diff can pass or fail depending on recent commits. A fixed limit on changed lines or files is a simpler alternative.

**What could sit beside it**

- `repowise risk --target F --changed-file F --format json` returns `directive.reach` (`localized`, `moderate`, `broad`), `may_break` and `tests_to_run`. This is closer to "impact radius". It needs an index, and the docs call the score behind it an uncalibrated heuristic. Observed: one edit in a two-module app already read `moderate`.
- `fix_history` says whether the touched files had bug fixes before. It is empty on a young repo and depends on commit subjects containing words like `fix`.
- The gate exit codes, and the Action's `verdict` output (`pass`, `warn`, `fail`).

Collecting the rank and reach in report-only mode from the start would give data for that decision without blocking anything.

## Open unknowns

- Run time and install time on a GitHub-hosted runner: not measured.
- Behaviour on a real three.js codebase, including how often `health check` flags render loops or shader setup: not measured.
- Whether the current docs in this repo pass `doc-drift --check`: not run, because experiments were kept out of this checkout.
- Whether a cached index from another branch or an older Repowise version updates cleanly: not tested.
- PR ranges are ranked against single commits. The docs say the percentile does not skew for ranges; this was not verified, and the merge strategy (squash or merge commits) decides what the sample contains.
- Repowise is AGPL-3.0. Whether that matters for running it as a CI tool was not researched.

[src]: https://github.com/repowise-dev/repowise/tree/7a7801b5a556fa8fabdbd9c6167fa81bdc060d07
[ci]: https://github.com/repowise-dev/repowise/blob/v0.65.0/docs/start/CI.md
[cipy]: https://github.com/repowise-dev/repowise/blob/v0.65.0/packages/cli/src/repowise/cli/ci.py
[fetch]: https://github.com/repowise-dev/repowise/blob/v0.65.0/ci/github/fetch-base.sh
[policy]: https://github.com/repowise-dev/repowise/blob/v0.65.0/docs/reference/CONFIG.md#repowisepoliciesyaml
[action]: https://github.com/repowise-dev/repowise/blob/v0.65.0/action.yml
[gates]: https://github.com/repowise-dev/repowise/blob/v0.65.0/ci/github/run-gates.sh
[own]: https://github.com/repowise-dev/repowise/blob/v0.65.0/.github/workflows/ci.yml#L1038-L1061
[rel]: https://github.com/repowise-dev/repowise/releases/tag/v0.65.0
[tel]: https://github.com/repowise-dev/repowise/blob/v0.65.0/docs/reference/TELEMETRY.md
[norm]: https://github.com/repowise-dev/repowise/blob/v0.65.0/packages/core/src/repowise/core/analysis/change_risk/normalize.py
[base]: https://github.com/repowise-dev/repowise/blob/v0.65.0/packages/core/src/repowise/core/analysis/change_risk/baseline.py#L136
[risk]: https://github.com/repowise-dev/repowise/blob/v0.65.0/docs/layers/CHANGE_RISK.md
[health]: https://github.com/repowise-dev/repowise/blob/v0.65.0/docs/layers/CODE_HEALTH.md
[roster]: https://github.com/repowise-dev/repowise/blob/v0.65.0/docs/architecture/code-health.md#the-full-roster
[dead]: https://github.com/repowise-dev/repowise/blob/v0.65.0/docs/layers/DEAD_CODE.md
[offline]: https://github.com/repowise-dev/repowise/blob/v0.65.0/docs/start/OFFLINE.md
