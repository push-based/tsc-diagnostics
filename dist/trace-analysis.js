"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.TRACE_ANALYZER_PACKAGE = void 0;
exports.findLocalTraceAnalyzer = findLocalTraceAnalyzer;
exports.resolveTraceAnalyzer = resolveTraceAnalyzer;
exports.missingTraceAnalyzerWarning = missingTraceAnalyzerWarning;
exports.traceAnalysisFoundNothing = traceAnalysisFoundNothing;
exports.traceAnalysisStatus = traceAnalysisStatus;
exports.compilerCrashed = compilerCrashed;
exports.incompleteTraceWarning = incompleteTraceWarning;
exports.runTraceAnalysis = runTraceAnalysis;
const node_child_process_1 = require("node:child_process");
const node_fs_1 = require("node:fs");
const node_path_1 = require("node:path");
const node_process_1 = __importDefault(require("node:process"));
exports.TRACE_ANALYZER_PACKAGE = "@typescript/analyze-trace";
const TRACE_ANALYZER_BIN = "analyze-trace";
/**
 * Finds the `analyze-trace` script of an installed `@typescript/analyze-trace`,
 * looking from each folder in `searchFrom` (and their parents) in order.
 * Returns `undefined` when the package is not installed or has no such bin.
 */
function findLocalTraceAnalyzer(searchFrom) {
    let packageJsonPath;
    try {
        packageJsonPath = require.resolve(`${exports.TRACE_ANALYZER_PACKAGE}/package.json`, { paths: searchFrom });
    }
    catch {
        return undefined;
    }
    let bin;
    try {
        bin = JSON.parse((0, node_fs_1.readFileSync)(packageJsonPath, "utf8")).bin;
    }
    catch {
        return undefined;
    }
    const script = typeof bin === "string"
        ? bin
        : typeof bin === "object" && bin !== null
            ? bin[TRACE_ANALYZER_BIN]
            : undefined;
    return typeof script === "string" && script !== ""
        ? (0, node_path_1.resolve)((0, node_path_1.dirname)(packageJsonPath), script)
        : undefined;
}
/**
 * Decides how to run analyze-trace on `tracePath`:
 * - the package is installed (found from `searchFrom`): run its bin script
 *   with the current Node executable, in `cwd`;
 * - not installed and `allowNpx`: `npx --yes @typescript/analyze-trace .`
 *   in the trace folder;
 * - otherwise `undefined`: the caller skips the analysis.
 *
 * The npx command passes the trace folder as `.` (it runs in that folder),
 * so the command line is the same fixed text on every platform. On Windows
 * `npx` is a `.cmd` file, which Node only starts through a shell; with a
 * fixed command line nothing from the user's paths reaches the shell.
 */
function resolveTraceAnalyzer(options) {
    const script = findLocalTraceAnalyzer(options.searchFrom);
    if (script !== undefined) {
        return {
            source: "local",
            command: [node_process_1.default.execPath, script, options.tracePath],
            cwd: options.cwd,
            shell: false,
        };
    }
    if (!options.allowNpx) {
        return undefined;
    }
    return {
        source: "npx",
        command: ["npx", "--yes", exports.TRACE_ANALYZER_PACKAGE, "."],
        cwd: options.tracePath,
        shell: (options.platform ?? node_process_1.default.platform) === "win32",
    };
}
/** The warning for a run with `--trace` when the analyzer is not installed. */
function missingTraceAnalyzerWarning() {
    return (`Trace analysis skipped: ${exports.TRACE_ANALYZER_PACKAGE} is not installed. ` +
        `Install it with "npm install --save-dev ${exports.TRACE_ANALYZER_PACKAGE}", ` +
        "or pass --allow-npx to download it with npx.");
}
/**
 * analyze-trace exits with 0 when it found hot spots, 1 when it found none and
 * 2 on an error. npx itself also exits with 1 when it fails, so "found
 * nothing" is recognised by the analyzer's own summary line as well.
 */
function traceAnalysisFoundNothing(result) {
    return result.exitCode === 1 && /^Found nothing in \d+ project/m.test(result.output);
}
/** The analyzer's exit code alone does not tell: 1 is "found nothing" for analyze-trace and a failure for npx. */
function traceAnalysisStatus(result) {
    if (traceAnalysisFoundNothing(result))
        return "nothing-found";
    return result.exitCode === 0 ? "hot-spots" : "failed";
}
/**
 * Whether the compiler ended without finishing its trace: stopped by a
 * signal, or with an exit code above 128. Shells report a signal as 128 plus
 * its number, and Node.js on Windows exits with 134 when it aborts (when it
 * runs out of memory, for example). A compile that fails with errors exits
 * with a small code and still writes a complete trace.
 */
function compilerCrashed(output) {
    return output.signal !== null || output.exitCode === null || output.exitCode > 128;
}
/** The warning for a run with `--trace` whose compiler crashed; `outcome` is e.g. "TypeScript was terminated by SIGABRT". */
function incompleteTraceWarning(outcome) {
    return `Trace analysis skipped: ${outcome}, so the trace is incomplete.`;
}
async function runTraceAnalysis(invocation, echo = true) {
    return new Promise((resolveAnalysis, rejectAnalysis) => {
        const [executable, ...args] = invocation.command;
        const child = invocation.shell
            ? (0, node_child_process_1.spawn)(invocation.command.join(" "), {
                cwd: invocation.cwd,
                env: node_process_1.default.env,
                shell: true,
                stdio: ["ignore", "pipe", "pipe"],
            })
            : (0, node_child_process_1.spawn)(executable, args, {
                cwd: invocation.cwd,
                env: node_process_1.default.env,
                stdio: ["ignore", "pipe", "pipe"],
            });
        let stdout = "";
        let stderr = "";
        child.stdout.setEncoding("utf8");
        child.stderr.setEncoding("utf8");
        child.stdout.on("data", (chunk) => {
            stdout += chunk;
            if (echo)
                node_process_1.default.stdout.write(chunk);
        });
        child.stderr.on("data", (chunk) => {
            stderr += chunk;
            if (echo)
                node_process_1.default.stderr.write(chunk);
        });
        child.once("error", rejectAnalysis);
        child.once("close", (exitCode, signal) => {
            resolveAnalysis({
                exitCode,
                signal,
                output: [stdout, stderr]
                    .filter(Boolean)
                    .join("\n"),
                command: [...invocation.command],
            });
        });
    });
}
