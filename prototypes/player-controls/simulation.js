// PROTOTYPE for "How does the player move, aim and use objects?" (#160). Throwaway.
// The rules only: no page, no three.js. Lengths in metres, 60 steps per second.
export const DT = 1 / 60;
const RADIUS = 0.35;
const STEP_UP = 0.25;
const SIZE = 10;
const GRAVITY = (8 * 1.5) / 0.6 ** 2; // jump: 1.5 m high, 0.6 s long
const JUMP_SPEED = (4 * 1.5) / 0.6;

const box = (x0, x1, y0, y1, z0, z1) => ({ x0, x1, y0, y1, z0, z1 });

export function createMission() {
  const objects = [];
  const add = (id, name, b, more = {}) => {
    const o = { id, name, box: b, blocks: true, walkable: false, look: "wall", ...more };
    objects.push(o);
    return o;
  };
  const wall = (id, ...b) => add(id, "Wall", box(...b));
  // A room whose two front walls hide whatever is inside.
  for (let i = 0; i < 4; i++) wall(`north${i}`, -9.2 + i * 1.8, -7.4 + i * 1.8, 0, 2.5, -9.2, -9);
  for (let i = 0; i < 3; i++) wall(`west${i}`, -9.2, -9, 0, 2.5, -9 + i * 2, -7 + i * 2);
  for (let i = 0; i < 3; i++) wall(`east${i}`, -2.2, -2, 0, 2.5, -9 + i * 2, -7 + i * 2);
  wall("south0", -9.2, -7.6, 0, 2.5, -3.2, -3);
  wall("south1", -7.6, -6, 0, 2.5, -3.2, -3);
  wall("south2", -4.6, -3.3, 0, 2.5, -3.2, -3);
  wall("south3", -3.3, -2, 0, 2.5, -3.2, -3);
  add("door", "Sliding door", box(-6, -4.6, 0, 2.3, -3.16, -3.04), { look: "door", open: 0, opening: false });
  add("reader", "Card reader", box(-4.3, -4, 1, 1.4, -3, -2.88), {
    look: "device", blocks: false, accepts: "red-card", action: "Hold a card to it",
  });
  add("inside", "Door button", box(-4.3, -4, 1, 1.4, -3.32, -3.2), {
    look: "device", blocks: false, action: "Press",
  });
  add("power", "Power switch", box(-7.9, -7.5, 1, 1.5, -9, -8.85), { look: "device", blocks: false, action: "Press" });
  add("lights", "Light switch", box(-5.9, -5.5, 1, 1.5, -9, -8.85), {
    look: "device", blocks: false, action: "Press", available: false,
  });
  add("desk", "Desk", box(-3.9, -2.3, 0, 0.8, -7.5, -6), { look: "metal" });
  // Things to pick up. The two small ones lie close together on purpose.
  add("table", "Table", box(-0.6, 1, 0, 0.8, 1.6, 2.4), { look: "metal" });
  const item = (id, name, x, y, z, colour) =>
    add(id, name, box(x - 0.13, x + 0.13, y, y + 0.05, z - 0.09, z + 0.09), {
      look: "card", colour, blocks: false, item: true, action: "Pick up",
    });
  item("red-card", "Red key card", 0, 0.8, 2, 0xff3b30);
  item("yellow-card", "Yellow key card", 0.35, 0.8, 2.05, 0xffc400);
  item("blue-card", "Blue key card", 7.3, 1.25, -2.9, 0x2f8bff);
  item("green-card", "Green key card", -3, 0.8, -6.8, 0x35d07f);
  // Jumping: crates, then platforms with gaps of 1, 2 and 3 m.
  const crate = (id, x, z) =>
    add(id, "Crate", box(x - 0.55, x + 0.55, 0, 1.2, z - 0.55, z + 0.55), { look: "crate", walkable: true });
  crate("crate0", 1, -5);
  crate("crate1", 2.1, -5);
  crate("crate2", 3.2, -8);
  const platform = (id, z0, z1) =>
    add(id, "Platform", box(6.2, 8.2, 0, 1.25, z0, z1), { look: "platform", walkable: true });
  add("ramp", "Ramp", box(3.7, 6.2, 0, 1.25, 7, 9), { look: "ramp", walkable: true, ramp: true });
  platform("p0", 7, 9);
  platform("p1", 4.5, 6);
  platform("p2", 1, 2.5);
  platform("p3", -3.5, -2);
  add("high", "High platform", box(3, 5, 0, 1.9, -2.5, -0.5), { look: "platform", walkable: true });
  // Crouching: a watcher at eye height, and a wall that hides only somebody who crouches.
  add("low", "Low wall", box(-6.2, -6, 0, 1.3, 3.5, 7.5), { look: "metal" });
  add("watcher", "Watcher", box(-9.3, -8.9, 0, 1.8, 5.3, 5.7), { look: "watcher" });
  add("lamp0", "Lamp", box(-3.28, -3.12, 0, 4, 3.92, 4.08), { look: "none" });
  return objects;
}

export const top = (o, x, z) =>
  o.ramp
    ? o.box.y1 * Math.min(1, Math.max(0, (x - o.box.x0) / (o.box.x1 - o.box.x0)))
    : o.box.y1;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** Where a ray enters a box: 0 to 1 along `d`, or null. */
export function hitBox(p, d, b, grow = 0) {
  let t0 = 0;
  let t1 = 1;
  for (const a of ["x", "y", "z"]) {
    const lo = b[`${a}0`] - grow;
    const hi = b[`${a}1`] + grow;
    if (Math.abs(d[a]) < 1e-9) {
      if (p[a] < lo || p[a] > hi) return null;
      continue;
    }
    const s = (lo - p[a]) / d[a];
    const e = (hi - p[a]) / d[a];
    t0 = Math.max(t0, Math.min(s, e));
    t1 = Math.min(t1, Math.max(s, e));
    if (t0 > t1) return null;
  }
  return t0;
}

export function createSimulation(settings) {
  const objects = createMission();
  const byId = (id) => objects.find((o) => o.id === id);
  const s = {
    x: 2, y: 0, z: 4.5, vy: 0, grounded: true,
    facing: { x: 0, z: 1 },
    move: { x: 0, z: 0 }, speed: 0, distance: 0, time: 0,
    crouching: false, climb: null,
    carried: [], held: null, seen: false, lights: false,
    path: null, then: null, run: false,
    messages: [],
  };
  const say = (text) => s.messages.push(text);
  const present = (o) => !o.carried;

  function groundAt(x, z, y) {
    let g = 0;
    for (const o of objects) {
      if (!o.walkable) continue;
      const cx = clamp(x, o.box.x0, o.box.x1);
      const cz = clamp(z, o.box.z0, o.box.z1);
      if (Math.hypot(cx - x, cz - z) > 0.15) continue;
      const t = top(o, cx, cz);
      if (t <= y + STEP_UP + 0.001) g = Math.max(g, t);
    }
    return g;
  }

  function pushOut(x, z, y, r = RADIUS) {
    for (let i = 0; i < 3; i++)
      for (const o of objects) {
        if (!o.blocks || !present(o)) continue;
        const { box: b } = o;
        if (b.x1 - b.x0 < 0.02) continue;
        const cx = clamp(x, b.x0, b.x1);
        const cz = clamp(z, b.z0, b.z1);
        if (o.walkable && top(o, cx, cz) <= y + STEP_UP + 0.001) continue;
        const dx = x - cx;
        const dz = z - cz;
        const d = Math.hypot(dx, dz);
        if (d >= r) continue;
        if (d > 1e-6) {
          x = cx + (dx / d) * r;
          z = cz + (dz / d) * r;
        } else {
          const out = [[b.x0 - r - x, 0], [b.x1 + r - x, 0], [0, b.z0 - r - z], [0, b.z1 + r - z]];
          out.sort((p, q) => Math.hypot(...p) - Math.hypot(...q));
          x += out[0][0];
          z += out[0][1];
        }
      }
    return { x: clamp(x, -SIZE, SIZE), z: clamp(z, -SIZE, SIZE) };
  }

  const blocked = (from, to, ignore = []) => {
    const d = { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z };
    return objects.some((o) => {
      if (!o.blocks || !present(o) || ignore.includes(o)) return false;
      const t = hitBox(from, d, o.box);
      return t !== null && t < 0.97;
    });
  };
  const middle = ({ box: b }) => ({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2, z: (b.z0 + b.z1) / 2 });

  /** Why an object cannot be used from a place, or null. Distance from the chest to the object's surface. */
  function problem(o, at = s) {
    const chest = { x: at.x, y: at.y + (s.crouching ? 0.8 : 1.2), z: at.z };
    const b = o.box;
    const near = { x: clamp(chest.x, b.x0, b.x1), y: clamp(chest.y, b.y0, b.y1), z: clamp(chest.z, b.z0, b.z1) };
    const d = Math.hypot(near.x - chest.x, near.y - chest.y, near.z - chest.z);
    if (d > settings.reach) return "far";
    if (blocked(chest, { ...middle(o), y: middle(o).y + 0.05 })) return "behind";
    if (o.available === false) return "unavailable";
    return null;
  }

  function use(o) {
    const why = problem(o);
    if (why === "far") return say(`${o.name}: too far away`);
    if (why === "behind") return say(`${o.name}: something is in the way`);
    if (why === "unavailable") return say(`${o.name}: not available (the power is off)`);
    if (!settings.faceMouse) {
      const m = middle(o);
      const d = Math.hypot(m.x - s.x, m.z - s.z);
      if (d > 0.1) s.facing = { x: (m.x - s.x) / d, z: (m.z - s.z) / d };
    }
    if (o.item) {
      if (s.carried.length >= settings.slots) return say("Hands full: put something down first");
      o.carried = true;
      s.carried.push(o.id);
      return say(`${o.name}: picked up`);
    }
    if (o.accepts) {
      const offered = settings.autoCard ? (s.carried.includes(o.accepts) ? o.accepts : s.carried[0]) : s.held;
      if (!offered) return say(`${o.name}: ${settings.autoCard ? "you carry no card" : "choose a card first (click it below)"}`);
      s.held = null;
      if (offered !== o.accepts) return say(`${o.name}: refused the ${byId(offered).name.toLowerCase()}`);
      byId("door").opening = !byId("door").opening;
      return say(`${o.name}: accepted the red key card`);
    }
    if (o.id === "inside") byId("door").opening = !byId("door").opening;
    if (o.id === "power") byId("lights").available = !byId("lights").available;
    if (o.id === "lights") s.lights = !s.lights;
    return say(`${o.name}: pressed`);
  }

  function putDown(id = s.held ?? s.carried.at(-1)) {
    const o = byId(id);
    if (!o) return;
    const x = clamp(s.x + s.facing.x * 0.6, -SIZE, SIZE);
    const z = clamp(s.z + s.facing.z * 0.6, -SIZE, SIZE);
    let y = 0;
    for (const other of objects)
      if (present(other) && other.blocks && x > other.box.x0 && x < other.box.x1 && z > other.box.z0 && z < other.box.z1)
        y = Math.max(y, top(other, x, z));
    if (y > s.y + 1.3) return say("No room to put it down here");
    o.box = box(x - 0.13, x + 0.13, y, y + 0.05, z - 0.09, z + 0.09);
    o.carried = false;
    s.carried = s.carried.filter((c) => c !== id);
    if (s.held === id) s.held = null;
    say(`${o.name}: put down`);
  }

  // ---- Finding the way, for clicking on the floor
  const CELL = 0.25;
  const N = (2 * SIZE) / CELL + 1;
  const at = (i) => ({ x: -SIZE + (i % N) * CELL, z: -SIZE + Math.floor(i / N) * CELL });
  function plan(score) {
    const height = new Float32Array(N * N);
    const free = new Uint8Array(N * N);
    for (let i = 0; i < N * N; i++) {
      const p = at(i);
      height[i] = groundAt(p.x, p.z, 9);
      const q = pushOut(p.x, p.z, height[i], RADIUS);
      free[i] = Math.hypot(q.x - p.x, q.z - p.z) < 0.02 ? 1 : 0;
    }
    let start = 0;
    let best = Infinity;
    for (let i = 0; i < N * N; i++) {
      const p = at(i);
      const d = Math.hypot(p.x - s.x, p.z - s.z) + Math.abs(height[i] - s.y);
      if (free[i] && d < best) [best, start] = [d, i];
    }
    const cost = new Float32Array(N * N).fill(Infinity);
    const from = new Int32Array(N * N).fill(-1);
    const buckets = [[start]];
    cost[start] = 0;
    let goal = -1;
    let goalScore = Infinity;
    for (let k = 0; k < buckets.length; k++)
      for (const i of buckets[k] ?? []) {
        if (Math.floor(cost[i] * 8) !== k) continue;
        const value = score({ ...at(i), y: height[i] }) + cost[i] * 0.001;
        if (value < goalScore) [goalScore, goal] = [value, i];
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
    if (goal < 0 || goalScore > 1e6) return null;
    const cells = [];
    for (let i = goal; i >= 0; i = from[i]) cells.unshift(i);
    // Straighten: skip every point that a straight, free line makes needless.
    const clear = (a, b) => {
      const p = at(a);
      const q = at(b);
      const n = Math.ceil(Math.hypot(q.x - p.x, q.z - p.z) / 0.1);
      let h = height[a];
      for (let k = 1; k <= n; k++) {
        const x = p.x + ((q.x - p.x) * k) / n;
        const z = p.z + ((q.z - p.z) * k) / n;
        const g = groundAt(x, z, 9);
        const o = pushOut(x, z, g, RADIUS - 0.02);
        if (Math.abs(g - h) > 0.15 || Math.hypot(o.x - x, o.z - z) > 0.01) return false;
        h = g;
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
  function walkTo(p, run) {
    s.path = plan((c) => Math.hypot(c.x - p.x, c.z - p.z, (c.y - p.y) * 2));
    s.then = null;
    s.run = run;
  }
  function walkAndUse(o, run) {
    if (!problem(o) || problem(o) === "unavailable") return use(o);
    const m = middle(o);
    s.path = plan((c) => {
      const why = problem(o, c);
      return why === "far" || why === "behind" ? 1e9 : Math.hypot(c.x - m.x, c.z - m.z) * 0.01 + 0;
    });
    if (!s.path) return say(`${o.name}: no way to get there`);
    s.then = o;
    s.run = run;
  }

  /** A walkable top right in front of the android, too high to walk up and low enough to climb. */
  function ledgeAhead() {
    const x1 = s.x + s.facing.x * 0.75;
    const z1 = s.z + s.facing.z * 0.75;
    const y1 = groundAt(x1, z1, s.y + settings.climbHeight - STEP_UP);
    if (y1 <= s.y + STEP_UP + 0.01) return null;
    const p = pushOut(x1, z1, y1);
    return Math.hypot(p.x - x1, p.z - z1) < 0.01 ? { x1, y1, z1 } : null;
  }

  function turn(want) {
    if (settings.turnSpeed >= 1500) return void (s.facing = want);
    const a = Math.atan2(s.facing.x, s.facing.z);
    let d = Math.atan2(want.x, want.z) - a;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    const max = (settings.turnSpeed * Math.PI * DT) / 180;
    const b = a + clamp(d, -max, max);
    s.facing = { x: Math.sin(b), z: Math.cos(b) };
  }

  /** input: x, z (ground direction), run, jump, aim (a place on the ground, or null) */
  function step(input) {
    s.time += DT;
    const door = byId("door");
    const wanted = clamp(door.open + (door.opening ? DT : -DT) / 0.8, 0, 1);
    const edge = -4.6 - 1.38 * wanted;
    const inWay = s.x + RADIUS > -6 && s.x - RADIUS < edge && Math.abs(s.z + 3.1) < RADIUS + 0.06;
    if (door.opening || !inWay) {
      door.open = wanted;
      door.box.x1 = edge;
    }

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
    let run = input.run;
    const length = Math.hypot(x, z);
    if (length > 0.01) {
      x /= length;
      z /= length;
      s.path = null;
      s.then = null;
    } else if (s.path) {
      run = s.run;
      while (s.path.length && Math.hypot(s.path[0].x - s.x, s.path[0].z - s.z) < 0.09) s.path.shift();
      if (s.path.length) {
        const d = Math.hypot(s.path[0].x - s.x, s.path[0].z - s.z);
        x = (s.path[0].x - s.x) / d;
        z = (s.path[0].z - s.z) / d;
      } else {
        s.path = null;
        const o = s.then;
        s.then = null;
        if (o) use(o);
      }
    }
    const moving = Math.hypot(x, z) > 0.01;
    if (run && moving) s.crouching = false;
    const speed = s.crouching ? 1.2 : run ? settings.runSpeed : settings.walkSpeed;

    if (input.jump && s.grounded) {
      s.crouching = false;
      const ledge = settings.space === "jump" ? null : ledgeAhead();
      if (ledge) {
        s.climb = { t: 0, x0: s.x, y0: s.y, z0: s.z, ...ledge };
        s.path = s.then = null;
      } else if (settings.space === "climb") say("Nothing to climb in front of the android");
      else {
        s.vy = JUMP_SPEED;
        s.grounded = false;
      }
    }
    if (s.climb) return;

    const before = { x: s.x, z: s.z };
    const p = pushOut(s.x + x * speed * DT, s.z + z * speed * DT, s.y);
    s.x = p.x;
    s.z = p.z;
    const moved = Math.hypot(s.x - before.x, s.z - before.z);
    s.speed = moved / DT;
    if (s.path && s.speed < 0.2) s.stuck = (s.stuck ?? 0) + 1;
    else s.stuck = 0;
    if (s.stuck > 30) s.path = s.then = null;

    if (settings.faceMouse && input.aim) {
      const d = Math.hypot(input.aim.x - s.x, input.aim.z - s.z);
      if (d > 0.3) turn({ x: (input.aim.x - s.x) / d, z: (input.aim.z - s.z) / d });
    } else if (moving) turn({ x, z });
    s.distance += moved * (x * s.facing.x + z * s.facing.z < -0.2 ? -1 : 1);

    const g = groundAt(s.x, s.z, s.y);
    if (s.grounded && s.y - g > STEP_UP + 0.01) s.grounded = false;
    if (s.grounded) {
      s.y = g;
      s.vy = 0;
    } else {
      s.y += s.vy * DT - (GRAVITY * DT * DT) / 2;
      s.vy -= GRAVITY * DT;
      if (s.y <= g && s.vy <= 0) {
        s.y = g;
        s.vy = 0;
        s.grounded = true;
      } else if (s.y < g) s.y = g;
    }

    const eye = { x: -8.8, y: 1.7, z: 5.5 };
    const near = Math.hypot(s.x - eye.x, s.z - eye.z) < 9;
    s.seen = near && [s.crouching ? 1.05 : 1.75, 0.7].some((h) => !blocked(eye, { x: s.x, y: s.y + h, z: s.z }, [byId("watcher")]));
  }

  return { ledgeAhead, s, objects, byId, step, use, putDown, problem, walkTo, walkAndUse, groundAt, blocked, middle, present };
}
