// The requests that fal.ai has accepted. The relay waits for each result and downloads its files at
// once, because fal.ai keeps large ones only for minutes. It keeps them until it ends.
import {
  download,
  isFree,
  listFiles,
  RequestFailed,
  type Fal,
  type ResultFile,
  type Tracking,
} from "../../assets/fal.ts";
import type { Generator } from "../../assets/generators.ts";
import { asObject, type JsonObject } from "../json-files.ts";

type Progress =
  | { name: "running" }
  /** fal.ai could not be asked, or a file not be downloaded. The result may still come. */
  | { name: "interrupted" }
  | { name: "failed"; reason: string }
  | { name: "done"; result: JsonObject; files: Map<string, Uint8Array> };

export type SentRequest = {
  progress: () => Progress;
  /** Asks fal.ai again after an interruption. */
  resume: () => void;
};

type SentRequestOptions = {
  /** Where the agent gets the files of the result, followed by their names. */
  filesUrl: string;
  fal: Fal;
  tracking: Tracking;
  generator: Generator;
  /** Called at most once. */
  onEnd: (end: { hasFailed: boolean; isFree: boolean }) => void;
};

/** The result with links to the relay's copies instead of fal.ai's files. */
function replaceLinks(
  result: JsonObject,
  files: ResultFile[],
  filesUrl: string,
): JsonObject {
  const links = new Map(files.map(({ url, name }) => [url, filesUrl + name]));
  return asObject(
    JSON.parse(JSON.stringify(result), (_name, value: unknown) =>
      typeof value === "string" ? (links.get(value) ?? value) : value,
    ),
  );
}

export function followRequest({
  filesUrl,
  fal,
  tracking,
  generator,
  onEnd,
}: SentRequestOptions): SentRequest {
  let progress: Progress = { name: "running" };

  async function work(): Promise<void> {
    progress = { name: "running" };
    try {
      const result = await fal.waitForResult(tracking);
      const links = listFiles(result);
      const files = await Promise.all(links.map(download));
      progress = {
        name: "done",
        result: replaceLinks(result, links, filesUrl),
        files: new Map(files.map(({ name, content }) => [name, content])),
      };
      onEnd({ hasFailed: false, isFree: false });
    } catch (error) {
      if (!(error instanceof RequestFailed)) {
        progress = { name: "interrupted" };
        return;
      }
      progress = { name: "failed", reason: error.message };
      onEnd({ hasFailed: true, isFree: isFree(error, generator) });
    }
  }

  void work();
  return {
    progress: () => progress,
    resume() {
      if (progress.name === "interrupted") void work();
    },
  };
}
