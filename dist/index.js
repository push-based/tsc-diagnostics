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
exports.UsageError = exports.parseDiagnostics = exports.runDiagnostics = void 0;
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
var run_diagnostics_1 = require("./run-diagnostics");
Object.defineProperty(exports, "runDiagnostics", { enumerable: true, get: function () { return run_diagnostics_1.runDiagnostics; } });
var parse_diagnostics_1 = require("./parse-diagnostics");
Object.defineProperty(exports, "parseDiagnostics", { enumerable: true, get: function () { return parse_diagnostics_1.parseDiagnostics; } });
var usage_error_1 = require("./usage-error");
Object.defineProperty(exports, "UsageError", { enumerable: true, get: function () { return usage_error_1.UsageError; } });
__exportStar(require("./utils"), exports);
