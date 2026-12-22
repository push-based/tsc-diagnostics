#!/usr/bin/env node
/** Options of `runCompare`. They mirror the `compare` command's arguments. */
export interface RunCompareOptions {
    /** Folders or report JSON files to scan; relative paths resolve from `process.cwd()`. */
    inputPaths: string[];
    /** Where the comparison report goes (default: the first input path). */
    outputDir?: string;
    /** Only reports with this `targetName`. */
    targetName?: string;
    /** No console output (warnings about unreadable files are still printed). */
    quiet?: boolean;
}
/** What `runCompare` resolves with. */
export interface RunCompareResult {
    json: string;
    html: string;
    /** Number of reports compared. */
    reports: number;
}
/**
 * Thrown by `runCompare` when there is nothing to compare. `exitCode` is
 * what the `compare` command exits with: 0 when no reports were found at
 * all, 1 when reports exist but none matches `targetName`.
 */
export declare class CompareInputError extends Error {
    readonly exitCode: number;
    constructor(message: string, exitCode: number);
}
/**
 * Collects the diagnostics reports below `inputPaths` and writes a JSON and
 * an HTML comparison report into `outputDir`. Never calls `process.exit`.
 */
export declare function runCompare(options: RunCompareOptions): Promise<RunCompareResult>;
export declare function runCompareCli(args: string[]): Promise<void>;
