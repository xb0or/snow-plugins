import { build } from "esbuild";
import { rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(scriptDir, "..");
const userscriptOut = path.join(root, "snow-token-leaderboard.user.js");
const testOutDir = path.join(root, "dist-test");

const BANNER = `// ==UserScript==
// @name         排行榜徽标
// @name:en      Token Leaderboard Badge
// @namespace    kedou
// @version      1.5.0
// @description  在顶部状态栏居中显示 Snow App Token 用量排行与距上一名差值
// @author       kedou
// @license      CC-BY-NC-SA-4.0
// @icon         lucide:Trophy
// @snow-target  client
// @snow-scope   global
// @snow-privacy usage
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_addStyle
// ==/UserScript==

`;

const shared = {
  absWorkingDir: root,
  bundle: true,
  splitting: false,
  platform: "browser",
  target: "es2020",
  minify: false,
  legalComments: "none",
  logLevel: "info",
};

await rm(userscriptOut, { force: true });
await rm(path.join(root, "index.js"), { force: true });
await rm(testOutDir, { recursive: true, force: true });

await build({
  ...shared,
  entryPoints: [path.join(root, "src/userscript.ts")],
  outfile: userscriptOut,
  format: "iife",
  banner: { js: BANNER },
});

console.log("已生成 " + path.basename(userscriptOut));
