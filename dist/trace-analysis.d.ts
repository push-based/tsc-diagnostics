export declare const TRACE_ANALYZER_PACKAGE = "@typescript/analyze-trace";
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
export declare function findLocalTraceAnalyzer(searchFrom: string[]): string | undefined;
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
export declare function resolveTraceAnalyzer(options: {
    tracePath: string;
    cwd: string;
    searchFrom: string[];
    allowNpx: boolean;
    platform?: NodeJS.Platform;
}): TraceAnalyzerInvocation | undefined;
/** The warning for a run with `--trace` when the analyzer is not installed. */
export declare function missingTraceAnalyzerWarning(): string;
/**
 * analyze-trace exits with 0 when it found hot spots, 1 when it found none and
 * 2 on an error. npx itself also exits with 1 when it fails, so "found
 * nothing" is recognised by the analyzer's own summary line as well.
 */
export declare function traceAnalysisFoundNothing(result: TraceAnalysisResult): boolean;
export declare function runTraceAnalysis(invocation: TraceAnalyzerInvocation, echo?: boolean): Promise<TraceAnalysisResult>;
