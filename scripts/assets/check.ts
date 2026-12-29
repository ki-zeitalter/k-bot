// Checks the assets of the project in the current directory, as part of `npm run check`:
//
//   node scripts/assets/check.ts
//
// Lists all problems and exits with 1 if there are any. docs/assets.md explains the rules.
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import {
  ASSETS,
  listDataProblems,
  listStrayFiles,
  readAssetFolders,
  type AssetFolder,
} from "./asset-folders.ts";
import {
  CREDITS_COMMAND,
  CREDITS_FILE,
  isCreditsFileCurrent,
} from "./credits-file.ts";
import {
  EXCEPTIONS_FILE,
  LIMITS,
  readExceptions,
  type Limit,
} from "./exceptions.ts";
import { isAllowedForThirdParty } from "./licences.ts";
import { checkModel, type ModelReport } from "./model-check.ts";

const MB = 1024 ** 2;
const MAX_MB = 1;
const MAX_MB_MUSIC = 2;
const MANY_MB = 200;

/** The image from which a model was generated. */
const REFERENCE_IMAGE = "reference.webp";
const isReference = (path: string) => /^reference\./i.test(basename(path));

/** A WebP file starts with "RIFF", its size in 4 bytes, and "WEBP". */
function isWebP(path: string): boolean {
  const content = readFileSync(path);
  return (
    content.toString("latin1", 0, 4) === "RIFF" &&
    content.toString("latin1", 8, 12) === "WEBP"
  );
}

function findFileProblems({ name, files }: AssetFolder): string[] {
  const problems = files
    .map(({ path }) => path)
    .filter(isReference)
    .filter((path) => basename(path) !== REFERENCE_IMAGE || !isWebP(path))
    .map(
      (path) =>
        `${path}: the reference image must be a WebP file named ${REFERENCE_IMAGE}`,
    );
  if (files.every(({ path }) => isReference(path)))
    problems.push(`${ASSETS}/${name}: the prepared file is missing`);
  return problems;
}

const isModelFile = (path: string) => /\.glb$/i.test(path);

function findFormatProblems({ files, data }: AssetFolder): string[] {
  if (data?.kind !== "model") return [];
  return files
    .map(({ path }) => path)
    .filter((path) => !isReference(path) && !isModelFile(path))
    .map((path) => `${path}: a model must be a GLB file`);
}

function findSizeProblems({ files, data }: AssetFolder): string[] {
  return files.flatMap(({ path, size }) => {
    const max =
      data?.kind === "music" && !isReference(path) ? MAX_MB_MUSIC : MAX_MB;
    return size > max * MB
      ? [`${path}: ${(size / MB).toFixed(2)} MB, more than ${max} MB`]
      : [];
  });
}

function findLicenceProblems({ name, data }: AssetFolder): string[] {
  if (data?.origin !== "third-party" || isAllowedForThirdParty(data.licence))
    return [];
  return [
    `${ASSETS}/${name}: the licence "${data.licence}" is not allowed for third-party assets, only CC0, CC BY and CC BY-NC-SA`,
  ];
}

const allFolders = readAssetFolders();

/** By the path of the file. */
const models = new Map<string, ModelReport>();
for (const { path } of allFolders.flatMap(({ files }) => files))
  if (isModelFile(path)) models.set(path, await checkModel(path));

/** What the check of the models found in this folder, one line each. */
function listFromModels(
  { files }: AssetFolder,
  select: (report: ModelReport) => string[],
): string[] {
  return files.flatMap(({ path }) => {
    const report = models.get(path);
    return report ? select(report).map((line) => `${path}: ${line}`) : [];
  });
}

/** The hard limits, which only an exception lifts. */
const LIMIT_CHECKS: Record<Limit, (folder: AssetFolder) => string[]> = {
  "file size": findSizeProblems,
  licence: findLicenceProblems,
  triangles: (folder) => listFromModels(folder, (model) => model.triangles),
  "texture size": (folder) =>
    listFromModels(folder, (model) => model.textureSizes),
};

function findLimitProblems(folders: AssetFolder[]): string[] {
  const { isExcepted, problems } = readExceptions();
  for (const limit of LIMITS)
    for (const folder of folders)
      if (!isExcepted(folder.name, limit))
        problems.push(...LIMIT_CHECKS[limit](folder));
  return problems;
}

function findCreditsProblems(folders: AssetFolder[]): string[] {
  // Without complete data, nobody can say what the file should contain.
  if (folders.some(({ data }) => !data) || isCreditsFileCurrent(folders))
    return [];
  return [`${CREDITS_FILE} is out of date, run: ${CREDITS_COMMAND}`];
}

function warnAboutTotal(folders: AssetFolder[]) {
  const total = folders
    .flatMap(({ files }) => files)
    .reduce((sum, { size }) => sum + size, 0);
  if (total > MANY_MB * MB)
    console.warn(
      `Warning: all assets together have ${(total / MB).toFixed(2)} MB, more than ${MANY_MB} MB`,
    );
}

const problems = [
  ...listStrayFiles([basename(EXCEPTIONS_FILE), "LICENSE"]).map(
    (path) => `${path}: belongs into the folder of an asset`,
  ),
  ...listDataProblems(allFolders),
  ...allFolders.flatMap(findFileProblems),
  ...allFolders.flatMap(findFormatProblems),
  ...allFolders.flatMap((folder) =>
    listFromModels(folder, (model) => model.problems),
  ),
  ...findLimitProblems(allFolders),
  ...findCreditsProblems(allFolders),
];
warnAboutTotal(allFolders);
for (const folder of allFolders)
  for (const line of listFromModels(folder, (model) => model.warnings))
    console.warn(`Warning: ${line}`);
for (const problem of problems) console.error(problem);
if (problems.length > 0) process.exitCode = 1;
else console.log(`Assets checked: ${allFolders.length}`);
