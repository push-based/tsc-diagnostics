export type DiagnosticMode = "diagnostics" | "extendedDiagnostics";

export type KnownMetricKey =
    | "files"
    | "lines"
    | "nodes"
    | "identifiers"
    | "symbols"
    | "types"
    | "instantiations"
    | "memoryUsed"
    | "ioRead"
    | "ioWrite"
    | "parseTime"
    | "bindTime"
    | "checkTime"
    | "emitTime"
    | "programTime"
    | "totalTime"
    | "createSourceFileTime"
    | "forEachChildTime"
    | "getSymbolOfNodeTime"
    | "resolveTypeReferenceDirectivesTime"
    | "getResolvedProjectReferencePerProjectTime"
    | "getSignatureFromDeclarationTime";

export type MetricUnit =
    | "count"
    | "seconds"
    | "milliseconds"
    | "KiB"
    | "MiB"
    | "bytes"
    | "percent";

export interface ParsedMetric {
    raw: string;
    value: number | string;
    unit?: MetricUnit;
}

/**
 * Known keys receive editor completion, while the index signature supports
 * new or version-specific labels emitted by TypeScript.
 */
export type DiagnosticsMetrics =
    Partial<Record<KnownMetricKey, ParsedMetric>> &
    Record<string, ParsedMetric>;

export interface DiagnosticsResult {
    /** 2 since compiler adapters; version 1 reports have no `compiler`. */
    schemaVersion: 1 | 2;
    /** Name of the compiler adapter that ran. Missing in version 1 reports: read it as `"tsc"`. */
    compiler?: string;
    mode: DiagnosticMode;
    targetRoot: string;
    targetName: string;
    /**
     * Where `targetName` comes from: `--name` ("option") or the target
     * root's folder name ("folder"). Missing in older reports: there a name
     * that differs from the folder name is read as given with `--name`.
     */
    nameSource?: "option" | "folder";
    project?: string;
    /** Free-text label given with `--note`, e.g. the option a sweep changed. */
    note?: string;
    generatedAt: string;
    command: string[];
    cwd: string;
    startedAt: string;
    finishedAt: string;
    durationMs: number;
    exitCode: number | null;
    signal: NodeJS.Signals | null;
    metrics: DiagnosticsMetrics;
    /** Warnings from the compiler adapter's `validate`; only present when there are any. */
    warnings?: string[];
    stdout: string;
    stderr: string;
    traceFiles?: string[];
    traceAnalysis?: {
        tracePath: string;
        command: string[];
        exitCode: number | null;
        signal: NodeJS.Signals | null;
        /**
         * How the analysis ended. analyze-trace exits with 1 when it found no
         * hot spots, so `exitCode` alone does not tell a failure from that.
         * Missing in older reports.
         */
        status?: "hot-spots" | "nothing-found" | "failed";
        output: string;
        outputFile?: string;
        error?: string;
    };
    fixReport?: {
        dry_run: boolean;
        files_modified: number;
        changes: Array<{
            config: string;
            applied: string[];
            skipped: string[];
        }>;
    };
}

/** Report `schemaVersion`s that `aggregate` and `compare` read. */
export const SUPPORTED_SCHEMA_VERSIONS: readonly DiagnosticsResult["schemaVersion"][] = [1, 2];

export function isSupportedSchemaVersion(value: unknown): value is DiagnosticsResult["schemaVersion"] {
    return SUPPORTED_SCHEMA_VERSIONS.includes(value as DiagnosticsResult["schemaVersion"]);
}

/** The report's compiler adapter; version 1 reports have none and come from tsc. */
export function reportCompiler(report: Pick<DiagnosticsResult, "compiler">): string {
    return report.compiler ?? "tsc";
}
