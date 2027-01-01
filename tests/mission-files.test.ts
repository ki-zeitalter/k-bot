import { describe, expect, test } from "vitest";
import { collectUsedAssets, readMission } from "../src/mission-files/index.ts";
import { ANDROID_DEFINITION_ID } from "../src/simulation/index.ts";

function minimalMissionJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    formatVersion: 1,
    id: "0b6c1f0e-5f0f-4c43-9a55-0c8d3f6a1b11",
    title: "Key card",
    description: "A locked door and a camera.",
    goal: "Get through the door.",
    author: "Somebody",
    bounds: { minX: 0, minZ: 0, maxX: 20, maxZ: 12 },
    light: {
      surroundings: { color: "#8fa8c8", strength: 1 },
      main: {
        direction: { x: -1, y: -2, z: -1 },
        color: "#ffffff",
        strength: 1,
      },
    },
    floor: {
      type: "metal-plate",
      tiles: [],
    },
    definitions: {},
    objects: [
      {
        id: "android-1",
        definition: ANDROID_DEFINITION_ID,
        position: { x: 2, y: 0, z: 3 },
      },
    ],
    ...overrides,
  });
}

describe("readMission", () => {
  test("reads a full version 1 Mission including fields that take effect later", () => {
    const json = minimalMissionJson({
      basedOn: {
        id: "11111111-1111-4111-8111-111111111111",
        title: "Original",
        author: "First",
      },
      backgroundSound: "station-hum",
      floor: {
        type: "metal-plate",
        tiles: [{ x: 3, z: 4, type: "grating", rotation: 90 }],
      },
      definitions: {
        "sliding-door": {
          name: "Sliding door",
          origin: { name: "sliding-door", version: 1 },
          parts: {
            leaf: {
              position: { x: 0, y: 0, z: 0 },
              rotation: 0,
              model: "door-leaf",
              shapes: [
                {
                  kind: "box",
                  position: { x: 0, y: 1.15, z: 0 },
                  rotation: 0,
                  size: { x: 2, y: 2.3, z: 0.12 },
                },
                {
                  kind: "wedge",
                  position: { x: 0, y: 0.5, z: 1 },
                  rotation: 90,
                  size: { x: 1, y: 1, z: 2 },
                },
              ],
              blocks: true,
              blocksView: true,
              walkable: false,
              routesLeadThrough: true,
              floorType: null,
              light: {
                color: "#00ffff",
                strength: 1.5,
                range: 4,
                flashing: false,
              },
            },
          },
          builtIn: { locked: false },
          properties: {
            opener: { type: "reference", default: null },
            links: { type: "references", default: [] },
            staysOpen: { type: "number", default: 3 },
            label: { type: "text", default: "Door" },
            autoClose: { type: "yes/no", default: true },
            mode: {
              type: "choice",
              options: ["normal", "secure"],
              default: "normal",
            },
            tint: { type: "color", default: "#ffffff" },
            chime: { type: "asset", default: "door-sound" },
          },
          actions: {
            open: {
              label: "Open",
              player: false,
              available: true,
              values: {
                speed: { type: "number", default: 1 },
              },
            },
          },
          code: ['action("open", () => behave(open));'],
        },
        button: {
          name: "Button",
          parts: {
            pad: {
              position: { x: 0, y: 1, z: 0 },
              rotation: 0,
              model: null,
              shapes: [],
              blocks: false,
              blocksView: false,
              walkable: false,
              routesLeadThrough: false,
              floorType: null,
              light: null,
            },
          },
          builtIn: {},
          properties: {},
          actions: {},
          code: [],
        },
      },
      objects: [
        {
          id: "android-1",
          definition: "android",
          position: { x: 1, y: 0, z: 2 },
          rotation: 90,
        },
        {
          id: "button-1",
          definition: "button",
          position: { x: 5, y: 0, z: 5 },
        },
        {
          id: "door-1",
          definition: "sliding-door",
          name: "Storage door",
          tags: ["east"],
          position: { x: 10, y: 0, z: 5 },
          rotation: 90,
          visible: true,
          builtIn: { locked: true },
          properties: { opener: "button-1", links: ["button-1"] },
          available: { open: false },
        },
      ],
    });

    const result = readMission(json);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.warnings).toEqual([]);
    expect(result.mission.title).toBe("Key card");
    expect(result.mission.basedOn).toEqual({
      id: "11111111-1111-4111-8111-111111111111",
      title: "Original",
      author: "First",
    });
    expect(result.mission.backgroundSound).toBe("station-hum");
    expect(result.mission.floor.tiles).toEqual([
      { x: 3, z: 4, type: "grating", rotation: 90 },
    ]);

    const button = result.mission.objects.find((o) => o.id === "button-1");
    expect(button).toMatchObject({
      name: "Button",
      tags: [],
      rotation: 0,
      visible: true,
    });

    const door = result.mission.objects.find((o) => o.id === "door-1");
    expect(door?.properties).toMatchObject({
      opener: "button-1",
      links: ["button-1"],
      staysOpen: 3,
      label: "Door",
      autoClose: true,
      mode: "normal",
      tint: "#ffffff",
      chime: "door-sound",
    });
    expect(door?.available).toEqual({ open: false });
    expect(door?.builtIn).toEqual({ locked: true });
  });

  test("refuses invalid JSON and non-object roots", () => {
    expect(readMission("{ not json")).toMatchObject({ ok: false });
    expect(readMission("[]")).toMatchObject({ ok: false });
    expect(readMission("null")).toMatchObject({ ok: false });
  });

  test("refuses unsupported format versions", () => {
    const newer = readMission(minimalMissionJson({ formatVersion: 2 }));
    expect(newer.ok).toBe(false);
    if (!newer.ok) {
      expect(newer.errors.join("\n")).toMatch(/formatVersion|version/i);
    }

    const zero = readMission(minimalMissionJson({ formatVersion: 0 }));
    expect(zero.ok).toBe(false);
  });

  test("refuses missing required fields, bad bounds, and bad types", () => {
    expect(readMission(minimalMissionJson({ title: "" })).ok).toBe(false);
    expect(readMission(minimalMissionJson({ id: "" })).ok).toBe(false);
    expect(
      readMission(
        minimalMissionJson({
          bounds: { minX: 10, minZ: 0, maxX: 10, maxZ: 5 },
        }),
      ).ok,
    ).toBe(false);
    expect(
      readMission(
        minimalMissionJson({
          bounds: { minX: 0.5, minZ: 0, maxX: 10, maxZ: 5 },
        }),
      ).ok,
    ).toBe(false);
    expect(
      readMission(
        minimalMissionJson({
          floor: {
            type: "metal-plate",
            tiles: [{ x: 1, z: 1, type: "grating", rotation: 45 }],
          },
        }),
      ).ok,
    ).toBe(false);
  });

  test("refuses an instance whose definition is missing, duplicate object ids, or wrong android count", () => {
    // Missing definition
    expect(
      readMission(
        minimalMissionJson({
          objects: [
            {
              id: "android-1",
              definition: "android",
              position: { x: 0, y: 0, z: 0 },
            },
            {
              id: "crate-1",
              definition: "no-such-def",
              position: { x: 1, y: 0, z: 1 },
            },
          ],
        }),
      ).ok,
    ).toBe(false);

    // Duplicate object ids
    expect(
      readMission(
        minimalMissionJson({
          definitions: {
            crate: {
              name: "Crate",
              parts: {},
              builtIn: {},
              properties: {},
              actions: {},
              code: [],
            },
          },
          objects: [
            {
              id: "same-id",
              definition: "android",
              position: { x: 0, y: 0, z: 0 },
            },
            {
              id: "same-id",
              definition: "crate",
              position: { x: 2, y: 0, z: 2 },
            },
          ],
        }),
      ).ok,
    ).toBe(false);

    // Zero androids
    expect(readMission(minimalMissionJson({ objects: [] })).ok).toBe(false);

    // Two androids
    expect(
      readMission(
        minimalMissionJson({
          objects: [
            {
              id: "a1",
              definition: "android",
              position: { x: 0, y: 0, z: 0 },
            },
            {
              id: "a2",
              definition: "android",
              position: { x: 1, y: 0, z: 0 },
            },
          ],
        }),
      ).ok,
    ).toBe(false);

    // Redefining android in definitions
    expect(
      readMission(
        minimalMissionJson({
          definitions: {
            android: {
              name: "Custom android",
              parts: {},
              builtIn: {},
              properties: {},
              actions: {},
              code: [],
            },
          },
        }),
      ).ok,
    ).toBe(false);
  });

  test("logs warnings without refusing for unknown properties or broken references", () => {
    const result = readMission(
      minimalMissionJson({
        definitions: {
          door: {
            name: "Door",
            parts: {},
            builtIn: {},
            properties: {
              opener: { type: "reference", default: null },
            },
            actions: {},
            code: [],
          },
        },
        objects: [
          {
            id: "android-1",
            definition: "android",
            position: { x: 0, y: 0, z: 0 },
          },
          {
            id: "door-1",
            definition: "door",
            position: { x: 4, y: 0, z: 4 },
            properties: {
              opener: "missing-button",
              unknownProp: 42,
            },
          },
        ],
      }),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.warnings.length).toBe(2);
    expect(result.warnings.every((entry) => entry.object === "door-1")).toBe(
      true,
    );
  });
});

describe("collectUsedAssets", () => {
  test("collects models from used definitions including android, plus landing and backgroundSound", () => {
    const result = readMission(
      minimalMissionJson({
        backgroundSound: "station-hum",
        definitions: {
          crate: {
            name: "Crate",
            parts: {
              body: {
                position: { x: 0, y: 0, z: 0 },
                rotation: 0,
                model: "supply-crate",
                shapes: [],
                blocks: true,
                blocksView: true,
                walkable: false,
                routesLeadThrough: false,
                floorType: null,
                light: null,
              },
            },
            builtIn: {},
            properties: {},
            actions: {},
            code: [],
          },
          unusedDef: {
            name: "Unused",
            parts: {
              body: {
                position: { x: 0, y: 0, z: 0 },
                rotation: 0,
                model: "unused-model",
                shapes: [],
                blocks: false,
                blocksView: false,
                walkable: false,
                routesLeadThrough: false,
                floorType: null,
                light: null,
              },
            },
            builtIn: {},
            properties: {},
            actions: {},
            code: [],
          },
        },
        objects: [
          {
            id: "android-1",
            definition: "android",
            position: { x: 0, y: 0, z: 0 },
          },
          {
            id: "crate-1",
            definition: "crate",
            position: { x: 3, y: 0, z: 3 },
          },
        ],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const used = collectUsedAssets(result.mission);
    expect([...used.models].toSorted()).toEqual(["android", "supply-crate"]);
    expect([...used.sounds].toSorted()).toEqual(["landing", "station-hum"]);
  });
});
