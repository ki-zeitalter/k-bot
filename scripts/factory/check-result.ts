// Lets the agent check its result file before it ends, because an invalid one is an `error` and
// nobody gets to read it: `node check-result.ts <file>`,
// or for an Architecture Scan `node check-result.ts <file> scan`.
import { readFileSync } from "node:fs";
import { parseScanResult } from "./architecture-scan/result.ts";
import { parseResult } from "./result.ts";

const [file = "", kind] = process.argv.slice(2);
try {
  const content = readFileSync(file, "utf8");
  if (kind === "scan") parseScanResult(content);
  else parseResult(content);
  console.log("The result file is valid.");
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
