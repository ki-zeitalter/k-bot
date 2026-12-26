import { requireEnv } from "./actions.ts";

/** What the factory has to know about an agent, apart from its adapter `agents/<name>/adapter.ts`. */
type Agent = {
  /** The settings that only this agent needs, with their permitted values. */
  settings: Record<string, RegExp>;
  /** Settings that the run needs anyway, and that its adapter gets, too. */
  shared: string[];
  /**
   * The hosts the agent needs, usually its model's API. Only the agent's own container may reach
   * them, on TCP 443. Never add GitHub: the agent must not reach it.
   */
  hosts: string[];
};

/** The agents that FACTORY_AGENT can name. */
export const AGENTS: ReadonlyMap<string, Agent> = new Map<string, Agent>([
  [
    "claude",
    {
      settings: { FACTORY_MODEL: /^\S+$/ },
      shared: ["FACTORY_MODEL_KEY", "FACTORY_SPEND_LIMIT_USD"],
      hosts: ["api.anthropic.com"],
    },
  ],
  [
    "fake",
    {
      // Tests use more scenarios, but they do not check the settings.
      settings: {
        FACTORY_FAKE_SCENARIO: /^(success|failed-checks|refused-change)$/,
      },
      shared: [],
      hosts: [],
    },
  ],
]);

/** The agent that FACTORY_AGENT names. */
export function selectedAgent(): Agent & { name: string } {
  const name = requireEnv("FACTORY_AGENT");
  const agent = AGENTS.get(name);
  if (!agent) throw new Error(`FACTORY_AGENT names no agent: ${name}`);
  return { name, ...agent };
}
