import { requireEnv } from "./actions.ts";
import { priceOf } from "./relay/prices.ts";

/** How an agent reaches its model, apart from the npm registry the only thing it reaches. */
type Access =
  /**
   * Through the relay (ADR 0006), which alone gets the model key and the spend limit. The adapter
   * gets the relay's address with `--relay`.
   */
  | "relay"
  /** By itself. */
  | {
      /** The settings with the model key and the spend limit, which its adapter gets. */
      secrets: string[];
      /**
       * The hosts the agent needs, usually its model's API. Only the agent's own container may reach
       * them, on TCP 443. Never add GitHub: the agent must not reach it.
       */
      hosts: string[];
    };

/** What the factory has to know about an agent, apart from its adapter `agents/<name>/adapter.ts`. */
type Agent = {
  /** The settings that only this agent needs, with a test for their permitted values. */
  settings: Record<string, { test: (value: string) => boolean }>;
  access: Access;
};

/** The agents that FACTORY_AGENT can name. */
export const AGENTS: ReadonlyMap<string, Agent> = new Map<string, Agent>([
  [
    "claude",
    {
      settings: { FACTORY_MODEL: /^\S+$/ },
      access: {
        secrets: ["FACTORY_MODEL_KEY", "FACTORY_SPEND_LIMIT_USD"],
        hosts: ["api.anthropic.com"],
      },
    },
  ],
  [
    "gemini",
    {
      // The relay refuses models without a price.
      settings: { FACTORY_MODEL: { test: (model) => Boolean(priceOf(model)) } },
      access: "relay",
    },
  ],
  [
    "fake",
    {
      // Tests use more scenarios, but they do not check the settings.
      settings: {
        FACTORY_FAKE_SCENARIO:
          /^(success|failed-checks|refused-change|calls-relay)$/,
      },
      // It needs no model, but shows in every run that the relay works.
      access: "relay",
    },
  ],
]);

export function usesRelay({ access }: Agent): boolean {
  return access === "relay";
}

/** The hosts that an agent's container may reach by itself, without the npm registry. */
export function hostsOf({ access }: Agent): string[] {
  return access === "relay" ? [] : access.hosts;
}

/** The secret settings that an agent's adapter gets. */
export function secretsOf({ access }: Agent): string[] {
  return access === "relay" ? [] : access.secrets;
}

/** The agent that FACTORY_AGENT names. */
export function selectedAgent(): Agent & { name: string } {
  const name = requireEnv("FACTORY_AGENT");
  const agent = AGENTS.get(name);
  if (!agent) throw new Error(`FACTORY_AGENT names no agent: ${name}`);
  return { name, ...agent };
}
