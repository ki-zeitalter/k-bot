# Running Gemini or Antigravity agents unattended in GitHub Actions

Research for [#4](https://github.com/ki-zeitalter/k-bot/issues/4). Checked on 2026-12-25. These products change monthly: re-check before building.

**How claims are marked.** Google's own sites were not reachable from the research environment. GitHub sources were read directly. Claims marked **[search]** come from search-engine summaries of the linked page, not from the page itself. Nothing was run: no CLI was executed and no key was used.

## Short answer

1. **Antigravity can run headless on a CI runner.** Its CLI is `agy`; `agy -p` with a Gemini API key works without a login since 1.1.13 (2026-08-14).
2. **Gemini CLI still exists, but is a legacy route for this use.** It is maintained for enterprise licences, still accepts paid API keys, and is not tuned for Gemini 4 and later. Personal logins stopped working on 2026-06-18.
3. **An API key is the clear route for unattended use.** Google's docs and staff both point there.
4. **A personal subscription is a grey area, and awkward to set up.** Since the terms update of 2026-12-01, headless use of the unmodified `agy` is allowed on consumer plans. But staff still ask for an API key when scheduled or webhook-triggered runs start with nobody prompting, and there is no supported way to hand a subscription login to a fresh runner.
5. **All candidates read `.agents/skills`.** Pi skips it in unattended runs unless told to trust the project.
6. **Sandcastle has no Antigravity or Gemini CLI provider.** Its OpenCode and Pi providers can drive Gemini models with an API key, or a custom provider can wrap `agy`.

## Options side by side

| Route                    | Headless | Login for unattended use                    | Reads `.agents/skills`      | Sandcastle             |
| ------------------------ | -------- | ------------------------------------------- | --------------------------- | ---------------------- |
| Antigravity CLI (`agy`)  | Yes      | Gemini API key, or Google Cloud credentials | Yes                         | Custom provider needed |
| Antigravity SDK (Python) | Yes      | Gemini API key or Google Cloud              | Skill paths are set in code | Not a CLI              |
| Gemini CLI               | Yes      | Gemini API key or Google Cloud              | Yes                         | Custom provider needed |
| OpenCode                 | Yes      | Gemini API key                              | Yes                         | Built in               |
| Pi                       | Yes      | Gemini API key                              | Only with project trust     | Built in               |

## Antigravity CLI

### Headless behaviour

- API key support arrived in 1.1.13: set `"modelProvider": "gemini"` in `settings.json` and export `GEMINI_API_KEY` ([changelog](https://github.com/google-antigravity/antigravity-cli/blob/d7c413c43d8e5c2f995c7e4181aa473fb46fc652/CHANGELOG.md#L1827), released 2026-08-14). Staff confirm this for Docker and CI, with the file at `~/.gemini/antigravity-cli/settings.json` ([#632](https://github.com/google-antigravity/antigravity-cli/issues/632#issuecomment-5530100608), 2026-09-03).
- The key is ignored without that setting. `.env` files and `GOOGLE_API_KEY` are not read, and a bad key only fails at the first model call ([install docs](https://antigravity.google/docs/install/) **[search]**).
- Older posts saying that API keys do not work were right until August ([#78](https://github.com/google-antigravity/antigravity-cli/issues/78), closed as completed 2026-09-21).
- Google Cloud Application Default Credentials are a second route, switched on with `AGY_ADC_AUTH` ([changelog](https://github.com/google-antigravity/antigravity-cli/blob/d7c413c43d8e5c2f995c7e4181aa473fb46fc652/CHANGELOG.md#L401)).
- Output can be `text`, `json` or `stream-json` ([CLI reference](https://antigravity.google/docs/cli/reference/) **[search]**).
- Exit code 3 marks a model or agent failure ([1.2.6](https://github.com/google-antigravity/antigravity-cli/blob/d7c413c43d8e5c2f995c7e4181aa473fb46fc652/CHANGELOG.md#L1536)) or a run cut short by `--print-timeout` ([1.5.0](https://github.com/google-antigravity/antigravity-cli/blob/d7c413c43d8e5c2f995c7e4181aa473fb46fc652/CHANGELOG.md#L1114)). By default there is no timeout ([1.2.6](https://github.com/google-antigravity/antigravity-cli/blob/d7c413c43d8e5c2f995c7e4181aa473fb46fc652/CHANGELOG.md#L1535)).

### Pitfalls for a CI run

- **Success does not mean the work was done.** A tool blocked by permissions is refused with a note on stderr ([1.1.3](https://github.com/google-antigravity/antigravity-cli/blob/d7c413c43d8e5c2f995c7e4181aa473fb46fc652/CHANGELOG.md#L2010)), and since 1.1.20 such refusals no longer produce a failing exit code ([changelog](https://github.com/google-antigravity/antigravity-cli/blob/d7c413c43d8e5c2f995c7e4181aa473fb46fc652/CHANGELOG.md#L1736)). An open report from 1.2.6 says a turn can end as `SUCCESS` while a command is still running ([#1044](https://github.com/google-antigravity/antigravity-cli/issues/1044)); later releases changed this area, and it was not retested.
- **`--dangerously-skip-permissions` also approves leaving the sandbox.** Staff call this intended, and recommend `"toolPermission": "proceed-in-sandbox"` with `--sandbox` instead ([#36](https://github.com/google-antigravity/antigravity-cli/issues/36#issuecomment-5519219323), 2026-09-03).
- **Fast-moving and closed source.** Version 1.6.4 came out on 2026-12-24, and there are no plans to open the source ([#4](https://github.com/google-antigravity/antigravity-cli/issues/4#issuecomment-7929026648), 2026-12-21). Versioned Linux builds are on [GitHub Releases](https://github.com/google-antigravity/antigravity-cli/releases/tag/1.6.4), so a version can be pinned without the install script.
- **No official GitHub Action for Antigravity was found** in the [google-github-actions](https://github.com/google-github-actions) organisation.

### SDK

The Python SDK takes `GEMINI_API_KEY` or Google Cloud credentials, and blocks shell commands by default until a policy allows them ([README](https://github.com/google-antigravity/antigravity-sdk-python/blob/97c5c53d0741c601ea8c2401497cad3b5ee8dc98/README.md)). Skill folders are passed as `skills_paths` ([example](https://github.com/google-antigravity/antigravity-sdk-python/blob/97c5c53d0741c601ea8c2401497cad3b5ee8dc98/examples/getting_started/agent_skills.py)).

## Gemini CLI

- **Status.** The README describes it as for enterprise Code Assist licences, "plus legacy paid API / Vertex keys", and "not tuned" for Gemini 4 and later ([README](https://github.com/google-gemini/gemini-cli/blob/65067659da4db7a7f354379b7aa118b3cf2b749a/README.md), notice revised 2026-10-28). It still gets releases: 0.74.1 on [2026-12-17](https://github.com/google-gemini/gemini-cli/releases/tag/v0.74.1).
- **Personal accounts.** Free, AI Pro and AI Ultra logins were cut off on 2026-06-18; API keys were "completely unaffected" ([announcement](https://github.com/google-gemini/gemini-cli/discussions/28017)). Its [authentication page](https://github.com/google-gemini/gemini-cli/blob/65067659da4db7a7f354379b7aa118b3cf2b749a/docs/get-started/authentication.mdx) still recommends the personal login, so that page is out of date.
- **Headless mode** is documented, with JSON output and exit codes ([docs](https://github.com/google-gemini/gemini-cli/blob/65067659da4db7a7f354379b7aa118b3cf2b749a/docs/cli/headless.md)).
- **`run-gemini-cli`** is the official action. It takes a Gemini API key, a Vertex AI key or Workload Identity Federation, and has no input for a personal login ([action.yml](https://github.com/google-github-actions/run-gemini-cli/blob/9cf9fde495d46c76c738de06b5dcbc322260e65b/action.yml)). It runs with `--yolo`. The last release is v0.1.22 from [2026-04-24](https://github.com/google-github-actions/run-gemini-cli/releases/tag/v0.1.22), although the main branch still changes.
- **Untrusted input.** Its [trust guidance](https://github.com/google-github-actions/run-gemini-cli/blob/9cf9fde495d46c76c738de06b5dcbc322260e65b/docs/trust-guidance.md) counts issues from non-collaborators as untrusted, and asks for a minimal tool list and maintainer-started runs. This applies whichever agent is used, because strangers may file tickets here.

## Authentication and terms

### API key

- API key use falls under the Gemini API terms, not the Antigravity consumer terms ([#1493](https://github.com/google-antigravity/antigravity-cli/issues/1493#issuecomment-6814901159), 2026-11-12).
- Google names CI pipelines as a use case for the key ([install docs](https://antigravity.google/docs/install/) **[search]**).
- Free and paid keys differ on data. On the unpaid tier, prompts and outputs may be used to improve products and may be read by people ([Gemini API terms](https://ai.google.dev/gemini-api/terms) **[search]**). Different treatment is reported for the EEA, Switzerland and the UK; its scope was not confirmed.
- A key does not draw on a subscription's quota; it is billed separately ([Gemini CLI pricing](https://github.com/google-gemini/gemini-cli/blob/65067659da4db7a7f354379b7aa118b3cf2b749a/docs/resources/quota-and-pricing.md)). Google's billing page describes monthly spend caps ([billing](https://ai.google.dev/gemini-api/docs/billing) **[search]**).

### Personal subscription login

The rules changed recently, so the date of a source matters.

| Date       | What Google staff said                                                                                                                                                                                                                                                                        |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-12 | Own scripts and CI with `agy -p` on one account are fine. Being driven by another agent, loop or task queue is not ([#1493](https://github.com/google-antigravity/antigravity-cli/issues/1493#issuecomment-6814901159)).                                                                      |
| 2026-12-01 | Terms and FAQ updated. Calling the unmodified harness from another harness, and headless mode, are permitted on consumer plans; this supersedes #1493 on that point ([#2065](https://github.com/google-antigravity/antigravity-cli/issues/2065#issuecomment-7354368702), written 2026-12-02). |
| 2026-12-10 | "For scheduled or webhook-triggered runs started from your own client with nobody prompting, please use a Gemini API key" ([#2301](https://github.com/google-antigravity/antigravity-cli/issues/2301#issuecomment-7595952362)).                                                               |

- **Still prohibited:** using Antigravity login tokens outside the official runtime, modifying the runtime, using it as a raw model proxy, and sharing one entitlement between users ([#2065](https://github.com/google-antigravity/antigravity-cli/issues/2065#issuecomment-7354368702)). A breach can suspend Antigravity access; an account gets a single appeal ([#2474](https://github.com/google-antigravity/antigravity-cli/issues/2474#issuecomment-7619134926), 2026-12-11).
- **Reading for this project (an inference, not Google's wording):** a run started by a label is event-triggered with nobody prompting. That is closest to the case where staff ask for an API key, though the updated terms do not clearly forbid it.
- **Practical blocker:** the request for a headless subscription login is still open, without a staff reply ([#1194](https://github.com/google-antigravity/antigravity-cli/issues/1194), opened 2026-10-10). Copying a cached login into a CI secret is a workaround; no source was found that approves it.

### AI Ultra sign-in for other agents (pilot)

- Google lets personal AI Ultra subscribers sign in from seven named agents, including OpenCode and Pi, until 2027-01-09. AI Pro is excluded ([Google blog](https://blog.google/innovation-and-ai/technology/developers-tools/google-ai-ultra-eligible-coding-agents/) **[search]**).
- It suits CI poorly. Sign-in needs a browser, and Pi's docs say it ends after 7 days. Requests fall under the _unpaid_ terms, so prompts may be logged and reviewed ([Pi docs](https://github.com/earendil-works/pi/blob/f925ebc1f8d8ed718a105937e4647ceff3642ac2/packages/coding-agent/docs/subscriptions.md#google-ai-ultra-plan), [OpenCode docs](https://github.com/anomalyco/opencode/blob/990ce89a6a615c017e76714a9612e4e5ae9bcf53/services/site/src/docs/content/providers.mdx#google)).

## Agent Skills in `.agents/skills`

- **Antigravity CLI:** reads `.agents/skills/` in the workspace ([skills docs](https://antigravity.google/docs/skills/) **[search]**; the [changelog](https://github.com/google-antigravity/antigravity-cli/blob/d7c413c43d8e5c2f995c7e4181aa473fb46fc652/CHANGELOG.md#L1477) also refers to the folder). `~/.agents/skills` was added in [1.5.16](https://github.com/google-antigravity/antigravity-cli/blob/d7c413c43d8e5c2f995c7e4181aa473fb46fc652/CHANGELOG.md#L794), 2026-11-24.
- **Gemini CLI:** reads it, and prefers it over `.gemini/skills` ([docs](https://github.com/google-gemini/gemini-cli/blob/65067659da4db7a7f354379b7aa118b3cf2b749a/docs/cli/skills.md)).
- **OpenCode:** reads both `.agents/skills` and `.claude/skills` ([docs](https://github.com/anomalyco/opencode/blob/990ce89a6a615c017e76714a9612e4e5ae9bcf53/services/site/src/docs/content/skills.mdx)).
- **Pi:** reads it ([docs](https://github.com/earendil-works/pi/blob/f925ebc1f8d8ed718a105937e4647ceff3642ac2/packages/coding-agent/docs/skills.md)), but print and JSON modes skip project skills by default unless `--approve` or a trust setting is given ([security docs](https://github.com/earendil-works/pi/blob/f925ebc1f8d8ed718a105937e4647ceff3642ac2/packages/coding-agent/docs/security.md)). Sandcastle runs `pi -p --mode json` without `--approve` ([source](https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/src/AgentProvider.ts#L1090)), so it would have to be added through `extraArgs`.

Finding a skill does not prove that it works. Skills written around Claude Code features, such as sub-agents, need a trial with each agent.

## Driving Gemini through Sandcastle

- **Built-in providers:** Claude Code, Codex, Copilot, Cursor, OpenCode, Pi and Mistral Vibe ([list](https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/docs/guide/agent-providers.md)). No community providers are listed.
- **A Gemini CLI provider was declined**, with the public `AgentProvider` interface suggested instead ([PR #579](https://github.com/mattpocock/sandcastle/pull/579#issuecomment-4740160409), 2026-06-18).
- **OpenCode and Pi fit without an adapter.** Both providers take a model name and an `env` option ([API](https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/docs/guide/agent-provider-api.md)). Every variable with a value in `.sandcastle/.env` reaches the sandbox ([docs](https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/docs/guide/pieces-of-a-run.md#agent-logins-and-env)). Sandcastle's guides do not show Gemini, so this combination is inferred.
  - Pi reads `GEMINI_API_KEY` ([docs](https://github.com/earendil-works/pi/blob/f925ebc1f8d8ed718a105937e4647ceff3642ac2/packages/coding-agent/docs/providers.md)).
  - OpenCode's Google provider reads `GOOGLE_GENERATIVE_AI_API_KEY`, then `GEMINI_API_KEY` ([source](https://github.com/anomalyco/opencode/blob/990ce89a6a615c017e76714a9612e4e5ae9bcf53/packages/ai/src/providers/google.ts#L33)). Whether every released version does so was not checked.
- **`agy` needs a custom provider.** It appears to offer most of what Sandcastle asks of an agent: a print mode, JSON streaming, a permission bypass, model choice and resume ([requirements](https://github.com/mattpocock/sandcastle/blob/0ac728e7997c806a8c86527ef07e03cb970345c1/docs/agents/adding-an-agent-provider.md)). Two things need extra work: the settings file must be written first, and `agy` does not read stdin when the prompt is passed by flag ([1.1.1](https://github.com/google-antigravity/antigravity-cli/blob/d7c413c43d8e5c2f995c7e4181aa473fb46fc652/CHANGELOG.md#L2036)), while Sandcastle's built-in providers send prompts on stdin.

## Trade-offs

- **`agy` with an API key:** Google's current agent, tuned for current Gemini models. Costs a custom adapter, and is closed source with near-daily releases.
- **OpenCode or Pi with an API key:** least glue code, open source, and also able to run other vendors' models. They are not Google's own agent, so Gemini may behave differently in them.
- **Gemini CLI with an API key:** has a ready-made action and stable docs, but Google steers new use elsewhere.
- **Subscription login:** no per-token bill, but a grey area for event-triggered runs, no supported CI login, and a risk of suspension.

All API key routes use the same credential, so choosing one does not lock out the others. The network allowlist needs `generativelanguage.googleapis.com`, the host used by [Pi](https://github.com/earendil-works/pi/blob/f925ebc1f8d8ed718a105937e4647ceff3642ac2/packages/ai/src/providers/google.ts) and [OpenCode](https://github.com/anomalyco/opencode/blob/990ce89a6a615c017e76714a9612e4e5ae9bcf53/packages/ai/src/protocols/gemini.ts#L34).

## Open unknowns

1. The exact wording of the current Antigravity terms, section 6, and FAQ. A person should read [the terms](https://antigravity.google/terms) and [the FAQ](https://antigravity.google/docs/faq). Search results also showed older, stricter text on some language versions.
2. Whether a label-triggered run by the account owner counts as "nobody prompting". Only Google can settle this.
3. Which hosts `agy` contacts in API key mode besides the Gemini API. Update and telemetry hosts are now known; see [gemini-adapter.md](gemini-adapter.md#2-hosts-updates-telemetry-and-web-tools).
4. Whether `agy`, OpenCode and Pi complete this repo's skills unattended. This needs a trial run.
5. Whether the AI Ultra pilot continues after 2027-01-09, and in what form.
6. Which Gemini model to pin. Search results say that Gemini 4 Argon has been deprecated and redirected to Gemini 4 Carbon since 2026-12-15 ([release notes](https://ai.google.dev/gemini-api/docs/changelog) **[search]**), so model names need checking at build time.
