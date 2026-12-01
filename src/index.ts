/**
 * Programmatic API of @push-based/tsc-diagnostics.
 *
 * Importing this module has no side effects — the command-line interface
 * lives in `./cli` (the `tsc-diagnostics` bin).
 *
 * Exposes `runDiagnostics` (the `diagnostics` command as a function),
 * `runSweep` (the `sweep` command), `runCompare` (the `compare` command), the
 * compiler adapter interface, the shape of the JSON reports the CLI writes,
 * plus helpers that read those reports and return "issue ideas" worth
 * investigating.
 */
export { runDiagnostics } from "./run-diagnostics";
export type {
    ReportFormat,
    RunDiagnosticsOptions,
    RunDiagnosticsResult,
} from "./run-diagnostics";
export { parseDiagnostics } from "./parse-diagnostics";
export { runSweep } from "./sweep";
export type { RunSweepOptions, RunSweepResult } from "./sweep";
export { DEFAULT_SWEEP_VARIANTS, validateSweepVariants } from "./sweep-variants";
export type { SweepSkipKind, SweepVariant } from "./sweep-variants";
export { SWEEP_RULES } from "./sweep-summary";
export type {
    SweepMetricDelta,
    SweepMetricKey,
    SweepRow,
    SweepStatus,
    SweepSummary,
} from "./sweep-summary";
export { runCompare, CompareInputError } from "./compare-reports";
export type { RunCompareOptions, RunCompareResult } from "./compare-reports";
export { UsageError } from "./usage-error";
export type {
    AdapterOptionSpec,
    CompilerAdapter,
    CompilerContext,
    CompilerRunOutput,
} from "./adapter.types";
export type {
    DiagnosticMode,
    DiagnosticsMetrics,
    DiagnosticsResult,
    KnownMetricKey,
    MetricUnit,
    ParsedMetric,
} from "./diagnostic.types";

export * from "./utils";
