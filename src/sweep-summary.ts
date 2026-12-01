/**
 * Statuses, deltas and summary files of `tsc-diagnostics sweep`.
 */
import type { DiagnosticsResult } from "./diagnostic.types";
import { findCompileErrors, metricNumber, metricSeconds } from "./utils/metric-utils";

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
export const SWEEP_METRICS = ["files", "programTime", "checkTime", "emitTime", "totalTime"] as const;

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
export const SWEEP_RULES = {
    /** A run that compiles fewer files than this share of the baseline's is rejected. */
    minFilesRatio: 0.5,
    /**
     * When the baseline's emit time is at least `minBaselineSeconds`, a run
     * whose emit time drops below `maxRatio` of it is rejected (emit stopped,
     * usually because of errors). Not applied to emit-only and incremental variants.
     */
    emitCollapse: { minBaselineSeconds: 2, maxRatio: 0.2 },
} as const;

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
    compare?: { json: string; html: string };
}

const ANSI_ESCAPE = /\u001b\[[0-9;]*m/g;
const ERROR_LINE = /^(?:(\S.*?)(?:\(\d+,\d+\): |:\d+:\d+ - ))?error (TS(\d+): .*)$/;

/**
 * Config errors in the compiler output: codes TS5xxx, TS6xxx and TS18xxx
 * that are not attached to a source file (they have no position, or point
 * into a `.json` tsconfig). Returned as `TSxxxx: message`, without the
 * position, so runs with different temporary tsconfigs can be compared.
 */
export function findConfigErrors(output: string): string[] {
    const errors: string[] = [];

    for (const rawLine of output.split(/\r?\n/)) {
        const match = ERROR_LINE.exec(rawLine.replace(ANSI_ESCAPE, "").trimEnd());

        if (!match) continue;

        const [, file, message, code] = match;
        const isConfigCode = /^(5|6|18)\d{3}$/.test(code);
        const isSourcePosition = file !== undefined && !/\.json$/i.test(file);

        if (isConfigCode && !isSourcePosition) {
            // Messages name the temporary tsconfig; keep them comparable.
            errors.push(message.replace(/tsconfig\.tsd-sweep-[^'"\s]*?\.json/g, "<tsconfig>"));
        }
    }

    return errors;
}

/** Reads the summary metrics of one run. */
export function readRunMetrics(result: DiagnosticsResult): Pick<SweepRow, SweepMetricKey | "exitCode" | "compileErrors"> {
    const value = (number: number | undefined): number | null => number ?? null;

    return {
        exitCode: result.exitCode,
        compileErrors: findCompileErrors(result).length,
        files: value(metricNumber(result.metrics, "files")),
        programTime: value(metricSeconds(result.metrics, "programTime")),
        checkTime: value(metricSeconds(result.metrics, "checkTime")),
        emitTime: value(metricSeconds(result.metrics, "emitTime")),
        totalTime: value(metricSeconds(result.metrics, "totalTime")),
    };
}

/** True when the run printed the statistics a sweep needs. */
export function hasStatistics(row: Pick<SweepRow, SweepMetricKey>): boolean {
    return row.totalTime !== null || row.checkTime !== null || row.files !== null;
}

function round(value: number, digits: number): number {
    const factor = 10 ** digits;
    return Math.round(value * factor) / factor;
}

/** Deltas of every sweep metric against the baseline. */
export function computeDeltas(
    row: Pick<SweepRow, SweepMetricKey>,
    baseline: Pick<SweepRow, SweepMetricKey>,
): Record<SweepMetricKey, SweepMetricDelta | null> {
    const deltas = {} as Record<SweepMetricKey, SweepMetricDelta | null>;

    for (const key of SWEEP_METRICS) {
        const value = row[key];
        const base = baseline[key];

        deltas[key] =
            value === null || base === null
                ? null
                : {
                    absolute: round(value - base, 3),
                    percent: base === 0 ? null : round(((value - base) / base) * 100, 1),
                };
    }

    return deltas;
}

/**
 * Decides the status of a run against the baseline. `checks` says which
 * rules apply to this variant.
 */
export function classifyRun(
    run: { row: Pick<SweepRow, SweepMetricKey | "exitCode" | "compileErrors">; configErrors: string[] },
    baseline: { row: Pick<SweepRow, SweepMetricKey | "exitCode" | "compileErrors">; configErrors: string[] },
    checks: { emitCollapse: boolean },
): { status: SweepStatus; reason?: string } {
    const { row } = run;
    const base = baseline.row;

    if (row.exitCode !== 0) {
        const known = new Set(baseline.configErrors);
        const newError = run.configErrors.find((error) => !known.has(error));

        if (newError !== undefined) {
            return { status: "rejected", reason: `config error: ${newError}` };
        }
    }

    if (!hasStatistics(row)) {
        return { status: "rejected", reason: "the compiler printed no statistics" };
    }

    if (
        row.files !== null &&
        base.files !== null &&
        row.files < base.files * SWEEP_RULES.minFilesRatio
    ) {
        return {
            status: "rejected",
            reason:
                `compiled ${row.files} files, less than ${SWEEP_RULES.minFilesRatio * 100}% ` +
                `of the baseline's ${base.files}`,
        };
    }

    const errors = row.compileErrors ?? 0;
    const baseErrors = base.compileErrors ?? 0;

    if (errors > baseErrors || (row.exitCode !== 0 && base.exitCode === 0)) {
        return {
            status: "failed",
            reason:
                errors > 0
                    ? `${errors} compile error${errors === 1 ? "" : "s"} (baseline: ${baseErrors})`
                    : `exited with ${row.exitCode === null ? "a signal" : `code ${row.exitCode}`} (baseline: 0)`,
        };
    }

    const { minBaselineSeconds, maxRatio } = SWEEP_RULES.emitCollapse;

    if (
        checks.emitCollapse &&
        base.emitTime !== null &&
        base.emitTime >= minBaselineSeconds &&
        (row.emitTime ?? 0) < base.emitTime * maxRatio
    ) {
        return {
            status: "rejected",
            reason:
                `emit time collapsed to ${row.emitTime ?? 0}s from the baseline's ${base.emitTime}s ` +
                `(below ${maxRatio * 100}%): the compile stopped emitting`,
        };
    }

    return { status: "ok" };
}

/** One CSV field, quoted as RFC 4180 requires. Null and undefined are empty. */
function csvField(value: unknown): string {
    if (value === null || value === undefined) return "";

    const text = typeof value === "object" ? JSON.stringify(value) : String(value);

    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** `sweep-summary.csv`: one header line, then the baseline and every variant. */
export function renderSummaryCsv(summary: SweepSummary): string {
    const header = [
        "name",
        "status",
        "reason",
        "impact",
        "kind",
        "override",
        "exitCode",
        "compileErrors",
        ...SWEEP_METRICS,
        ...SWEEP_METRICS.flatMap((key) => [`${key}Delta`, `${key}DeltaPercent`]),
        "report",
    ];

    const rows = [summary.baseline, ...summary.variants].map((row) => [
        row.name,
        row.status,
        row.reason,
        row.impact,
        row.kind,
        Object.keys(row.override).length > 0 ? row.override : null,
        row.exitCode,
        row.compileErrors,
        ...SWEEP_METRICS.map((key) => row[key]),
        ...SWEEP_METRICS.flatMap((key) => [row.delta?.[key]?.absolute, row.delta?.[key]?.percent]),
        row.report,
    ]);

    return [header, ...rows].map((fields) => fields.map(csvField).join(",")).join("\r\n") + "\r\n";
}

function formatSeconds(value: number | null): string {
    return value === null ? "-" : value.toFixed(2);
}

function formatSigned(value: number | null | undefined, digits: number, suffix = ""): string {
    if (value === null || value === undefined) return "-";
    return `${value > 0 ? "+" : ""}${value.toFixed(digits)}${suffix}`;
}

/**
 * Rows for the console table, runs only: the baseline first, then variants
 * sorted by total-time delta (largest saving first), then runs without a delta.
 */
export function summaryTableRows(summary: SweepSummary): Record<string, string>[] {
    const ran = summary.variants.filter((row) => row.report !== null);
    const withDelta = ran
        .filter((row) => row.delta?.totalTime)
        .sort((a, b) => (a.delta?.totalTime?.absolute ?? 0) - (b.delta?.totalTime?.absolute ?? 0));
    const withoutDelta = ran.filter((row) => !row.delta?.totalTime);

    return [summary.baseline, ...withDelta, ...withoutDelta].map((row) => ({
        Variant: row.name,
        Status: row.status,
        Files: row.files === null ? "-" : String(row.files),
        "Total (s)": formatSeconds(row.totalTime),
        "Δ Total (s)": formatSigned(row.delta?.totalTime?.absolute, 2),
        "Δ Total": formatSigned(row.delta?.totalTime?.percent, 1, "%"),
        "Check (s)": formatSeconds(row.checkTime),
        "Emit (s)": formatSeconds(row.emitTime),
        Reason: row.reason ?? "",
    }));
}
