// npm run deploy: build the game and the Worker stamped with the current git commit, then deploy.
import { execSync } from "node:child_process";
const sha = execSync("git rev-parse --short HEAD").toString().trim();
const dirty = execSync("git status --porcelain").toString().trim() ? "-dirty" : "";
const build = sha + dirty;
const run = (cmd, env = {}) => execSync(cmd, { stdio: "inherit", env: { ...process.env, WRANGLER_SEND_METRICS: "false", ...env } });
run("npm run typecheck");
run("npx vite build", { BUILD_ID: build });
run(`npx wrangler deploy --define __BUILD__:'"${build}"'`);
console.log(`deployed build ${build}`);
