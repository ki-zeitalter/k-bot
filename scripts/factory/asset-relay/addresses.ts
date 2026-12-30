// Finds what fal.ai or a generator could fetch: an address anywhere in a request, or in a file that a
// request carries inside itself. Fetching it could tell others what the agent has seen.

/** In any spelling that a program could accept, such as `https:example.com` and `ftp:\\example.com`. */
const ADDRESS = /\bhttps?:|:[\\/]{2}|^\s*(data:|[\\/]{2})/i;

export function containsAddress(value: unknown): boolean {
  // Programs that read addresses leave out line ends and tabs.
  if (typeof value === "string")
    return ADDRESS.test(value.replaceAll(/[\t\r\n]/g, ""));
  if (typeof value !== "object" || value === null) return false;
  return Object.entries(value).flat().some(containsAddress);
}

const EMBEDDED = /^data:([\w/-]+);base64,([A-Za-z\d+/]+={0,2})$/;

/** How files of each type begin, as Latin-1. Others, such as SVG, can name further files. */
const BEGINNINGS: Record<string, RegExp> = {
  "image/png": /^\u0089PNG/,
  "image/jpeg": /^\u00FF\u00D8\u00FF/,
  "image/webp": /^RIFF.{4}WEBP/s,
  "model/gltf-binary": /^glTF/,
  "audio/wav": /^RIFF.{4}WAVE/s,
  "audio/mpeg": /^(ID3|\u00FF[\u00E0-\u00FF])/,
};

const JSON_START = 20;

/** Whether a model names another file, such as a texture. In a GLB file, all can be inside. */
function namesOtherFiles(glb: Buffer): boolean {
  if (glb.length < JSON_START || glb.toString("latin1", 16, 20) !== "JSON")
    return true;
  const json = glb.toString(
    "utf8",
    JSON_START,
    JSON_START + glb.readUInt32LE(12),
  );
  let hasLink = false;
  try {
    JSON.parse(json, (name, value: unknown) => {
      hasLink ||= name === "uri" && !String(value).startsWith("data:");
      return value;
    });
  } catch {
    return true;
  }
  return hasLink;
}

/** Whether this is a file inside the request that leads to no other one. */
function isSafeFile(value: unknown): boolean {
  const [, type = "", content = ""] =
    typeof value === "string" ? (EMBEDDED.exec(value) ?? []) : [];
  const beginning = Object.hasOwn(BEGINNINGS, type)
    ? BEGINNINGS[type]
    : undefined;
  const file = Buffer.from(content, "base64");
  if (!beginning?.test(file.toString("latin1", 0, 12))) return false;
  return type !== "model/gltf-binary" || !namesOtherFiles(file);
}

/** Whether a setting that takes one file or several has only safe ones. */
export const hasOnlySafeFiles = (name: string, value: unknown): boolean =>
  name.endsWith("_urls")
    ? Array.isArray(value) && value.every(isSafeFile)
    : isSafeFile(value);
