// PROTOTYPE. The Mission of the acceptance test, as plain data.
// "only for events": Properties that exist only to remember where the code was.
export function makeMission(style, code, api) {
  const memory = (properties) => (style === "events" ? properties : {});
  return {
    api,
    width: 16,
    height: 10,
    walls: [
      { x: 0, y: 0, w: 16, h: 0.2 },
      { x: 0, y: 9.8, w: 16, h: 0.2 },
      { x: 0, y: 0, w: 0.2, h: 10 },
      { x: 15.8, y: 0, w: 0.2, h: 10 },
      { x: 9.9, y: 0, w: 0.2, h: 4 },
      { x: 9.9, y: 6, w: 0.2, h: 4 },
      { x: 3.2, y: 6.6, w: 3, h: 0.2 },
    ],
    definitions: {
      Android: { character: true, properties: { speed: { default: 2.4 } } },
      Place: {},
      "Key card": { canBePickedUp: true },
      Button: {
        code: code.Button,
        properties: { needs: { type: "reference" } },
        actions: { press: { player: true } },
        parts: { knob: {} },
      },
      Door: {
        code: code.Door,
        properties: {
          opener: { type: "reference" },
          staysOpen: { default: 3 },
          ...memory({ phase: { default: "closed" } }),
        },
        actions: { open: {}, close: {} },
        parts: { leaf: { box: [2, 0.16] } },
      },
      Camera: {
        code: code.Camera,
        view: { range: 4.8, angle: 46 },
        properties: {
          swivel: { default: 40 },
          ...memory({ side: { default: -1 }, staring: { default: false } }),
        },
        parts: { head: { rotation: 0 } },
      },
      Siren: { code: code.Siren, properties: { duration: { default: 6 } }, parts: { lamp: {} } },
      Guard: {
        code: code.Guard,
        character: true,
        view: { range: 3.5, angle: 70 },
        properties: {
          speed: { default: 1.5 },
          route: { type: "references", default: [] },
          ...memory({ doing: { default: "" }, nextPlace: { default: 0 }, target: {} }),
        },
      },
    },
    objects: [
      { id: "android", definition: "Android", name: "Android", x: 1.6, y: 8.4 },
      { id: "card", definition: "Key card", name: "Red key card", x: 1.4, y: 1.4 },
      {
        id: "button",
        definition: "Button",
        name: "Door button",
        x: 9.7,
        y: 7,
        properties: { needs: { $ref: "card" } },
      },
      {
        id: "door",
        definition: "Door",
        name: "Sliding door",
        x: 10,
        y: 5,
        rotation: 90,
        properties: { opener: { $ref: "button" } },
      },
      { id: "camera", definition: "Camera", name: "Camera", x: 9.6, y: 0.5, rotation: 135 },
      { id: "siren", definition: "Siren", name: "Siren", x: 9.7, y: 3.3 },
      {
        id: "guard",
        definition: "Guard",
        name: "Guard",
        x: 14,
        y: 1.6,
        properties: { route: [{ $ref: "place1" }, { $ref: "place2" }] },
      },
      { id: "place1", definition: "Place", name: "Patrol point 1", x: 14, y: 8.4 },
      { id: "place2", definition: "Place", name: "Patrol point 2", x: 14, y: 1.6 },
    ],
  };
}
