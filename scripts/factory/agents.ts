import { requireEnv } from "./actions.ts";
import { priceOf } from "./relay/prices.ts";

/** How an agent reaches its model, apart from the npm registry the only thing it reaches. */
type Access =
  /**
   * Through the relay (ADR 0006), which alone gets the model key and the spend limit. The adapter
   * gets the relay's address with `--relay`.
   */
  | "relay"
  /**
   * With a Google login that is in its container (ADR 0007). Only for runs on the code owner's Mac,
   * so the settings on GitHub cannot name such an agent.
   */
  | "login"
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
  /** Why it cannot generate and judge assets (ADR 0008), as the end of a sentence; missing if it can. */
  cannotMakeAssets?: string;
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
      cannotMakeAssets:
        "nobody has tested whether it can look at images there, which it has to do to judge them",
    },
  ],
  [
    "gemini",
    {
      // The relay refuses models without a price.
      settings: { FACTORY_MODEL: { test: (model) => Boolean(priceOf(model)) } },
      access: "relay",
      cannotMakeAssets:
        "there is no asset relay on GitHub yet. On the code owner's Mac, it works with the label `factory:implement-mac`",
    },
  ],
  ["gemini-login", { settings: {}, access: "login" }],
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
      cannotMakeAssets:
        "it cannot look at images, which it has to do to judge them",
    },
  ],
]);

export function usesRelay({ access }: Agent): boolean {
  return access === "relay";
}

export function usesLogin({ access }: Agent): boolean {
  return access === "login";
}

/**
 * The hosts that an agent's container may reach by itself, without the npm registry. Those of an agent
 * with a login are not among them, because its commands must not reach them.
 */
export function hostsOf({ access }: Agent): string[] {
  return typeof access === "string" ? [] : access.hosts;
}

/** The secret settings that an agent's adapter gets. */
export function secretsOf({ access }: Agent): string[] {
  return typeof access === "string" ? [] : access.secrets;
}

/** The agent that FACTORY_AGENT names. */
export function selectedAgent(): Agent & { name: string } {
  const name = requireEnv("FACTORY_AGENT");
  const agent = AGENTS.get(name);
  if (!agent) throw new Error(`FACTORY_AGENT names no agent: ${name}`);
  return { name, ...agent };
}
