// What prepare does only for an Architecture Scan: it stops at too many open findings, and gives the
// agent what is already known.
import type { PreparePart } from "../run-kind.ts";
import {
  findScanRefusals,
  readKnownTickets,
  writeKnownTickets,
} from "./known-tickets.ts";

export const architectureScan: PreparePart = {
  acceptsFindings: false,
  findRefusals: async (github, { text, obstacles }) => [
    ...text.refusals,
    ...obstacles,
    ...(await findScanRefusals(github)),
  ],
  async readInput(github, trusted) {
    const known = await readKnownTickets(github, trusted);
    return () => writeKnownTickets(known);
  },
  // A scan changes nothing, so it must not spend money on assets either, whatever its ticket says.
  assetsOf: () => [],
  publishPermissions: { issues: "write" },
};
