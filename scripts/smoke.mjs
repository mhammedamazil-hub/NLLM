// Reproducible browser audit. No absolute /tmp dependencies.
// Build/start the app first, then: node scripts/smoke.mjs
import { spawnSync } from "node:child_process";
const result = spawnSync("npx", ["playwright", "test"], { stdio: "inherit", env: process.env });
process.exit(result.status ?? 1);
