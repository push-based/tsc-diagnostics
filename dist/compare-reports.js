#!/usr/bin/env node
"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.CompareInputError = void 0;
exports.runCompare = runCompare;
exports.runCompareCli = runCompareCli;
const promises_1 = require("node:fs/promises");
const node_path_1 = require("node:path");
const node_process_1 = __importDefault(require("node:process"));
const diagnostic_types_1 = require("./diagnostic.types");
const serialize_for_script_1 = require("./serialize-for-script");
const theme_splice_1 = require("./theme-splice");
const usage_error_1 = require("./usage-error");
function printUsage() {
    console.log(`
Usage:
  tsc-diagnostics compare <input-paths...> [options]

Collects all diagnostics JSON reports for a single project from one or more
folders and renders an interactive HTML comparison report showing performance
trends over time.

Arguments:
  <input-paths...>         Folders or JSON files to scan (default: current directory)
                           All reports must belong to the same project (targetName).

Options:
  -o, --output <dir>       Directory to write the comparison report (default: first input path or cwd)
  -n, --name <targetName>  Filter reports by targetName (useful when a folder has mixed projects)
  -h, --help               Show this help message

Examples:
  tsc-diagnostics compare projects/test-lib-1
  tsc-diagnostics compare projects/test-lib-1 -o ./reports
  tsc-diagnostics compare projects/test-lib-1 projects/test-lib-1/ts-diagnostics
`.trim());
}
function parseArgs(argv) {
    if (argv.includes("-h") || argv.includes("--help")) {
        printUsage();
        node_process_1.default.exit(0);
    }
    const inputPaths = [];
    let outputDir;
    let targetName;
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === "-o" || arg === "--output") {
            if (!argv[i + 1] || argv[i + 1].startsWith("-")) {
                throw new usage_error_1.UsageError("Missing value for --output option");
            }
            outputDir = argv[++i];
        }
        else if (arg === "-n" || arg === "--name") {
            if (!argv[i + 1] || argv[i + 1].startsWith("-")) {
                throw new usage_error_1.UsageError("Missing value for --name option");
            }
            targetName = argv[++i];
        }
        else if (arg.startsWith("-")) {
            throw new usage_error_1.UsageError(`Unknown option: ${arg}`);
        }
        else {
            inputPaths.push(arg);
        }
    }
    if (inputPaths.length === 0) {
        inputPaths.push(node_process_1.default.cwd());
    }
    return {
        inputPaths: inputPaths.map((p) => (0, node_path_1.resolve)(p)),
        outputDir: (0, node_path_1.resolve)(outputDir ?? inputPaths[0]),
        targetName,
    };
}
async function findReportFiles(dir, results = []) {
    try {
        const entries = await (0, promises_1.readdir)(dir, { withFileTypes: true });
        for (const entry of entries) {
            const fullPath = (0, node_path_1.join)(dir, entry.name);
            if (entry.isDirectory()) {
                if (entry.name === "node_modules" ||
                    entry.name === "dist" ||
                    entry.name === ".git" ||
                    entry.name === ".idea" ||
                    entry.name === "tmp") {
                    continue;
                }
                await findReportFiles(fullPath, results);
            }
            else if (entry.isFile() &&
                entry.name.endsWith(".json") &&
                entry.name.includes("-ts-diagnostics")) {
                results.push(fullPath);
            }
        }
    }
    catch (error) {
        console.warn(`Warning: Could not read directory ${dir}: ${error.message}`);
    }
    return results;
}
async function loadReport(file) {
    try {
        const content = await (0, promises_1.readFile)(file, "utf8");
        const parsed = JSON.parse(content);
        if (parsed &&
            typeof parsed === "object" &&
            "schemaVersion" in parsed &&
            "metrics" in parsed) {
            if ((0, diagnostic_types_1.isSupportedSchemaVersion)(parsed.schemaVersion)) {
                return parsed;
            }
            console.warn(`Skipping ${file}: report schemaVersion ${JSON.stringify(parsed.schemaVersion)} ` +
                `is not supported (supported: ${diagnostic_types_1.SUPPORTED_SCHEMA_VERSIONS.join(", ")}).`);
            return null;
        }
        console.warn(`Skipping invalid report: ${file}`);
    }
    catch (error) {
        console.error(`Error reading ${file}: ${error.message}`);
    }
    return null;
}
/**
 * Thrown by `runCompare` when there is nothing to compare. `exitCode` is
 * what the `compare` command exits with: 0 when no reports were found at
 * all, 1 when reports exist but none matches `targetName`.
 */
class CompareInputError extends Error {
    constructor(message, exitCode) {
        super(message);
        this.exitCode = exitCode;
        this.name = "CompareInputError";
    }
}
exports.CompareInputError = CompareInputError;
/**
 * Collects the diagnostics reports below `inputPaths` and writes a JSON and
 * an HTML comparison report into `outputDir`. Never calls `process.exit`.
 */
async function runCompare(options) {
    const log = (...parts) => {
        if (!options.quiet)
            console.log(...parts);
    };
    const warn = (...parts) => {
        if (!options.quiet)
            console.warn(...parts);
    };
    const inputPaths = (options.inputPaths.length > 0 ? options.inputPaths : [node_process_1.default.cwd()])
        .map((p) => (0, node_path_1.resolve)(p));
    const outputDir = (0, node_path_1.resolve)(options.outputDir ?? inputPaths[0]);
    // Collect all candidate JSON files from input paths
    const reportFiles = [];
    for (const inputPath of inputPaths) {
        try {
            const s = await (0, promises_1.stat)(inputPath);
            if (s.isFile()) {
                reportFiles.push(inputPath);
            }
            else if (s.isDirectory()) {
                await findReportFiles(inputPath, reportFiles);
            }
        }
        catch (error) {
            console.error(`Error checking path ${inputPath}: ${error.message}`);
        }
    }
    const uniqueFiles = Array.from(new Set(reportFiles));
    if (uniqueFiles.length === 0) {
        throw new CompareInputError("No diagnostics JSON files found in the specified paths.", 0);
    }
    // Load and validate reports
    const allReports = [];
    for (const file of uniqueFiles) {
        const report = await loadReport(file);
        if (report) {
            allReports.push(report);
        }
    }
    if (allReports.length === 0) {
        throw new CompareInputError("No valid TypeScript diagnostics reports found.", 0);
    }
    // Filter by targetName if specified
    const filtered = options.targetName
        ? allReports.filter((r) => r.targetName === options.targetName)
        : allReports;
    if (filtered.length === 0) {
        throw new CompareInputError(`No reports found matching targetName "${options.targetName}".\n` +
            `Available project names: ${[...new Set(allReports.map((r) => r.targetName))].join(", ")}`, 1);
    }
    // Warn if multiple projects found (when no filter)
    if (!options.targetName) {
        const projects = [...new Set(filtered.map((r) => r.targetName))];
        if (projects.length > 1) {
            warn(`Warning: Reports from multiple projects found: ${projects.join(", ")}`);
            warn(`The comparison report will include all of them. Use --name to filter to a single project.`);
        }
    }
    // Sort reports chronologically
    filtered.sort((a, b) => {
        const dateA = new Date(a.generatedAt ?? a.finishedAt ?? "").getTime();
        const dateB = new Date(b.generatedAt ?? b.finishedAt ?? "").getTime();
        return dateA - dateB;
    });
    const targetName = options.targetName ?? filtered[0].targetName ?? "project";
    log(`Collected ${filtered.length} report(s) for "${targetName}".`);
    // Build a datetime stamp for the output filename
    const now = new Date();
    const dateStamp = now
        .toISOString()
        .replace(/:/g, "-")
        .replace(/\..+$/, "");
    await (0, promises_1.mkdir)(outputDir, { recursive: true });
    // Write the aggregated JSON
    const jsonOutputPath = (0, node_path_1.resolve)(outputDir, `${targetName}-compare-${dateStamp}.json`);
    const jsonPayload = {
        schemaVersion: 1,
        type: "typescript-performance-history",
        generatedAt: now.toISOString(),
        targetName,
        reports: filtered,
    };
    await (0, promises_1.writeFile)(jsonOutputPath, JSON.stringify(jsonPayload, null, 2) + "\n", "utf8");
    log(`\nAggregated JSON written to:\n  ${jsonOutputPath}`);
    // Write the HTML comparison report
    const htmlOutputPath = (0, node_path_1.resolve)(outputDir, `${targetName}-compare-${dateStamp}.html`);
    const templatePath = (0, node_path_1.resolve)(__dirname, "theme", "layouts", "comparison-layout.html");
    const template = await (0, promises_1.readFile)(templatePath, "utf8");
    const sharedStyles = await (0, promises_1.readFile)((0, node_path_1.resolve)(__dirname, "theme", "design-tokens.css"), "utf8");
    const sharedScript = await (0, promises_1.readFile)((0, node_path_1.resolve)(__dirname, "theme", "shared-report.js"), "utf8");
    const html = (0, serialize_for_script_1.injectScriptData)((0, theme_splice_1.spliceMarkerBlock)((0, theme_splice_1.spliceMarkerBlock)(template, "SHARED_STYLES", sharedStyles), "SHARED_SCRIPT", sharedScript), "COMPARE_REPORTS", filtered);
    await (0, promises_1.writeFile)(htmlOutputPath, html, "utf8");
    log(`HTML comparison report written to:\n  ${htmlOutputPath}`);
    if (!options.quiet) {
        printSummaryTable(filtered);
    }
    return { json: jsonOutputPath, html: htmlOutputPath, reports: filtered.length };
}
function printSummaryTable(reports) {
    // The note column only when a run has a note.
    const hasNotes = reports.some((r) => r.note);
    const tableData = reports.map((r) => {
        const m = r.metrics;
        const getSeconds = (k) => {
            const mv = m[k];
            if (!mv)
                return "-";
            const val = Number(mv.value);
            if (!Number.isFinite(val))
                return String(mv.value);
            if (mv.unit === "milliseconds")
                return (val / 1000).toFixed(2);
            return val.toFixed(2);
        };
        const getMiB = () => {
            const mv = m["memoryUsed"] ?? m["memory"];
            if (!mv)
                return "-";
            const val = Number(mv.value);
            if (!Number.isFinite(val))
                return String(mv.value);
            if (mv.unit === "KiB")
                return (val / 1024).toFixed(1);
            if (mv.unit === "bytes")
                return (val / (1024 * 1024)).toFixed(1);
            return val.toFixed(1);
        };
        return {
            "Target": r.targetName,
            ...(hasNotes ? { "Note": r.note ?? "" } : {}),
            "Generated": new Date(r.generatedAt ?? "").toLocaleString(),
            "Total (s)": getSeconds("totalTime"),
            "Check (s)": getSeconds("checkTime"),
            "Memory (MiB)": getMiB(),
            "Types": m["types"]?.value ?? "-",
            "Instantiations": m["instantiations"]?.value ?? "-",
        };
    });
    console.log("\nComparison summary:");
    console.table(tableData);
}
async function runCompareCli(args) {
    let options;
    try {
        options = parseArgs(args);
    }
    catch (error) {
        console.error(error.message);
        printUsage();
        node_process_1.default.exit(1);
    }
    try {
        await runCompare(options);
    }
    catch (error) {
        if (error instanceof CompareInputError) {
            console.log(error.message);
            node_process_1.default.exit(error.exitCode);
        }
        throw error;
    }
}
// Allow running this file directly (the `ts-diagnostics-compare` bin).
if (require.main === module) {
    runCompareCli(node_process_1.default.argv.slice(2)).catch(usage_error_1.exitWithCliError);
}
