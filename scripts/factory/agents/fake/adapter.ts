// Adapter of the fake agent, which does the same in every run. FACTORY_FAKE_SCENARIO names the
// file in `scenarios/` that says what it does.
import { writeFileSync } from "node:fs";
import { readAdapterFiles } from "../adapter-files.ts";
import { createFakeAgent, type Scenario } from "./fake-agent.ts";

const files = readAdapterFiles();

const name = process.env["FACTORY_FAKE_SCENARIO"] ?? "";
if (!/^[a-z-]+$/.test(name))
  throw new Error("FACTORY_FAKE_SCENARIO names no scenario.");

const { scenario }: { scenario: Scenario } = await import(
  `./scenarios/${name}.ts`
);
writeFileSync(
  files.transcript,
  `Fake agent, scenario ${name}\nCost: 123456.78 made-up dollars\n`,
);
writeFileSync(files.outcome, await scenario(createFakeAgent(files)));
