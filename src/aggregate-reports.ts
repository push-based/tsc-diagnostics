#!/usr/bin/env node

import { readdir, stat, readFile, writeFile, mkdir } from "node:fs/promises";
import { join, resolve, dirname, relative, isAbsolute, sep } from "node:path";
import process from "node:process";
import { DiagnosticsResult, ParsedMetric, reportCompiler, SUPPORTED_SCHEMA_VERSIONS, isSupportedSchemaVersion } from "./diagnostic.types";
import { expandGlobPattern, isGlobPattern } from "./glob";
import { injectScriptData } from "./serialize-for-script";
import { spliceMarkerBlock } from "./theme-splice";
import { exitWithCliError, UsageError } from "./usage-error";

interface CliOptions {
    inputPaths: string[];
    outputFile: string;
    recursive: boolean;
}

interface AggregatedReport {
    schemaVersion: number;
    generatedAt: string;
    reportCount: number;
    reports: DiagnosticsResult[];
}

interface SummaryStats {
    totalConfigs: number;
    sumTotalTimeSeconds: number;
    sumCheckTimeSeconds: number;
    checkTimeSharePercent: number;
    peakMemoryMiB: number;
}

function printUsage(): void {
    console.log(`
Usage:
  tsc-diagnostics aggregate <input-paths...> [options]

Collects diagnostics JSON reports from folders, files, or glob patterns and aggregates them into one JSON file.

Arguments:
  <input-paths...>         Folders, file paths, or glob patterns to scan for diagnostics JSON files (default: current directory)
                           Glob patterns: projects/*/ts-diagnostics, packages/**/*.json, etc.

Options:
  -o, --output <path>      Path to output the aggregated JSON file (default: ./projects-diagnostics.json)
  -r, --recursive          Scan directories recursively for reports (default: true)
  --no-recursive           Do not scan directories recursively
  -h, --help               Show this help message

Examples:
  tsc-diagnostics aggregate projects/test-lib-1 projects/test-lib-2 -o results.json
  tsc-diagnostics aggregate "projects/*/ts-diagnostics" -o results.json
  tsc-diagnostics aggregate "packages/**/ts-diagnostics/*.json" -o results.json
  tsc-diagnostics aggregate --no-recursive -o local-results.json .
`.trim());
}

function parseArgs(argv: string[]): CliOptions {
    if (argv.includes("-h") || argv.includes("--help")) {
        printUsage();
        process.exit(0);
    }

    const inputPaths: string[] = [];
    let hasPositionalInputs = false;
    let outputFile = "./projects-diagnostics.json";
    let recursive = true;

    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];

        if (arg === "-o" || arg === "--output") {
            if (!argv[i + 1] || argv[i + 1].startsWith("-")) {
                throw new UsageError("Missing value for --output option");
            }
            outputFile = argv[++i];
        } else if (arg === "-r" || arg === "--recursive") {
            recursive = true;
        } else if (arg === "--no-recursive") {
            recursive = false;
        } else if (arg.startsWith("-")) {
            throw new UsageError(`Unknown option: ${arg}`);
        } else {
            hasPositionalInputs = true;
            // Glob patterns may match report files or folders to scan
            if (isGlobPattern(arg)) {
                const expanded = expandGlobPattern(arg);
                if (expanded.length === 0) {
                    console.warn(`Warning: No files or folders match "${arg}".`);
                }
                inputPaths.push(...expanded);
            } else {
                inputPaths.push(arg);
            }
        }
    }

    // Only scan the current directory when no inputs were given at all —
    // never as a silent fallback for patterns that matched nothing.
    if (!hasPositionalInputs) {
        inputPaths.push(process.cwd());
    }

    return {
        inputPaths: inputPaths.map((p) => resolve(p)),
        outputFile: resolve(outputFile),
        recursive,
    };
}

async function findReports(
    dir: string,
    recursive: boolean,
    results: string[] = []
): Promise<string[]> {
    try {
        const entries = await readdir(dir, { withFileTypes: true });
        for (const entry of entries) {
            const fullPath = join(dir, entry.name);
            if (entry.isDirectory()) {
                if (
                    entry.name === "node_modules" ||
                    entry.name === "dist" ||
                    entry.name === ".git" ||
                    entry.name === ".idea" ||
                    entry.name === "tmp"
                ) {
                    continue;
                }
                if (recursive) {
                    await findReports(fullPath, recursive, results);
                }
            } else if (entry.isFile() && entry.name.endsWith("-ts-diagnostics.json")) {
                results.push(fullPath);
            }
        }
    } catch (error) {
        console.warn(`Warning: Failed to read directory ${dir}: ${(error as Error).message}`);
    }
    return results;
}

function formatMemoryToMiB(metric?: ParsedMetric): string {
    if (!metric) return "-";
    const val = Number(metric.value);
    if (isNaN(val)) return metric.raw;
    if (metric.unit === "KiB") {
        return (val / 1024).toFixed(1);
    }
    if (metric.unit === "bytes") {
        return (val / (1024 * 1024)).toFixed(1);
    }
    if (metric.unit === "MiB") {
        return val.toFixed(1);
    }
    return metric.raw;
}

function formatTimeToSeconds(metric?: ParsedMetric): string {
    if (!metric) return "-";
    const val = Number(metric.value);
    if (isNaN(val)) return metric.raw;
    if (metric.unit === "milliseconds") {
        return (val / 1000).toFixed(2);
    }
    if (metric.unit === "seconds") {
        return val.toFixed(2);
    }
    return metric.raw;
}

function parseMetricToNumber(metric?: ParsedMetric): number {
    if (!metric) return 0;
    const val = Number(metric.value);
    if (isNaN(val)) return 0;
    
    if (metric.unit === "milliseconds") return val / 1000;
    if (metric.unit === "KiB") return val / 1024;
    if (metric.unit === "bytes") return val / (1024 * 1024);
    return val;
}

function calculateSummaryStats(reports: DiagnosticsResult[]): SummaryStats {
    let sumTotalTime = 0;
    let sumCheckTime = 0;
    let peakMemory = 0;

    for (const report of reports) {
        const totalTime = parseMetricToNumber(report.metrics.totalTime);
        const checkTime = parseMetricToNumber(report.metrics.checkTime);
        const memory = parseMetricToNumber(report.metrics.memoryUsed || report.metrics.memory);

        sumTotalTime += totalTime;
        sumCheckTime += checkTime;
        peakMemory = Math.max(peakMemory, memory);
    }

    const checkTimeShare = sumTotalTime > 0 ? (sumCheckTime / sumTotalTime) * 100 : 0;

    return {
        totalConfigs: reports.length,
        sumTotalTimeSeconds: sumTotalTime,
        sumCheckTimeSeconds: sumCheckTime,
        checkTimeSharePercent: checkTimeShare,
        peakMemoryMiB: peakMemory,
    };
}

/**
 * Identifies the project a report was run on: its root folder, the `-p`
 * tsconfig when one was given, and the report name. The name alone is not
 * unique (`apps/web` and `libs/web` are both "web"), but runs of one
 * tsconfig under different `--name` values are different projects. Reports
 * without `--name` (and all 1.0.0 reports) are named after the root folder,
 * so for them the name adds nothing.
 */
function projectKey(report: DiagnosticsResult): string {
    const root = report.targetRoot || report.targetName;
    // `-p` is relative to the root; resolving it makes `./tsconfig.json`
    // and `tsconfig.json` the same project.
    const project = report.project ? resolve(root, report.project) : "";
    return JSON.stringify([root, project, report.targetName]);
}

/** When the run finished, in ms since the epoch; -Infinity when unknown. */
function runTime(report: DiagnosticsResult): number {
    const time = Date.parse(report.generatedAt);
    return Number.isNaN(time) ? -Infinity : time;
}

/**
 * The `-p` tsconfig as shown in labels: as given, or relative to the target
 * root when it was given as an absolute path.
 */
function projectLabel(report: DiagnosticsResult): string {
    const project = report.project ?? "";
    if (!isAbsolute(project) || !report.targetRoot) return project;
    return relative(report.targetRoot, project).split(sep).join("/") || project;
}

/**
 * Whether the report was given a name with `--name`. Reports say so in
 * `nameSource`. Older reports do not; without `--name` their name is the
 * target root's folder name, so any other name counts as given.
 */
function hasExplicitName(report: DiagnosticsResult): boolean {
    if (report.nameSource !== undefined) return report.nameSource === "option";
    const folder = (report.targetRoot ?? "").split(/[\\/]+/).filter(Boolean).pop();
    return Boolean(folder) && report.targetName !== folder;
}

/** Index lists of the entries in `labels` that occur more than once. */
function repeatedLabels(labels: string[]): Set<number> {
    const groups = new Map<string, number[]>();
    labels.forEach((label, index) => groups.set(label, [...(groups.get(label) ?? []), index]));
    return new Set([...groups.values()].filter((indexes) => indexes.length > 1).flat());
}

/**
 * Row names for the summary table. Without `--name`: `targetName` plus the
 * `-p` tsconfig, or the root folder relative to the current directory when
 * several projects share that label. With `--name`: the name alone, plus
 * the `-p` tsconfig only when two rows would otherwise look the same, plus
 * the root folder in brackets when that is still not enough. The HTML list
 * report (`reportLabels` in list-layout.html) follows the same rules.
 */
function tableNames(reports: DiagnosticsResult[]): string[] {
    const withProject = (name: string, report: DiagnosticsResult) =>
        report.project ? `${name}/${projectLabel(report)}` : name;
    const names = reports.map((report) =>
        hasExplicitName(report) ? report.targetName : withProject(report.targetName, report));
    for (const index of repeatedLabels(names)) {
        if (hasExplicitName(reports[index])) names[index] = withProject(reports[index].targetName, reports[index]);
    }
    const repeated = repeatedLabels(names);
    return reports.map((report, index) => {
        if (!repeated.has(index) || !report.targetRoot) return names[index];
        const root = relative(process.cwd(), report.targetRoot) || ".";
        return hasExplicitName(report) ? `${names[index]} (${root})` : withProject(root, report);
    });
}

async function loadTemplate(templatePath: string): Promise<string> {
    try {
        return await readFile(templatePath, "utf8");
    } catch (error) {
        console.warn(`Warning: Template file not found at ${templatePath}`);
        return "";
    }
}

export async function runAggregateCli(args: string[]): Promise<void> {
    let options: CliOptions;
    try {
        options = parseArgs(args);
    } catch (error) {
        console.error((error as Error).message);
        printUsage();
        process.exit(1);
    }

    const reportFiles: string[] = [];

    for (const path of options.inputPaths) {
        try {
            const pathStat = await stat(path);
            if (pathStat.isFile()) {
                reportFiles.push(path);
            } else if (pathStat.isDirectory()) {
                await findReports(path, options.recursive, reportFiles);
            }
        } catch (error) {
            console.error(`Error checking path ${path}: ${(error as Error).message}`);
        }
    }

    const uniqueReportFiles = Array.from(new Set(reportFiles));

    if (uniqueReportFiles.length === 0) {
        console.log("No diagnostics report files (*-ts-diagnostics.json) found.");
        process.exit(0);
    }

    console.log(`Found ${uniqueReportFiles.length} report file(s). Reading data...`);

    const reports: DiagnosticsResult[] = [];

    for (const file of uniqueReportFiles) {
        try {
            const content = await readFile(file, "utf8");
            const parsed = JSON.parse(content);

            if (parsed && typeof parsed === "object" && "schemaVersion" in parsed && "metrics" in parsed) {
                if (isSupportedSchemaVersion(parsed.schemaVersion)) {
                    reports.push(parsed as DiagnosticsResult);
                } else {
                    console.warn(
                        `Skipping ${file}: report schemaVersion ${JSON.stringify(parsed.schemaVersion)} ` +
                        `is not supported (supported: ${SUPPORTED_SCHEMA_VERSIONS.join(", ")}).`,
                    );
                }
            } else {
                console.warn(`Skipping invalid diagnostic report file: ${file}`);
            }
        } catch (error) {
            console.error(`Error reading or parsing ${file}: ${(error as Error).message}`);
        }
    }

    if (reports.length === 0) {
        console.log("No valid TypeScript diagnostic reports collected.");
        process.exit(0);
    }

    // Deduplicate: keep the most recent run of each project.
    const latestByProject = new Map<string, DiagnosticsResult>();
    for (const report of reports) {
        const key = projectKey(report);
        const existing = latestByProject.get(key);
        if (!existing || runTime(report) > runTime(existing)) {
            latestByProject.set(key, report);
        }
    }

    const deduplicatedReports = [...latestByProject.values()];
    deduplicatedReports.sort((a, b) =>
        a.targetName.localeCompare(b.targetName) ||
        (a.targetRoot ?? "").localeCompare(b.targetRoot ?? "") ||
        (a.project ?? "").localeCompare(b.project ?? ""));

    const summaryStats = calculateSummaryStats(deduplicatedReports);

    const aggregated: AggregatedReport = {
        schemaVersion: 1,
        generatedAt: "aggregated", // Static timestamp for aggregation (timestamps kept in individual reports)
        reportCount: deduplicatedReports.length,
        reports: deduplicatedReports,
    };

    const outputDir = dirname(options.outputFile);
    await mkdir(outputDir, { recursive: true });

    await writeFile(options.outputFile, JSON.stringify(aggregated, null, 2) + "\n", "utf8");
    console.log(`\nAggregated JSON report successfully written to:\n  ${options.outputFile}\n`);

    // Show deduplication info
    if (reports.length > deduplicatedReports.length) {
        console.log(`Deduplication: ${reports.length} reports => ${deduplicatedReports.length} unique projects (-${reports.length - deduplicatedReports.length}, kept the latest run of each)\n`);
    }

    // Output visual summary table
    const names = tableNames(deduplicatedReports);
    const tableData = deduplicatedReports.map((r, index) => {
        const m = r.metrics;
        return {
            "Target Name": names[index],
            "Mode": r.mode,
            "Compiler": reportCompiler(r),
            "Files": m.files?.value ?? "-",
            "Total Time (s)": formatTimeToSeconds(m.totalTime),
            "Check Time (s)": formatTimeToSeconds(m.checkTime),
            "Memory (MiB)": formatMemoryToMiB(m.memoryUsed || m.memory),
        };
    });

    console.table(tableData);

    // Summary statistics
    console.log("\n=== Summary Statistics ===");
    console.log(`Total Configs: ${summaryStats.totalConfigs}`);
    console.log(`Summed Total Time: ${summaryStats.sumTotalTimeSeconds.toFixed(2)}s`);
    console.log(`Summed Check Time: ${summaryStats.sumCheckTimeSeconds.toFixed(2)}s`);
    console.log(`Check-Time Share: ${summaryStats.checkTimeSharePercent.toFixed(1)}%`);
    console.log(`Peak Memory: ${Math.round(summaryStats.peakMemoryMiB)} MiB`);

    // --- HTML generation ---
    try {
        const templatePath = resolve(__dirname, "theme", "layouts", "list-layout.html");
        const template = await loadTemplate(templatePath);

        if (template) {
            const sharedStyles = await loadTemplate(resolve(__dirname, "theme", "design-tokens.css"));
            const sharedScript = await loadTemplate(resolve(__dirname, "theme", "shared-report.js"));

            const html = injectScriptData(
                spliceMarkerBlock(
                    spliceMarkerBlock(template, "SHARED_STYLES", sharedStyles),
                    "SHARED_SCRIPT",
                    sharedScript,
                ),
                "AGGREGATED_REPORT",
                aggregated,
            );

            const htmlPath = options.outputFile.replace(/\.json$/i, ".html");
            await writeFile(htmlPath, html, "utf8");
            console.log(`\nHTML report generated at:\n  ${htmlPath}\n`);
        } else {
            console.log("\nSkipped HTML generation: template not found.");
        }
    } catch (error) {
        console.warn(`Warning: Failed to generate HTML report: ${(error as Error).message}`);
    }
}

// Allow running this file directly (the `ts-diagnostics-aggregate` bin).
if (require.main === module) {
    runAggregateCli(process.argv.slice(2)).catch(exitWithCliError);
}
