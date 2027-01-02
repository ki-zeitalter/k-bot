// What prepare on the code owner's Mac does only to build a ticket: it finds out whether the run can make
// the assets that the ticket names.
import { findAssetRefusals, namedAssets } from "../assets-line.ts";
import { messageOf } from "../error-message.ts";
import { readAssetSecrets } from "../fal-key.ts";
import type { PreparePart } from "../run-kind.ts";

export const ticketBuild: PreparePart = {
  acceptsFindings: true,
  findRefusals(_github, { text, obstacles }) {
    const refusals = [
      ...text.refusals,
      ...findAssetRefusals(text.ticket),
      ...obstacles,
    ];
    if (namedAssets(text.ticket).length > 0)
      try {
        readAssetSecrets();
      } catch (error) {
        // Not left waiting with its label: that would hold up all tickets after it.
        refusals.push(messageOf(error));
      }
    return Promise.resolve(refusals);
  },
  readInput: () => Promise.resolve(() => {}),
  assetsOf: namedAssets,
  publishPermissions: {
    contents: "write",
    issues: "write",
    pull_requests: "write",
  },
};
