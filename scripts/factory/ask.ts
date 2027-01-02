import { spawnSync } from "node:child_process";

/** Asks on the terminal. bash can hide what is typed. */
export function ask(question: string, isSecret = false): string {
  const { stdout, error } = spawnSync(
    "bash",
    [
      "-c",
      `read -r ${isSecret ? "-s" : ""} -p "$1" answer; echo >&2; printf %s "$answer"`,
      "bash",
      question,
    ],
    { encoding: "utf8", stdio: ["inherit", "pipe", "inherit"] },
  );
  if (error) throw error;
  return stdout.trim();
}
