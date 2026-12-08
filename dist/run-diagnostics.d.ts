import type { CompilerAdapter } from "./adapter.types";
import { DiagnosticMode, DiagnosticsResult } from "./diagnostic.types";
export type ReportFormat = "html";
/** Options of `runDiagnostics`. They mirror the `diagnostics` command's flags. */
export interface RunDiagnosticsOptions {
    /** Project folder; relative paths are resolved from `process.cwd()`. */
    targetRoot: string;
    /** Default: `"diagnostics"`. */
    mode?: DiagnosticMode;
    /**
     * tsconfig path (`-p`): absolute, or relative to `targetRoot`. A relative
     * path that does not exist there but does exist from `process.cwd()` is
     * taken from `process.cwd()`.
     */
    project?: string;
    /** Report name (`-n`); default: the target root's folder name. */
    name?: string;
    /** Free-text label stored in the report (`--note`). */
    note?: string;
    /** `--typescript`: the TypeScript package or its `tsc` script. */
    typescriptPath?: string;
    /** Generate a compiler trace in the run folder (`--trace`). */
    trace?: boolean;
    /** Run analyze-trace on the trace. Default: the value of `trace`. */
    analyzeTrace?: boolean;
    /**
     * When `@typescript/analyze-trace` is not installed, download and run it
     * with `npx` (`--allow-npx`). Without it the analysis is skipped with a
     * warning.
     */
    allowNpx?: boolean;
    /** Reports go to `<outputBase>/ts-diagnostics/<timestamp>/` (`-o`). */
    outputBase?: string;
    /** Reports go to `<outputDir>/<timestamp>/` (`--output-dir`). Not with `outputBase`. */
    outputDir?: string;
    /** Node.js flags for the compiler process (`--node-options`). */
    nodeOptions?: string[];
    /** Build mode (`--build`). */
    build?: boolean;
    /** Keep the compiler's coloured, pretty output (`--pretty`). */
    pretty?: boolean;
    /** Apply tsconfig performance fixes first (`--fix`). */
    fix?: boolean;
    /** Default `"html"`; `null` writes only the JSON report. */
    reportFormat?: ReportFormat | null;
    /** Arguments for the compiler (what follows `--` on the command line). */
    extraArgs?: string[];
    /** `"tsc"` (default), an adapter package name or path, or an adapter object. */
    compiler?: string | CompilerAdapter;
    /** Values for the options the adapter declares, keyed by option name. */
    adapterOptions?: Record<string, string | boolean>;
    /** No console output, and no copy of the compiler's output to the console. */
    quiet?: boolean;
}
/** What `runDiagnostics` resolves with. */
export interface RunDiagnosticsResult {
    result: DiagnosticsResult;
    files: {
        /** This run's folder. */
        outputDir: string;
        json: string;
        html?: string;
        traceAnalysis?: string;
    };
}
export declare function buildDateStamp(date: Date): string;
/**
 * Creates and returns a new run folder `<base>/<stamp>`. When that folder
 * exists already (a run started in the same second), it uses
 * `<stamp>_2`, `<stamp>_3`, ... instead, so two runs never share a folder.
 * Creating the folder without `recursive` fails when it exists, which also
 * keeps concurrent processes apart.
 *
 * The separator is `_` because it sorts after `/` and `\`: both the folder
 * names and full report paths (`<stamp>/x.json` before `<stamp>_2/x.json`)
 * then sort chronologically as strings. A `-` would sort before `/`.
 */
export declare function createRunDirectory(baseDirectory: string, stamp: string): Promise<string>;
/** The report name: `--name`, or the target root's folder name. */
export declare function reportName(options: {
    name?: string;
    targetRoot: string;
}): string;
/** Throws when `value` cannot be used as a report name. */
export declare function validateReportName(value: string, option: string): string;
/**
 * Describes how a failed compiler run ended, e.g.
 * "exited with code 2 (3 compile errors)".
 */
export declare function describeCompilerFailure(result: DiagnosticsResult): string;
/** "TypeScript" for tsc (and reports without `compiler`), else the adapter's name. */
export declare function compilerLabel(result: Pick<DiagnosticsResult, "compiler">): string;
/**
 * Checks `adapterOptions` against the options the adapter declares and
 * fills in `false` for declared boolean options that were not given.
 */
export declare function normalizeAdapterOptions(adapter: CompilerAdapter, given?: Record<string, string | boolean>): Record<string, string | boolean>;
/** The adapter for `compiler`: built-in, loaded by name or path, or checked as given. */
export declare function resolveCompiler(compiler: RunDiagnosticsOptions["compiler"]): Promise<CompilerAdapter>;
export declare function runDiagnostics(runOptions: RunDiagnosticsOptions): Promise<RunDiagnosticsResult>;
