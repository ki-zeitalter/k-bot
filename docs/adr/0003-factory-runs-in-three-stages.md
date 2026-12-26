# 0003. Factory Runs Have Three Stages, and the Agent Runs Unrestricted in a Sandbox without GitHub Credentials

Software factory runs start without a human present and read text that strangers can write. Each run therefore has three stages on a GitHub-hosted runner: **prepare** fetches the code and the ticket or PR text, **agent** works in a firewalled container, and **publish** pushes the branch and writes to GitHub. The agent stage holds the model key but no GitHub credentials, and inside it the agent runs without permission checks. This is a deliberate exception to ADR 0001, which keeps bypass mode disabled for developers: with nobody there to answer prompts, the container, its egress firewall and the missing credentials are the boundary, and they work the same for every vendor's agent.

## Considered Options

- **Sandcastle**: one interface over several agents, but no network allowlist and no Antigravity provider, and still pre-1.0 with a different sandbox model coming.
- **A list of allowed commands instead of bypass**: differs per agent, matches command text and can be sidestepped, and an agent that may run npm scripts can run anything anyway.
- **Giving the agent a GitHub token**: skills could keep calling `gh`, but a manipulated run could steal the token or write to GitHub directly.
- **A proxy that filters by host name**: closes gaps of the IP-based firewall, but is one more component; not worth it while the model key is the only credential in reach. [ADR 0006](0006-relay-between-gemini-and-google.md) decides otherwise for Gemini: a relay of our own, which does more than filter.

## Consequences

- Dependencies are installed inside the container, before the agent starts and without the model key, because install scripts on a PR branch may be written by an agent.
- Publish imports the agent's commits into a fresh clone and executes nothing the agent wrote, including git hooks and git configuration.
- The image, firewall, allowlist and run scripts always come from `main`, so a PR cannot loosen the sandbox it runs in.
- Skills get tickets and PRs as files and write their results to files; they cannot call `gh`.
- A manipulated agent can still read the model key, except with Gemini, whose key only the relay of [ADR 0006](0006-relay-between-gemini-and-google.md) has. DNS tunnelling and hosts sharing an address with an allowed one remain possible ways out, so the key's workspace has a spend limit.
