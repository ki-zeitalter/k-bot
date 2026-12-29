// Turns a raw model for a rigger, which expects it facing +Z, and leaves its look as it is:
//
//   node scripts/assets/turn.ts <raw model> <turned.glb> --turn=<degrees>
//
// docs/assets.md explains the angle.
import { parseArgs } from "node:util";
import {
  parseFiles,
  parseNumber,
  refuseToOverwrite,
  runCommand,
  UsageError,
} from "./command.ts";
import { readModel, writeModel } from "./model-files.ts";
import { isRigged } from "./model-geometry.ts";
import { bakeTransforms, transformModel, turnBy } from "./model-transform.ts";

const USAGE =
  "npm run assets:turn -- <raw model> <turned.glb> --turn=<degrees>";

await runCommand(USAGE, async () => {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { turn: { type: "string" } },
  });
  const { input, output } = parseFiles(positionals, ".glb");
  if (values.turn === undefined) throw new UsageError("--turn is missing");
  const degrees = parseNumber("turn", values.turn);

  refuseToOverwrite(output, [input]);

  const model = await readModel(input);
  if (isRigged(model) || model.getRoot().listAnimations().length > 0)
    throw new Error(
      `${input} already has a skeleton or clips. To turn it, use: npm run assets:prepare`,
    );
  transformModel(model, turnBy(degrees));
  await bakeTransforms(model);
  // Riggers may not read compressed files.
  model.disposeExtension("EXT_meshopt_compression");
  await writeModel(output, model);
  console.log(`${output} written, turned by ${degrees}°`);
});
