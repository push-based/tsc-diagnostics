import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import process from "node:process";

export const TRACE_ANALYZER_PACKAGE = "@typescript/analyze-trace";

const TRACE_ANALYZER_BIN = "analyze-trace";

/** How analyze-trace is started for one run. */
export interface TraceAnalyzerInvocation {
    /** `"local"`: an installed package run with Node; `"npx"`: downloaded by npx. */
    source: "local" | "npx";
    /** The command as recorded in the report; `command[0]` is the executable. */
    command: string[];
    cwd: string;
    /** Run through the system shell (npx on Windows only). */
    shell: boolean;
}

export interface TraceAnalysisResult {
    command: string[];
    exitCode: number | null;
    signal: NodeJS.Signals | null;
    output: string;
}

/**
 * Finds the `analyze-trace` script of an installed `@typescript/analyze-trace`,
 * looking from each folder in `searchFrom` (and their parents) in order.
 * Returns `undefined` when the package is not installed or has no such bin.
 */
export function findLocalTraceAnalyzer(
    searchFrom: string[],
): string | undefined {
    let packageJsonPath: string;

    try {
        packageJsonPath = require.resolve(
            `${TRACE_ANALYZER_PACKAGE}/package.json`,
            { paths: searchFrom },
        );
    } catch {
        return undefined;
    }

    let bin: unknown;

    try {
        bin = (JSON.parse(readFileSync(packageJsonPath, "utf8")) as { bin?: unknown }).bin;
    } catch {
        return undefined;
    }

    const script =
        typeof bin === "string"
            ? bin
            : typeof bin === "object" && bin !== null
                ? (bin as Record<string, unknown>)[TRACE_ANALYZER_BIN]
                : undefined;

    return typeof script === "string" && script !== ""
        ? resolve(dirname(packageJsonPath), script)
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
export function resolveTraceAnalyzer(options: {
    tracePath: string;
    cwd: string;
    searchFrom: string[];
    allowNpx: boolean;
    platform?: NodeJS.Platform;
}): TraceAnalyzerInvocation | undefined {
    const script = findLocalTraceAnalyzer(options.searchFrom);

    if (script !== undefined) {
        return {
            source: "local",
            command: [process.execPath, script, options.tracePath],
            cwd: options.cwd,
            shell: false,
        };
    }

    if (!options.allowNpx) {
        return undefined;
    }

    return {
        source: "npx",
        command: ["npx", "--yes", TRACE_ANALYZER_PACKAGE, "."],
        cwd: options.tracePath,
        shell: (options.platform ?? process.platform) === "win32",
    };
}

/** The warning for a run with `--trace` when the analyzer is not installed. */
export function missingTraceAnalyzerWarning(): string {
    return (
        `Trace analysis skipped: ${TRACE_ANALYZER_PACKAGE} is not installed. ` +
        `Install it with "npm install --save-dev ${TRACE_ANALYZER_PACKAGE}", ` +
        "or pass --allow-npx to download it with npx."
    );
}

/**
 * analyze-trace exits with 0 when it found hot spots, 1 when it found none and
 * 2 on an error. npx itself also exits with 1 when it fails, so "found
 * nothing" is recognised by the analyzer's own summary line as well.
 */
export function traceAnalysisFoundNothing(result: TraceAnalysisResult): boolean {
    return result.exitCode === 1 && /^Found nothing in \d+ project/m.test(result.output);
}

/** How an analysis ended, as stored in the report's `traceAnalysis.status`. */
export type TraceAnalysisStatus = "hot-spots" | "nothing-found" | "failed";

/** The analyzer's exit code alone does not tell: 1 is "found nothing" for analyze-trace and a failure for npx. */
export function traceAnalysisStatus(result: TraceAnalysisResult): TraceAnalysisStatus {
    if (traceAnalysisFoundNothing(result)) return "nothing-found";
    return result.exitCode === 0 ? "hot-spots" : "failed";
}

/**
 * Whether the compiler ended without finishing its trace: stopped by a
 * signal, or with an exit code above 128. Shells report a signal as 128 plus
 * its number, and Node.js on Windows exits with 134 when it aborts (when it
 * runs out of memory, for example). A compile that fails with errors exits
 * with a small code and still writes a complete trace.
 */
export function compilerCrashed(output: { exitCode: number | null; signal: NodeJS.Signals | null }): boolean {
    return output.signal !== null || output.exitCode === null || output.exitCode > 128;
}

/** The warning for a run with `--trace` whose compiler crashed; `outcome` is e.g. "TypeScript was terminated by SIGABRT". */
export function incompleteTraceWarning(outcome: string): string {
    return `Trace analysis skipped: ${outcome}, so the trace is incomplete.`;
}

export async function runTraceAnalysis(
    invocation: TraceAnalyzerInvocation,
    echo = true,
): Promise<TraceAnalysisResult> {
    return new Promise<TraceAnalysisResult>(
        (resolveAnalysis, rejectAnalysis) => {
            const [executable, ...args] = invocation.command;
            const child = invocation.shell
                ? spawn(invocation.command.join(" "), {
                    cwd: invocation.cwd,
                    env: process.env,
                    shell: true,
                    stdio: ["ignore", "pipe", "pipe"],
                })
                : spawn(executable, args, {
                    cwd: invocation.cwd,
                    env: process.env,
                    stdio: ["ignore", "pipe", "pipe"],
                });

            let stdout = "";
            let stderr = "";

            child.stdout.setEncoding("utf8");
            child.stderr.setEncoding("utf8");

            child.stdout.on("data", (chunk: string) => {
                stdout += chunk;
                if (echo) process.stdout.write(chunk);
            });

            child.stderr.on("data", (chunk: string) => {
                stderr += chunk;
                if (echo) process.stderr.write(chunk);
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
        },
    );
}
