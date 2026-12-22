#!/usr/bin/env node
import type { CompilerAdapter } from "./adapter.types";
import { DiagnosticMode, DiagnosticsResult } from "./diagnostic.types";
import { ReportFormat } from "./run-diagnostics";
export { parseDiagnostics } from "./parse-diagnostics";
export { renderReport } from "./render-report";
export type { RenderOptions } from "./render-report";
export type { DiagnosticMode } from "./diagnostic.types";
export type { ReportFormat } from "./run-diagnostics";
export interface CliOptions {
    targetRoot: string;
    mode: DiagnosticMode;
    project?: string;
    /** Report name; defaults to the target root's folder name. */
    name?: string;
    /** Free-text label stored in the JSON report. */
    note?: string;
    typescriptPath?: string;
    trace: boolean;
    analyzeTrace: boolean;
    /** Fall back to `npx` when `@typescript/analyze-trace` is not installed. */
    allowNpx: boolean;
    outputBase?: string;
    /** Exact parent of the run folder: `<outputDir>/<timestamp>/`. */
    outputDir?: string;
    /** Node.js flags inserted before the compiler CLI path. */
    nodeOptions: string[];
    build: boolean;
    reportFormat: ReportFormat | null;
    pretty: boolean;
    fix: boolean;
    extraArgs: string[];
    /** `--compiler`: "tsc", or an adapter package name or path. */
    compiler: string;
    /** Values of the flags the compiler adapter declared, keyed by option name. */
    adapterOptions: Record<string, string | boolean>;
}
/**
 * First pass over the options (everything before `--`): returns the value of
 * `--compiler`, so the adapter can be loaded before its own flags are parsed.
 */
export declare function findCompilerArgument(optionArgs: string[]): string;
/**
 * Runs diagnostics on one project and writes its JSON and HTML reports.
 * Resolves with the result even when tsc fails (check `exitCode`); rejects
 * only when the run itself cannot happen.
 */
export declare function runDiagnosticsCli(args: string[], adapter?: CompilerAdapter): Promise<DiagnosticsResult>;
export declare function runDiagnosticsMultiCli(args: string[]): Promise<void>;
