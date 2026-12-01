import { DiagnosticsMetrics, ParsedMetric } from "./diagnostic.types";

function normalizeMetricKey(label: string): string {
    return label
        .trim()
        .replace(/[()]/g, "")
        .replace(
            /[^a-zA-Z0-9]+(.)/g,
            (_, character: string) => character.toUpperCase(),
        )
        .replace(
            /^[A-Z]/,
            (character) => character.toLowerCase(),
        );
}

/**
 * Parses a statistic value as tsc prints it: a count, a time, a memory size
 * or a percentage. Returns undefined for anything else, which means the line
 * it came from is not a statistic.
 */
function parseMetricValue(rawValue: string): ParsedMetric | undefined {
    const value = rawValue.trim();

    const secondsMatch = value.match(
        /^(-?\d+(?:\.\d+)?)s$/i,
    );

    if (secondsMatch) {
        return {
            raw: value,
            value: Number(secondsMatch[1]),
            unit: "seconds",
        };
    }

    const millisecondsMatch = value.match(
        /^(-?\d+(?:\.\d+)?)ms$/i,
    );

    if (millisecondsMatch) {
        return {
            raw: value,
            value: Number(millisecondsMatch[1]),
            unit: "milliseconds",
        };
    }

    const memoryMatch = value.match(
        /^(-?\d+(?:\.\d+)?)\s*(K|KB|KiB|M|MB|MiB)$/i,
    );

    if (memoryMatch) {
        const sourceUnit = memoryMatch[2].toLowerCase();

        return {
            raw: value,
            value: Number(memoryMatch[1]),
            unit:
                sourceUnit === "k" ||
                sourceUnit === "kb" ||
                sourceUnit === "kib"
                    ? "KiB"
                    : "MiB",
        };
    }

    const percentMatch = value.match(
        /^(-?\d+(?:\.\d+)?)%$/,
    );

    if (percentMatch) {
        return {
            raw: value,
            value: Number(percentMatch[1]),
            unit: "percent",
        };
    }

    const numericValue = value.replaceAll(",", "");

    if (/^-?\d+(?:\.\d+)?$/.test(numericValue)) {
        return {
            raw: value,
            value: Number(numericValue),
            unit: "count",
        };
    }

    return undefined;
}

/**
 * A statistic line as tsc prints it: the label from the first column, a
 * colon, padding, then the value (`Check time:   0.29s`).
 */
const STATISTIC_LINE = /^([A-Za-z][^:]*):\s+(\S.*?)\s*$/;

/**
 * Reads the statistics block of `--diagnostics` / `--extendedDiagnostics`
 * output. Everything else tsc prints is skipped, even when it contains a
 * colon: compile errors (`src/index.ts(1,14): error TS2322: …`), their
 * indented continuation lines, `--pretty` code frames and summaries, and the
 * output of flags such as `--traceResolution`. Their values are not numbers,
 * or they do not start in the first column with a letter.
 */
export function parseDiagnostics(
    output: string,
): DiagnosticsMetrics {
    const metrics: DiagnosticsMetrics = {};

    for (const line of output.split(/\r?\n/)) {
        const match = line.match(STATISTIC_LINE);

        if (!match) {
            continue;
        }

        const [, label, rawValue] = match;
        const key = normalizeMetricKey(label);
        const metric = parseMetricValue(rawValue);

        if (key && metric) {
            metrics[key] = metric;
        }
    }

    return metrics;
}
