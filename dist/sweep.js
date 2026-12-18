"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.findRejectedExtraArgument = findRejectedExtraArgument;
exports.runSweep = runSweep;
exports.parseSweepArgs = parseSweepArgs;
exports.runSweepCli = runSweepCli;
/**
 * `tsc-diagnostics sweep`: one baseline compile and one compile per
 * compiler-option override, each a normal diagnostics run with its own
 * report, compared against the baseline.
 */
const node_fs_1 = require("node:fs");
const promises_1 = require("node:fs/promises");
const node_os_1 = require("node:os");
const node_path_1 = require("node:path");
const node_process_1 = __importDefault(require("node:process"));
const load_1 = require("./adapters/load");
const compare_reports_1 = require("./compare-reports");
const run_diagnostics_1 = require("./run-diagnostics");
const sweep_summary_1 = require("./sweep-summary");
const sweep_tsconfig_1 = require("./sweep-tsconfig");
const sweep_variants_1 = require("./sweep-variants");
const ts_diagnostics_1 = require("./ts-diagnostics");
const usage_error_1 = require("./usage-error");
/**
 * Compiler options a sweep sets itself, in the form the compiler compares
 * them: lower case, without dashes. Given after `--`, they would replace
 * the temporary tsconfig or send output into the project.
 */
const OWN_COMPILER_OPTIONS = new Set([
    "p",
    "project",
    "b",
    "build",
    "outdir",
    "outfile",
    "declarationdir",
    "tsbuildinfofile",
]);
/**
 * Compiler options whose value can be a scoped package name, in the same
 * form as `OWN_COMPILER_OPTIONS`. The compiler reads the argument after one
 * of these as its value, also when it starts with "@".
 */
const PACKAGE_NAME_OPTIONS = new Set(["types", "jsximportsource", "customconditions"]);
/** A compiler option's name as the compiler compares it, or undefined for another argument. */
function compilerOptionName(argument) {
    return argument.startsWith("-") ? argument.replace(/^--?/, "").split("=")[0].toLowerCase() : undefined;
}
/**
 * The first of the arguments after `--` that a sweep cannot accept: one of
 * `OWN_COMPILER_OPTIONS` (tsc takes one or two dashes and any case), or a
 * response file (`@file`), whose content is not checked.
 *
 * An argument that starts with "@" is a response file wherever the compiler
 * does not read it as an option's value, so also after a boolean option
 * (`--listFiles @file`). It is accepted only as the value of one of
 * `PACKAGE_NAME_OPTIONS` (`--types @scope/name`).
 */
function findRejectedExtraArgument(extraArgs) {
    return extraArgs.find((argument, index) => {
        if (argument.startsWith("@")) {
            const before = index > 0 ? compilerOptionName(extraArgs[index - 1]) : undefined;
            return before === undefined || !PACKAGE_NAME_OPTIONS.has(before);
        }
        const name = compilerOptionName(argument);
        return name !== undefined && OWN_COMPILER_OPTIONS.has(name);
    });
}
/** Temporary files of running sweeps, removed on SIGINT/SIGTERM. */
const pendingCleanup = new Set();
function cleanupPending() {
    for (const path of pendingCleanup) {
        try {
            (0, node_fs_1.rmSync)(path, { recursive: true, force: true });
        }
        catch {
            // Best effort while the process is being stopped.
        }
    }
    pendingCleanup.clear();
}
/**
 * Removes the temporary files, then ends the process the way the signal
 * would have without a listener (exit code 128 + signal number), unless
 * another listener is there to decide. Re-raising the signal is not enough:
 * Node.js may still be holding its signal handle and drop it.
 */
function onSignal(signal) {
    cleanupPending();
    node_process_1.default.off("SIGINT", onSignal);
    node_process_1.default.off("SIGTERM", onSignal);
    if (node_process_1.default.listenerCount(signal) === 0) {
        node_process_1.default.exit(128 + (node_os_1.constants.signals[signal] ?? 0));
    }
}
let activeSweeps = 0;
function trackSignals() {
    if (activeSweeps === 0) {
        node_process_1.default.on("SIGINT", onSignal);
        node_process_1.default.on("SIGTERM", onSignal);
    }
    activeSweeps += 1;
    return () => {
        activeSweeps -= 1;
        if (activeSweeps === 0) {
            node_process_1.default.off("SIGINT", onSignal);
            node_process_1.default.off("SIGTERM", onSignal);
        }
    };
}
/** The target tsconfig: as given when absolute; else from the target root, then the current directory. */
function resolveTargetConfig(targetRoot, project) {
    if ((0, node_path_1.isAbsolute)(project))
        return project;
    const fromRoot = (0, node_path_1.resolve)(targetRoot, project);
    if ((0, node_fs_1.existsSync)(fromRoot))
        return fromRoot;
    const fromCwd = (0, node_path_1.resolve)(node_process_1.default.cwd(), project);
    return (0, node_fs_1.existsSync)(fromCwd) ? fromCwd : fromRoot;
}
function relativeReport(sweepDir, file) {
    return (0, node_path_1.relative)(sweepDir, file).split(node_path_1.sep).join("/");
}
function emptyRow(variant) {
    return {
        name: variant.name,
        status: "skipped",
        ...(variant.impact !== undefined ? { impact: variant.impact } : {}),
        ...(variant.kind !== undefined ? { kind: variant.kind } : {}),
        override: { ...variant.override },
        exitCode: null,
        compileErrors: null,
        files: null,
        programTime: null,
        checkTime: null,
        emitTime: null,
        totalTime: null,
        delta: null,
        report: null,
    };
}
/**
 * Runs a sweep: a warm-up compile, the baseline, then every `measure`
 * variant, each through a temporary tsconfig next to the target tsconfig
 * that `extends` it. Writes one diagnostics report per run, a comparison
 * report, `sweep-summary.json` and `sweep-summary.csv` into the sweep folder.
 *
 * Never calls `process.exit`. Rejects when the sweep cannot start (bad
 * options or variants, missing tsconfig) or the baseline printed no
 * statistics; resolves otherwise, with `exitCode` 1 when the baseline failed.
 */
async function runSweep(options) {
    if (!options || typeof options.targetRoot !== "string" || options.targetRoot === "") {
        throw new usage_error_1.UsageError("runSweep needs a targetRoot.");
    }
    const quiet = options.quiet ?? false;
    const log = (...parts) => {
        if (!quiet)
            console.log(...parts);
    };
    if (options.build) {
        throw new usage_error_1.UsageError("sweep does not support --build: a build also compiles the referenced projects, " +
            "into their own output folders. A sweep writes nothing into a project.");
    }
    const rejectedArgument = findRejectedExtraArgument(options.extraArgs ?? []);
    if (rejectedArgument !== undefined) {
        throw new usage_error_1.UsageError(`sweep does not accept "${rejectedArgument}" after --: the sweep sets the tsconfig and ` +
            "the output folders of every run itself, and an argument that changes them would " +
            "compile another project or write into this one.");
    }
    const targetRoot = (0, node_path_1.resolve)(options.targetRoot);
    if (!(0, node_fs_1.existsSync)(targetRoot) || !(0, node_fs_1.statSync)(targetRoot).isDirectory()) {
        throw new usage_error_1.UsageError(`Target root ${targetRoot} is not a folder.`);
    }
    const configPath = resolveTargetConfig(targetRoot, options.project ?? "tsconfig.json");
    if (!(0, node_fs_1.existsSync)(configPath) || !(0, node_fs_1.statSync)(configPath).isFile()) {
        throw new usage_error_1.UsageError(`tsconfig not found: ${configPath}`);
    }
    const name = (0, run_diagnostics_1.validateReportName)(options.name ?? `${(0, node_path_1.basename)(targetRoot)}-sweep`, "name");
    const mode = options.mode ?? "extendedDiagnostics";
    const variants = options.variants !== undefined
        ? (0, sweep_variants_1.validateSweepVariants)(options.variants, "variants option")
        : [...sweep_variants_1.DEFAULT_SWEEP_VARIANTS];
    const selected = (0, sweep_variants_1.filterSweepVariants)(variants, options.only ?? []);
    if (selected.length === 0) {
        throw new usage_error_1.UsageError(`--only ${(options.only ?? []).join(",")} matches no variant. ` +
            `Variants: ${variants.map((variant) => variant.name).join(", ")}`);
    }
    const adapter = await (0, run_diagnostics_1.resolveCompiler)(options.compiler);
    const adapterOptions = { ...(options.adapterOptions ?? {}) };
    // An adapter with its own --no-emit gets it too.
    if (options.noEmit &&
        adapter.options?.some((option) => option.name === "no-emit" && option.type === "boolean")) {
        adapterOptions["no-emit"] = true;
    }
    const info = (0, sweep_tsconfig_1.readTargetConfig)(configPath, (0, sweep_tsconfig_1.loadTypeScriptForConfig)(targetRoot, options.typescriptPath));
    const noEmitReason = options.noEmit
        ? "this sweep does not emit (--no-emit)"
        : (0, sweep_tsconfig_1.targetHasNoEmit)(info)
            ? "the tsconfig sets noEmit"
            : undefined;
    const emit = noEmitReason === undefined;
    const sweepDir = options.outputDir !== undefined
        ? (0, node_path_1.resolve)(options.outputDir)
        : await (0, run_diagnostics_1.createRunDirectory)((0, node_path_1.resolve)(targetRoot, "ts-diagnostics"), `sweep-${(0, run_diagnostics_1.buildDateStamp)(new Date())}`);
    await (0, promises_1.mkdir)(sweepDir, { recursive: true });
    const tempRoot = (0, node_fs_1.mkdtempSync)((0, node_path_1.join)((0, node_os_1.tmpdir)(), "tsd-sweep-"));
    const sweepId = (0, sweep_tsconfig_1.createSweepId)();
    const untrack = trackSignals();
    pendingCleanup.add(tempRoot);
    const runOne = async (runName, override, folders, outputDir, note) => {
        const config = (0, sweep_tsconfig_1.buildRunConfig)(info, override, folders, !emit);
        const tempConfig = (0, sweep_tsconfig_1.writeRunConfig)(configPath, runName, config, sweepId);
        pendingCleanup.add(tempConfig);
        try {
            return await (0, run_diagnostics_1.runDiagnostics)({
                targetRoot,
                project: tempConfig,
                name,
                note,
                outputDir,
                compiler: adapter,
                adapterOptions,
                mode,
                ...(options.typescriptPath !== undefined ? { typescriptPath: options.typescriptPath } : {}),
                nodeOptions: options.nodeOptions ?? [],
                extraArgs: options.extraArgs ?? [],
                reportFormat: options.reportFormat === undefined ? "html" : options.reportFormat,
                quiet: true,
            });
        }
        finally {
            (0, sweep_tsconfig_1.removeFile)(tempConfig);
            pendingCleanup.delete(tempConfig);
        }
    };
    let runCounter = 0;
    const freshRunDirectory = (label) => {
        runCounter += 1;
        return (0, node_path_1.join)(tempRoot, `${runCounter}-${(0, sweep_tsconfig_1.slugify)(label)}`);
    };
    try {
        log(`Sweep of ${configPath}`);
        log(`Compiler: ${adapter.name}, mode: ${mode}, emit: ${emit ? "on (redirected to a temporary folder)" : `off (${noEmitReason})`}`);
        if (info.unreadable !== undefined) {
            log(`Note: the tsconfig's effective options are unknown (${info.unreadable}). ` +
                "Only outDir is redirected; no variant is marked unchanged.");
        }
        log(`Output: ${sweepDir}\n`);
        if (options.warmup ?? true) {
            const started = Date.now();
            await runOne("warmup", {}, { runDirectory: freshRunDirectory("warmup") }, (0, node_path_1.join)(tempRoot, "warmup-report"), "warm-up");
            log(`  warm-up                         ${((Date.now() - started) / 1000).toFixed(2)}s (not recorded)`);
        }
        const plan = selected.map((variant) => {
            if (variant.category === "skip") {
                return {
                    variant,
                    action: "list",
                    row: { ...emptyRow(variant), ...(variant.reason !== undefined ? { reason: variant.reason } : {}) },
                };
            }
            if (!emit && (0, sweep_variants_1.isEmitOnlyVariant)(variant)) {
                return {
                    variant,
                    action: "list",
                    row: { ...emptyRow(variant), reason: `only changes emitted output; ${noEmitReason}` },
                };
            }
            if (!(0, sweep_variants_1.isIncrementalVariant)(variant) && (0, sweep_tsconfig_1.overrideMatchesTarget)(info, variant.override)) {
                return {
                    variant,
                    action: "list",
                    row: {
                        ...emptyRow(variant),
                        status: "unchanged",
                        reason: "the tsconfig already has these values, so the baseline is this run",
                    },
                };
            }
            return { variant, action: "run" };
        });
        const total = 1 + plan.reduce((count, entry) => count + (entry.action === "run" ? ((0, sweep_variants_1.isIncrementalVariant)(entry.variant) ? 2 : 1) : 0), 0);
        let step = 0;
        const progress = (row) => {
            step += 1;
            const time = row.totalTime === null ? "-" : `${row.totalTime.toFixed(2)}s`;
            const delta = row.delta?.totalTime ? ` (${row.delta.totalTime.absolute > 0 ? "+" : ""}${row.delta.totalTime.absolute.toFixed(2)}s)` : "";
            const status = row.status === "ok" ? "" : `  ${row.status}${row.reason ? `: ${row.reason}` : ""}`;
            log(`  [${step}/${total}] ${row.name.padEnd(32)} total ${time}${delta}${status}`);
        };
        // Baseline: an empty override through the same wrapper.
        const baselineRun = await runOne("baseline", {}, { runDirectory: freshRunDirectory("baseline") }, sweepDir, "baseline");
        const baselineMetrics = (0, sweep_summary_1.readRunMetrics)(baselineRun.result);
        const baselineOutput = `${baselineRun.result.stdout ?? ""}\n${baselineRun.result.stderr ?? ""}`;
        const baseline = {
            row: {
                ...emptyRow({ name: "baseline", override: {} }),
                ...baselineMetrics,
                status: baselineRun.result.exitCode === 0 ? "ok" : "failed",
                ...(baselineRun.result.exitCode === 0
                    ? {}
                    : {
                        reason: `${baselineMetrics.compileErrors ?? 0} compile error` +
                            `${baselineMetrics.compileErrors === 1 ? "" : "s"}; still the reference`,
                    }),
                report: relativeReport(sweepDir, baselineRun.files.json),
            },
            configErrors: (0, sweep_summary_1.findConfigErrors)(baselineOutput),
        };
        progress(baseline.row);
        if (!(0, sweep_summary_1.hasStatistics)(baseline.row)) {
            throw new usage_error_1.UsageError(`The baseline printed no statistics, so there is nothing to compare against. ` +
                `Report: ${baselineRun.files.json}`);
        }
        const rows = [];
        const measure = async (variant, label, folders) => {
            const row = {
                ...emptyRow(variant),
                name: label,
            };
            let run;
            try {
                run = await runOne(label, variant.override, folders, sweepDir, label);
            }
            catch (error) {
                rows.push({
                    ...row,
                    status: "skipped",
                    reason: `the run could not start: ${error.message.split("\n")[0]}`,
                });
                progress(rows[rows.length - 1]);
                return;
            }
            const metrics = (0, sweep_summary_1.readRunMetrics)(run.result);
            const output = `${run.result.stdout ?? ""}\n${run.result.stderr ?? ""}`;
            const verdict = (0, sweep_summary_1.classifyRun)({ row: metrics, configErrors: (0, sweep_summary_1.findConfigErrors)(output) }, baseline, { emitCollapse: emit && !(0, sweep_variants_1.isEmitOnlyVariant)(variant) && !(0, sweep_variants_1.isIncrementalVariant)(variant) });
            rows.push({
                ...row,
                ...metrics,
                status: verdict.status,
                ...(verdict.reason !== undefined ? { reason: verdict.reason } : {}),
                delta: verdict.status === "ok" ? (0, sweep_summary_1.computeDeltas)(metrics, baseline.row) : null,
                report: relativeReport(sweepDir, run.files.json),
            });
            progress(rows[rows.length - 1]);
        };
        for (const entry of plan) {
            const { variant } = entry;
            if (entry.action === "list") {
                rows.push(entry.row);
            }
            else if ((0, sweep_variants_1.isIncrementalVariant)(variant)) {
                const runDirectory = freshRunDirectory(variant.name);
                const folders = { runDirectory, incrementalBuildInfo: (0, node_path_1.join)(runDirectory, "incremental.tsbuildinfo") };
                await measure(variant, `${variant.name} (cold)`, folders);
                await measure(variant, `${variant.name} (warm)`, folders);
            }
            else {
                await measure(variant, variant.name, { runDirectory: freshRunDirectory(variant.name) });
            }
        }
        const skippedRows = rows.filter((row) => row.status === "skipped" || row.status === "unchanged");
        if (skippedRows.length > 0) {
            log("\nNot run:");
            for (const row of skippedRows) {
                log(`  ${row.name} (${row.status}${row.kind ? `, ${row.kind}` : ""}): ${row.reason ?? ""}`);
            }
        }
        const reportFiles = [baselineRun.files.json, ...rows
                .filter((row) => row.report !== null)
                .map((row) => (0, node_path_1.resolve)(sweepDir, row.report))];
        const compare = await (0, compare_reports_1.runCompare)({
            inputPaths: reportFiles,
            outputDir: sweepDir,
            targetName: name,
            quiet: true,
        });
        const summary = {
            schemaVersion: 1,
            generatedAt: new Date().toISOString(),
            target: { targetRoot, project: configPath, name },
            compiler: adapter.name,
            ...(info.typescriptVersion !== undefined ? { typescriptVersion: info.typescriptVersion } : {}),
            emit,
            rules: sweep_summary_1.SWEEP_RULES,
            baseline: baseline.row,
            variants: rows,
            compare: {
                json: relativeReport(sweepDir, compare.json),
                html: relativeReport(sweepDir, compare.html),
            },
        };
        const summaryJson = (0, node_path_1.join)(sweepDir, "sweep-summary.json");
        const summaryCsv = (0, node_path_1.join)(sweepDir, "sweep-summary.csv");
        await (0, promises_1.writeFile)(summaryJson, `${JSON.stringify(summary, null, 2)}\n`, "utf8");
        await (0, promises_1.writeFile)(summaryCsv, (0, sweep_summary_1.renderSummaryCsv)(summary), "utf8");
        if (!quiet) {
            console.log(`\nSweep summary (deltas against the baseline; a run is rejected below ` +
                `${sweep_summary_1.SWEEP_RULES.minFilesRatio * 100}% of the baseline's files):`);
            console.table((0, sweep_summary_1.summaryTableRows)(summary));
            console.log(`\nComparison report:\n  ${compare.html}`);
            console.log(`Summary:\n  ${summaryJson}\n  ${summaryCsv}`);
            if (baseline.row.status !== "ok") {
                console.error(`\nThe baseline failed (${baseline.row.reason}).`);
            }
        }
        return {
            exitCode: baseline.row.status === "ok" ? 0 : 1,
            summary,
            files: {
                outputDir: sweepDir,
                summaryJson,
                summaryCsv,
                compareJson: compare.json,
                compareHtml: compare.html,
            },
        };
    }
    finally {
        (0, node_fs_1.rmSync)(tempRoot, { recursive: true, force: true });
        pendingCleanup.delete(tempRoot);
        untrack();
    }
}
function printUsage() {
    console.log(`
Usage:
  tsc-diagnostics sweep <target-root> [options] [-- <extra compiler args>]

Runs one baseline compile and one compile per compiler-option override
(variant), each as a diagnostics run with its own report, and compares them.
Every run uses a temporary tsconfig next to the target tsconfig that extends
it; it is removed afterwards. Emitted files go to a temporary folder.

Options:
  -p, --project <path>       Target tsconfig (default: tsconfig.json): absolute, or relative
                             to the target root (or to the current directory)
  -n, --name <name>          Report name of every run (default: <target folder>-sweep)
  --compiler <name|module>   Compiler adapter (default: tsc); adapter options are accepted
  --typescript <path>        Path to the TypeScript package or tsc entrypoint
  -m, --mode <mode>          diagnostics or extendedDiagnostics (default)
  --variants <file.json>     Replace the default variant list
  --only <substr,...>        Run only variants whose name contains one of these
                             (the baseline always runs)
  --output-dir <dir>         Sweep folder (default: <target-root>/ts-diagnostics/sweep-<timestamp>)
  --no-emit                  Type-check only; emit-only variants are skipped
  --no-warmup                Skip the unrecorded warm-up compile before the baseline
  --node-options <flags>     Node.js flags for the compiler process
  -h, --help                 Show this help

Statuses:
  ok         Compiled and comparable with the baseline
  failed     More compile errors than the baseline (or failed where it passed)
  rejected   The override broke the compile: a new config error, fewer than
             ${sweep_summary_1.SWEEP_RULES.minFilesRatio * 100}% of the baseline's files, no statistics, or emit stopped
  skipped    Not run (listed only, emit-only without emit, or could not start)
  unchanged  Not run: the tsconfig already has these values

Output (in the sweep folder):
  <timestamp>/<name>-ts-diagnostics.json|html   one run each (note: the variant)
  <name>-compare-<timestamp>.json|html          comparison of all runs
  sweep-summary.json, sweep-summary.csv         per-variant metrics and deltas

Exit code: 0 when the baseline compiled, also when variants failed; 1 otherwise.

Examples:
  tsc-diagnostics sweep ./libs/ui -p tsconfig.lib.json
  tsc-diagnostics sweep ./libs/ui --only skipLibCheck,moduleResolution --no-emit
  tsc-diagnostics sweep ./libs/ui --variants ./sweep-variants.json
`.trim());
}
function requireValue(args, index, option) {
    const value = args[index];
    if (value === undefined || value === "") {
        throw new usage_error_1.UsageError(`Missing value for ${option}`);
    }
    return value;
}
/** Parses `sweep` arguments into `runSweep` options. */
async function parseSweepArgs(argv) {
    const separatorIndex = argv.indexOf("--");
    const ownArgs = separatorIndex >= 0 ? argv.slice(0, separatorIndex) : argv;
    const extraArgs = separatorIndex >= 0 ? argv.slice(separatorIndex + 1) : [];
    const targetRoot = ownArgs[0];
    if (!targetRoot || targetRoot.startsWith("-")) {
        throw new usage_error_1.UsageError("The first argument must be the project root (the folder the compiler runs in).");
    }
    const adapter = await (0, load_1.loadAdapter)((0, ts_diagnostics_1.findCompilerArgument)(ownArgs.slice(1)));
    const adapterOptionSpecs = new Map((adapter.options ?? []).map((option) => [`--${option.name}`, option]));
    const options = {
        targetRoot: (0, node_path_1.resolve)(targetRoot),
        compiler: adapter,
        adapterOptions: {},
        nodeOptions: [],
        extraArgs,
    };
    let variantsFile;
    for (let index = 1; index < ownArgs.length; index += 1) {
        const argument = ownArgs[index];
        switch (argument) {
            case "-p":
            case "--project":
                options.project = requireValue(ownArgs, ++index, argument);
                break;
            case "-n":
            case "--name":
                options.name = (0, run_diagnostics_1.validateReportName)(requireValue(ownArgs, ++index, argument), argument);
                break;
            case "-m":
            case "--mode": {
                const mode = requireValue(ownArgs, ++index, argument);
                if (mode !== "diagnostics" && mode !== "extendedDiagnostics") {
                    throw new usage_error_1.UsageError(`Invalid diagnostics mode "${mode}". Expected "diagnostics" or "extendedDiagnostics".`);
                }
                options.mode = mode;
                break;
            }
            case "--typescript":
                options.typescriptPath = requireValue(ownArgs, ++index, argument);
                break;
            case "--compiler":
                // Read by findCompilerArgument; the adapter is already loaded.
                requireValue(ownArgs, ++index, argument);
                break;
            case "--variants":
                variantsFile = (0, node_path_1.resolve)(requireValue(ownArgs, ++index, argument));
                break;
            case "--only":
                options.only = [
                    ...(options.only ?? []),
                    ...requireValue(ownArgs, ++index, argument).split(",").map((value) => value.trim()).filter(Boolean),
                ];
                break;
            case "--output-dir":
                options.outputDir = (0, node_path_1.resolve)(requireValue(ownArgs, ++index, argument));
                break;
            case "--no-emit":
                options.noEmit = true;
                break;
            case "--no-warmup":
                options.warmup = false;
                break;
            case "--node-options":
                options.nodeOptions = [
                    ...(options.nodeOptions ?? []),
                    ...requireValue(ownArgs, ++index, argument).split(/\s+/).filter(Boolean),
                ];
                break;
            case "--build":
                options.build = true;
                break;
            default: {
                const spec = adapterOptionSpecs.get(argument);
                if (!spec) {
                    throw new usage_error_1.UsageError(`Unknown option for sweep: ${argument}`);
                }
                options.adapterOptions[spec.name] =
                    spec.type === "boolean" ? true : requireValue(ownArgs, ++index, argument);
            }
        }
    }
    if (variantsFile !== undefined) {
        options.variants = (0, sweep_variants_1.validateSweepVariants)((0, sweep_tsconfig_1.readJsonFile)(variantsFile, "Variants file"), `variants file ${variantsFile}`);
    }
    return options;
}
/** The `sweep` command. Sets `process.exitCode`; exits only for `--help`. */
async function runSweepCli(args) {
    if (args.length === 0 || args.includes("-h") || args.includes("--help")) {
        printUsage();
        node_process_1.default.exit(args.length === 0 ? 1 : 0);
    }
    const options = await parseSweepArgs(args);
    const result = await runSweep(options);
    node_process_1.default.exitCode = result.exitCode;
}
