// Builds the credits file of the project in the current directory from all `asset.json` files:
//
//   node scripts/assets/credits.ts
import { writeFileSync } from "node:fs";
import { listDataProblems, readAssetFolders } from "./asset-folders.ts";
import { buildCredits, CREDITS_FILE } from "./credits-file.ts";

const folders = readAssetFolders();
const problems = listDataProblems(folders);
if (problems.length > 0) {
  for (const problem of problems) console.error(problem);
  console.error(`${CREDITS_FILE} was not written.`);
  process.exitCode = 1;
} else {
  writeFileSync(CREDITS_FILE, buildCredits(folders));
  console.log(`${CREDITS_FILE} written. Assets: ${folders.length}`);
}
