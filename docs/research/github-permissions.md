# GitHub identities, roles, rulesets and event chains

Research for [#5](https://github.com/ki-zeitalter/k-bot/issues/5), done 2026-12-25. Scope: a **public repo owned by a personal account** on github.com.

Sources are GitHub's docs source ([github/docs](https://github.com/github/docs/tree/4810584fb4e8cbac9a162cda0bdcad0b35de0dea), pinned to a commit) and GitHub's [OpenAPI description](https://github.com/github/rest-api-description). Nothing was tested on a live repo. Statements marked **Inference** follow from the sources but are not stated there.

## Short answer

- **Event chains:** a PR opened or updated with `GITHUB_TOKEN` does now create `pull_request` runs, but they wait until someone with write access approves them. Labels, comments and pushes made with it start nothing. A GitHub App token or a personal access token (PAT) starts runs without that approval.
- **Identity:** a GitHub App acts as itself, so the owner can approve its PRs. A fine-grained PAT acts as its human creator, who then cannot approve those PRs.
- **Roles:** there are only two, owner and collaborator. Every collaborator can write and apply labels; triage-only access does not exist here. A label alone therefore proves "owner or any collaborator", and possibly less if an issue form sets it.
- **Who may trigger:** check the actor in the workflow, and optionally add an Actions policy with an actor allowlist, which GitHub enforces outside the workflow file.
- **Rulesets:** required PRs, required checks, required approvals, code owner review and bypass actors are available. Team-based reviewer rules and the merge queue are not.
- **Auto-merge:** available. A rule requiring human approval also blocks auto-merge until that approval, so enabling it later means changing rules, not architecture.
- **Untrusted input:** `issues` and `issue_comment` runs are privileged even when a stranger wrote the text. `pull_request_target` is blocked by default in public repos.

## 1. The three identities

| | `GITHUB_TOKEN` | GitHub App installation token | Fine-grained PAT |
| --- | --- | --- | --- |
| Acts as | The Actions app; its bot account is [`github-actions[bot]`][bot] | [The app][app-install] | [The user who created it][pat] |
| Reach | [This repo only][token] | [Repos where it is installed][app-workflow] | [One owner's resources, optionally selected repos][pat] |
| Permissions | [`permissions` key, per workflow or job][token-perms] | [Chosen at registration][app-perms] | [Chosen at creation, never more than the user has][pat] |
| Lifetime | [Ends with the job; at most 6 hours on hosted runners][token] | [1 hour][app-install] | [Chosen; may be unlimited][pat] |
| Stored secret | None | [App private key][app-workflow] | The token itself |
| Its PRs start `pull_request` runs | [Yes, but approval-required][no-trigger] | [Yes, no such approval][trigger] | [Yes, no such approval][trigger] |
| Its labels, comments and pushes start runs | [No][no-trigger] | [Yes][trigger] | [Yes][trigger] |

Further facts:

- In a new personal repo, `GITHUB_TOKEN` defaults to read access for `contents` and `packages`, and [may not create or approve PRs until a setting allows it][actions-settings]. That single setting covers both creating and approving.
- Editing files in `.github/workflows` needs the separate ["Workflows" permission][app-perms]. It is absent from the [list available to `GITHUB_TOKEN`][token-perms]. **Inference:** `GITHUB_TOKEN` cannot push workflow changes, and an App can be denied that ability too.
- An App can be [registered under a personal account][app-register] and kept [private to it][app-private].
- Keyless App login from Actions (workload federation, public preview) [requires an organization-owned app][app-oidc]. A personal App must store a private key.
- Fine-grained PATs [cannot call the Checks API, and cannot be used for repos where the user is only a collaborator][pat].

**Trade-offs.** `GITHUB_TOKEN` needs no stored credential and cannot loop, but each PR update waits for a click. An App restores automatic chains and gives a distinct author, at the cost of a long-lived key and of loop protection. A PAT is the least setup but blurs agent and human.

## 2. Event chains

- With `GITHUB_TOKEN`, only [`workflow_dispatch` and `repository_dispatch` always create runs][no-trigger]. `pull_request` events of type `opened`, `synchronize` and `reopened` create approval-required runs; other `pull_request` types, such as `labeled`, create none.
- The approval behaviour is [marked live for github.com][flag] and was [first documented in April 2026][flag-history]. Older advice that such PRs trigger nothing is out of date.
- Runs left unapproved for [more than 30 days expire and are marked failed][approve].
- `workflow_run` can chain workflows, [up to three levels][events-workflow-run].
- **Not every green check counts.** Workflow-job checks satisfy a required check only when the run came from [`push`, `pull_request`, `pull_request_review`, `pull_request_target`, `deployment` or `deployment_status`][checks]. A review started by `workflow_dispatch`, `workflow_run` or `issues` does not count by itself. It can report a [commit status, or a check created with an App token][checks].

| Chain | `GITHUB_TOKEN` | App token |
| --- | --- | --- |
| Label starts explore or implement | Works: a human applied the label | Same |
| Agent opens PR, checks and review start | After human approval, or through an explicit dispatch | Automatic |
| Rework pushes, checks start again | Approval again for the new event | Automatic; needs its own retry limit |
| Agent applies a trigger label | Starts nothing | Starts a run unless the actor is checked |

**Inference:** the last row means an App with `issues: write` or `pull-requests: write` could trigger label-driven runs itself. Both permissions [allow adding labels][perm-data].

## 3. Collaborators and labels

- A personal repo has [two permission levels, owner and collaborator][personal-perms]. Collaborators can push, manage labels, merge PRs, enable auto-merge, submit reviews that count and act as code owners.
- Read, triage, maintain and admin roles cannot be assigned: the API's `permission` field is [valid only on organization-owned repos][openapi]. GitHub suggests [transferring to an organization][personal-perms] for finer control.
- The general rule is that [triage access is needed to apply labels][labels]. Here that means owner and collaborators.
- [Labels sent by users without push access when creating an issue through the API are dropped][openapi].
- **Exception:** an issue template or form can [add labels automatically][forms] to issues created with it, by anyone. Trigger labels must not appear there.
- Any user with write access effectively has [read access to all repository secrets][secure-use]. Adding a collaborator is thus a trust decision about credentials too.

## 4. Restricting who triggers a workflow

| Mechanism | What it does | Limits |
| --- | --- | --- |
| Job condition on `github.actor` and [`github.repository_owner`][contexts] | Skips the job for others | Lives in the workflow file. A skipped job [reports "Success"][skipped], so it must not be a required check |
| [Actions policy, actor rule][policies] | Allowlist of users, roles and apps, enforced by GitHub; other runs fail | Must also list any bot whose events should start runs. Can target [specific workflow files][policy-how] |
| [Actions policy, event rule][policies] | Allowlist of events | Same scoping |
| [Environment with required reviewers][environments] | Job waits, and gets no environment secrets, until approved | One click per job. Admin bypass is on by default but can be disabled |
| [Environment limited to selected branches][environments] | Only matching refs get the environment's secrets | Issue-triggered runs use the default branch; `pull_request` runs use `refs/pull/N/merge` and need their own rule |

- Actions policies are available [at repository level][policies] and [became generally available in September 2026][policy-history]. The policy pages name no plan or ownership limit.
- [Re-runs keep the privileges of `github.actor`][contexts], the original actor. `github.triggering_actor` names whoever pressed re-run. Checking both covers re-runs.
- An actor allowlist covering all workflows would also stop CI on strangers' PRs (**inference**); scoping it to agent workflows avoids that.
- `workflow_dispatch` can be used by [anyone with write access][dispatch].
- Separately, issue creation can be limited to [collaborators only][issues-setting], or interactions [limited temporarily][interaction].

## 5. Rulesets and code owners

Rulesets are [available in public repos on GitHub Free][gate-rules], as are [code owners][gate-owners] and [auto-merge][gate-merge].

| Feature | Personal public repo |
| --- | --- |
| Require a PR; block force pushes and deletions | [Yes][rules] |
| Required checks, optionally from one expected app | [Yes][rules] |
| 0 to 10 required approvals; dismiss stale approvals; last-push approval | [Yes][rules] |
| Code owner review | [Yes][rules]; owners must be [users or teams with write access][codeowners], so here the owner or a collaborator |
| Required reviewers by team and path | [No: not available on user-owned repos][rules] |
| Merge queue | [No: public repos must be organization-owned][merge-queue] |
| Push rulesets (such as blocking file paths) | [No: private and internal repos only][gate-rules] |

**Bypass actors.** Rulesets can list [repository admins, the write role, GitHub Apps and Dependabot][bypass]; the API also has [`User` and `DeployKey` types][openapi]. Its only stated limit for personal repos is that `OrganizationAdmin` does not apply. Teams do not exist here. An actor can be restricted to [bypass through pull requests only][bypass-pr].

Classic branch protection is weaker here: its [bypass lists need an organization][protection], and by default its rules do not apply to admins.

**Consequences:**

- [PR authors cannot approve their own PRs][self-approve]. With a PAT, the owner is the author, so a sole code owner cannot satisfy a required review without bypassing. With an App or `GITHUB_TOKEN`, the owner can approve.
- The same applies to PRs the owner writes personally: with no second reviewer, a required approval needs a bypass entry for the owner.
- With checks required but no approval, any identity with `contents: write` can merge once checks pass: that is the [permission for the merge endpoint][perm-data] (**inference**). "A human merges" is then a convention, not enforced.
- Anyone with write access can [set any commit status][rules]. Pinning a required check to an expected app narrows this. **Inference:** it does not separate two workflows, because both report as the Actions app.
- [CODEOWNERS is read from the PR's base branch][codeowners], so a PR cannot change its own reviewers. GitHub recommends [code owners for `.github/workflows`][secure-use].

## 6. Would this allow auto-merge later?

Yes. Auto-merge [waits for all required reviews and checks][auto-merge]. It must be enabled in the repo, and needs a requirement that is not yet met. GitHub documents a workflow that enables it with [`GITHUB_TOKEN` and `contents: write` plus `pull-requests: write`][dependabot].

A required human approval still applies to every PR. Options for exempting low-impact ones:

| Option | Trade-off |
| --- | --- |
| Drop the general approval; require code owner review and leave low-impact paths unowned | Path-based and enforced by GitHub, but "impact" is reduced to file paths |
| Drop the approval; make a required check decide the impact | Flexible, but the check becomes the security boundary |
| Let a bot give the approval | Keeps the rule; whether a bot's review counts was not confirmed |
| Add the App as PR-only bypass actor | Simple, but it can bypass checks too |

If `GITHUB_TOKEN` performs the merge, the resulting push [starts no `push` workflows][no-trigger] (**inference** for auto-merge). That matters for later deployment.

## 7. Security rules for issue and PR events

| Event | Workflow version | Secrets and token | Main risk |
| --- | --- | --- | --- |
| `issues`, `issue_comment` | [Default branch][events] | Available | Stranger's text reaches a privileged run |
| `pull_request` from a fork | [PR merge commit][prt] | [Read-only token, no other secrets][prt] | Compute abuse; [approval rules apply][fork-approval] |
| `pull_request` from a branch in this repo | PR merge commit | Available (**inference**: the limits are described for forks) | Agent-written code or workflow changes run with secrets |
| `pull_request_target` | [Default branch][prt] | Available | Running PR code; [blocked by default in public repos][prt] |
| `workflow_run` | [Default branch][events-workflow-run] | [Available even if the first run had none][events-workflow-run] | Artifacts from forks are untrusted |

Rules from GitHub's guidance:

1. Treat titles, bodies, labels, branch names and commit messages as [untrusted][injection]. Pass them through [environment variables][secure-use], never as `${{ }}` inside `run`.
2. Never [check out and execute untrusted PR code][prt] in a privileged run. This applies to `issue_comment` and `workflow_run` as well.
3. Give the token [least privilege, per job][secure-use].
4. Pin actions with a [workflow lockfile, or else to full commit SHAs][secure-use].
5. Treat caches as untrusted. Issue, comment, `pull_request_target` and `workflow_run` runs have [read-only access to default-branch caches by default][cache].
6. Do not use [self-hosted runners in public repos][secure-use].
7. Log masking is [not guaranteed][secure-use] for transformed secrets.

Two further points for agent runs:

- **Prompt injection:** environment variables stop shell injection, not instructions aimed at an agent. GitHub's own automations [ignore events from users without write access by default][copilot-injection].
- **Edits after labelling:** [issue authors can edit their issues][edit-issue], also after the owner labels them. **Inference:** a run that fetches the issue later may read text the owner never saw. Comments by strangers are a second such route. Using the event payload's text, or comparing edit times, narrows this.

## Open unknowns

Not settled by the documentation; each needs a test in a throwaway repo unless noted.

1. Whether an App can approve the waiting runs of a `GITHUB_TOKEN` PR. The [approve endpoint][openapi] is documented only for fork PRs.
2. Whether approvals by `GITHUB_TOKEN` or an App count towards required approvals in a personal repo.
3. Whether code owner review is enforced when the approval count is 0.
4. Whether `User` and `Integration` bypass actors behave as documented in a personal repo. The docs contain no counterexample.
5. Whether labels added by an issue form fire `labeled` with the stranger as actor. An actor check would cover it if so.
6. How actor rules treat `GITHUB_TOKEN` events. The docs exempt GitHub's [built-in processes][policy-how], without defining this case.
7. Whether a policy's "Evaluate" mode works here: the [how-to][policy-how] offers it, while the [API description][openapi] limits it to GitHub Enterprise.

`docs.github.com` was unreachable during this research, so rendered pages were not compared with their source.

[bot]: https://api.github.com/users/github-actions%5Bbot%5D
[openapi]: https://github.com/github/rest-api-description/blob/main/descriptions/api.github.com/api.github.com.json
[flag-history]: https://github.com/github/docs/commits/main/data/features/actions-github-token-pull-request-approval.yml
[policy-history]: https://github.com/github/docs/commits/main/data/features/workflow-execution-protections.yml
[app-install]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation.md
[app-workflow]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/apps/creating-github-apps/authenticating-with-a-github-app/making-authenticated-api-requests-with-a-github-app-in-a-github-actions-workflow.md
[app-perms]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/apps/creating-github-apps/registering-a-github-app/choosing-permissions-for-a-github-app.md
[app-register]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/apps/creating-github-apps/registering-a-github-app/registering-a-github-app.md
[app-private]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/apps/creating-github-apps/registering-a-github-app/making-a-github-app-public-or-private.md
[app-oidc]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/data/reusables/apps/workload-federation-app-ownership.md
[pat]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens.md
[token]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/actions/concepts/security/github_token.md
[token-perms]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/data/reusables/actions/github-token-available-permissions.md
[no-trigger]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/data/reusables/actions/actions-do-not-trigger-workflows.md
[trigger]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow.md
[actions-settings]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/managing-github-actions-settings-for-a-repository.md
[flag]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/data/features/actions-github-token-pull-request-approval.yml
[approve]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/actions/how-tos/manage-workflow-runs/approve-runs-from-forks.md
[events]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/actions/reference/workflows-and-actions/events-that-trigger-workflows.md
[events-workflow-run]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/actions/reference/workflows-and-actions/events-that-trigger-workflows.md#workflow_run
[checks]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks.md
[perm-data]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/src/github-apps/data/fpt-2022-11-28/server-to-server-permissions.json
[personal-perms]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/repositories/managing-your-repositorys-settings-and-features/repository-access-and-collaboration/permission-levels-for-a-personal-account-repository.md
[labels]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/issues/using-labels-and-milestones-to-track-work/managing-labels.md
[forms]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/communities/using-templates-to-encourage-useful-issues-and-pull-requests/syntax-for-issue-forms.md
[secure-use]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/actions/reference/security/secure-use.md
[contexts]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/actions/reference/workflows-and-actions/contexts.md
[skipped]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/data/reusables/actions/workflows/skipped-job-status-checks-passing.md
[policies]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/actions/concepts/about-actions-policies.md
[policy-how]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/actions/how-tos/administer/control-workflow-execution.md
[environments]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/actions/reference/workflows-and-actions/deployments-and-environments.md
[dispatch]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/actions/how-tos/manage-workflow-runs/manually-run-a-workflow.md
[issues-setting]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/repositories/managing-your-repositorys-settings-and-features/enabling-features-for-your-repository/disabling-issues.md
[interaction]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/communities/moderating-comments-and-conversations/limiting-interactions-in-your-repository.md
[gate-rules]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/data/reusables/gated-features/repo-rules.md
[gate-owners]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/data/reusables/gated-features/code-owners.md
[gate-merge]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/data/reusables/gated-features/auto-merge.md
[rules]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets.md
[codeowners]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners.md
[merge-queue]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/managing-a-branch-protection-rule.md
[bypass]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/data/reusables/repositories/rulesets-bypass-step.md
[bypass-pr]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/data/reusables/repositories/rulesets-branch-tag-bypass-optional-step.md
[protection]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches.md
[self-approve]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/data/reusables/repositories/request-changes-tips.md
[auto-merge]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/pull-requests/how-tos/merge-and-close-pull-requests/automatically-merging-a-pull-request.md
[dependabot]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/code-security/tutorials/secure-your-dependencies/automate-dependabot-with-actions.md
[prt]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/actions/reference/security/securely-using-pull_request_target.md
[fork-approval]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/data/reusables/actions/workflow-run-approve-public-fork.md
[injection]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/actions/concepts/security/script-injections.md
[cache]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/actions/reference/workflows-and-actions/dependency-caching.md
[copilot-injection]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/copilot/concepts/agent-capabilities/agent-powered-workflows-and-operations/about-automations.md
[edit-issue]: https://github.com/github/docs/blob/4810584fb4e8cbac9a162cda0bdcad0b35de0dea/content/issues/tracking-your-work-with-issues/using-issues/editing-an-issue.md
