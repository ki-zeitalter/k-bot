import { writeFileSync } from "node:fs";

/** Writes a Bash script that can be run, mostly as a fake of a program. */
export function writeBashScript(file: string, body: string): void {
  writeFileSync(file, `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
}
