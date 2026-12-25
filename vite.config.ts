import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Agents' worktrees are full copies of this project inside the repository. The path is absolute,
// because "**/.claude/**" would also match everything when Vite runs inside such a worktree.
const agentFiles = fileURLToPath(new URL(".claude/**", import.meta.url));

export default defineConfig({
  optimizeDeps: { entries: ["index.html"] },
  // three.js alone is larger than Vite's default limit of 500 kB.
  build: { chunkSizeWarningLimit: 1000 },
  server: { port: 5173, strictPort: true, watch: { ignored: [agentFiles] } },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts", "scripts/**/*.test.ts"],
  },
});
