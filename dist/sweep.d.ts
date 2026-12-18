import type { CompilerAdapter } from "./adapter.types";
import type { DiagnosticMode } from "./diagnostic.types";
import { SweepSummary } from "./sweep-summary";
import { SweepVariant } from "./sweep-variants";
/** Options of `runSweep`. They mirror the `sweep` command's flags. */
export interface RunSweepOptions {
    /** Project folder; the compiler runs here. Relative paths resolve from `process.cwd()`. */
    targetRoot: string;
    /**
     * Target tsconfig (`-p`), default `tsconfig.json`: absolute, or relative
     * to `targetRoot` (or to `process.cwd()` when the target root has no such file).
     */
    project?: string;
    /** Report name shared by all runs (default `<target-root folder>-sweep`). */
    name?: string;
    /** `"tsc"` (default), an adapter package name or path, or an adapter object. */
    compiler?: string | CompilerAdapter;
    /** Values for the options the adapter declares. */
    adapterOptions?: Record<string, string | boolean>;
    /** `--typescript`: the TypeScript package or its `tsc` script. */
    typescriptPath?: string;
    /** Default `"extendedDiagnostics"`. */
    mode?: DiagnosticMode;
    /** Replaces the default variant list. */
    variants?: SweepVariant[];
    /** Keep only variants whose name contains one of these substrings. */
    only?: string[];
    /** Sweep folder (default `<targetRoot>/ts-diagnostics/sweep-<timestamp>`). */
    outputDir?: string;
    /** Type-check only: `noEmit` in every run; emit-only variants are skipped. */
    noEmit?: boolean;
    /** One unrecorded compile before the baseline, to warm the file cache. Default true. */
    warmup?: boolean;
    /** Node.js flags for the compiler process. */
    nodeOptions?: string[];
    /** Arguments for the compiler (what follows `--`). */
    extraArgs?: string[];
    /** Rejected: a build would also compile the referenced projects into their own output folders. */
    build?: boolean;
    /** Default `"html"`: an HTML report per run. `null` writes only JSON reports. */
    reportFormat?: "html" | null;
    /** No console output. */
    quiet?: boolean;
}
/** What `runSweep` resolves with. */
export interface RunSweepResult {
    /** 0 when the baseline compiled; 1 when it failed. Variant results do not count. */
    exitCode: number;
    summary: SweepSummary;
    files: {
        /** The sweep folder. */
        outputDir: string;
        summaryJson: string;
        summaryCsv: string;
        compareJson?: string;
        compareHtml?: string;
    };
}
/**
 * The first of the arguments after `--` that a sweep cannot accept: one of
 * `OWN_COMPILER_OPTIONS` (tsc takes one or two dashes and any case), or a
 * response file (`@file`), whose content is not checked.
 *
 * An argument that starts with "@" is a response file wherever the compiler
 * does not read it as an option's value, so also after a boolean option
 * (`--listFiles @file`). It is accepted only as the value of one of
 * `PACKAGE_NAME_OPTIONS` (`--types @scope/name`).
 */
export declare function findRejectedExtraArgument(extraArgs: readonly string[]): string | undefined;
/**
 * Runs a sweep: a warm-up compile, the baseline, then every `measure`
 * variant, each through a temporary tsconfig next to the target tsconfig
 * that `extends` it. Writes one diagnostics report per run, a comparison
 * report, `sweep-summary.json` and `sweep-summary.csv` into the sweep folder.
 *
 * Never calls `process.exit`. Rejects when the sweep cannot start (bad
 * options or variants, missing tsconfig) or the baseline printed no
 * statistics; resolves otherwise, with `exitCode` 1 when the baseline failed.
 */
export declare function runSweep(options: RunSweepOptions): Promise<RunSweepResult>;
/** Parses `sweep` arguments into `runSweep` options. */
export declare function parseSweepArgs(argv: string[]): Promise<RunSweepOptions>;
/** The `sweep` command. Sets `process.exitCode`; exits only for `--help`. */
export declare function runSweepCli(args: string[]): Promise<void>;
