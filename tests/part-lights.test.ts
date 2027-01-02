import {
  BoxGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  OrthographicCamera,
  PointLight,
  Vector3,
} from "three";
import { expect, test } from "vitest";
import { createPartLightSystem } from "../src/rendering/part-lights.ts";

function createTestCamera(): OrthographicCamera {
  const camera = new OrthographicCamera(-10, 10, 10, -10, 0.1, 100);
  camera.position.set(0, 10, 10);
  camera.lookAt(0, 0, 0);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  return camera;
}

function getPooledLights(root: Group): PointLight[] {
  return root.children.filter((child) => child instanceof PointLight);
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

  const handle = system.addPart(partGroup, visual, true);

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
  const activeLights = getPooledLights(root).filter((l) => l.intensity > 0);
  expect(activeLights).toHaveLength(1);
  expect(activeLights[0]?.color.getHex()).toBe(0x00ff22);

  // Turn the PartLight off: placeholder must stay bright magenta, not darkened.
  system.setPartLight(handle, null, true);
  system.update(2, camera, focus);

  expect(mesh.material).toBe(placeholderMaterial);
  expect(placeholderMaterial.emissive.getHex()).toBe(0xff00ff);
  expect(placeholderMaterial.emissiveIntensity).toBe(0.75);
  expect(getPooledLights(root).filter((l) => l.intensity > 0)).toHaveLength(0);

  system.dispose();
});
