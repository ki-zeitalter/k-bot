// Lets the agent check its result file before it ends, because an invalid one is an `error` and
// nobody gets to read it: `node check-result.ts <file>`.
import { readFileSync } from "node:fs";
import { parseResult } from "./result.ts";

try {
  parseResult(readFileSync(process.argv[2] ?? "", "utf8"));
  console.log("The result file is valid.");
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
