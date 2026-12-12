#!/usr/bin/env tsx
"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);
var prerender_exports = {};
__export(prerender_exports, {
  prerender: () => main
});
module.exports = __toCommonJS(prerender_exports);
var import_fs = __toESM(require("fs"));
var import_path = __toESM(require("path"));
var import_prerender_paths = require("./lib/prerender-paths");
const PUBLIC_DIR = import_path.default.join(__dirname, "../public");
async function main() {
  const mode = (process.env.PRERENDER_MODE || "auto").toLowerCase();
  const existingMode = (0, import_prerender_paths.readPrerenderMode)(PUBLIC_DIR);
  if (process.env.PRERENDER_SKIP_IF_BROWSER === "1" && existingMode === "browser" && import_fs.default.existsSync(import_path.default.join(PUBLIC_DIR, "seo-manifest.json"))) {
    console.log("\u23ED Keeping existing browser prerender (PRERENDER_SKIP_IF_BROWSER=1)");
    return;
  }
  if (mode === "static") {
    const { prerender } = await import("./prerender-static");
    await prerender();
    return;
  }
  if (mode === "browser") {
    const { prerenderWithBrowser } = await import("./prerender-browser");
    await prerenderWithBrowser();
    return;
  }
  try {
    const { prerenderWithBrowser } = await import("./prerender-browser");
    await prerenderWithBrowser();
  } catch (error) {
    console.warn("\u26A0\uFE0F Browser prerender unavailable, falling back to static HTML injection");
    console.warn(error instanceof Error ? error.message : error);
    const { prerender } = await import("./prerender-static");
    await prerender();
  }
}
if (require.main === module) {
  main().catch((error) => {
    console.error("\u274C Prerender failed:", error);
    process.exit(1);
  });
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  prerender
});
