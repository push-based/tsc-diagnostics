/**
 * Statuses, deltas and summary files of `tsc-diagnostics sweep`.
 */
import type { DiagnosticsResult } from "./diagnostic.types";
/**
 * - `ok`: ran and is comparable with the baseline.
 * - `failed`: ran, but with more compile errors than the baseline (or failed
 *   where the baseline passed).
 * - `rejected`: the override broke the compile rather than changed its cost:
 *   a new config error, far fewer files than the baseline, no statistics, or
 *   emit that collapsed. Not comparable.
 * - `skipped`: not run (a `skip` variant, an emit-only variant in a sweep
 *   without emit, or a run that could not start).
 * - `unchanged`: not run, because the tsconfig already has the override's values.
 */
export type SweepStatus = "ok" | "failed" | "rejected" | "skipped" | "unchanged";
/** The metrics a sweep compares, as stored in the summary. */
export declare const SWEEP_METRICS: readonly ["files", "programTime", "checkTime", "emitTime", "totalTime"];
export type SweepMetricKey = (typeof SWEEP_METRICS)[number];
/** Difference to the baseline. `percent` is null when the baseline value is 0. */
export interface SweepMetricDelta {
    absolute: number;
    percent: number | null;
}
/** One row of the sweep summary. Times are in seconds; missing metrics are null. */
export interface SweepRow {
    name: string;
    status: SweepStatus;
    reason?: string;
    impact?: string;
    /** `kind` of a `skip` variant. */
    kind?: string;
    /** The variant's override (empty for the baseline). */
    override: Record<string, unknown>;
    exitCode: number | null;
    compileErrors: number | null;
    files: number | null;
    programTime: number | null;
    checkTime: number | null;
    emitTime: number | null;
    totalTime: number | null;
    /** Only for `ok` runs; each metric is null when either side is missing. */
    delta: Record<SweepMetricKey, SweepMetricDelta | null> | null;
    /** The run's JSON report, relative to the sweep folder; null when not run. */
    report: string | null;
}
/** Thresholds used to mark a run `rejected`. */
export declare const SWEEP_RULES: {
    /** A run that compiles fewer files than this share of the baseline's is rejected. */
    readonly minFilesRatio: 0.5;
    /**
     * When the baseline's emit time is at least `minBaselineSeconds`, a run
     * whose emit time drops below `maxRatio` of it is rejected (emit stopped,
     * usually because of errors). Not applied to emit-only and incremental variants.
     */
    readonly emitCollapse: {
        readonly minBaselineSeconds: 2;
        readonly maxRatio: 0.2;
    };
};
/** Contents of `sweep-summary.json`. */
export interface SweepSummary {
    schemaVersion: 1;
    generatedAt: string;
    target: {
        targetRoot: string;
        /** Absolute path of the target tsconfig. */
        project: string;
        /** Report name shared by every run of the sweep. */
        name: string;
    };
    compiler: string;
    /** Version of the TypeScript API that read the tsconfig, when it could. */
    typescriptVersion?: string;
    /** False for `--no-emit`, or when the tsconfig sets `noEmit`. */
    emit: boolean;
    rules: typeof SWEEP_RULES;
    baseline: SweepRow;
    variants: SweepRow[];
    /** The comparison report over every run, relative to the sweep folder. */
    compare?: {
        json: string;
        html: string;
    };
}
/**
 * Config errors in the compiler output: codes TS5xxx, TS6xxx and TS18xxx
 * that are not attached to a source file (they have no position, or point
 * into a `.json` tsconfig). Returned as `TSxxxx: message`, without the
 * position, so runs with different temporary tsconfigs can be compared.
 */
export declare function findConfigErrors(output: string): string[];
/** Reads the summary metrics of one run. */
export declare function readRunMetrics(result: DiagnosticsResult): Pick<SweepRow, SweepMetricKey | "exitCode" | "compileErrors">;
/** True when the run printed the statistics a sweep needs. */
export declare function hasStatistics(row: Pick<SweepRow, SweepMetricKey>): boolean;
/** Deltas of every sweep metric against the baseline. */
export declare function computeDeltas(row: Pick<SweepRow, SweepMetricKey>, baseline: Pick<SweepRow, SweepMetricKey>): Record<SweepMetricKey, SweepMetricDelta | null>;
/**
 * Decides the status of a run against the baseline. `checks` says which
 * rules apply to this variant.
 */
export declare function classifyRun(run: {
    row: Pick<SweepRow, SweepMetricKey | "exitCode" | "compileErrors">;
    configErrors: string[];
}, baseline: {
    row: Pick<SweepRow, SweepMetricKey | "exitCode" | "compileErrors">;
    configErrors: string[];
}, checks: {
    emitCollapse: boolean;
}): {
    status: SweepStatus;
    reason?: string;
};
/** `sweep-summary.csv`: one header line, then the baseline and every variant. */
export declare function renderSummaryCsv(summary: SweepSummary): string;
/**
 * Rows for the console table, runs only: the baseline first, then variants
 * sorted by total-time delta (largest saving first), then runs without a delta.
 */
export declare function summaryTableRows(summary: SweepSummary): Record<string, string>[];
