"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SWEEP_RULES = exports.SWEEP_METRICS = void 0;
exports.findConfigErrors = findConfigErrors;
exports.readRunMetrics = readRunMetrics;
exports.hasStatistics = hasStatistics;
exports.computeDeltas = computeDeltas;
exports.classifyRun = classifyRun;
exports.renderSummaryCsv = renderSummaryCsv;
exports.summaryTableRows = summaryTableRows;
const metric_utils_1 = require("./utils/metric-utils");
/** The metrics a sweep compares, as stored in the summary. */
exports.SWEEP_METRICS = ["files", "programTime", "checkTime", "emitTime", "totalTime"];
/** Thresholds used to mark a run `rejected`. */
exports.SWEEP_RULES = {
    /** A run that compiles fewer files than this share of the baseline's is rejected. */
    minFilesRatio: 0.5,
    /**
     * When the baseline's emit time is at least `minBaselineSeconds`, a run
     * whose emit time drops below `maxRatio` of it is rejected (emit stopped,
     * usually because of errors). Not applied to emit-only and incremental variants.
     */
    emitCollapse: { minBaselineSeconds: 2, maxRatio: 0.2 },
};
const ANSI_ESCAPE = /\u001b\[[0-9;]*m/g;
const ERROR_LINE = /^(?:(\S.*?)(?:\(\d+,\d+\): |:\d+:\d+ - ))?error (TS(\d+): .*)$/;
/**
 * Config errors in the compiler output: codes TS5xxx, TS6xxx and TS18xxx
 * that are not attached to a source file (they have no position, or point
 * into a `.json` tsconfig). Returned as `TSxxxx: message`, without the
 * position, so runs with different temporary tsconfigs can be compared.
 */
function findConfigErrors(output) {
    const errors = [];
    for (const rawLine of output.split(/\r?\n/)) {
        const match = ERROR_LINE.exec(rawLine.replace(ANSI_ESCAPE, "").trimEnd());
        if (!match)
            continue;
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
function readRunMetrics(result) {
    const value = (number) => number ?? null;
    return {
        exitCode: result.exitCode,
        compileErrors: (0, metric_utils_1.findCompileErrors)(result).length,
        files: value((0, metric_utils_1.metricNumber)(result.metrics, "files")),
        programTime: value((0, metric_utils_1.metricSeconds)(result.metrics, "programTime")),
        checkTime: value((0, metric_utils_1.metricSeconds)(result.metrics, "checkTime")),
        emitTime: value((0, metric_utils_1.metricSeconds)(result.metrics, "emitTime")),
        totalTime: value((0, metric_utils_1.metricSeconds)(result.metrics, "totalTime")),
    };
}
/** True when the run printed the statistics a sweep needs. */
function hasStatistics(row) {
    return row.totalTime !== null || row.checkTime !== null || row.files !== null;
}
function round(value, digits) {
    const factor = 10 ** digits;
    return Math.round(value * factor) / factor;
}
/** Deltas of every sweep metric against the baseline. */
function computeDeltas(row, baseline) {
    const deltas = {};
    for (const key of exports.SWEEP_METRICS) {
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
function classifyRun(run, baseline, checks) {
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
    if (row.files !== null &&
        base.files !== null &&
        row.files < base.files * exports.SWEEP_RULES.minFilesRatio) {
        return {
            status: "rejected",
            reason: `compiled ${row.files} files, less than ${exports.SWEEP_RULES.minFilesRatio * 100}% ` +
                `of the baseline's ${base.files}`,
        };
    }
    const errors = row.compileErrors ?? 0;
    const baseErrors = base.compileErrors ?? 0;
    if (errors > baseErrors || (row.exitCode !== 0 && base.exitCode === 0)) {
        return {
            status: "failed",
            reason: errors > 0
                ? `${errors} compile error${errors === 1 ? "" : "s"} (baseline: ${baseErrors})`
                : `exited with ${row.exitCode === null ? "a signal" : `code ${row.exitCode}`} (baseline: 0)`,
        };
    }
    const { minBaselineSeconds, maxRatio } = exports.SWEEP_RULES.emitCollapse;
    if (checks.emitCollapse &&
        base.emitTime !== null &&
        base.emitTime >= minBaselineSeconds &&
        (row.emitTime ?? 0) < base.emitTime * maxRatio) {
        return {
            status: "rejected",
            reason: `emit time collapsed to ${row.emitTime ?? 0}s from the baseline's ${base.emitTime}s ` +
                `(below ${maxRatio * 100}%): the compile stopped emitting`,
        };
    }
    return { status: "ok" };
}
/** One CSV field, quoted as RFC 4180 requires. Null and undefined are empty. */
function csvField(value) {
    if (value === null || value === undefined)
        return "";
    const text = typeof value === "object" ? JSON.stringify(value) : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
/** `sweep-summary.csv`: one header line, then the baseline and every variant. */
function renderSummaryCsv(summary) {
    const header = [
        "name",
        "status",
        "reason",
        "impact",
        "kind",
        "override",
        "exitCode",
        "compileErrors",
        ...exports.SWEEP_METRICS,
        ...exports.SWEEP_METRICS.flatMap((key) => [`${key}Delta`, `${key}DeltaPercent`]),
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
        ...exports.SWEEP_METRICS.map((key) => row[key]),
        ...exports.SWEEP_METRICS.flatMap((key) => [row.delta?.[key]?.absolute, row.delta?.[key]?.percent]),
        row.report,
    ]);
    return [header, ...rows].map((fields) => fields.map(csvField).join(",")).join("\r\n") + "\r\n";
}
function formatSeconds(value) {
    return value === null ? "-" : value.toFixed(2);
}
function formatSigned(value, digits, suffix = "") {
    if (value === null || value === undefined)
        return "-";
    return `${value > 0 ? "+" : ""}${value.toFixed(digits)}${suffix}`;
}
/**
 * Rows for the console table, runs only: the baseline first, then variants
 * sorted by total-time delta (largest saving first), then runs without a delta.
 */
function summaryTableRows(summary) {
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
