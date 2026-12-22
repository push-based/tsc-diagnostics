"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TypeScriptApiError = void 0;
exports.loadTypeScriptApi = loadTypeScriptApi;
exports.loadTypeScriptApiOrExit = loadTypeScriptApiOrExit;
const node_module_1 = require("node:module");
const node_path_1 = require("node:path");
const usage_error_1 = require("./usage-error");
/**
 * Thrown when the installed `typescript` package has no usable JavaScript API.
 * It is a `UsageError`, so the CLI prints the message without a stack trace.
 */
class TypeScriptApiError extends usage_error_1.UsageError {
    constructor(message) {
        super(message);
        this.name = "TypeScriptApiError";
    }
}
exports.TypeScriptApiError = TypeScriptApiError;
// What `fix-tsconfig`, `list` and `diagnostics --fix` call. TypeScript 7 (the
// native compiler) exports only `version` and `versionMajorMinor`.
const REQUIRED_FUNCTIONS = [
    "parseConfigFileTextToJson",
    "parseJsonText",
    "parseJsonSourceFileConfigFileContent",
    "flattenDiagnosticMessageText",
    "getLineAndCharacterOfPosition",
    "isObjectLiteralExpression",
];
let cached;
/**
 * Returns the `typescript` package installed next to this package (a peer
 * dependency, so the consumer's own copy), or throws a TypeScriptApiError when
 * it is missing or does not provide the JavaScript API.
 *
 * TypeScript is loaded on the first call, never when a module is imported:
 * `diagnostics` without `--fix` only spawns `tsc`, so it keeps working with
 * TypeScript 7 or with `--typescript` pointing elsewhere.
 *
 * `resolveFrom` loads `typescript` as seen from that folder instead (not cached).
 */
function loadTypeScriptApi(resolveFrom) {
    if (!resolveFrom && cached)
        return cached;
    const requireFrom = resolveFrom ? (0, node_module_1.createRequire)((0, node_path_1.join)(resolveFrom, "noop.js")) : require;
    let api;
    try {
        api = requireFrom("typescript");
    }
    catch (error) {
        if (error.code !== "MODULE_NOT_FOUND")
            throw error;
        throw new TypeScriptApiError("This command needs the TypeScript 5 or 6 JavaScript API, but the \"typescript\" package was not found.\n" +
            "Install it in your workspace, for example: npm install --save-dev typescript@6");
    }
    const candidate = api;
    const missing = REQUIRED_FUNCTIONS.filter((name) => typeof candidate?.[name] !== "function");
    if (missing.length > 0 || typeof candidate?.sys !== "object" || candidate.sys === null) {
        const version = typeof candidate?.version === "string" ? candidate.version : "(unknown version)";
        throw new TypeScriptApiError(`This command needs the TypeScript 5 or 6 JavaScript API. Found TypeScript ${version}, which does not provide it.`);
    }
    if (!resolveFrom)
        cached = api;
    return api;
}
/** For CLI commands: loads the API, or prints why it cannot and exits with code 1. */
function loadTypeScriptApiOrExit() {
    try {
        return loadTypeScriptApi();
    }
    catch (error) {
        if (!(error instanceof TypeScriptApiError))
            throw error;
        console.error(`Error: ${error.message}`);
        process.exit(1);
    }
}
