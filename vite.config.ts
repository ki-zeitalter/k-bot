import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";

// Agents' worktrees are full copies of this project inside the repository. The path is absolute,
// because "**/.claude/**" would also match everything when Vite runs inside such a worktree.
const agentFiles = fileURLToPath(new URL(".claude/**", import.meta.url));

/**
 * The tests of the factory and of the other tooling that only humans change. App work cannot break
 * them. Both folders must be protected in scripts/factory/refused-changes.ts, or a change in them
 * would not run them.
 */
const factoryTests = "scripts/{factory,tests}/**/*.test.ts";

/** Set by the software factory, which looks for skipped tests (scripts/factory/skipped-tests.ts). */
const reportDir = process.env["TEST_REPORT_DIR"];

/**
 * In the Agent Dev Container (compose.yaml sets AGENT_WORKSPACE), the server must listen on all
 * interfaces, on the port that the container publishes to the loopback of the developer's machine.
 * That occupies 127.0.0.1:5173 there, so a server started outside the container has its own port.
 * Vite's default host, "localhost", can mean only IPv6 (::1), which hides such a conflict: the browser
 * may then reach the container instead.
 */
const address = process.env["AGENT_WORKSPACE"]
  ? { host: "0.0.0.0", port: 5173 }
  : { host: "127.0.0.1", port: 5174 };

export default defineConfig({
  optimizeDeps: { entries: ["index.html", "src/viewer/index.html"] },
  // three.js alone is larger than Vite's default limit of 500 kB.
  build: { chunkSizeWarningLimit: 1000 },
  server: {
    ...address,
    strictPort: true,
    watch: { ignored: [agentFiles] },
  },
  test: {
    environment: "node",
    // In a run of the software factory, it leads to a relay that spends real money (ADR 0008).
    env: { ASSET_RELAY_URL: "" },
    projects: [
      // `npm test`, a part of `check:all`
      {
        extends: true,
        test: {
          name: "app",
          include: ["tests/**/*.test.ts", "scripts/**/*.test.ts"],
          exclude: [...configDefaults.exclude, factoryTests],
        },
      },
      // `npm run check:factory`
      { extends: true, test: { name: "factory", include: [factoryTests] } },
    ],
    ...(reportDir && {
      reporters: ["default", "json"],
      outputFile: { json: `${reportDir}/vitest.json` },
    }),
  },
});
