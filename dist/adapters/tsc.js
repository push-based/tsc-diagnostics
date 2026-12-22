"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.tscAdapter = void 0;
exports.findTypeScriptCli = findTypeScriptCli;
exports.buildCompilerArguments = buildCompilerArguments;
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const node_process_1 = __importDefault(require("node:process"));
const usage_error_1 = require("../usage-error");
/**
 * Finds the `tsc` entry point: `--typescript`, then the target root's
 * `node_modules`, then the working directory's, then whatever
 * `require.resolve` finds from either.
 */
function findTypeScriptCli(options) {
    const candidates = [];
    if (options.typescriptPath) {
        const suppliedPath = (0, node_path_1.isAbsolute)(options.typescriptPath)
            ? options.typescriptPath
            : (0, node_path_1.resolve)(node_process_1.default.cwd(), options.typescriptPath);
        candidates.push(suppliedPath, (0, node_path_1.resolve)(suppliedPath, "bin", "tsc"), (0, node_path_1.resolve)(suppliedPath, "lib", "tsc.js"));
    }
    candidates.push((0, node_path_1.resolve)(options.targetRoot, "node_modules", "typescript", "bin", "tsc"), (0, node_path_1.resolve)(options.targetRoot, "node_modules", "typescript", "lib", "tsc.js"), (0, node_path_1.resolve)(node_process_1.default.cwd(), "node_modules", "typescript", "bin", "tsc"), (0, node_path_1.resolve)(node_process_1.default.cwd(), "node_modules", "typescript", "lib", "tsc.js"));
    try {
        const packageJsonPath = require.resolve("typescript/package.json", {
            paths: [
                options.targetRoot,
                node_process_1.default.cwd(),
            ],
        });
        const packageRoot = (0, node_path_1.dirname)(packageJsonPath);
        candidates.push((0, node_path_1.resolve)(packageRoot, "bin", "tsc"), (0, node_path_1.resolve)(packageRoot, "lib", "tsc.js"));
    }
    catch {
        // TypeScript is not resolvable from the target or tool project.
    }
    // Only files qualify: a `--typescript` package folder must resolve to its
    // bin/tsc, not be executed as a directory (which runs the library entry).
    const cliPath = candidates.find((candidate) => (0, node_fs_1.existsSync)(candidate) && (0, node_fs_1.statSync)(candidate).isFile());
    if (!cliPath) {
        throw new usage_error_1.UsageError([
            "Could not find the TypeScript compiler.",
            "",
            "Install TypeScript in the target workspace:",
            "  npm install --save-dev typescript",
            "",
            "Or provide it explicitly:",
            "  --typescript /path/to/node_modules/typescript",
        ].join("\n"));
    }
    return cliPath;
}
/**
 * The arguments `tsc` gets for one run. Also passed to every Mode A adapter
 * as `baseArgs`.
 */
function buildCompilerArguments(options, tracePath) {
    const compilerArgs = [];
    if (options.build) {
        compilerArgs.push("--build");
        if (options.project) {
            compilerArgs.push(options.project);
        }
    }
    else if (options.project) {
        compilerArgs.push("--project", options.project);
    }
    compilerArgs.push(options.mode === "diagnostics"
        ? "--diagnostics"
        : "--extendedDiagnostics", "--pretty", String(options.pretty));
    if (tracePath) {
        compilerArgs.push("--generateTrace", tracePath);
    }
    compilerArgs.push(...options.extraArgs);
    return compilerArgs;
}
/** The built-in adapter: runs the TypeScript compiler's `tsc` script. */
exports.tscAdapter = {
    name: "tsc",
    supportsBuild: true,
    supportsTrace: true,
    resolveCli: (ctx) => findTypeScriptCli(ctx),
    buildArgs: (_ctx, baseArgs) => baseArgs,
};
