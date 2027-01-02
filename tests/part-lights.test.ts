import {
  BoxGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  OrthographicCamera,
  PointLight,
  Texture,
  Vector3,
} from "three";
import { expect, test } from "vitest";
import {
  createPartLightSystem,
  type LuminanceMaskBuilder,
} from "../src/rendering/part-lights.ts";

function createTestCamera(halfSize = 10): OrthographicCamera {
  const camera = new OrthographicCamera(
    -halfSize,
    halfSize,
    halfSize,
    -halfSize,
    0.1,
    100,
  );
  camera.position.set(0, 10, 10);
  camera.lookAt(0, 0, 0);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  return camera;
}

function requireStandardMaterial(mesh: Mesh): MeshStandardMaterial {
  if (!(mesh.material instanceof MeshStandardMaterial)) {
    throw new Error("Expected MeshStandardMaterial");
  }
  return mesh.material;
}

function getPooledLights(root: Group): PointLight[] {
  return root.children.filter((child) => child instanceof PointLight);
}

function getActiveLights(root: Group): PointLight[] {
  return getPooledLights(root).filter((light) => light.intensity > 0);
}

function createGlowingPart(options: {
  emissive?: number;
  emissiveIntensity?: number;
  emissiveMap?: Texture | null;
  height?: number;
  position?: [number, number, number];
}) {
  const height = options.height ?? 2;
  const material = new MeshStandardMaterial({
    color: 0xffffff,
    emissive: options.emissive ?? 0x00ffff,
    emissiveIntensity: options.emissiveIntensity ?? 1.2,
    emissiveMap: options.emissiveMap ?? null,
  });
  const mesh = new Mesh(new BoxGeometry(1, height, 1), material);
  mesh.position.y = height / 2;
  const visual = new Group();
  visual.add(mesh);
  const partGroup = new Group();
  if (options.position) {
    partGroup.position.set(...options.position);
  }
  partGroup.add(visual);
  return { partGroup, visual, mesh, sourceMaterial: material };
}

test("placeholder Parts leave magenta emissive material untouched when PartLight toggles on and off", () => {
  const root = new Group();
  const system = createPartLightSystem(root);
  const camera = createTestCamera();
  const focus = new Vector3(0, 0, 0);

  const placeholderMaterial = new MeshStandardMaterial({
    color: 0xff00ff,
    emissive: 0xff00ff,
    emissiveIntensity: 0.75,
  });
  const mesh = new Mesh(new BoxGeometry(0.8, 1.85, 0.8), placeholderMaterial);
  mesh.position.y = 0.925;
  const visual = new Group();
  visual.add(mesh);
  const partGroup = new Group();
  partGroup.add(visual);
  root.add(partGroup);

  const handle = system.addPart(partGroup, {
    object: visual,
    isPlaceholder: true,
  });

  // Turn a green PartLight on.
  system.setPartLight(
    handle,
    { color: "#00ff22", strength: 1.5, range: 8, flashing: false },
    true,
  );
  root.updateMatrixWorld(true);
  system.update(1, camera, focus);

  expect(mesh.material).toBe(placeholderMaterial);
  expect(placeholderMaterial.emissive.getHex()).toBe(0xff00ff);
  expect(placeholderMaterial.emissiveIntensity).toBe(0.75);
  // Surrounding PointLight still illuminates from the placeholder center.
  const activeLights = getActiveLights(root);
  expect(activeLights).toHaveLength(1);
  expect(activeLights[0]?.color.getHex()).toBe(0x00ff22);
  expect(activeLights[0]?.position.y).toBeCloseTo(0.925, 5);

  // Turn the PartLight off: placeholder must stay bright magenta, not darkened.
  system.setPartLight(handle, null, true);
  system.update(2, camera, focus);

  expect(mesh.material).toBe(placeholderMaterial);
  expect(placeholderMaterial.emissive.getHex()).toBe(0xff00ff);
  expect(placeholderMaterial.emissiveIntensity).toBe(0.75);
  expect(getActiveLights(root)).toHaveLength(0);

  system.dispose();
});

test("normal glowing Parts preserve default glow before control, switch color, and darken when turned off", () => {
  const root = new Group();
  const system = createPartLightSystem(root);
  const camera = createTestCamera();
  const focus = new Vector3(0, 0, 0);

  const { partGroup, visual, mesh, sourceMaterial } = createGlowingPart({
    emissive: 0x00ffff,
    emissiveIntensity: 1.2,
  });
  const matteMaterial = new MeshStandardMaterial({ color: 0x444444 });
  const matteMesh = new Mesh(new BoxGeometry(0.5, 0.5, 0.5), matteMaterial);
  visual.add(matteMesh);
  root.add(partGroup);

  const handle = system.addPart(partGroup, { object: visual });

  // Glowing material was cloned; non-glowing material was left shared as-is.
  expect(mesh.material).not.toBe(sourceMaterial);
  expect(matteMesh.material).toBe(matteMaterial);
  const clonedMaterial = requireStandardMaterial(mesh);

  // Before any PartLight is applied, null preserves the model's original glow.
  root.updateMatrixWorld(true);
  system.setPartLight(handle, null, true);
  system.update(0, camera, focus);
  expect(clonedMaterial.emissive.getHex()).toBe(0x00ffff);
  expect(clonedMaterial.emissiveIntensity).toBe(1.2);
  expect(getActiveLights(root)).toHaveLength(0);

  // Turn red PartLight on.
  system.setPartLight(
    handle,
    { color: "#ff1100", strength: 1.5, range: 8, flashing: false },
    true,
  );
  system.update(1, camera, focus);
  const redIntensity = clonedMaterial.emissiveIntensity;
  expect(clonedMaterial.emissive.getHex()).toBe(0xff1100);
  expect(redIntensity).toBeGreaterThan(0);
  expect(sourceMaterial.emissive.getHex()).toBe(0x00ffff);

  // Switch color to green at lower strength; emissive intensity scales proportionally.
  system.setPartLight(
    handle,
    { color: "#00ff22", strength: 1.0, range: 6, flashing: false },
    true,
  );
  system.update(2, camera, focus);
  expect(clonedMaterial.emissive.getHex()).toBe(0x00ff22);
  expect(clonedMaterial.emissiveIntensity).toBeGreaterThan(0);
  expect(redIntensity / clonedMaterial.emissiveIntensity).toBeCloseTo(1.5, 5);

  // Turn off after being controlled: darkens to 0 instead of restoring cyan.
  system.setPartLight(handle, null, true);
  system.update(3, camera, focus);
  expect(clonedMaterial.emissiveIntensity).toBe(0);
  expect(getActiveLights(root)).toHaveLength(0);

  system.dispose();
});

test("clones shared glowing materials once per Part including multi-material arrays and caches luminance masks across Parts", () => {
  const root = new Group();
  const builtMasks: Texture[] = [];
  let maskBuildCalls = 0;
  const createLuminanceMask: LuminanceMaskBuilder = () => {
    maskBuildCalls += 1;
    const mask = new Texture();
    builtMasks.push(mask);
    return mask;
  };

  const system = createPartLightSystem(root, { createLuminanceMask });
  const camera = createTestCamera();
  const focus = new Vector3(0, 0, 0);

  const sharedEmissiveMap = new Texture();
  const sharedGlowMat = new MeshStandardMaterial({
    emissive: 0xffffff,
    emissiveMap: sharedEmissiveMap,
    emissiveIntensity: 1,
  });
  const plainMat = new MeshStandardMaterial({ color: 0x333333 });

  // Part 1 uses the same glowing material on a single-material mesh and inside a material array.
  const meshA = new Mesh(new BoxGeometry(1, 1, 1), sharedGlowMat);
  const meshB = new Mesh(new BoxGeometry(1, 1, 1), [plainMat, sharedGlowMat]);
  const visual1 = new Group();
  visual1.add(meshA, meshB);
  const group1 = new Group();
  group1.add(visual1);

  // Part 2 uses a different material that references the same emissiveMap texture.
  const part2 = createGlowingPart({
    emissive: 0x00aaff,
    emissiveMap: sharedEmissiveMap,
    position: [3, 0, 0],
  });
  root.add(group1, part2.partGroup);

  const handle1 = system.addPart(group1, { object: visual1 });
  const handle2 = system.addPart(part2.partGroup, { object: part2.visual });

  // Same source material inside one Part shares one clone; non-glowing entry untouched.
  expect(Array.isArray(meshB.material)).toBe(true);
  const matArray = Array.isArray(meshB.material) ? meshB.material : [];
  expect(matArray[0]).toBe(plainMat);
  expect(matArray[1]).toBe(meshA.material);
  expect(meshA.material).not.toBe(sharedGlowMat);

  // Both Parts reuse the single cached luminance mask built for sharedEmissiveMap.
  expect(maskBuildCalls).toBe(1);
  expect(builtMasks).toHaveLength(1);

  system.setPartLight(
    handle1,
    { color: "#ff0000", strength: 1, range: 5, flashing: false },
    true,
  );
  system.setPartLight(
    handle2,
    { color: "#00ff00", strength: 1, range: 5, flashing: false },
    true,
  );
  root.updateMatrixWorld(true);
  system.update(1, camera, focus);

  expect(requireStandardMaterial(meshA).emissiveMap).toBe(builtMasks[0]);
  expect(requireStandardMaterial(part2.mesh).emissiveMap).toBe(builtMasks[0]);

  system.dispose();
});

test("falls back to the original emissiveMap without retrying when createLuminanceMask returns null", () => {
  let nullCalls = 0;
  const root = new Group();
  const system = createPartLightSystem(root, {
    createLuminanceMask() {
      nullCalls += 1;
      return null;
    },
  });
  const camera = createTestCamera();
  const focus = new Vector3(0, 0, 0);

  const unbuildableMap = new Texture();
  const partA = createGlowingPart({ emissiveMap: unbuildableMap });
  const partB = createGlowingPart({ emissiveMap: unbuildableMap });
  root.add(partA.partGroup, partB.partGroup);
  const handleA = system.addPart(partA.partGroup, { object: partA.visual });
  system.addPart(partB.partGroup, { object: partB.visual });

  expect(nullCalls).toBe(1);

  system.setPartLight(
    handleA,
    { color: "#ff0000", strength: 1, range: 5, flashing: false },
    true,
  );
  root.updateMatrixWorld(true);
  system.update(1, camera, focus);
  expect(requireStandardMaterial(partA.mesh).emissiveMap).toBe(unbuildableMap);

  system.dispose();
});

test("flashing lights follow a deterministic 60-step cycle (on for [0, 30), off for [30, 60))", () => {
  const root = new Group();
  const system = createPartLightSystem(root);
  const camera = createTestCamera();
  const focus = new Vector3(0, 0, 0);

  const { partGroup, visual, mesh } = createGlowingPart({});
  root.add(partGroup);
  const handle = system.addPart(partGroup, { object: visual });
  const mat = requireStandardMaterial(mesh);

  system.setPartLight(
    handle,
    { color: "#ff4400", strength: 2, range: 8, flashing: true },
    true,
  );
  root.updateMatrixWorld(true);

  let onEmissiveIntensity: number | undefined;
  let onLightIntensity: number | undefined;
  for (const onStep of [0, 15, 29.5, 60, 120.25]) {
    system.update(onStep, camera, focus);
    expect(mat.emissiveIntensity).toBeGreaterThan(0);
    const activeLights = getActiveLights(root);
    expect(activeLights).toHaveLength(1);
    const lightIntensity = activeLights[0]!.intensity;
    expect(lightIntensity).toBeGreaterThan(0);
    onEmissiveIntensity ??= mat.emissiveIntensity;
    onLightIntensity ??= lightIntensity;
    expect(mat.emissiveIntensity).toBeCloseTo(onEmissiveIntensity, 5);
    expect(lightIntensity).toBeCloseTo(onLightIntensity, 5);
  }

  for (const offStep of [30, 45, 59.9, 90, 150]) {
    system.update(offStep, camera, focus);
    expect(mat.emissiveIntensity).toBe(0);
    expect(getActiveLights(root)).toHaveLength(0);
  }

  system.dispose();
});

test("culls lights outside the frustum, ranks by distance-weighted score, and caps PointLights at 8 while all Parts still glow", () => {
  const root = new Group();
  const system = createPartLightSystem(root);
  const camera = createTestCamera(10);
  const focus = new Vector3(0, 0, 0);

  // One light far outside the frustum (x = 50, range = 4) must be culled despite huge strength.
  const outOfView = createGlowingPart({ position: [50, 0, 0] });
  root.add(outOfView.partGroup);
  const outHandle = system.addPart(outOfView.partGroup, {
    object: outOfView.visual,
  });
  system.setPartLight(
    outHandle,
    { color: "#ffff00", strength: 100, range: 4, flashing: false },
    true,
  );

  // 8 strong/near blue lights that should fill the entire 8-light pool.
  const blueParts = Array.from({ length: 8 }, (_, i) => {
    const part = createGlowingPart({ position: [i - 3.5, 0, 0] });
    root.add(part.partGroup);
    const handle = system.addPart(part.partGroup, { object: part.visual });
    system.setPartLight(
      handle,
      { color: "#0044ff", strength: 2, range: 8, flashing: false },
      true,
    );
    return part;
  });

  // 4 weaker/farther red lights in view that should still glow red even without a pooled PointLight.
  const redParts = Array.from({ length: 4 }, (_, i) => {
    const part = createGlowingPart({ position: [i - 1.5, 0, 6] });
    root.add(part.partGroup);
    const handle = system.addPart(part.partGroup, { object: part.visual });
    system.setPartLight(
      handle,
      { color: "#ff0022", strength: 0.5, range: 3, flashing: false },
      true,
    );
    return part;
  });

  root.updateMatrixWorld(true);
  system.update(1, camera, focus);

  const activeLights = getActiveLights(root);
  expect(getPooledLights(root)).toHaveLength(8);
  expect(activeLights).toHaveLength(8);
  for (const light of activeLights) {
    expect(light.color.getHex()).toBe(0x0044ff);
  }

  // All 8 blue Parts and all 4 overflow red Parts glow in their assigned colors.
  for (const part of blueParts) {
    const mat = requireStandardMaterial(part.mesh);
    expect(mat.emissive.getHex()).toBe(0x0044ff);
    expect(mat.emissiveIntensity).toBeGreaterThan(0);
  }
  for (const part of redParts) {
    const mat = requireStandardMaterial(part.mesh);
    expect(mat.emissive.getHex()).toBe(0xff0022);
    expect(mat.emissiveIntensity).toBeGreaterThan(0);
  }

  // Moving the focus point next to a previously distant strong light lets distance weighting promote it.
  const farWinner = createGlowingPart({ position: [0, 0, 8] });
  root.add(farWinner.partGroup);
  const farHandle = system.addPart(farWinner.partGroup, {
    object: farWinner.visual,
  });
  system.setPartLight(
    farHandle,
    { color: "#00ffaa", strength: 2, range: 8, flashing: false },
    true,
  );

  root.updateMatrixWorld(true);
  system.update(2, camera, new Vector3(0, 0, 8));

  const colorsNearZ8 = getActiveLights(root).map((l) => l.color.getHex());
  expect(colorsNearZ8).toContain(0x00ffaa);

  system.dispose();
});

test("clamps model-less Part light height to floor minimum while keeping elevated and modeled Parts at their true height", () => {
  const root = new Group();
  const system = createPartLightSystem(root);
  const camera = createTestCamera();
  const focus = new Vector3(0, 0, 0);

  // Model-less Part at y = 0 clamps to y = 0.25.
  const floorGroup = new Group();
  floorGroup.position.set(-2, 0, 0);
  root.add(floorGroup);
  const floorHandle = system.addPart(floorGroup);
  system.setPartLight(
    floorHandle,
    { color: "#ff0000", strength: 1, range: 5, flashing: false },
    true,
  );

  // Model-less Part above the floor keeps its higher y = 1.75.
  const elevatedGroup = new Group();
  elevatedGroup.position.set(2, 1.75, 0);
  root.add(elevatedGroup);
  const elevatedHandle = system.addPart(elevatedGroup);
  system.setPartLight(
    elevatedHandle,
    { color: "#00ff00", strength: 1, range: 5, flashing: false },
    true,
  );

  // Modeled Part with a low box (height 0.1, center y = 0.05) under a translated ancestor
  // whose matrixWorld has not been updated yet keeps its true local center without ancestor drift.
  const parentGroup = new Group();
  parentGroup.position.set(3, 0, 1);
  const lowModeled = createGlowingPart({ height: 0.1, position: [0, 0, 1] });
  parentGroup.add(lowModeled.partGroup);
  root.add(parentGroup);
  const lowHandle = system.addPart(lowModeled.partGroup, {
    object: lowModeled.visual,
  });
  system.setPartLight(
    lowHandle,
    { color: "#0000ff", strength: 1, range: 5, flashing: false },
    true,
  );

  root.updateMatrixWorld(true);
  system.update(1, camera, focus);

  const byColor = new Map(
    getActiveLights(root).map((light) => [light.color.getHex(), light]),
  );
  expect(byColor.get(0xff0000)?.position.y).toBeCloseTo(0.25, 5);
  expect(byColor.get(0x00ff00)?.position.y).toBeCloseTo(1.75, 5);
  expect(byColor.get(0x0000ff)?.position.x).toBeCloseTo(3, 5);
  expect(byColor.get(0x0000ff)?.position.y).toBeCloseTo(0.05, 5);
  expect(byColor.get(0x0000ff)?.position.z).toBeCloseTo(2, 5);

  system.dispose();
});

test("excludes invisible Parts and zero-range/zero-strength lights from pooled PointLights", () => {
  const root = new Group();
  const system = createPartLightSystem(root);
  const camera = createTestCamera();
  const focus = new Vector3(0, 0, 0);

  const hidden = createGlowingPart({ position: [0, 0, 0] });
  const zeroRange = createGlowingPart({ position: [1, 0, 0] });
  const zeroStrength = createGlowingPart({ position: [2, 0, 0] });
  root.add(hidden.partGroup, zeroRange.partGroup, zeroStrength.partGroup);

  const hHidden = system.addPart(hidden.partGroup, { object: hidden.visual });
  const hZeroRange = system.addPart(zeroRange.partGroup, {
    object: zeroRange.visual,
  });
  const hZeroStrength = system.addPart(zeroStrength.partGroup, {
    object: zeroStrength.visual,
  });

  system.setPartLight(
    hHidden,
    { color: "#ff0000", strength: 2, range: 8, flashing: false },
    false,
  );
  system.setPartLight(
    hZeroRange,
    { color: "#00ff00", strength: 2, range: 0, flashing: false },
    true,
  );
  system.setPartLight(
    hZeroStrength,
    { color: "#0000ff", strength: 0, range: 8, flashing: false },
    true,
  );

  root.updateMatrixWorld(true);
  system.update(1, camera, focus);
  expect(getActiveLights(root)).toHaveLength(0);

  // Making the hidden Part visible enables its PointLight.
  system.setPartLight(
    hHidden,
    { color: "#ff0000", strength: 2, range: 8, flashing: false },
    true,
  );
  system.update(2, camera, focus);
  expect(getActiveLights(root)).toHaveLength(1);
  expect(getActiveLights(root)[0]?.color.getHex()).toBe(0xff0000);

  system.dispose();
});

test("removePart and dispose clean up cloned materials, created masks, and pooled PointLights without disposing original textures", () => {
  const root = new Group();
  const createdMasks: Texture[] = [];
  const system = createPartLightSystem(root, {
    createLuminanceMask() {
      const mask = new Texture();
      createdMasks.push(mask);
      return mask;
    },
  });
  const camera = createTestCamera();
  const focus = new Vector3(0, 0, 0);

  const originalMap = new Texture();
  let originalMapDisposed = 0;
  originalMap.addEventListener("dispose", () => {
    originalMapDisposed += 1;
  });

  const partA = createGlowingPart({ emissiveMap: originalMap });
  const partB = createGlowingPart({ emissiveMap: originalMap });
  root.add(partA.partGroup, partB.partGroup);

  const handleA = system.addPart(partA.partGroup, { object: partA.visual });
  const handleB = system.addPart(partB.partGroup, { object: partB.visual });

  let matADisposed = 0;
  requireStandardMaterial(partA.mesh).addEventListener("dispose", () => {
    matADisposed += 1;
  });
  let matBDisposed = 0;
  requireStandardMaterial(partB.mesh).addEventListener("dispose", () => {
    matBDisposed += 1;
  });
  let maskDisposed = 0;
  createdMasks[0]?.addEventListener("dispose", () => {
    maskDisposed += 1;
  });

  let lightsDisposed = 0;
  for (const light of getPooledLights(root)) {
    light.addEventListener("dispose", () => {
      lightsDisposed += 1;
    });
  }

  system.setPartLight(
    handleA,
    { color: "#ff0000", strength: 1, range: 6, flashing: false },
    true,
  );
  system.setPartLight(
    handleB,
    { color: "#00ff00", strength: 1, range: 6, flashing: false },
    true,
  );
  root.updateMatrixWorld(true);
  system.update(1, camera, focus);
  expect(getActiveLights(root)).toHaveLength(2);

  // Removing Part A disposes its cloned material once and drops it from future updates while Part B remains lit.
  system.removePart(handleA);
  system.removePart(handleA);
  expect(matADisposed).toBe(1);
  expect(matBDisposed).toBe(0);
  expect(maskDisposed).toBe(0);

  system.update(2, camera, focus);
  const remaining = getActiveLights(root);
  expect(remaining).toHaveLength(1);
  expect(remaining[0]?.color.getHex()).toBe(0x00ff00);

  // Disposing the system cleans up remaining Part B material, created masks, and all 8 PointLights.
  system.dispose();
  expect(matADisposed).toBe(1);
  expect(matBDisposed).toBe(1);
  expect(maskDisposed).toBe(1);
  expect(originalMapDisposed).toBe(0);
  expect(lightsDisposed).toBe(8);
  expect(getPooledLights(root)).toHaveLength(0);
});
