import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";
import {
  collectUsedAssets,
  readMission,
  writeMission,
} from "../src/mission-files/index.ts";
import {
  ANDROID_DEFINITION_ID,
  DEFAULT_FLOOR_TYPE_ID,
  DEFAULT_MISSION_LIGHT,
  FLOOR_TYPES,
  resolveFloorType,
} from "../src/simulation/index.ts";

function toRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Expected JSON object");
  }
  return Object.fromEntries(Object.entries(value));
}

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

  test("refuses invalid JSON with the faulty line number, and refuses non-object roots", () => {
    const line1 = readMission("{ not json");
    expect(line1.ok).toBe(false);
    if (!line1.ok) {
      expect(line1.errors.join("\n")).toMatch(/line 1\b/i);
    }

    // V8 reports "Unexpected token ','" without a line number; readMission must still report line 3.
    const unexpectedToken = readMission('{\n  "a": 1,\n  "b": ,\n}');
    expect(unexpectedToken.ok).toBe(false);
    if (!unexpectedToken.ok) {
      expect(unexpectedToken.errors.join("\n")).toMatch(/line 3\b/i);
    }

    const trailingComma = readMission('{\n  "a": 1,\n  "b": 2,\n}');
    expect(trailingComma.ok).toBe(false);
    if (!trailingComma.ok) {
      expect(trailingComma.errors.join("\n")).toMatch(/line 4\b/i);
    }

    const truncated = readMission('{\n  "a": 1,\n  "b": 2');
    expect(truncated.ok).toBe(false);
    if (!truncated.ok) {
      expect(truncated.errors.join("\n")).toMatch(/line 3\b/i);
    }

    // Text inside the file mentioning "line 99" must not fool line reporting.
    const misleadingText = readMission('{\n  "a": , "line 99"\n}');
    expect(misleadingText.ok).toBe(false);
    if (!misleadingText.ok) {
      expect(misleadingText.errors.join("\n")).toMatch(/line 2\b/i);
      expect(misleadingText.errors.join("\n")).not.toMatch(/^line 99\b/i);
    }

    const empty = readMission("");
    expect(empty.ok).toBe(false);
    if (!empty.ok) {
      expect(empty.errors.join("\n")).toMatch(/line 1\b/i);
    }

    for (const nonObject of ["[]", "null", '"text"', "42"]) {
      const res = readMission(nonObject);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.errors.join("\n")).toMatch(/root|object/i);
      }
    }
  });

  test("refuses newer and unsupported older format versions, naming formatVersion", () => {
    const newer = readMission(minimalMissionJson({ formatVersion: 2 }));
    expect(newer.ok).toBe(false);
    if (!newer.ok) {
      expect(newer.errors.join("\n")).toMatch(/formatVersion/);
      expect(newer.errors.join("\n")).toMatch(/newer/i);
    }

    const zero = readMission(minimalMissionJson({ formatVersion: 0 }));
    expect(zero.ok).toBe(false);
    if (!zero.ok) {
      expect(zero.errors.join("\n")).toMatch(/formatVersion/);
    }

    const nonInteger = readMission(minimalMissionJson({ formatVersion: "1" }));
    expect(nonInteger.ok).toBe(false);
    if (!nonInteger.ok) {
      expect(nonInteger.errors.join("\n")).toMatch(/formatVersion/);
    }
  });

  test("converts an invented older format step by step to version 1", () => {
    const stepsTaken: number[] = [];
    const oldMission = JSON.stringify({
      formatVersion: -1,
      id: "0b6c1f0e-5f0f-4c43-9a55-0c8d3f6a1b11",
      name: "Old title",
      description: "Converted from -1.",
      goal: "Reach the exit.",
      author: "Author",
      bounds: { minX: 0, minZ: 0, maxX: 10, maxZ: 10 },
      light: {
        surroundings: { color: "#8fa8c8", strength: 1 },
        main: {
          direction: { x: -1, y: -2, z: -1 },
          color: "#ffffff",
          strength: 1,
        },
      },
      floorType: "metal-plate",
      definitions: {},
      objects: [
        {
          id: "android-1",
          definition: "android",
          position: { x: 1, y: 0, z: 1 },
        },
      ],
    });

    const result = readMission(oldMission, {
      converters: {
        [-1](raw) {
          stepsTaken.push(-1);
          const { name, ...rest } = raw;
          return { ...rest, formatVersion: 0, title: name };
        },
        [0](raw) {
          stepsTaken.push(0);
          const { floorType, ...rest } = raw;
          return {
            ...rest,
            formatVersion: 1,
            floor: { type: floorType, tiles: [] },
          };
        },
      },
    });

    expect(result.ok).toBe(true);
    expect(stepsTaken).toEqual([-1, 0]);
    if (!result.ok) return;
    expect(result.mission.formatVersion).toBe(1);
    expect(result.mission.title).toBe("Old title");
    expect(result.mission.floor).toEqual({ type: "metal-plate", tiles: [] });

    // Missing an intermediate step in the chain is refused, naming formatVersion.
    const brokenChain = readMission(oldMission, {
      converters: {
        [-1](raw) {
          return { ...raw, formatVersion: 0 };
        },
      },
    });
    expect(brokenChain.ok).toBe(false);
    if (!brokenChain.ok) {
      expect(brokenChain.errors.join("\n")).toMatch(/formatVersion/);
    }
  });

  test("refuses missing required fields, bad bounds, bad types, and bad later-spec fields with exact paths", () => {
    const cases: readonly [string, Record<string, unknown>, RegExp][] = [
      ["empty title", { title: "" }, /\btitle\b/],
      ["empty id", { id: "" }, /\bid\b/],
      ["missing goal", { goal: undefined }, /\bgoal\b/],
      [
        "inverted bounds",
        { bounds: { minX: 10, minZ: 0, maxX: 10, maxZ: 5 } },
        /\bbounds\b/,
      ],
      [
        "fractional bounds.minX",
        { bounds: { minX: 0.5, minZ: 0, maxX: 10, maxZ: 5 } },
        /bounds\.minX/,
      ],
      [
        "invalid tile rotation",
        {
          floor: {
            type: "metal-plate",
            tiles: [{ x: 1, z: 1, type: "grating", rotation: 45 }],
          },
        },
        /floor\.tiles\[0\]\.rotation/,
      ],
      [
        "negative light strength",
        {
          light: {
            surroundings: { color: "#8fa8c8", strength: -1 },
            main: {
              direction: { x: -1, y: -2, z: -1 },
              color: "#ffffff",
              strength: 1,
            },
          },
        },
        /light\.surroundings\.strength/,
      ],
      [
        "wrong form for later-spec Part flags and floorType",
        {
          definitions: {
            wall: {
              name: "Wall",
              parts: {
                slab: {
                  position: { x: 0, y: 0, z: 0 },
                  rotation: 0,
                  model: null,
                  shapes: [
                    {
                      kind: "cylinder",
                      position: { x: 0, y: 1, z: 0 },
                      rotation: 0,
                      size: { x: 1, y: 2, z: 1 },
                    },
                  ],
                  blocks: "yes",
                  blocksView: 1,
                  walkable: null,
                  routesLeadThrough: "no",
                  floorType: 123,
                  light: null,
                },
              },
              builtIn: "not-an-object",
              properties: {},
              actions: {
                use: {
                  label: "Use",
                  player: "yes",
                  available: true,
                  values: {},
                },
              },
              code: [],
            },
          },
        },
        /definitions\.wall\.parts\.slab\.blocks/,
      ],
    ];

    for (const [label, overrides, expectedPath] of cases) {
      const res = readMission(minimalMissionJson(overrides));
      expect(res.ok, label).toBe(false);
      if (!res.ok) {
        expect(res.errors.join("\n"), label).toMatch(expectedPath);
      }
    }

    // Verify all later-spec paths are individually reported on that wall case.
    const laterSpecRes = readMission(minimalMissionJson(cases.at(-1)![1]));
    expect(laterSpecRes.ok).toBe(false);
    if (!laterSpecRes.ok) {
      const joined = laterSpecRes.errors.join("\n");
      expect(joined).toMatch(
        /definitions\.wall\.parts\.slab\.shapes\[0\]\.kind/,
      );
      expect(joined).toMatch(/definitions\.wall\.parts\.slab\.blocks\b/);
      expect(joined).toMatch(/definitions\.wall\.parts\.slab\.blocksView\b/);
      expect(joined).toMatch(/definitions\.wall\.parts\.slab\.walkable\b/);
      expect(joined).toMatch(
        /definitions\.wall\.parts\.slab\.routesLeadThrough\b/,
      );
      expect(joined).toMatch(/definitions\.wall\.parts\.slab\.floorType\b/);
      expect(joined).toMatch(/definitions\.wall\.builtIn\b/);
      expect(joined).toMatch(/definitions\.wall\.actions\.use\.player\b/);
    }
  });

  test("refuses an instance whose definition is missing, duplicate object ids, wrong android count, or wrong property value type, naming the faulty place", () => {
    // Missing definition
    const missingDef = readMission(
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
    );
    expect(missingDef.ok).toBe(false);
    if (!missingDef.ok) {
      expect(missingDef.errors.join("\n")).toMatch(/objects\[1\]\.definition/);
    }

    // Duplicate object ids
    const dupId = readMission(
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
    );
    expect(dupId.ok).toBe(false);
    if (!dupId.ok) {
      expect(dupId.errors.join("\n")).toMatch(/objects\[1\]\.id/);
    }

    // Zero androids
    const noAndroid = readMission(minimalMissionJson({ objects: [] }));
    expect(noAndroid.ok).toBe(false);
    if (!noAndroid.ok) {
      expect(noAndroid.errors.join("\n")).toMatch(/\bobjects\b/);
    }

    // Two androids
    const twoAndroids = readMission(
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
    );
    expect(twoAndroids.ok).toBe(false);
    if (!twoAndroids.ok) {
      expect(twoAndroids.errors.join("\n")).toMatch(/\bobjects\b/);
    }

    // Redefining android in definitions
    const redefineAndroid = readMission(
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
    );
    expect(redefineAndroid.ok).toBe(false);
    if (!redefineAndroid.ok) {
      expect(redefineAndroid.errors.join("\n")).toMatch(/definitions\.android/);
    }

    // Wrong type for a declared property on an instance
    const badPropValue = readMission(
      minimalMissionJson({
        definitions: {
          door: {
            name: "Door",
            parts: {},
            builtIn: {},
            properties: {
              staysOpen: { type: "number", default: 3 },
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
            position: { x: 2, y: 0, z: 2 },
            properties: { staysOpen: "three" },
          },
        ],
      }),
    );
    expect(badPropValue.ok).toBe(false);
    if (!badPropValue.ok) {
      expect(badPropValue.errors.join("\n")).toMatch(
        /objects\[1\]\.properties\.staysOpen/,
      );
    }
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
              linked: { type: "references", default: [] },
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
              linked: ["android-1", "missing-alarm"],
              unknownProp: 42,
            },
          },
        ],
      }),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.warnings).toHaveLength(3);
    expect(result.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          step: 0,
          kind: "warning",
          object: "door-1",
          definition: "door",
          text: expect.stringMatching(/unknownProp/),
        }),
        expect.objectContaining({
          step: 0,
          kind: "warning",
          object: "door-1",
          definition: "door",
          text: expect.stringMatching(/missing-button/),
        }),
        expect.objectContaining({
          step: 0,
          kind: "warning",
          object: "door-1",
          definition: "door",
          text: expect.stringMatching(/missing-alarm/),
        }),
      ]),
    );
  });

  test("logs warnings without refusing for missing Floor Types while accepting the built-in ones", () => {
    const validFloors = readMission(
      minimalMissionJson({
        floor: {
          type: "metal-plate",
          tiles: [
            { x: 0, z: 0, type: "carpet", rotation: 0 },
            { x: 1, z: 0, type: "grating", rotation: 90 },
          ],
        },
        definitions: {
          platform: {
            name: "Platform",
            parts: {
              top: {
                position: { x: 0, y: 0, z: 0 },
                rotation: 0,
                model: null,
                shapes: [],
                blocks: true,
                blocksView: false,
                walkable: true,
                routesLeadThrough: false,
                floorType: "carpet",
                light: null,
              },
            },
            builtIn: {},
            properties: {},
            actions: {},
            code: [],
          },
        },
      }),
    );
    expect(validFloors.ok).toBe(true);
    if (!validFloors.ok) return;
    expect(validFloors.warnings).toEqual([]);

    const missingFloors = readMission(
      minimalMissionJson({
        floor: {
          type: "lava-floor",
          tiles: [{ x: 2, z: 3, type: "ice-tile", rotation: 180 }],
        },
        definitions: {
          platform: {
            name: "Platform",
            parts: {
              top: {
                position: { x: 0, y: 0, z: 0 },
                rotation: 0,
                model: null,
                shapes: [],
                blocks: true,
                blocksView: false,
                walkable: true,
                routesLeadThrough: false,
                floorType: "marble",
                light: null,
              },
            },
            builtIn: {},
            properties: {},
            actions: {},
            code: [],
          },
        },
      }),
    );
    expect(missingFloors.ok).toBe(true);
    if (!missingFloors.ok) return;
    expect(missingFloors.warnings).toHaveLength(3);
    expect(missingFloors.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          step: 0,
          kind: "warning",
          text: expect.stringMatching(/lava-floor/),
        }),
        expect.objectContaining({
          step: 0,
          kind: "warning",
          text: expect.stringMatching(/ice-tile/),
        }),
        expect.objectContaining({
          step: 0,
          kind: "warning",
          definition: "platform",
          text: expect.stringMatching(/marble/),
        }),
      ]),
    );
  });

  test("logs warnings without refusing for missing Assets when knownAssets is provided", () => {
    const knownAssets = new Map<
      string,
      { readonly kind: "model" | "sound" | "image" }
    >([
      ["android", { kind: "model" }],
      ["supply-crate", { kind: "model" }],
      ["station-hum", { kind: "sound" }],
    ]);

    const result = readMission(
      minimalMissionJson({
        backgroundSound: "missing-hum",
        definitions: {
          gadget: {
            name: "Gadget",
            parts: {
              body: {
                position: { x: 0, y: 0, z: 0 },
                rotation: 0,
                model: "missing-model",
                shapes: [],
                blocks: false,
                blocksView: false,
                walkable: false,
                routesLeadThrough: false,
                floorType: null,
                light: null,
              },
              wrongKind: {
                position: { x: 0, y: 0, z: 0 },
                rotation: 0,
                model: "station-hum",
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
            properties: {
              chime: { type: "asset", default: "missing-default-asset" },
              overrideSound: { type: "asset", default: "station-hum" },
            },
            actions: {
              ring: {
                label: "Ring",
                player: false,
                available: true,
                values: {
                  clip: { type: "asset", default: "missing-action-asset" },
                },
              },
            },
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
            id: "gadget-1",
            definition: "gadget",
            position: { x: 2, y: 0, z: 2 },
            properties: {
              overrideSound: "missing-instance-asset",
            },
          },
        ],
      }),
      { knownAssets },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          step: 0,
          kind: "warning",
          text: expect.stringMatching(/missing-hum/),
        }),
        expect.objectContaining({
          step: 0,
          kind: "warning",
          definition: "gadget",
          text: expect.stringMatching(/missing-model/),
        }),
        expect.objectContaining({
          step: 0,
          kind: "warning",
          definition: "gadget",
          text: expect.stringMatching(/station-hum/),
        }),
        expect.objectContaining({
          step: 0,
          kind: "warning",
          definition: "gadget",
          text: expect.stringMatching(/missing-default-asset/),
        }),
        expect.objectContaining({
          step: 0,
          kind: "warning",
          definition: "gadget",
          text: expect.stringMatching(/missing-action-asset/),
        }),
        expect.objectContaining({
          step: 0,
          kind: "warning",
          object: "gadget-1",
          definition: "gadget",
          text: expect.stringMatching(/missing-instance-asset/),
        }),
      ]),
    );
    expect(result.warnings).toHaveLength(6);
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

  test("collects sound and model Assets named in asset Properties and string literals in Object Code of used definitions", () => {
    const result = readMission(
      minimalMissionJson({
        definitions: {
          beacon: {
            name: "Beacon",
            parts: {},
            builtIn: {},
            properties: {
              chime: { type: "asset", default: "overridden-default-sound" },
              kept: { type: "asset", default: "door-sound" },
            },
            actions: {
              ping: {
                label: "Ping",
                player: false,
                available: true,
                values: {
                  tone: { type: "asset", default: "action-default-sound" },
                },
              },
            },
            code: [
              '// comment mentioning "unused-sound" should be ignored',
              "on(MISSION_STARTED, () => {",
              '  self.playSound("click");',
              "  self.sound = 'siren';",
              "  log(`not-an-asset`);",
              "});",
            ],
          },
          unusedDef: {
            name: "Unused",
            parts: {},
            builtIn: {},
            properties: {
              chime: { type: "asset", default: "unused-sound" },
            },
            actions: {},
            code: ['self.playSound("unused-sound");'],
          },
        },
        objects: [
          {
            id: "android-1",
            definition: "android",
            position: { x: 0, y: 0, z: 0 },
          },
          {
            id: "beacon-1",
            definition: "beacon",
            position: { x: 2, y: 0, z: 0 },
            properties: { chime: "extra-sound" },
          },
        ],
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const catalog = new Map<string, { readonly kind: "model" | "sound" }>([
      ["android", { kind: "model" }],
      ["click", { kind: "sound" }],
      ["siren", { kind: "sound" }],
      ["door-sound", { kind: "sound" }],
      ["action-default-sound", { kind: "sound" }],
      ["overridden-default-sound", { kind: "sound" }],
      ["extra-sound", { kind: "sound" }],
      ["unused-sound", { kind: "sound" }],
    ]);
    const used = collectUsedAssets(result.mission, catalog);
    expect([...used.models].toSorted()).toEqual(["android"]);
    expect([...used.sounds].toSorted()).toEqual([
      "action-default-sound",
      "click",
      "door-sound",
      "extra-sound",
      "landing",
      "siren",
    ]);
    expect([...used.textures].toSorted()).toEqual(["floor-metal-plate"]);
  });

  test("collects Floor Type textures used within Mission bounds and resolves missing types to basic or metal-plate", () => {
    const knownTiles = readMission(
      minimalMissionJson({
        bounds: { minX: 0, minZ: 0, maxX: 4, maxZ: 4 },
        floor: {
          type: "carpet",
          tiles: [
            { x: 1, z: 1, type: "grating", rotation: 90 },
            // Out of bounds: must not trigger downloading metal-plate texture.
            { x: 4, z: 0, type: "metal-plate", rotation: 0 },
            { x: -1, z: 2, type: "metal-plate", rotation: 0 },
          ],
        },
      }),
    );
    expect(knownTiles.ok).toBe(true);
    if (!knownTiles.ok) return;
    expect(
      [...collectUsedAssets(knownTiles.mission).textures].toSorted(),
    ).toEqual(["floor-carpet", "floor-grating"]);

    // Unknown basic Floor Type falls back to metal-plate; unknown tile falls back to that too.
    const unknownBase = readMission(
      minimalMissionJson({
        bounds: { minX: 0, minZ: 0, maxX: 4, maxZ: 4 },
        floor: {
          type: "obsidian",
          tiles: [{ x: 0, z: 0, type: "marble", rotation: 180 }],
        },
      }),
    );
    expect(unknownBase.ok).toBe(true);
    if (!unknownBase.ok) return;
    expect(
      [...collectUsedAssets(unknownBase.mission).textures].toSorted(),
    ).toEqual(["floor-metal-plate"]);

    // Completely covered bounds or overwritten tile coordinates omit unused textures (ADR 0019).
    const fullyOverridden = readMission(
      minimalMissionJson({
        bounds: { minX: 0, minZ: 0, maxX: 2, maxZ: 1 },
        floor: {
          type: "metal-plate",
          tiles: [
            { x: 0, z: 0, type: "carpet", rotation: 0 },
            { x: 0, z: 0, type: "grating", rotation: 90 },
            { x: 1, z: 0, type: "grating", rotation: 0 },
          ],
        },
      }),
    );
    expect(fullyOverridden.ok).toBe(true);
    if (!fullyOverridden.ok) return;
    expect(
      [...collectUsedAssets(fullyOverridden.mission).textures].toSorted(),
    ).toEqual(["floor-grating"]);
  });
});

describe("FLOOR_TYPES and DEFAULT_MISSION_LIGHT", () => {
  test("defines metal-plate, carpet and grating with texture, step sounds and step carry distances", () => {
    expect(DEFAULT_FLOOR_TYPE_ID).toBe("metal-plate");
    expect(FLOOR_TYPES).toEqual([
      {
        id: "metal-plate",
        name: "Metal plate",
        texture: "floor-metal-plate",
        stepSounds: [],
        stepCarry: 1,
      },
      {
        id: "carpet",
        name: "Carpet",
        texture: "floor-carpet",
        stepSounds: [],
        stepCarry: 0.35,
      },
      {
        id: "grating",
        name: "Grating",
        texture: "floor-grating",
        stepSounds: [],
        stepCarry: 1.6,
      },
    ]);

    expect(resolveFloorType("carpet").id).toBe("carpet");
    expect(resolveFloorType("missing-tile", "carpet").id).toBe("carpet");
    expect(resolveFloorType("missing-tile", "missing-base").id).toBe(
      "metal-plate",
    );
    expect(resolveFloorType("missing-base").id).toBe("metal-plate");
  });

  test("readMission defaults omitted light to today's night look", () => {
    const raw = toRecord(JSON.parse(minimalMissionJson()));
    delete raw["light"];
    const result = readMission(raw);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.mission.light).toEqual(DEFAULT_MISSION_LIGHT);
    expect(DEFAULT_MISSION_LIGHT).toEqual({
      surroundings: { color: "#5f7f9f", strength: 0.5 },
      main: {
        direction: { x: 12, y: -20, z: -6 },
        color: "#8fb4e0",
        strength: 0.9,
      },
    });
  });
});

describe("writeMission", () => {
  test("writes in fixed order with one value per line, Object Code as a list of lines, and round-trips without difference", () => {
    // Provide keys in deliberately shuffled order to verify canonical ordering.
    const shuffledInput = JSON.stringify({
      objects: [
        {
          id: "z-door",
          definition: "sliding-door",
          name: "East door",
          tags: ["east", "locked"],
          position: { z: 5, y: 0, x: 10 },
          rotation: 90,
          visible: false,
          builtIn: { locked: true, weight: 2 },
          properties: {
            staysOpen: 3, // equals definition default -> omitted on write
            opener: "a-button",
          },
          available: {
            open: true, // equals definition default -> omitted on write
            close: false,
          },
        },
        {
          id: "a-button",
          definition: "button",
          name: "Button", // equals definition name -> omitted on write
          tags: [],
          position: { x: 2, y: 0, z: 3 },
          rotation: 0,
          visible: true,
          builtIn: {},
          properties: {},
          available: {},
        },
        {
          id: "android-1",
          definition: "android",
          position: { x: 0, y: 0, z: 0 },
          rotation: 180,
        },
      ],
      definitions: {
        "sliding-door": {
          code: ["on(MISSION_STARTED, () => {", '  log("ready");', "});"],
          actions: {
            open: {
              values: {
                speed: { default: 1, type: "number" },
              },
              available: true,
              player: false,
              label: "Open",
            },
            close: {
              label: "Close",
              player: false,
              available: true,
              values: {},
            },
          },
          properties: {
            staysOpen: { default: 3, type: "number" },
            opener: { default: null, type: "reference" },
            mode: {
              default: "normal",
              options: ["normal", "secure"],
              type: "choice",
            },
          },
          builtIn: { locked: false, weight: 2 },
          parts: {
            leaf: {
              light: {
                flashing: false,
                range: 4,
                strength: 1.5,
                color: "#00ffff",
              },
              floorType: null,
              routesLeadThrough: true,
              walkable: false,
              blocksView: true,
              blocks: true,
              shapes: [
                {
                  size: { z: 0.12, y: 2.3, x: 2 },
                  rotation: 0,
                  position: { z: 0, y: 1.15, x: 0 },
                  kind: "box",
                },
              ],
              model: "supply-crate",
              rotation: 0,
              position: { z: 0, y: 0, x: 0 },
            },
          },
          origin: { version: 1, name: "sliding-door" },
          name: "Sliding door",
        },
        button: {
          name: "Button",
          parts: {},
          builtIn: {},
          properties: {},
          actions: {},
          code: [],
        },
      },
      floor: {
        tiles: [{ rotation: 90, type: "grating", z: 4, x: 3 }],
        type: "metal-plate",
      },
      light: {
        main: {
          strength: 1,
          color: "#ffffff",
          direction: { z: -1, y: -2, x: -1 },
        },
        surroundings: { strength: 1, color: "#8fa8c8" },
      },
      backgroundSound: "station-hum",
      bounds: { maxZ: 12, maxX: 20, minZ: 0, minX: 0 },
      basedOn: { author: "First", title: "Original", id: "orig-1" },
      author: "Somebody",
      goal: "Get through the door.",
      description: "A locked door.",
      title: "Key card",
      id: "0b6c1f0e-5f0f-4c43-9a55-0c8d3f6a1b11",
      formatVersion: 1,
    });

    const firstRead = readMission(shuffledInput);
    expect(firstRead.ok).toBe(true);
    if (!firstRead.ok) return;

    const written = writeMission(firstRead.mission);
    const secondRead = readMission(written);
    expect(secondRead.ok).toBe(true);
    if (!secondRead.ok) return;

    // Reading and writing again makes no difference.
    expect(secondRead.mission).toEqual(firstRead.mission);
    expect(writeMission(secondRead.mission)).toBe(written);

    // Fixed root key order.
    const parsedWritten = toRecord(JSON.parse(written));
    expect(Object.keys(parsedWritten)).toEqual([
      "formatVersion",
      "id",
      "title",
      "description",
      "goal",
      "author",
      "basedOn",
      "bounds",
      "backgroundSound",
      "light",
      "floor",
      "definitions",
      "objects",
    ]);

    // Definitions are sorted alphabetically, while objects keep their file order.
    expect(Object.keys(toRecord(parsedWritten["definitions"]))).toEqual([
      "button",
      "sliding-door",
    ]);
    const writtenObjects = Array.isArray(parsedWritten["objects"])
      ? parsedWritten["objects"].map(toRecord)
      : [];
    expect(writtenObjects.map((o) => o["id"])).toEqual([
      "z-door",
      "a-button",
      "android-1",
    ]);

    // Optional fields equal to the definition are omitted on instances.
    const writtenButton = writtenObjects[1]!;
    expect(Object.keys(writtenButton)).toEqual([
      "id",
      "definition",
      "position",
      "rotation",
    ]);
    const writtenDoor = writtenObjects[0]!;
    expect(writtenDoor["properties"]).toEqual({ opener: "a-button" });
    expect(writtenDoor["available"]).toEqual({ close: false });
    expect(writtenDoor["builtIn"]).toEqual({ locked: true });

    // Object Code is written as one line per array element.
    expect(written).toContain(
      '"code": [\n        "on(MISSION_STARTED, () => {",\n        "  log(\\"ready\\");",\n        "});"\n      ]',
    );
  });

  test("reading and writing the repository Mission files produces identical text", () => {
    for (const file of [
      "missions/alarm-beacon.json",
      "missions/automatic-door.json",
      "missions/station-yard.json",
    ]) {
      const original = readFileSync(resolve(file), "utf8");
      const parsed = readMission(original);
      expect(parsed.ok, file).toBe(true);
      if (!parsed.ok) continue;
      expect(writeMission(parsed.mission), file).toBe(original);
    }
  });

  test("mission-files works directly in plain Node without a browser or Vite", () => {
    const output = execFileSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        [
          'import { readFileSync } from "node:fs";',
          'import { readMission, writeMission } from "./src/mission-files/index.ts";',
          'const raw = readFileSync("missions/automatic-door.json", "utf8");',
          'const res = readMission(raw, { knownAssets: new Set(["supply-crate", "station-hum"]) });',
          "if (!res.ok || res.warnings.length > 0) process.exit(1);",
          "if (writeMission(res.mission) !== raw) process.exit(2);",
          "console.log(res.mission.title);",
        ].join("\n"),
      ],
      { encoding: "utf8" },
    );
    expect(output.trim()).toBe("Automatic door");
  });
});
