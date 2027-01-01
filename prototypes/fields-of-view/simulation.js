// PROTOTYPE for "How do cameras and guards notice the android?" (#162). Throwaway.
// The rules only: no page, no three.js. Lengths in metres, 60 steps per second.
export const DT = 1 / 60;
export const SIZE = 10;
const RADIUS = 0.35;
const STEP_UP = 0.25;
const GRAVITY = (8 * 1.5) / 0.6 ** 2;
const JUMP_SPEED = (4 * 1.5) / 0.6;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const box = (x0, x1, y0, y1, z0, z1) => ({ x0, x1, y0, y1, z0, z1 });

/** Heights of the body points that can be seen, standing and crouching: head, chest, knees. */
const BODY = { stand: [1.7, 1.1, 0.3], crouch: [1.05, 0.7, 0.25] };
const COUNTED = { upper: [0, 1], any: [0, 1, 2], chest: [1] };
export const bodyPoints = (settings, crouching) =>
  COUNTED[settings.body].map((i) => BODY[crouching ? "crouch" : "stand"][i]);

/** How far steps are heard, in metres, and how much each Floor Type changes that. */
const LOUDNESS = { crouch: 0, walk: 2, run: 6, land: 6 };
export const FLOORS = [
  { type: "carpet", factor: 0.35, x0: -10, x1: 2, z0: -10, z1: -6.9 },
  { type: "grating", factor: 1.6, x0: 2.5, x1: 5.5, z0: -7, z1: -0.1 },
  { type: "grating", factor: 1.6, x0: -1.9, x1: 1.5, z0: 6.5, z1: 9 },
];
const floorAt = (x, z) =>
  FLOORS.find((f) => x > f.x0 && x < f.x1 && z > f.z0 && z < f.z1) ?? { type: "metal plate", factor: 1 };

function createMission() {
  const objects = [];
  const add = (id, name, b, more = {}) =>
    objects.push({ id, name, box: box(...b), blocks: true, blocksView: true, walkable: false, look: "wall", ...more });
  // The wall between courtyard and hall, with one door.
  for (let i = 0; i < 3; i++) add(`w${i}`, "Wall", [-10 + i * 1.95, -8.05 + i * 1.95, 0, 2.8, -0.1, 0.1]);
  add("w3", "Wall", [-2.75, -1, 0, 2.8, -0.1, 0.1]);
  for (let i = 0; i < 4; i++) add(`w${i + 4}`, "Wall", [-1 + i * 2.75, 1.75 + i * 2.75, 0, 2.8, -0.1, 0.1]);
  add("door", "Sliding door", [-4.15, -2.75, 0, 2.3, -0.06, 0.06], { look: "door", open: 0, locked: false });
  // Courtyard, right: the swivelling camera on the wall.
  for (let i = 0; i < 3; i++) add(`m${i}`, "Wall", [-2.1, -1.9, 0, 2.8, 0.1 + i * 2, 2.1 + i * 2]);
  const crate = (id, x, z) =>
    add(id, "Crate", [x - 0.55, x + 0.55, 0, 1.2, z - 0.55, z + 0.55], { look: "crate", walkable: true });
  crate("c0", 7.3, 6);
  crate("c1", 4.6, 5.2);
  crate("c2", 2, 6.2);
  add("tall", "Cabinet", [0.1, 1.3, 0, 2.2, 3.2, 4.1], { look: "metal" });
  // Courtyard, left: the standing guard behind low walls, one of them with a window in the gap.
  add("low0", "Low wall", [-5.1, -4.9, 0, 1.3, 1, 3.6], { look: "metal" });
  add("glass", "Window", [-5.06, -4.94, 0, 2.2, 3.6, 4.8], { look: "glass", blocksView: false });
  add("low1", "Low wall", [-5.1, -4.9, 0, 1.3, 4.8, 8], { look: "metal" });
  // Hall: the patrolling guard.
  add("p0", "Pillar", [-6, -5, 0, 2.8, -5.5, -4.5], { look: "wall" });
  add("p1", "Pillar", [-1.5, -0.5, 0, 2.8, -5.5, -4.5], { look: "wall" });
  crate("c3", -3.2, -7.8);
  crate("c4", 2, -3);
  crate("c5", 4.4, -8.5);
  add("ramp", "Ramp", [5.6, 7.6, 0, 1, -3.4, -1.9], { look: "ramp", walkable: true, ramp: true });
  add("plat", "Platform", [7.6, 9.8, 0, 1, -4.6, -1.9], { look: "platform", walkable: true });
  add("high", "High platform", [0.6, 2, 0, 1.9, -7.2, -5.8], { look: "platform", walkable: true });
  add("card", "Key card", [8.3, 8.6, 0.02, 0.1, -8.7, -8.5], { look: "card", colour: 0xff3b30, blocks: false, blocksView: false });
  return objects;
}

export const top = (o, x) =>
  o.ramp ? o.box.y1 * clamp((x - o.box.x0) / (o.box.x1 - o.box.x0), 0, 1) : o.box.y1;

/** Where a ray enters a box: 0 to 1 along `d`, or null. Only for drawing. */
export function hitBox(p, d, b) {
  let t0 = 0;
  let t1 = 1;
  for (const a of ["x", "y", "z"]) {
    const s = (b[`${a}0`] - p[a]) / d[a];
    const e = (b[`${a}1`] - p[a]) / d[a];
    t0 = Math.max(t0, Math.min(s, e));
    t1 = Math.min(t1, Math.max(s, e));
    if (t0 > t1) return null;
  }
  return t0;
}

// ---- Seeing. One calculation for both: what a watcher notices, and what the player is shown.

/** Every object above which a horizontal ray from the eye passes, with the stretch it does so, in metres. */
export function crossings(objects, eye, angle, range) {
  const dx = Math.sin(angle);
  const dz = Math.cos(angle);
  const found = [];
  for (const o of objects) {
    if (!o.blocks || o.gone) continue;
    const b = o.box;
    let t0 = 0;
    let t1 = range;
    for (const [p, d, lo, hi] of [[eye.x, dx, b.x0, b.x1], [eye.z, dz, b.z0, b.z1]]) {
      if (Math.abs(d) < 1e-9) {
        if (p < lo || p > hi) t1 = -1;
        continue;
      }
      const s = (lo - p) / d;
      const e = (hi - p) / d;
      t0 = Math.max(t0, Math.min(s, e));
      t1 = Math.min(t1, Math.max(s, e));
    }
    if (t0 < t1) found.push({ o, t0, t1, h0: top(o, eye.x + dx * t0), h1: top(o, eye.x + dx * t1) });
  }
  return found;
}
/** Is the straight line from the eye to height `y` at distance `d` free? */
export function lineFree(list, eyeY, d, y) {
  const slope = (y - eyeY) / d;
  for (const { o, t0, t1, h0, h1 } of list) {
    if (!o.blocksView || t0 >= d) continue;
    const end = Math.min(t1, d);
    const a = eyeY + slope * t0;
    const b = eyeY + slope * end;
    const topEnd = h0 + ((h1 - h0) * (end - t0)) / (t1 - t0);
    if ((a < h0 || b < topEnd) && (a > o.box.y0 || b > o.box.y0)) return false;
  }
  return true;
}
/** Is a point inside the watcher's field, walls aside? `turn` is the angle away from its middle. */
export function inField(w, settings, d, turn, dy) {
  const range = w.range * settings.range;
  if (Math.hypot(d, dy) > range) return false;
  const half = ((w.angle * settings.angle) / 2) * (Math.PI / 180);
  if (settings.shape === "wedge") return Math.abs(turn) <= half;
  // A round cone around the middle line, which tilts down.
  const length = Math.hypot(d, dy) || 1e-6;
  const cos = (d * Math.cos(turn) * Math.cos(w.tilt) - dy * Math.sin(w.tilt)) / length;
  return cos >= Math.cos(half);
}

export function createSimulation(settings) {
  const objects = createMission();
  const byId = (id) => objects.find((o) => o.id === id);
  const s = {
    x: 8.6, y: 0, z: 8.8, vy: 0, grounded: true, facing: { x: -1, z: 0 },
    speed: 0, distance: 0, time: 0, crouching: false, climb: null,
    card: false, alarm: false, noticedCount: 0, log: [], noises: [], messages: [], stride: 0,
  };
  const watcher = (id, name, x, y, z, turn, range, angle, tilt, more) => ({
    id, name, x, z, ground: 0, eyeHeight: y, turn, home: turn, range, angle, tilt: (tilt * Math.PI) / 180,
    front: 0, state: "calm", unseen: 0, sees: false, lastSeen: null, distance: 0, speed: 0, doing: "", path: null, ...more,
  });
  const watchers = [
    watcher("camera", "Camera", 4, 2.6, 0.35, 0, 9, 50, 25, { kind: "camera" }),
    watcher("sentry", "Standing guard", -9.2, 1.65, 4.6, Math.PI / 2, 8, 70, 8, { kind: "guard" }),
    watcher("patrol", "Patrolling guard", -8, 1.65, -2, Math.PI, 8, 70, 8, { kind: "guard" }),
  ];
  const send = (sender, name, data = "") => {
    s.log.unshift({ time: s.time, sender, name, data });
    s.log.length = Math.min(s.log.length, 9);
  };
  const place = (p) => `at ${p.x.toFixed(1)} / ${p.z.toFixed(1)}`;

  function groundAt(x, z, y) {
    let g = 0;
    for (const o of objects) {
      if (!o.walkable) continue;
      const cx = clamp(x, o.box.x0, o.box.x1);
      const cz = clamp(z, o.box.z0, o.box.z1);
      if (Math.hypot(cx - x, cz - z) > 0.15) continue;
      const t = top(o, cx);
      if (t <= y + STEP_UP + 0.001) g = Math.max(g, t);
    }
    return g;
  }
  function pushOut(x, z, y, { door = true, others = [] } = {}) {
    for (let i = 0; i < 3; i++) {
      for (const o of objects) {
        if (!o.blocks || (!door && o.id === "door")) continue;
        const b = o.box;
        if (b.x1 - b.x0 < 0.02) continue;
        const cx = clamp(x, b.x0, b.x1);
        const cz = clamp(z, b.z0, b.z1);
        if (y >= top(o, cx) - 0.001 || (o.walkable && top(o, cx) <= y + STEP_UP + 0.001)) continue;
        const d = Math.hypot(x - cx, z - cz);
        if (d >= RADIUS) continue;
        if (d > 1e-6) {
          const k = RADIUS / d;
          [x, z] = [cx + (x - cx) * k, cz + (z - cz) * k];
        } else {
          const out = [[b.x0 - RADIUS - x, 0], [b.x1 + RADIUS - x, 0], [0, b.z0 - RADIUS - z], [0, b.z1 + RADIUS - z]];
          out.sort((p, q) => Math.hypot(...p) - Math.hypot(...q));
          x += out[0][0];
          z += out[0][1];
        }
      }
      for (const w of others) {
        const d = Math.hypot(x - w.x, z - w.z);
        if (Math.abs(w.ground - y) > 1.7 || d >= 2 * RADIUS || d < 1e-6) continue;
        const k = (2 * RADIUS) / d;
        [x, z] = [w.x + (x - w.x) * k, w.z + (z - w.z) * k];
      }
    }
    return { x: clamp(x, -SIZE, SIZE), z: clamp(z, -SIZE, SIZE) };
  }

  // ---- Routes of the guards: over the floor and the ramp, through the door, never onto crates
  const CELL = 0.25;
  const N = (2 * SIZE) / CELL + 1;
  const at = (i) => ({ x: -SIZE + (i % N) * CELL, z: -SIZE + Math.floor(i / N) * CELL });
  const height = new Float32Array(N * N);
  const free = new Uint8Array(N * N);
  for (let i = 0; i < N * N; i++) {
    const p = at(i);
    height[i] = groundAt(p.x, p.z, 9);
    const q = pushOut(p.x, p.z, height[i], { door: false });
    free[i] = Math.hypot(q.x - p.x, q.z - p.z) < 0.02 ? 1 : 0;
  }
  /** The way to a place, or to the nearest place that can be reached. */
  function route(w, to) {
    const near = (p, y) => {
      let best = 0;
      let bestD = Infinity;
      for (let i = 0; i < N * N; i++) {
        const q = at(i);
        const d = Math.hypot(q.x - p.x, q.z - p.z) + Math.abs(height[i] - y);
        if (free[i] && d < bestD) [bestD, best] = [d, i];
      }
      return best;
    };
    const start = near(w, w.ground);
    const cost = new Float32Array(N * N).fill(Infinity);
    const from = new Int32Array(N * N).fill(-1);
    const buckets = [[start]];
    cost[start] = 0;
    let goal = start;
    let goalScore = Infinity;
    for (let k = 0; k < buckets.length; k++)
      for (const i of buckets[k] ?? []) {
        if (Math.floor(cost[i] * 8) !== k) continue;
        const p = at(i);
        const score = Math.hypot(p.x - to.x, p.z - to.z) + cost[i] * 0.001;
        if (score < goalScore) [goalScore, goal] = [score, i];
        for (let dz = -1; dz <= 1; dz++)
          for (let dx = -1; dx <= 1; dx++) {
            const cx = (i % N) + dx;
            const cz = Math.floor(i / N) + dz;
            if ((!dx && !dz) || cx < 0 || cz < 0 || cx >= N || cz >= N) continue;
            const j = cz * N + cx;
            if (!free[j] || Math.abs(height[j] - height[i]) > STEP_UP) continue;
            const c = cost[i] + Math.hypot(dx, dz) * CELL;
            if (c >= cost[j] - 1e-4) continue;
            cost[j] = c;
            from[j] = i;
            (buckets[Math.floor(c * 8)] ??= []).push(j);
          }
      }
    const cells = [];
    for (let i = goal; i >= 0; i = from[i]) cells.unshift(i);
    const clear = (a, b) => {
      const p = at(a);
      const q = at(b);
      const n = Math.ceil(Math.hypot(q.x - p.x, q.z - p.z) / 0.1);
      let h = height[a];
      for (let k = 1; k <= n; k++) {
        const c = Math.round((p.z + ((q.z - p.z) * k) / n + SIZE) / CELL) * N + Math.round((p.x + ((q.x - p.x) * k) / n + SIZE) / CELL);
        if (!free[c] || Math.abs(height[c] - h) > 0.2) return false;
        h = height[c];
      }
      return true;
    };
    const path = [];
    for (let i = 0; i < cells.length - 1; ) {
      let j = Math.min(cells.length - 1, i + 60);
      while (j > i + 1 && !clear(cells[i], cells[j])) j--;
      path.push(at(cells[j]));
      i = j;
    }
    return path;
  }

  // ---- What Object Code would do. Each routine waits with `yield`, as `await` does in the real thing.
  const turnTowards = (w, angle, speed) => {
    const d = wrap(angle - w.turn);
    w.turn = wrap(w.turn + clamp(d, -speed * DT, speed * DT));
    return Math.abs(d) < 0.02;
  };
  const angleTo = (w, p) => Math.atan2(p.x - w.x, p.z - w.z);
  function* wait(seconds) {
    for (let t = 0; t < seconds; t += DT) yield;
  }
  function* turnTo(w, angle, speed = 2.5) {
    while (!turnTowards(w, angle, speed)) yield;
  }
  function* walkTo(w, to, speed) {
    w.path = route(w, to);
    while (w.path.length) {
      const p = w.path[0];
      const d = Math.hypot(p.x - w.x, p.z - w.z);
      if (d < 0.06) {
        w.path.shift();
        continue;
      }
      const facing = angleTo(w, p);
      if (Math.abs(wrap(facing - w.turn)) > 0.5) {
        turnTowards(w, facing, 5);
        yield;
        continue;
      }
      turnTowards(w, facing, 5);
      const k = Math.min(d, speed * DT) / d;
      const x = w.x + (p.x - w.x) * k;
      const z = w.z + (p.z - w.z) * k;
      const door = byId("door").box;
      const android = Math.hypot(x - s.x, z - s.z) < 2 * RADIUS + 0.03 && Math.hypot(x - s.x, z - s.z) < Math.hypot(w.x - s.x, w.z - s.z) && Math.abs(s.y - w.ground) < 1.7;
      const closed = Math.abs(z) < RADIUS + 0.1 && Math.abs(z) < Math.abs(w.z) && door.x1 > x - RADIUS && x > -4.5 && x < -2.5;
      if (android || closed) {
        if (!w.blocked) send(w.name, "movement blocked", android ? "by the android" : "by the door");
        w.blocked = true;
        yield;
        continue;
      }
      w.blocked = false;
      w.distance += Math.hypot(x - w.x, z - w.z);
      w.speed = speed;
      w.x = x;
      w.z = z;
      w.ground = groundAt(x, z, w.ground + 0.1);
      yield;
    }
    w.path = null;
  }
  const ROUTE = [[-8, -2], [-8, -8.3], [0, -8.5], [6.5, -7], [8.7, -3.2], [3.6, -1.2], [-3.45, -1.5], [-3.45, 2], [-3.45, -1.5]];
  const routines = {
    *camera(w) {
      w.doing = "swivelling";
      for (;;)
        for (const a of [0.8, -0.8]) {
          yield* turnTo(w, w.home + a, 0.45);
          yield* wait(1);
        }
    },
    *cameraFollow(w) {
      w.doing = "following the android";
      for (;;) {
        if (w.lastSeen) turnTowards(w, w.home + clamp(wrap(angleTo(w, w.lastSeen) - w.home), -1.2, 1.2), 1.5);
        yield;
      }
    },
    *sentry(w) {
      w.doing = "looking left and right";
      if (Math.hypot(w.x + 9.2, w.z - 4.6) > 0.3) yield* walkTo(w, { x: -9.2, z: 4.6 }, 1.4);
      for (;;)
        for (const a of [0.6, -0.6]) {
          yield* turnTo(w, w.home + a, 0.6);
          yield* wait(1.5);
        }
    },
    *patrol(w) {
      w.doing = "patrolling";
      w.next ??= 1;
      for (;;) {
        const [x, z] = ROUTE[w.next];
        yield* walkTo(w, { x, z }, 1.4);
        yield* wait(0.8);
        w.next = (w.next + 1) % ROUTE.length;
      }
    },
    *look(w) {
      w.doing = "stops and looks";
      for (let t = 0; t < 1.5; t += DT) {
        if (w.sees) t = 0;
        turnTowards(w, angleTo(w, w.lastSeen), 2);
        yield;
      }
      w.behave(w.id);
    },
    *chase(w) {
      w.doing = "running to the android";
      for (;;) {
        const goal = { ...w.lastSeen };
        const walk = walkTo(w, goal, 3.5);
        for (let t = 0; t < 0.5; t += DT) {
          if (Math.hypot(w.x - s.x, w.z - s.z) < 1.1 && w.sees) turnTowards(w, angleTo(w, s), 6);
          else if (walk.next().done) turnTowards(w, angleTo(w, w.lastSeen), 4);
          yield;
        }
      }
    },
    *search(w) {
      w.doing = "searching the last place";
      yield* walkTo(w, w.goal, w.state === "calm" && w.heard ? 1.6 : 2.5);
      const a = w.turn;
      for (const d of [1, -1, 0]) {
        yield* turnTo(w, a + d, 2);
        yield* wait(0.6);
      }
      w.heard = false;
      w.behave(w.id);
    },
  };
  for (const w of watchers) {
    w.behave = (name) => {
      w.path = null;
      w.blocked = false;
      w.busy = name;
      w.routine = routines[name](w);
    };
    w.behave(w.id);
  }

  // ---- Noticing: the game's own part
  function looks(w) {
    const eyeY = w.ground + w.eyeHeight;
    const d = Math.hypot(s.x - w.x, s.z - w.z) || 1e-3;
    const angle = angleTo(w, s);
    const list = crossings(objects, w, angle, d + 0.01);
    return bodyPoints(settings, s.crouching).some(
      (h) => inField(w, settings, d, wrap(angle - w.turn), s.y + h - eyeY) && lineFree(list, eyeY, d, s.y + h),
    );
  }
  function notice(w) {
    w.sees = looks(w);
    const range = w.range * settings.range;
    const d = Math.hypot(s.x - w.x, s.z - w.z);
    if (w.sees) {
      w.unseen = 0;
      w.lastSeen = { x: s.x, z: s.z };
      if (w.state === "noticed") return;
      if (settings.notice === "instant") w.front = range;
      else {
        if (w.front === 0) {
          send(w.name, "android glimpsed", place(s));
          if (w.kind === "guard" && settings.glimpse) w.behave("look");
        }
        w.front += (range / settings.seconds) * (settings.slowCrouch && s.crouching ? 0.5 : 1) * DT;
      }
      if (w.front >= d) {
        w.state = "noticed";
        w.front = range;
        s.noticedCount++;
        send(w.name, "android noticed", place(s));
        w.behave(w.kind === "camera" ? "cameraFollow" : "chase");
        if (w.kind === "camera") send(w.name, "alarm");
      }
    } else if (w.state === "noticed") {
      w.unseen += DT;
      if (w.unseen < settings.lost) return;
      w.state = "calm";
      w.front = 0;
      send(w.name, "android lost", `last seen ${place(w.lastSeen)}`);
      if (w.kind === "camera") {
        send(w.name, "alarm over");
        w.behave("camera");
      } else {
        w.goal = w.lastSeen;
        w.behave("search");
      }
    } else w.front = Math.max(0, w.front - (range / settings.seconds) * 0.5 * DT);
  }
  function noise(kind) {
    const floor = s.y > 0.1 ? { type: "metal plate", factor: 1 } : floorAt(s.x, s.z);
    const reach = LOUDNESS[kind] * (settings.floors ? floor.factor : 1);
    if (!settings.hearing || !reach) return;
    s.noises.push({ x: s.x, y: s.y, z: s.z, reach, age: 0 });
    for (const w of watchers) {
      const d = Math.hypot(s.x - w.x, s.z - w.z);
      if (w.kind !== "guard" || d > reach || w.state === "noticed") continue;
      const goal = { x: s.x, z: s.z };
      if (!w.heard || w.busy !== "search") send(w.name, "noise heard", `${place(s)}, ${floor.type}`);
      else if (Math.hypot(goal.x - w.goal.x, goal.z - w.goal.z) < 1) continue;
      w.goal = goal;
      w.heard = true;
      if (w.busy !== "look") w.behave("search");
    }
  }

  function ledgeAhead() {
    const x1 = s.x + s.facing.x * 0.75;
    const z1 = s.z + s.facing.z * 0.75;
    const y1 = groundAt(x1, z1, s.y + 2 - STEP_UP);
    if (y1 <= s.y + STEP_UP + 0.01) return null;
    const p = pushOut(x1, z1, y1);
    return Math.hypot(p.x - x1, p.z - z1) < 0.01 ? { x1, y1, z1 } : null;
  }
  function moveAndroid(input) {
    if (s.climb) {
      const c = s.climb;
      c.t += DT / 0.7;
      const k = Math.min(1, c.t);
      s.y = c.y0 + (c.y1 - c.y0) * Math.min(1, k * 1.5);
      const f = clamp(k * 2 - 1, 0, 1);
      s.x = c.x0 + (c.x1 - c.x0) * f;
      s.z = c.z0 + (c.z1 - c.z0) * f;
      if (k === 1) s.climb = null;
      return;
    }
    let { x, z } = input;
    const length = Math.hypot(x, z);
    const moving = length > 0.01;
    if (moving) [x, z] = [x / length, z / length];
    if (input.run && moving) s.crouching = false;
    const speed = s.crouching ? 1.2 : input.run ? 5 : 2;
    if (input.jump && s.grounded) {
      s.crouching = false;
      const ledge = ledgeAhead();
      if (ledge) {
        s.climb = { t: 0, x0: s.x, y0: s.y, z0: s.z, ...ledge };
        return;
      }
      s.vy = JUMP_SPEED;
      s.grounded = false;
    }
    const before = { x: s.x, z: s.z };
    const guards = watchers.filter((w) => w.kind === "guard");
    Object.assign(s, pushOut(s.x + x * speed * DT, s.z + z * speed * DT, s.y, { others: guards }));
    const moved = Math.hypot(s.x - before.x, s.z - before.z);
    s.speed = moved / DT;
    if (moving) s.facing = { x, z };
    s.distance += moved;
    if (s.grounded) s.stride += moved;
    if (s.stride > (s.speed > 3 ? 1.3 : 0.75)) {
      s.stride = 0;
      noise(s.crouching ? "crouch" : s.speed > 3 ? "run" : "walk");
    }
    const g = groundAt(s.x, s.z, s.y);
    if (s.grounded && s.y - g > STEP_UP + 0.01) s.grounded = false;
    if (s.grounded) {
      s.y = g;
      s.vy = 0;
      return;
    }
    s.y += s.vy * DT - (GRAVITY * DT * DT) / 2;
    s.vy -= GRAVITY * DT;
    if (s.y > g) return;
    s.y = g;
    if (s.vy > 0) return;
    s.vy = 0;
    s.grounded = true;
    noise("land");
  }
  function moveDoor() {
    const door = byId("door");
    const near = (p, r) => Math.hypot(p.x + 3.45, p.z) < r;
    const guard = watchers.some((w) => w.kind === "guard" && near(w, 1.5));
    door.locked = s.alarm;
    const wanted = guard || (near(s, 1.5) && !s.alarm);
    const next = clamp(door.open + (wanted ? DT : -DT) / 0.8, 0, 1);
    const edge = -2.75 - 1.38 * next;
    const inWay = (p) => p.x + RADIUS > -4.15 && p.x - RADIUS < edge && Math.abs(p.z) < RADIUS + 0.06;
    if (!wanted && [s, ...watchers].some(inWay)) return;
    door.open = next;
    door.box.x1 = edge;
  }

  function step(input) {
    s.time += DT;
    moveDoor();
    moveAndroid(input);
    for (const w of watchers) {
      w.speed = 0;
      w.routine.next();
      notice(w);
    }
    const alarm = watchers.some((w) => w.kind === "camera" && w.state === "noticed");
    if (alarm !== s.alarm) send("Door", alarm ? "locked" : "unlocked");
    s.alarm = alarm;
    for (const n of s.noises) n.age += DT;
    s.noises = s.noises.filter((n) => n.age < 0.5);
    const card = byId("card");
    if (!card.gone && Math.hypot(s.x - 8.45, s.z + 8.6) < 0.7) {
      card.gone = s.card = true;
      s.messages.push("You have the key card. Now back to the start!");
    }
    if (s.card && !s.done && Math.hypot(s.x - 8.6, s.z - 8.8) < 1) {
      s.done = true;
      s.messages.push(s.noticedCount ? `Done. Noticed ${s.noticedCount} times.` : "Done, and never noticed!");
    }
  }
  return { s, objects, byId, watchers, step, groundAt };
}
