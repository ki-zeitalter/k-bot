// Turns a raw model, and changes nothing else, so that a rigger gets it facing +Z:
//
//   node scripts/assets/turn.ts <raw model> <turned.glb> --turn=<degrees>
//
// docs/assets.md explains the angle.
import { parseArgs } from "node:util";
import {
  parseFiles,
  parseNumber,
  runCommand,
  saveModel,
  UsageError,
} from "./command.ts";
import { readModel } from "./model-files.ts";
import { bakeTransforms, transformModel, turnBy } from "./model-transform.ts";

const USAGE =
  "npm run assets:turn -- <raw model> <turned.glb> --turn=<degrees>";

await runCommand(USAGE, async () => {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { turn: { type: "string" } },
  });
  const { input, output } = parseFiles(positionals);
  if (values.turn === undefined) throw new UsageError("--turn is missing");
  const degrees = parseNumber("turn", values.turn);

  const model = await readModel(input);
  const root = model.getRoot();
  if (root.listSkins().length > 0 || root.listAnimations().length > 0)
    throw new Error(
      `${input} already has a skeleton or clips. To turn it, use: npm run assets:prepare`,
    );
  transformModel(model, turnBy(degrees));
  await bakeTransforms(model);
  // Riggers may not read compressed files.
  model.disposeExtension("EXT_meshopt_compression");
  await saveModel(output, model);
  console.log(`${output} written, turned by ${degrees}°`);
});
