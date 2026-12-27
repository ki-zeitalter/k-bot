import { spawn } from "node:child_process";
import { closeSync, openSync } from "node:fs";

/** The container's variables without the factory's settings. */
export function environmentWithoutSettings(): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => !name.startsWith("FACTORY_"),
    ),
  );
}

/**
 * Runs an agent's program with the transcript as output, errors included. Returns its exit code, or
 * nothing if it did not start or was killed.
 */
export function runProgram(
  program: string,
  args: string[],
  options: {
    env: NodeJS.ProcessEnv;
    transcript: string;
    /** A file as input, if it reads any. */
    input?: string;
  },
): Promise<number | undefined> {
  const input = openSync(options.input ?? "/dev/null", "r");
  const transcript = openSync(options.transcript, "a");
  return new Promise((resolve) => {
    const child = spawn(program, args, {
      env: options.env,
      stdio: [input, transcript, transcript],
    });
    const finish = (exitCode?: number) => {
      closeSync(input);
      closeSync(transcript);
      resolve(exitCode);
    };
    child.on("error", (error) => {
      // Not the whole error: it repeats the arguments, and one can be the prompt.
      console.error(error.message);
      finish();
    });
    child.on("exit", (exitCode) => finish(exitCode ?? undefined));
  });
}
