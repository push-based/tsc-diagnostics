/**
 * `tsc-diagnostics sweep`: one baseline compile and one compile per
 * compiler-option override, each a normal diagnostics run with its own
 * report, compared against the baseline.
 */
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { constants, tmpdir } from "node:os";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import process from "node:process";
import type { CompilerAdapter } from "./adapter.types";
import { loadAdapter } from "./adapters/load";
import { runCompare } from "./compare-reports";
import type { DiagnosticMode } from "./diagnostic.types";
import {
    buildDateStamp,
    createRunDirectory,
    resolveCompiler,
    runDiagnostics,
    RunDiagnosticsResult,
    validateReportName,
} from "./run-diagnostics";
import {
    classifyRun,
    findConfigErrors,
    hasStatistics,
    computeDeltas,
    readRunMetrics,
    renderSummaryCsv,
    summaryTableRows,
    SWEEP_RULES,
    SweepRow,
    SweepSummary,
} from "./sweep-summary";
import {
    buildRunConfig,
    createSweepId,
    loadTypeScriptForConfig,
    overrideMatchesTarget,
    readJsonFile,
    readTargetConfig,
    removeFile,
    slugify,
    targetHasNoEmit,
    TargetConfigInfo,
    writeRunConfig,
} from "./sweep-tsconfig";
import {
    DEFAULT_SWEEP_VARIANTS,
    filterSweepVariants,
    isEmitOnlyVariant,
    isIncrementalVariant,
    SweepVariant,
    validateSweepVariants,
} from "./sweep-variants";
import { findCompilerArgument } from "./ts-diagnostics";
import { UsageError } from "./usage-error";

/** Options of `runSweep`. They mirror the `sweep` command's flags. */
export interface RunSweepOptions {
    /** Project folder; the compiler runs here. Relative paths resolve from `process.cwd()`. */
    targetRoot: string;
    /**
     * Target tsconfig (`-p`), default `tsconfig.json`: absolute, or relative
     * to `targetRoot` (or to `process.cwd()` when the target root has no such file).
     */
    project?: string;
    /** Report name shared by all runs (default `<target-root folder>-sweep`). */
    name?: string;
    /** `"tsc"` (default), an adapter package name or path, or an adapter object. */
    compiler?: string | CompilerAdapter;
    /** Values for the options the adapter declares. */
    adapterOptions?: Record<string, string | boolean>;
    /** `--typescript`: the TypeScript package or its `tsc` script. */
    typescriptPath?: string;
    /** Default `"extendedDiagnostics"`. */
    mode?: DiagnosticMode;
    /** Replaces the default variant list. */
    variants?: SweepVariant[];
    /** Keep only variants whose name contains one of these substrings. */
    only?: string[];
    /** Sweep folder (default `<targetRoot>/ts-diagnostics/sweep-<timestamp>`). */
    outputDir?: string;
    /** Type-check only: `noEmit` in every run; emit-only variants are skipped. */
    noEmit?: boolean;
    /** One unrecorded compile before the baseline, to warm the file cache. Default true. */
    warmup?: boolean;
    /** Node.js flags for the compiler process. */
    nodeOptions?: string[];
    /** Arguments for the compiler (what follows `--`). */
    extraArgs?: string[];
    /** Rejected: a build would also compile the referenced projects into their own output folders. */
    build?: boolean;
    /** Default `"html"`: an HTML report per run. `null` writes only JSON reports. */
    reportFormat?: "html" | null;
    /** No console output. */
    quiet?: boolean;
}

/** What `runSweep` resolves with. */
export interface RunSweepResult {
    /** 0 when the baseline compiled; 1 when it failed. Variant results do not count. */
    exitCode: number;
    summary: SweepSummary;
    files: {
        /** The sweep folder. */
        outputDir: string;
        summaryJson: string;
        summaryCsv: string;
        compareJson?: string;
        compareHtml?: string;
    };
}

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
function compilerOptionName(argument: string): string | undefined {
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
export function findRejectedExtraArgument(extraArgs: readonly string[]): string | undefined {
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
const pendingCleanup = new Set<string>();

function cleanupPending(): void {
    for (const path of pendingCleanup) {
        try {
            rmSync(path, { recursive: true, force: true });
        } catch {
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
function onSignal(signal: NodeJS.Signals): void {
    cleanupPending();
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);

    if (process.listenerCount(signal) === 0) {
        process.exit(128 + (constants.signals[signal] ?? 0));
    }
}

let activeSweeps = 0;

function trackSignals(): () => void {
    if (activeSweeps === 0) {
        process.on("SIGINT", onSignal);
        process.on("SIGTERM", onSignal);
    }
    activeSweeps += 1;

    return () => {
        activeSweeps -= 1;
        if (activeSweeps === 0) {
            process.off("SIGINT", onSignal);
            process.off("SIGTERM", onSignal);
        }
    };
}

/** The target tsconfig: as given when absolute; else from the target root, then the current directory. */
function resolveTargetConfig(targetRoot: string, project: string): string {
    if (isAbsolute(project)) return project;

    const fromRoot = resolve(targetRoot, project);

    if (existsSync(fromRoot)) return fromRoot;

    const fromCwd = resolve(process.cwd(), project);

    return existsSync(fromCwd) ? fromCwd : fromRoot;
}

function relativeReport(sweepDir: string, file: string): string {
    return relative(sweepDir, file).split(sep).join("/");
}

function emptyRow(variant: Pick<SweepVariant, "name" | "override" | "impact" | "kind">): SweepRow {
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
export async function runSweep(options: RunSweepOptions): Promise<RunSweepResult> {
    if (!options || typeof options.targetRoot !== "string" || options.targetRoot === "") {
        throw new UsageError("runSweep needs a targetRoot.");
    }

    const quiet = options.quiet ?? false;
    const log = (...parts: unknown[]): void => {
        if (!quiet) console.log(...parts);
    };

    if (options.build) {
        throw new UsageError(
            "sweep does not support --build: a build also compiles the referenced projects, " +
            "into their own output folders. A sweep writes nothing into a project.",
        );
    }

    const rejectedArgument = findRejectedExtraArgument(options.extraArgs ?? []);

    if (rejectedArgument !== undefined) {
        throw new UsageError(
            `sweep does not accept "${rejectedArgument}" after --: the sweep sets the tsconfig and ` +
            "the output folders of every run itself, and an argument that changes them would " +
            "compile another project or write into this one.",
        );
    }

    const targetRoot = resolve(options.targetRoot);

    if (!existsSync(targetRoot) || !statSync(targetRoot).isDirectory()) {
        throw new UsageError(`Target root ${targetRoot} is not a folder.`);
    }

    const configPath = resolveTargetConfig(targetRoot, options.project ?? "tsconfig.json");

    if (!existsSync(configPath) || !statSync(configPath).isFile()) {
        throw new UsageError(`tsconfig not found: ${configPath}`);
    }

    const name = validateReportName(options.name ?? `${basename(targetRoot)}-sweep`, "name");
    const mode = options.mode ?? "extendedDiagnostics";
    const variants = options.variants !== undefined
        ? validateSweepVariants(options.variants, "variants option")
        : [...DEFAULT_SWEEP_VARIANTS];
    const selected = filterSweepVariants(variants, options.only ?? []);

    if (selected.length === 0) {
        throw new UsageError(
            `--only ${(options.only ?? []).join(",")} matches no variant. ` +
            `Variants: ${variants.map((variant) => variant.name).join(", ")}`,
        );
    }

    const adapter = await resolveCompiler(options.compiler);
    const adapterOptions = { ...(options.adapterOptions ?? {}) };

    // An adapter with its own --no-emit gets it too.
    if (
        options.noEmit &&
        adapter.options?.some((option) => option.name === "no-emit" && option.type === "boolean")
    ) {
        adapterOptions["no-emit"] = true;
    }

    const info: TargetConfigInfo = readTargetConfig(
        configPath,
        loadTypeScriptForConfig(targetRoot, options.typescriptPath),
    );
    const noEmitReason = options.noEmit
        ? "this sweep does not emit (--no-emit)"
        : targetHasNoEmit(info)
            ? "the tsconfig sets noEmit"
            : undefined;
    const emit = noEmitReason === undefined;

    const sweepDir = options.outputDir !== undefined
        ? resolve(options.outputDir)
        : await createRunDirectory(
            resolve(targetRoot, "ts-diagnostics"),
            `sweep-${buildDateStamp(new Date())}`,
        );

    await mkdir(sweepDir, { recursive: true });

    const tempRoot = mkdtempSync(join(tmpdir(), "tsd-sweep-"));
    const sweepId = createSweepId();
    const untrack = trackSignals();
    pendingCleanup.add(tempRoot);

    const runOne = async (
        runName: string,
        override: Record<string, unknown>,
        folders: { runDirectory: string; incrementalBuildInfo?: string },
        outputDir: string,
        note: string,
    ): Promise<RunDiagnosticsResult> => {
        const config = buildRunConfig(info, override, folders, !emit);
        const tempConfig = writeRunConfig(configPath, runName, config, sweepId);
        pendingCleanup.add(tempConfig);

        try {
            return await runDiagnostics({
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
        } finally {
            removeFile(tempConfig);
            pendingCleanup.delete(tempConfig);
        }
    };

    let runCounter = 0;
    const freshRunDirectory = (label: string): string => {
        runCounter += 1;
        return join(tempRoot, `${runCounter}-${slugify(label)}`);
    };

    try {
        log(`Sweep of ${configPath}`);
        log(
            `Compiler: ${adapter.name}, mode: ${mode}, emit: ${emit ? "on (redirected to a temporary folder)" : `off (${noEmitReason})`}`,
        );
        if (info.unreadable !== undefined) {
            log(
                `Note: the tsconfig's effective options are unknown (${info.unreadable}). ` +
                "Only outDir is redirected; no variant is marked unchanged.",
            );
        }
        log(`Output: ${sweepDir}\n`);

        if (options.warmup ?? true) {
            const started = Date.now();
            await runOne("warmup", {}, { runDirectory: freshRunDirectory("warmup") }, join(tempRoot, "warmup-report"), "warm-up");
            log(`  warm-up                         ${((Date.now() - started) / 1000).toFixed(2)}s (not recorded)`);
        }

        // Decide up front which variants run, so progress can count them.
        type Planned =
            | { variant: SweepVariant; action: "run" }
            | { variant: SweepVariant; action: "list"; row: SweepRow };
        const plan: Planned[] = selected.map((variant): Planned => {
            if (variant.category === "skip") {
                return {
                    variant,
                    action: "list",
                    row: { ...emptyRow(variant), ...(variant.reason !== undefined ? { reason: variant.reason } : {}) },
                };
            }
            if (!emit && isEmitOnlyVariant(variant)) {
                return {
                    variant,
                    action: "list",
                    row: { ...emptyRow(variant), reason: `only changes emitted output; ${noEmitReason}` },
                };
            }
            if (!isIncrementalVariant(variant) && overrideMatchesTarget(info, variant.override)) {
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

        const total = 1 + plan.reduce(
            (count, entry) => count + (entry.action === "run" ? (isIncrementalVariant(entry.variant) ? 2 : 1) : 0),
            0,
        );
        let step = 0;
        const progress = (row: SweepRow): void => {
            step += 1;
            const time = row.totalTime === null ? "-" : `${row.totalTime.toFixed(2)}s`;
            const delta = row.delta?.totalTime ? ` (${row.delta.totalTime.absolute > 0 ? "+" : ""}${row.delta.totalTime.absolute.toFixed(2)}s)` : "";
            const status = row.status === "ok" ? "" : `  ${row.status}${row.reason ? `: ${row.reason}` : ""}`;
            log(`  [${step}/${total}] ${row.name.padEnd(32)} total ${time}${delta}${status}`);
        };

        // Baseline: an empty override through the same wrapper.
        const baselineRun = await runOne("baseline", {}, { runDirectory: freshRunDirectory("baseline") }, sweepDir, "baseline");
        const baselineMetrics = readRunMetrics(baselineRun.result);
        const baselineOutput = `${baselineRun.result.stdout ?? ""}\n${baselineRun.result.stderr ?? ""}`;
        const baseline = {
            row: {
                ...emptyRow({ name: "baseline", override: {} }),
                ...baselineMetrics,
                status: baselineRun.result.exitCode === 0 ? "ok" : "failed",
                ...(baselineRun.result.exitCode === 0
                    ? {}
                    : {
                        reason:
                            `${baselineMetrics.compileErrors ?? 0} compile error` +
                            `${baselineMetrics.compileErrors === 1 ? "" : "s"}; still the reference`,
                    }),
                report: relativeReport(sweepDir, baselineRun.files.json),
            } as SweepRow,
            configErrors: findConfigErrors(baselineOutput),
        };

        progress(baseline.row);

        if (!hasStatistics(baseline.row)) {
            throw new UsageError(
                `The baseline printed no statistics, so there is nothing to compare against. ` +
                `Report: ${baselineRun.files.json}`,
            );
        }

        const rows: SweepRow[] = [];

        const measure = async (
            variant: SweepVariant,
            label: string,
            folders: { runDirectory: string; incrementalBuildInfo?: string },
        ): Promise<void> => {
            const row: SweepRow = {
                ...emptyRow(variant),
                name: label,
            };

            let run: RunDiagnosticsResult;

            try {
                run = await runOne(label, variant.override, folders, sweepDir, label);
            } catch (error) {
                rows.push({
                    ...row,
                    status: "skipped",
                    reason: `the run could not start: ${(error as Error).message.split("\n")[0]}`,
                });
                progress(rows[rows.length - 1]);
                return;
            }

            const metrics = readRunMetrics(run.result);
            const output = `${run.result.stdout ?? ""}\n${run.result.stderr ?? ""}`;
            const verdict = classifyRun(
                { row: metrics, configErrors: findConfigErrors(output) },
                baseline,
                { emitCollapse: emit && !isEmitOnlyVariant(variant) && !isIncrementalVariant(variant) },
            );

            rows.push({
                ...row,
                ...metrics,
                status: verdict.status,
                ...(verdict.reason !== undefined ? { reason: verdict.reason } : {}),
                delta: verdict.status === "ok" ? computeDeltas(metrics, baseline.row) : null,
                report: relativeReport(sweepDir, run.files.json),
            });
            progress(rows[rows.length - 1]);
        };

        for (const entry of plan) {
            const { variant } = entry;

            if (entry.action === "list") {
                rows.push(entry.row);
            } else if (isIncrementalVariant(variant)) {
                const runDirectory = freshRunDirectory(variant.name);
                const folders = { runDirectory, incrementalBuildInfo: join(runDirectory, "incremental.tsbuildinfo") };
                await measure(variant, `${variant.name} (cold)`, folders);
                await measure(variant, `${variant.name} (warm)`, folders);
            } else {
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
            .map((row) => resolve(sweepDir, row.report as string))];

        const compare = await runCompare({
            inputPaths: reportFiles,
            outputDir: sweepDir,
            targetName: name,
            quiet: true,
        });

        const summary: SweepSummary = {
            schemaVersion: 1,
            generatedAt: new Date().toISOString(),
            target: { targetRoot, project: configPath, name },
            compiler: adapter.name,
            ...(info.typescriptVersion !== undefined ? { typescriptVersion: info.typescriptVersion } : {}),
            emit,
            rules: SWEEP_RULES,
            baseline: baseline.row,
            variants: rows,
            compare: {
                json: relativeReport(sweepDir, compare.json),
                html: relativeReport(sweepDir, compare.html),
            },
        };

        const summaryJson = join(sweepDir, "sweep-summary.json");
        const summaryCsv = join(sweepDir, "sweep-summary.csv");

        await writeFile(summaryJson, `${JSON.stringify(summary, null, 2)}\n`, "utf8");
        await writeFile(summaryCsv, renderSummaryCsv(summary), "utf8");

        if (!quiet) {
            console.log(
                `\nSweep summary (deltas against the baseline; a run is rejected below ` +
                `${SWEEP_RULES.minFilesRatio * 100}% of the baseline's files):`,
            );
            console.table(summaryTableRows(summary));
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
    } finally {
        rmSync(tempRoot, { recursive: true, force: true });
        pendingCleanup.delete(tempRoot);
        untrack();
    }
}

function printUsage(): void {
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
             ${SWEEP_RULES.minFilesRatio * 100}% of the baseline's files, no statistics, or emit stopped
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

function requireValue(args: string[], index: number, option: string): string {
    const value = args[index];

    if (value === undefined || value === "") {
        throw new UsageError(`Missing value for ${option}`);
    }

    return value;
}

/** Parses `sweep` arguments into `runSweep` options. */
export async function parseSweepArgs(argv: string[]): Promise<RunSweepOptions> {
    const separatorIndex = argv.indexOf("--");
    const ownArgs = separatorIndex >= 0 ? argv.slice(0, separatorIndex) : argv;
    const extraArgs = separatorIndex >= 0 ? argv.slice(separatorIndex + 1) : [];
    const targetRoot = ownArgs[0];

    if (!targetRoot || targetRoot.startsWith("-")) {
        throw new UsageError("The first argument must be the project root (the folder the compiler runs in).");
    }

    const adapter = await loadAdapter(findCompilerArgument(ownArgs.slice(1)));
    const adapterOptionSpecs = new Map(
        (adapter.options ?? []).map((option) => [`--${option.name}`, option]),
    );

    const options: RunSweepOptions = {
        targetRoot: resolve(targetRoot),
        compiler: adapter,
        adapterOptions: {},
        nodeOptions: [],
        extraArgs,
    };
    let variantsFile: string | undefined;

    for (let index = 1; index < ownArgs.length; index += 1) {
        const argument = ownArgs[index];

        switch (argument) {
            case "-p":
            case "--project":
                options.project = requireValue(ownArgs, ++index, argument);
                break;
            case "-n":
            case "--name":
                options.name = validateReportName(requireValue(ownArgs, ++index, argument), argument);
                break;
            case "-m":
            case "--mode": {
                const mode = requireValue(ownArgs, ++index, argument);
                if (mode !== "diagnostics" && mode !== "extendedDiagnostics") {
                    throw new UsageError(
                        `Invalid diagnostics mode "${mode}". Expected "diagnostics" or "extendedDiagnostics".`,
                    );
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
                variantsFile = resolve(requireValue(ownArgs, ++index, argument));
                break;
            case "--only":
                options.only = [
                    ...(options.only ?? []),
                    ...requireValue(ownArgs, ++index, argument).split(",").map((value) => value.trim()).filter(Boolean),
                ];
                break;
            case "--output-dir":
                options.outputDir = resolve(requireValue(ownArgs, ++index, argument));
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
                    throw new UsageError(`Unknown option for sweep: ${argument}`);
                }

                (options.adapterOptions as Record<string, string | boolean>)[spec.name] =
                    spec.type === "boolean" ? true : requireValue(ownArgs, ++index, argument);
            }
        }
    }

    if (variantsFile !== undefined) {
        options.variants = validateSweepVariants(
            readJsonFile(variantsFile, "Variants file"),
            `variants file ${variantsFile}`,
        );
    }

    return options;
}

/** The `sweep` command. Sets `process.exitCode`; exits only for `--help`. */
export async function runSweepCli(args: string[]): Promise<void> {
    if (args.length === 0 || args.includes("-h") || args.includes("--help")) {
        printUsage();
        process.exit(args.length === 0 ? 1 : 0);
    }

    const options = await parseSweepArgs(args);
    const result = await runSweep(options);

    process.exitCode = result.exitCode;
}
