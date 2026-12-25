/** What the factory has to know about an agent, apart from its adapter `agents/<name>/adapter.ts`. */
type Agent = {
  /** The settings that only this agent needs, with their permitted values. */
  settings: Record<string, RegExp>;
  /** Settings that the run needs anyway, and that its adapter gets, too. */
  shared: string[];
};

/** The agents that FACTORY_AGENT can name. */
export const AGENTS: ReadonlyMap<string, Agent> = new Map<string, Agent>([
  [
    "claude",
    {
      settings: { FACTORY_MODEL: /^\S+$/ },
      shared: ["FACTORY_MODEL_KEY", "FACTORY_SPEND_LIMIT_USD"],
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
    },
  ],
]);
