"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.renderReport = renderReport;
const promises_1 = require("node:fs/promises");
const node_path_1 = require("node:path");
const serialize_for_script_1 = require("./serialize-for-script");
const theme_splice_1 = require("./theme-splice");
async function renderReport(options) {
    const template = await (0, promises_1.readFile)(options.templatePath, "utf8");
    const sharedStyles = await (0, promises_1.readFile)((0, node_path_1.resolve)(__dirname, "theme", "design-tokens.css"), "utf8");
    const sharedScript = await (0, promises_1.readFile)((0, node_path_1.resolve)(__dirname, "theme", "shared-report.js"), "utf8");
    const html = (0, serialize_for_script_1.injectScriptData)((0, theme_splice_1.spliceMarkerBlock)((0, theme_splice_1.spliceMarkerBlock)(template, "SHARED_STYLES", sharedStyles), "SHARED_SCRIPT", sharedScript), "REPORT_DATA", options.reportData);
    await (0, promises_1.writeFile)(options.outputPath, html, "utf8");
}
