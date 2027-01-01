// PROTOTYPE. Where Parts and boxes are; used by the view, the checks and the run alike.
import { MODELS } from "./mission.js";
export const rad = (d) => (d * Math.PI) / 180;
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
/** From an object's own directions to those of the Mission, and back. */
export const outOf = (x, z, a) => [x * Math.cos(a) + z * Math.sin(a), z * Math.cos(a) - x * Math.sin(a)];
export const into = (x, z, a) => outOf(x, z, -a);

export function partPlace(o, part) {
  const moved = o.moved?.[part.name] ?? { x: 0, y: 0, z: 0, turn: 0 };
  const [x, z] = outOf(part.at[0] + moved.x, part.at[2] + moved.z, rad(o.turn));
  return { x: o.x + x, y: o.y + part.at[1] + moved.y, z: o.z + z, turn: o.turn + moved.turn };
}
export function boxesOf(o, def, wanted = (p) => p.blocks || p.blocksView) {
  const found = [];
  for (const part of def.parts) {
    if (!wanted(part)) continue;
    const at = partPlace(o, part);
    for (const [bx, by, bz, w, h, d] of part.boxes) {
      const [x, z] = outOf(bx, bz, rad(at.turn));
      found.push({ o, part, x: at.x + x, z: at.z + z, y0: at.y + by - h / 2, y1: at.y + by + h / 2, w, d, a: rad(at.turn), ramp: MODELS[part.model]?.ramp });
    }
  }
  return found;
}
export const topAt = (b, lx) => (b.ramp ? b.y0 + (b.y1 - b.y0) * clamp(lx / b.w + 0.5, 0, 1) : b.y1);
/** Nearest point of a box to a place, in the box's own directions. */
export function nearest(b, x, z) {
  const [lx, lz] = into(x - b.x, z - b.z, b.a);
  const cx = clamp(lx, -b.w / 2, b.w / 2);
  const cz = clamp(lz, -b.d / 2, b.d / 2);
  return { lx, lz, cx, cz, far: Math.hypot(lx - cx, lz - cz) };
}
/** Height on which something stands at a spot. */
export function groundAt(boxes, x, z, upTo = Infinity, margin = 0) {
  let y = 0;
  for (const b of boxes) {
    const n = nearest(b, x, z);
    if (n.far > margin) continue;
    const t = topAt(b, n.cx);
    if (t <= upTo + 0.001) y = Math.max(y, t);
  }
  return y;
}
/** The stretch in which a horizontal ray runs above each box. */
export function crossings(boxes, x, z, angle, range) {
  const found = [];
  for (const b of boxes) {
    if (!b.part.blocksView) continue;
    const [px, pz] = into(x - b.x, z - b.z, b.a);
    const [dx, dz] = into(Math.sin(angle), Math.cos(angle), b.a);
    let t0 = 0, t1 = range;
    for (const [p, d, half] of [[px, dx, b.w / 2], [pz, dz, b.d / 2]]) {
      if (Math.abs(d) < 1e-9) { if (Math.abs(p) > half) t1 = -1; continue; }
      const s = (-half - p) / d, e = (half - p) / d;
      t0 = Math.max(t0, Math.min(s, e));
      t1 = Math.min(t1, Math.max(s, e));
    }
    if (t0 < t1) found.push({ t0, t1, y0: b.y0, y1: b.y1 });
  }
  return found;
}
export function lineFree(list, eye, d, y) {
  for (const { t0, t1, y0, y1 } of list) {
    if (t0 >= d) continue;
    const a = eye + ((y - eye) * t0) / d, b = eye + ((y - eye) * Math.min(t1, d)) / d;
    if (Math.min(a, b) < y1 && Math.max(a, b) > y0) return false;
  }
  return true;
}
