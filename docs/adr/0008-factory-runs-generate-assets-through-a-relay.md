# 0008. Factory Runs Generate Assets Through a Relay of Their Own

An agent in a factory run can generate assets on fal.ai while it works, but only if the approved ticket has a line such as `Assets: supply-crate, door-sound`. Its requests go through an **asset relay** in a container of its own, separate from the relay for Gemini ([ADR 0006](0006-relay-between-gemini-and-google.md)). The relay alone holds the factory's own fal.ai key and enforces the asset limit of the run. The agent uses the same script as in an interactive session, without a key.

Generating costs money for each request, and an agent that reads text and runs code could be manipulated. In an interactive session, the agent can read the developer's key, and the limit guards only against mistakes. That is not good enough for a run that nobody watches.

- **The line is the approval to spend money.** Without it, no relay starts, and an agent that needs an asset gives up. The relay does not check which assets are made; the PR lists them for the code owner.
- **The agent has to see what it made.** A route whose agent cannot look at images refuses tickets with the line. `agy` can, with the Google login and with an API key ([#103](https://github.com/ki-zeitalter/k-bot/issues/103)).
- **It works on both routes.** On GitHub, only Gemini can do it: nobody has tested whether Claude can look at images there. The asset relay then runs beside the relay for Gemini, and neither can reach the other's API.

## Considered Options

- **Giving the agent the key**: no relay, but a manipulated agent could take the key along and ignore the limit.
- **One relay for both APIs**: one container less, but a flaw in one part would expose both keys, and its firewall would have to open both APIs.
- **Generating before or after the run**: the agent could not judge a result and try again, nor use the asset in the same ticket.
- **An approval for each asset during the run**: nobody is there to give it.

## Consequences

- The relay passes on only requests to models of the model list on `main`, refuses addresses in them and downloads the results itself. Before each request it reserves the maximum price of the list, so requests at the same time cannot exceed the limit together. If it cannot tell whether a request was billed, it counts it.
- The relay's firewall opens only fal.ai's hosts. The agent's container can reach the relay's address and port and nothing else new.
- On the Mac, only the agent's commands reach the relay. `agy` itself, which can read the Google login, does not, so the relay is no way out for the login.
- On the Mac, the key and the limit are in the macOS keychain. The scripts outside the containers read them, and only the relay's container gets them.
- On GitHub, both are secrets. Only the step that starts the relay gets them and, to search for them, the one that publishes, and both only if the ticket has the line. Everything that would be published is searched for the key.
- Containers that reach each other share the engine's standard network. Other containers in it could use the relay, too, while a run is going on, but only up to the asset limit.
- A manipulated agent can still spend up to the limit, and can send what it reads in the repo to fal.ai in a prompt. The repo is public.
- If the relay refuses a request because of the asset limit, the agent finishes what it can without it, and the run ends as `limit reached`. The relay's report decides that, not the agent, so that a PR keeps meaning that the whole ticket is done.
- If the relay breaks, the run ends as `error`: a second one would not know what the first has spent.
- Neither the relay nor the script shows prices, totals or the limit in a run.
- If a run fails after an asset was made, the next run pays for it again. The agent commits each asset as soon as it passes its checks, so that the asset is at least on the ticket's branch.
