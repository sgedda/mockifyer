"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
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
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);
var prerender_paths_exports = {};
__export(prerender_paths_exports, {
  PRERENDER_MODE_FILE: () => import_prerender_paths.PRERENDER_MODE_FILE,
  absoluteHtmlPathForRoute: () => import_prerender_paths.absoluteHtmlPathForRoute,
  readPrerenderMode: () => import_prerender_paths.readPrerenderMode,
  relativeHtmlPathForRoute: () => import_prerender_paths.relativeHtmlPathForRoute,
  removeLegacyFlatHtml: () => import_prerender_paths.removeLegacyFlatHtml,
  resolveHtmlFileForRoute: () => import_prerender_paths.resolveHtmlFileForRoute,
  writePrerenderMode: () => import_prerender_paths.writePrerenderMode
});
module.exports = __toCommonJS(prerender_paths_exports);
var import_prerender_paths = require("../../src/lib/prerender-paths");
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  PRERENDER_MODE_FILE,
  absoluteHtmlPathForRoute,
  readPrerenderMode,
  relativeHtmlPathForRoute,
  removeLegacyFlatHtml,
  resolveHtmlFileForRoute,
  writePrerenderMode
});
