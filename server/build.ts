// Which build this code is. Deploys inject the git commit (scripts/deploy.mjs); local dev is "dev".
// The Worker always runs the newest code, but a Durable Object with open WebSockets can keep running the old
// code after a deploy; comparing builds lets it notice, save and restart, and lets old browser tabs reload.
declare const __BUILD__: string | undefined;
export const BUILD = typeof __BUILD__ === "string" ? __BUILD__ : "dev";
