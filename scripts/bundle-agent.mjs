import * as esbuild from "esbuild";

await esbuild.build({
  entryPoints: ["web/agent/browser.ts"],
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  outfile: "web/agent/cntxt-agent.js",
  legalComments: "none",
});