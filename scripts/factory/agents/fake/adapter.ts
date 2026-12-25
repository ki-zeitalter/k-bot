// Adapter of the fake agent, which does the same in every run. FACTORY_FAKE_SCENARIO names the
// file in `scenarios/` that says what it does.
import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { createFakeAgent, type Scenario } from "./fake-agent.ts";

const file = { type: "string", default: "" } as const;
const { values } = parseArgs({
  options: {
    prompt: file,
    "result-schema": file,
    result: file,
    transcript: file,
    outcome: file,
  },
});

const name = process.env["FACTORY_FAKE_SCENARIO"] ?? "";
if (!/^[a-z-]+$/.test(name))
  throw new Error("FACTORY_FAKE_SCENARIO names no scenario.");

const { scenario }: { scenario: Scenario } = await import(
  `./scenarios/${name}.ts`
);
writeFileSync(
  values.transcript,
  `Fake agent, scenario ${name}\nCost: 123456.78 made-up dollars\n`,
);
writeFileSync(values.outcome, scenario(createFakeAgent(values)));
