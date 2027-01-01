// PROTOTYPE. Plays without a page, to see that the rules do anything sensible: node check.mjs
import { createSimulation, DT } from "./simulation.js";
const settings = { shape: "wedge", range: 1, angle: 1, body: "upper", notice: "build", seconds: 1.5, lost: 3, slowCrouch: false, glimpse: true, hearing: true, floors: true };
const run = (title, { at, crouch = false, seconds, input = {} }) => {
  const sim = createSimulation(settings);
  Object.assign(sim.s, { x: at[0], z: at[1], y: at[2] ?? 0, crouching: crouch });
  const log = [];
  const t0 = performance.now();
  let first;
  for (let i = 0; i < seconds / DT; i++) {
    sim.step({ x: 0, z: 0, run: false, jump: false, ...input });
    if (sim.s.log[0] !== first) { first = sim.s.log[0]; log.push(`${first.time.toFixed(1)} ${first.sender}: ${first.name} ${first.data}`); }
  }
  console.log(`\n## ${title} (${((performance.now() - t0) / (seconds / DT)).toFixed(2)} ms per step)`);
  console.log(log.slice(0, 14).join("\n") || "nothing");
  for (const w of sim.watchers) console.log(`  ${w.name}: ${w.state}, ${w.doing}, ${w.x.toFixed(1)}/${w.z.toFixed(1)} h ${w.ground.toFixed(2)}`);
};
run("far away, patrol for 90 s", { at: [9.5, 9.5], seconds: 90 });
run("in front of the camera", { at: [4, 3.5], seconds: 6 });
run("behind crate c1, standing", { at: [4.6, 6.2], seconds: 15 });
run("behind crate c1, crouching", { at: [4.6, 6.2], crouch: true, seconds: 15 });
run("behind low wall, standing", { at: [-4.3, 6.5], seconds: 15 });
run("behind low wall, crouching", { at: [-4.3, 6.5], crouch: true, seconds: 15 });
run("behind window, crouching", { at: [-4.3, 4.2], crouch: true, seconds: 15 });
run("running on the grating", { at: [1.3, 7.5], seconds: 2, input: { x: -1, run: true } });
run("on the high platform, chased", { at: [1.3, -6.5, 1.9], seconds: 40 });
