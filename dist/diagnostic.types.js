"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SUPPORTED_SCHEMA_VERSIONS = void 0;
exports.isSupportedSchemaVersion = isSupportedSchemaVersion;
exports.reportCompiler = reportCompiler;
/** Report `schemaVersion`s that `aggregate` and `compare` read. */
exports.SUPPORTED_SCHEMA_VERSIONS = [1, 2];
function isSupportedSchemaVersion(value) {
    return exports.SUPPORTED_SCHEMA_VERSIONS.includes(value);
}
/** The report's compiler adapter; version 1 reports have none and come from tsc. */
function reportCompiler(report) {
    return report.compiler ?? "tsc";
}
