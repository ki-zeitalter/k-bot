// Reads and writes models as glTF files.
import { Logger, NodeIO, type Document } from "@gltf-transform/core";
import {
  ALL_EXTENSIONS,
  KHRDracoMeshCompression,
  KHRTextureBasisu,
} from "@gltf-transform/extensions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";

/** They need decoders that the game does not have. A model that requires them does not load. */
const UNSUPPORTED = new Set<unknown>([
  KHRDracoMeshCompression,
  KHRTextureBasisu,
]);

async function createIO(): Promise<NodeIO> {
  await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
  return new NodeIO()
    .setLogger(new Logger(Logger.Verbosity.ERROR))
    .registerExtensions(
      ALL_EXTENSIONS.filter((extension) => !UNSUPPORTED.has(extension)),
    )
    .registerDependencies({
      "meshopt.decoder": MeshoptDecoder,
      "meshopt.encoder": MeshoptEncoder,
    });
}

/** Throws if the file is not a complete model that the game could load. */
export async function readModel(path: string): Promise<Document> {
  const io = await createIO();
  return io.read(path);
}

export async function writeModel(path: string, model: Document) {
  const io = await createIO();
  await io.write(path, model);
}
