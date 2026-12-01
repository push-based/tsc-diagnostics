"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __exportStar = (this && this.__exportStar) || function(m, exports) {
    for (var p in m) if (p !== "default" && !Object.prototype.hasOwnProperty.call(exports, p)) __createBinding(exports, m, p);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.UsageError = exports.CompareInputError = exports.runCompare = exports.SWEEP_RULES = exports.validateSweepVariants = exports.DEFAULT_SWEEP_VARIANTS = exports.runSweep = exports.parseDiagnostics = exports.runDiagnostics = void 0;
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
var run_diagnostics_1 = require("./run-diagnostics");
Object.defineProperty(exports, "runDiagnostics", { enumerable: true, get: function () { return run_diagnostics_1.runDiagnostics; } });
var parse_diagnostics_1 = require("./parse-diagnostics");
Object.defineProperty(exports, "parseDiagnostics", { enumerable: true, get: function () { return parse_diagnostics_1.parseDiagnostics; } });
var sweep_1 = require("./sweep");
Object.defineProperty(exports, "runSweep", { enumerable: true, get: function () { return sweep_1.runSweep; } });
var sweep_variants_1 = require("./sweep-variants");
Object.defineProperty(exports, "DEFAULT_SWEEP_VARIANTS", { enumerable: true, get: function () { return sweep_variants_1.DEFAULT_SWEEP_VARIANTS; } });
Object.defineProperty(exports, "validateSweepVariants", { enumerable: true, get: function () { return sweep_variants_1.validateSweepVariants; } });
var sweep_summary_1 = require("./sweep-summary");
Object.defineProperty(exports, "SWEEP_RULES", { enumerable: true, get: function () { return sweep_summary_1.SWEEP_RULES; } });
var compare_reports_1 = require("./compare-reports");
Object.defineProperty(exports, "runCompare", { enumerable: true, get: function () { return compare_reports_1.runCompare; } });
Object.defineProperty(exports, "CompareInputError", { enumerable: true, get: function () { return compare_reports_1.CompareInputError; } });
var usage_error_1 = require("./usage-error");
Object.defineProperty(exports, "UsageError", { enumerable: true, get: function () { return usage_error_1.UsageError; } });
__exportStar(require("./utils"), exports);
