/**
 * Programmatic API of @push-based/tsc-diagnostics.
 *
 * Importing this module has no side effects — the command-line interface
 * lives in `./cli` (the `tsc-diagnostics` bin).
 *
 * Exposes `runDiagnostics` (the `diagnostics` command as a function), the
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
