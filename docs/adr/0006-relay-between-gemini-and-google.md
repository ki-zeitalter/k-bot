# 0006. A Relay Holds Gemini's Key and Enforces the Spend Limit

With Gemini as the factory's agent, all model calls go through a small **relay** of our own, in a container of its own. It alone holds the model key. It passes on only plain model calls, adds up what they cost, and refuses further calls at the spend limit. The agent's container gets a dummy key and reaches the relay and the npm registry, but not Google.

[ADR 0003](0003-factory-runs-in-three-stages.md) rejected a proxy that filters by host name, as one more component that was not worth it. Three facts about Google's agent CLI, `agy`, change that for Gemini:

- It has no spend limit for a run, and leaves its sub-agents out of its own token count. The relay sees every call.
- The Gemini API shares its IP addresses with many other Google services. Our firewall allows addresses, so allowing the API would open those, too.
- Commands that the agent runs could read the key.

The three stages and the unrestricted agent inside the sandbox stay as ADR 0003 describes them. Claude keeps its direct access and its own budget option, so what ADR 0003 says about the key still applies to runs with Claude.

## Considered Options

- **Adding up the usage that `agy` reports**: least code, but in a trial the sub-agent's calls were missing from it.
- **A relay inside the agent's container**: no second container, but the agent could read the key and change the count.
- **A general proxy that filters by host name**: closes the gap of the shared addresses, but neither counts costs nor hides the key.
- **Only Google's own caps**: they react about 10 minutes late and count all runs together. They stay as a second limit.

## Consequences

- When in doubt, the relay stops the run. A model without a price is refused. If the costs of an answer are not known, because it has no usage or broke off, all further calls are refused.
- A run can still exceed the limit. What a call costs is known only at its end, so the relay compares the sum with the limit before each call and lets at most 8 paid calls run at once. The others wait and are checked again before they start. The excess is therefore at most what 8 calls cost, but each of them can be as large as the model allows, so with a small limit it can be more than the limit itself.
- A call whose answer never ends keeps its place among the 8 until the agent's time limit, because the relay has no time limit of its own.
- The relay reports the limit to the run script in a file that the agent cannot reach. It reports it only once it has refused a call, because an agent that finished with its last allowed call was not stopped.
- The relay's container has an address of its own. The firewall of the agent's container opens exactly that address and port. The relay's own firewall opens only the Gemini API, not npm.
- The fake agent uses the relay, too, so that runs without a model key show that it works.
- Tools that run at Google, such as web search, are refused, because our firewall does not count there. For the same reason, so are files that a call names by their address.
- A call may have only the top-level fields that Google documented in December 2026, without those that lead around these checks. If `agy` starts to use a new one, its calls are refused until the list in `scripts/factory/relay/calls.ts` has it; the log names the field.
- Only Google's Standard tier is allowed, because the others have other prices.
- The price table is in this repo and has to be kept up to date by hand. Google's list prices are public; our limit is not, and neither it nor amounts or token counts appear in the relay's log.
- From 2027-01-12, Google charges for writing to its cache, but was not found to report how much was written. The relay then counts all input that was not read from the cache as written, and may stop a run a little early.
- The relay speaks only the Gemini API, but any agent that uses this API could work through it.
- A manipulated agent can still use the relay to spend up to the limit, but can no longer take the key along.
