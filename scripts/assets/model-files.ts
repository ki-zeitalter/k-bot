// Reads and writes models as glTF files.
import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { Logger, NodeIO, type Document } from "@gltf-transform/core";
import {
  ALL_EXTENSIONS,
  EXTMeshGPUInstancing,
  KHRDracoMeshCompression,
  KHRMaterialsPBRSpecularGlossiness,
  KHRTextureBasisu,
} from "@gltf-transform/extensions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";
import sharp from "sharp";

/** Not even preparation can read them, because they need decoders of their own. */
const UNREADABLE = [KHRDracoMeshCompression, KHRTextureBasisu];

/** Not for finished models: the game or the check cannot handle them. Preparation replaces them. */
const UNFINISHED = new Set<string>(
  [...UNREADABLE, KHRMaterialsPBRSpecularGlossiness, EXTMeshGPUInstancing].map(
    (extension) => extension.EXTENSION_NAME,
  ),
);

async function createIO(): Promise<NodeIO> {
  await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
  const unreadable = new Set<unknown>(UNREADABLE);
  return new NodeIO()
    .setLogger(new Logger(Logger.Verbosity.ERROR))
    .registerExtensions(
      ALL_EXTENSIONS.filter((extension) => !unreadable.has(extension)),
    )
    .registerDependencies({
      "meshopt.decoder": MeshoptDecoder,
      "meshopt.encoder": MeshoptEncoder,
    });
}

/** Decodes all textures, which finds damaged ones, and corrects what the file says about them. */
async function verifyTextures(model: Document) {
  for (const texture of model.getRoot().listTextures()) {
    const image = texture.getImage();
    if (!image) throw new Error("a texture is missing");
    try {
      const { format } = await sharp(image).metadata();
      await sharp(image).stats();
      texture.setMimeType(`image/${format}`);
    } catch (error) {
      throw new Error("a texture is damaged", { cause: error });
    }
  }
}

/** Reads a model in any state. Throws if a part of it is missing or damaged. */
export async function readModel(path: string): Promise<Document> {
  const io = await createIO();
  const model = await io.read(path);
  await verifyTextures(model);
  return model;
}

/** Also throws if the model needs other files, or something that the game does not support. */
export async function readFinishedModel(path: string): Promise<Document> {
  const io = await createIO();
  const content = await io.binaryToJSON(new Uint8Array(readFileSync(path)));
  const unfinished = content.json.extensionsUsed?.find((name) =>
    UNFINISHED.has(name),
  );
  if (unfinished) throw new Error(`${unfinished} is not supported`);
  const model = await io.readJSON(content);
  await verifyTextures(model);
  return model;
}

export async function writeModel(path: string, model: Document) {
  const io = await createIO();
  mkdirSync(dirname(path), { recursive: true });
  await io.write(path, model);
}
