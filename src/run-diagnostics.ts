import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, rmdir, writeFile } from "node:fs/promises";
import { basename, isAbsolute, resolve } from "node:path";
import process from "node:process";
import type {
    CompilerAdapter,
    CompilerContext,
    CompilerRunOutput,
} from "./adapter.types";
import { loadAdapter, validateAdapter } from "./adapters/load";
import { buildCompilerArguments, tscAdapter } from "./adapters/tsc";
import { DiagnosticMode, DiagnosticsResult } from "./diagnostic.types";
import { parseDiagnostics } from "./parse-diagnostics";
import { renderReport } from "./render-report";
import {
    compilerCrashed,
    incompleteTraceWarning,
    missingTraceAnalyzerWarning,
    resolveTraceAnalyzer,
    runTraceAnalysis,
    traceAnalysisStatus,
} from "./trace-analysis";
import type { TraceAnalysisStatus } from "./trace-analysis";
import { auditTsconfigSettings, applyTsconfigFixes, printFixReport } from "./tsconfig-checks";
import { loadTypeScriptApi } from "./typescript-api";
import { findCompileErrors } from "./utils/metric-utils";
import { UsageError } from "./usage-error";

export type ReportFormat = "html";

/** Options of `runDiagnostics`. They mirror the `diagnostics` command's flags. */
export interface RunDiagnosticsOptions {
    /** Project folder; relative paths are resolved from `process.cwd()`. */
    targetRoot: string;
    /** Default: `"diagnostics"`. */
    mode?: DiagnosticMode;
    /**
     * tsconfig path (`-p`): absolute, or relative to `targetRoot`. A relative
     * path that does not exist there but does exist from `process.cwd()` is
     * taken from `process.cwd()`.
     */
    project?: string;
    /** Report name (`-n`); default: the target root's folder name. */
    name?: string;
    /** Free-text label stored in the report (`--note`). */
    note?: string;
    /** `--typescript`: the TypeScript package or its `tsc` script. */
    typescriptPath?: string;
    /** Generate a compiler trace in the run folder (`--trace`). */
    trace?: boolean;
    /** Run analyze-trace on the trace. Default: the value of `trace`. */
    analyzeTrace?: boolean;
    /**
     * When `@typescript/analyze-trace` is not installed, download and run it
     * with `npx` (`--allow-npx`). Without it the analysis is skipped with a
     * warning.
     */
    allowNpx?: boolean;
    /** Reports go to `<outputBase>/ts-diagnostics/<timestamp>/` (`-o`). */
    outputBase?: string;
    /** Reports go to `<outputDir>/<timestamp>/` (`--output-dir`). Not with `outputBase`. */
    outputDir?: string;
    /** Node.js flags for the compiler process (`--node-options`). */
    nodeOptions?: string[];
    /** Build mode (`--build`). */
    build?: boolean;
    /** Keep the compiler's coloured, pretty output (`--pretty`). */
    pretty?: boolean;
    /** Apply tsconfig performance fixes first (`--fix`). */
    fix?: boolean;
    /** Default `"html"`; `null` writes only the JSON report. */
    reportFormat?: ReportFormat | null;
    /** Arguments for the compiler (what follows `--` on the command line). */
    extraArgs?: string[];
    /** `"tsc"` (default), an adapter package name or path, or an adapter object. */
    compiler?: string | CompilerAdapter;
    /** Values for the options the adapter declares, keyed by option name. */
    adapterOptions?: Record<string, string | boolean>;
    /** No console output, and no copy of the compiler's output to the console. */
    quiet?: boolean;
}

/** What `runDiagnostics` resolves with. */
export interface RunDiagnosticsResult {
    result: DiagnosticsResult;
    files: {
        /** This run's folder. */
        outputDir: string;
        json: string;
        html?: string;
        traceAnalysis?: string;
    };
}

interface TraceAnalysisData {
    tracePath: string;
    command: string[];
    exitCode: number | null;
    signal: NodeJS.Signals | null;
    status: TraceAnalysisStatus;
    output: string;
    outputFile?: string;
    error?: string;
}

export function buildDateStamp(date: Date): string {
    return date
        .toISOString()
        .replace(/:/g, "-")
        .replace(/\..+$/, "");
}

/**
 * Creates and returns a new run folder `<base>/<stamp>`. When that folder
 * exists already (a run started in the same second), it uses
 * `<stamp>_2`, `<stamp>_3`, ... instead, so two runs never share a folder.
 * Creating the folder without `recursive` fails when it exists, which also
 * keeps concurrent processes apart.
 *
 * The separator is `_` because it sorts after `/` and `\`: both the folder
 * names and full report paths (`<stamp>/x.json` before `<stamp>_2/x.json`)
 * then sort chronologically as strings. A `-` would sort before `/`.
 */
export async function createRunDirectory(
    baseDirectory: string,
    stamp: string,
): Promise<string> {
    await mkdir(baseDirectory, { recursive: true });

    for (let attempt = 1; ; attempt += 1) {
        const runDirectory = resolve(
            baseDirectory,
            attempt === 1 ? stamp : `${stamp}_${attempt}`,
        );

        try {
            await mkdir(runDirectory);
            return runDirectory;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
                throw error;
            }
        }
    }
}

/** The report name: `--name`, or the target root's folder name. */
export function reportName(options: { name?: string; targetRoot: string }): string {
    return options.name ?? basename(options.targetRoot);
}

/** Throws when `value` cannot be used as a report name. */
export function validateReportName(value: string, option: string): string {
    if (value.trim() === "") {
        throw new UsageError(`${option} must not be empty.`);
    }

    if (/[\\/]/.test(value)) {
        throw new UsageError(
            `Invalid ${option} "${value}": the name must not contain "/" or "\\".`,
        );
    }

    return value;
}

/**
 * Runs `node [...nodeOptions] <script> [...args]` in `cwd`, copying the
 * output to the console unless `quiet`. This is `CompilerContext.spawnNode`.
 */
function spawnNodeScript(
    script: string,
    args: string[],
    settings: { cwd: string; nodeOptions: string[]; pretty: boolean; quiet: boolean },
): Promise<CompilerRunOutput> {
    // Built once, so the recorded command is exactly what is spawned.
    const command = [
        process.execPath,
        ...settings.nodeOptions,
        script,
        ...args,
    ];

    return new Promise<CompilerRunOutput>(
        (resolveRun, reject) => {
            const child = spawn(
                command[0],
                command.slice(1),
                {
                    cwd: settings.cwd,
                    env: {
                        ...process.env,
                        FORCE_COLOR: settings.pretty
                            ? process.env.FORCE_COLOR
                            : "0",
                        NO_COLOR: settings.pretty
                            ? process.env.NO_COLOR
                            : "1",
                    },
                    stdio: [
                        "ignore",
                        "pipe",
                        "pipe",
                    ],
                },
            );

            let stdout = "";
            let stderr = "";

            child.stdout.setEncoding("utf8");
            child.stderr.setEncoding("utf8");

            child.stdout.on(
                "data",
                (chunk: string) => {
                    stdout += chunk;
                    if (!settings.quiet) process.stdout.write(chunk);
                },
            );

            child.stderr.on(
                "data",
                (chunk: string) => {
                    stderr += chunk;
                    if (!settings.quiet) process.stderr.write(chunk);
                },
            );

            child.once("error", reject);

            child.once(
                "close",
                (
                    exitCode: number | null,
                    signal: NodeJS.Signals | null,
                ) => {
                    resolveRun({ command, exitCode, signal, stdout, stderr });
                },
            );
        },
    );
}

/**
 * Describes how a failed compiler run ended, e.g.
 * "exited with code 2 (3 compile errors)".
 */
export function describeCompilerFailure(result: DiagnosticsResult): string {
    const outcome = describeExit(result);
    const errorCount = findCompileErrors(result).length;

    return errorCount > 0
        ? `${outcome} (${errorCount} compile error${errorCount === 1 ? "" : "s"})`
        : outcome;
}

/** "exited with code 2", or "was terminated by SIGABRT". */
function describeExit(result: Pick<DiagnosticsResult, "exitCode" | "signal">): string {
    return result.exitCode === null
        ? `was terminated by ${result.signal ?? "a signal"}`
        : `exited with code ${result.exitCode}`;
}

/** "TypeScript" for tsc (and reports without `compiler`), else the adapter's name. */
export function compilerLabel(result: Pick<DiagnosticsResult, "compiler">): string {
    return result.compiler === undefined || result.compiler === tscAdapter.name
        ? "TypeScript"
        : result.compiler;
}

/**
 * Checks `adapterOptions` against the options the adapter declares and
 * fills in `false` for declared boolean options that were not given.
 */
export function normalizeAdapterOptions(
    adapter: CompilerAdapter,
    given: Record<string, string | boolean> = {},
): Record<string, string | boolean> {
    const declared = new Map((adapter.options ?? []).map((option) => [option.name, option]));
    const values: Record<string, string | boolean> = {};

    for (const [name, value] of Object.entries(given)) {
        const option = declared.get(name);

        if (!option) {
            const known = [...declared.keys()].map((key) => `"${key}"`).join(", ");
            throw new UsageError(
                `The "${adapter.name}" compiler adapter has no option "${name}"` +
                (known ? ` (it has ${known}).` : " (it declares no options)."),
            );
        }

        if (typeof value !== option.type) {
            throw new UsageError(
                `Option "${name}" of the "${adapter.name}" compiler adapter must be a ${option.type}.`,
            );
        }

        values[name] = value;
    }

    for (const option of declared.values()) {
        if (option.type === "boolean" && !(option.name in values)) {
            values[option.name] = false;
        }
    }

    return values;
}

function checkRunOutput(output: unknown, adapter: CompilerAdapter): CompilerRunOutput {
    const value = output as Partial<CompilerRunOutput> | undefined;

    if (
        !value ||
        !Array.isArray(value.command) ||
        typeof value.stdout !== "string" ||
        typeof value.stderr !== "string" ||
        (value.exitCode !== null && typeof value.exitCode !== "number")
    ) {
        throw new Error(
            `The "${adapter.name}" compiler adapter's run() must resolve with ` +
            "{ command: string[], exitCode, signal, stdout: string, stderr: string }.",
        );
    }

    return { ...value, signal: value.signal ?? null } as CompilerRunOutput;
}

/** The adapter for `compiler`: built-in, loaded by name or path, or checked as given. */
export async function resolveCompiler(compiler: RunDiagnosticsOptions["compiler"]): Promise<CompilerAdapter> {
    if (compiler === undefined) {
        return tscAdapter;
    }

    if (typeof compiler === "string") {
        return loadAdapter(compiler);
    }

    return compiler === tscAdapter ? compiler : validateAdapter(compiler, "the compiler option");
}

/**
 * Runs one diagnostics run and writes its JSON (and HTML) report.
 *
 * Resolves when the compiler ran, also when it failed (check
 * `result.exitCode`). Rejects when the run cannot happen: bad options, an
 * adapter that cannot be loaded, a compiler that cannot be found. Never calls
 * `process.exit` and never reads `process.argv`.
 *
 * Steps: adapter `resolveCli` (Mode A) → `--fix` → `setup` → compile →
 * `parseDiagnostics(stdout + stderr)` → `validate` → trace analysis →
 * reports → `teardown` (always, once the run folder exists).
 */
/**
 * The `-p` value to run with. The compiler runs in the target root, so a
 * relative path is resolved from there and passed on as given. Callers that
 * run from a workspace root (task runners, scripts) often pass a path
 * relative to that root instead: when the target root has no such file but
 * the current directory does, that file's absolute path is used.
 */
function resolveProjectOption(
    project: string | undefined,
    targetRoot: string,
): string | undefined {
    if (project === undefined || isAbsolute(project)) {
        return project;
    }

    if (existsSync(resolve(targetRoot, project))) {
        return project;
    }

    const fromCurrentDirectory = resolve(process.cwd(), project);

    return existsSync(fromCurrentDirectory) ? fromCurrentDirectory : project;
}

export async function runDiagnostics(
    runOptions: RunDiagnosticsOptions,
): Promise<RunDiagnosticsResult> {
    if (!runOptions || typeof runOptions.targetRoot !== "string" || runOptions.targetRoot === "") {
        throw new UsageError("runDiagnostics needs a targetRoot.");
    }

    const quiet = runOptions.quiet ?? false;
    const log = (...parts: unknown[]): void => {
        if (!quiet) console.log(...parts);
    };
    const warn = (...parts: unknown[]): void => {
        if (!quiet) console.warn(...parts);
    };

    const targetRoot = resolve(runOptions.targetRoot);
    const project = resolveProjectOption(runOptions.project, targetRoot);

    if (project !== runOptions.project) {
        log(`Project: ${project} (not found in the target root, taken from the current directory)`);
    }

    const mode = runOptions.mode ?? "diagnostics";
    const trace = runOptions.trace ?? false;
    const analyzeTrace = runOptions.analyzeTrace ?? trace;
    const build = runOptions.build ?? false;
    const pretty = runOptions.pretty ?? false;
    const extraArgs = [...(runOptions.extraArgs ?? [])];
    const nodeOptions = [...(runOptions.nodeOptions ?? [])];
    const reportFormat = runOptions.reportFormat === undefined ? "html" : runOptions.reportFormat;

    if (mode !== "diagnostics" && mode !== "extendedDiagnostics") {
        throw new UsageError(
            `Invalid diagnostics mode "${String(mode)}". ` +
            'Expected "diagnostics" or "extendedDiagnostics".',
        );
    }

    if (runOptions.name !== undefined) {
        validateReportName(runOptions.name, "name");
    }

    if (runOptions.outputDir && runOptions.outputBase) {
        throw new UsageError(
            "--output-dir and -o/--output-base cannot be combined. " +
            "Use --output-dir for <dir>/<timestamp>/, or -o for <dir>/ts-diagnostics/<timestamp>/.",
        );
    }

    if (analyzeTrace && !trace) {
        throw new UsageError(
            "--analyze-trace requires --trace flag.",
        );
    }

    const adapter = await resolveCompiler(runOptions.compiler);
    const adapterOptions = normalizeAdapterOptions(adapter, runOptions.adapterOptions);

    if (build && !adapter.supportsBuild) {
        throw new UsageError(
            `The "${adapter.name}" compiler adapter does not support --build.`,
        );
    }

    if (trace && !adapter.supportsTrace) {
        throw new UsageError(
            `The "${adapter.name}" compiler adapter does not support --trace.`,
        );
    }

    // --fix needs the TypeScript JavaScript API; fail before writing anything.
    if (runOptions.fix) loadTypeScriptApi();

    const targetName = reportName({ name: runOptions.name, targetRoot });

    const baseOutputDirectory =
        runOptions.outputDir !== undefined
            ? resolve(runOptions.outputDir)
            : resolve(
                runOptions.outputBase !== undefined
                    ? resolve(runOptions.outputBase)
                    : targetRoot,
                `ts-diagnostics`,
            );

    const runOutputDirectory = await createRunDirectory(
        baseOutputDirectory,
        buildDateStamp(new Date()),
    );

    const tracePathForRun = trace
        ? runOutputDirectory
        : undefined;

    // One context per run, passed as the same instance to every adapter hook.
    const ctx: CompilerContext = {
        targetRoot,
        ...(project !== undefined
            ? { project: resolve(targetRoot, project) }
            : {}),
        mode,
        build,
        pretty,
        ...(tracePathForRun !== undefined ? { tracePath: tracePathForRun } : {}),
        outputDir: runOutputDirectory,
        extraArgs,
        adapterOptions,
        nodeOptions,
        ...(runOptions.typescriptPath !== undefined
            ? { typescriptPath: runOptions.typescriptPath }
            : {}),
        quiet,
        spawnNode: (script, args) =>
            spawnNodeScript(script, args, { cwd: targetRoot, nodeOptions, pretty, quiet }),
    };

    let reportWritten = false;

    try {
        const cliPath = adapter.resolveCli ? adapter.resolveCli(ctx) : undefined;

        let fixReport: DiagnosticsResult["fixReport"] | undefined;

        if (runOptions.fix) {
            log("\nAuditing and applying tsconfig fixes before diagnostics...\n");

            const auditReport = auditTsconfigSettings({
                workspaceRoot: targetRoot,
            });

            const appliedFixes = applyTsconfigFixes({
                workspaceRoot: targetRoot,
                report: auditReport,
                dryRun: false,
            });

            if (!quiet) printFixReport(appliedFixes);
            fixReport = appliedFixes;
        }

        log(`Compiler: ${adapter.name}`);

        if (cliPath !== undefined) {
            log(`Compiler CLI: ${cliPath}`);
        }

        log(
            `\nRunning --${mode} in ` +
            `${targetRoot}\n`,
        );

        log(
            `Run output directory: ${runOutputDirectory}`,
        );

        await adapter.setup?.(ctx);

        const startedAt = new Date();
        const startedTime = process.hrtime.bigint();

        let output: CompilerRunOutput;

        if (adapter.run) {
            output = checkRunOutput(await adapter.run(ctx), adapter);
        } else {
            // The arguments tsc would get; the user's -p is passed as given.
            const baseArgs = buildCompilerArguments(
                { mode, build, project, pretty, extraArgs },
                tracePathForRun,
            );
            const args = adapter.buildArgs ? adapter.buildArgs(ctx, baseArgs) : baseArgs;

            output = await ctx.spawnNode(cliPath as string, args);
        }

        const finishedAt = new Date();

        const durationMs =
            Number(
                process.hrtime.bigint() -
                startedTime,
            ) / 1_000_000;

        const compilerOutput = [
            output.stdout,
            output.stderr,
        ]
            .filter(Boolean)
            .join("\n");

        const warnings = [...(adapter.validate?.(ctx, output) ?? [])];

        for (const warning of warnings) {
            warn(`Warning: ${warning}`);
        }

        // A compiler that crashed leaves a trace that stops in the middle.
        // The analyzer would read it and report "found nothing".
        const traceIncomplete = Boolean(analyzeTrace && tracePathForRun) && compilerCrashed(output);

        if (traceIncomplete) {
            const warning = incompleteTraceWarning(
                `${compilerLabel({ compiler: adapter.name })} ${describeExit(output)}`,
            );
            warn(`Warning: ${warning}`);
            warnings.push(warning);
        }

        const analyzer = analyzeTrace && tracePathForRun && !traceIncomplete
            ? resolveTraceAnalyzer({
                tracePath: tracePathForRun,
                cwd: targetRoot,
                searchFrom: [targetRoot, process.cwd()],
                allowNpx: runOptions.allowNpx ?? false,
            })
            : undefined;

        if (analyzeTrace && tracePathForRun && !traceIncomplete && !analyzer) {
            const warning = missingTraceAnalyzerWarning();
            warn(`Warning: ${warning}`);
            warnings.push(warning);
        }

        const traceFiles: string[] | undefined =
            tracePathForRun && existsSync(tracePathForRun)
                ? await readdir(tracePathForRun)
                : undefined;

        const result: DiagnosticsResult = {
            schemaVersion: 2,
            compiler: adapter.name,
            mode,
            targetRoot,
            targetName,
            nameSource: runOptions.name !== undefined ? "option" : "folder",
            ...(project && project !== 'tsconfig.lib.json' ? { project } : {}),
            ...(runOptions.note !== undefined ? { note: runOptions.note } : {}),
            generatedAt:
                finishedAt.toISOString(),
            command: output.command,
            cwd: targetRoot,
            startedAt:
                startedAt.toISOString(),
            finishedAt:
                finishedAt.toISOString(),
            durationMs,
            exitCode: output.exitCode,
            signal: output.signal,
            metrics:
                parseDiagnostics(
                    compilerOutput,
                ),
            ...(warnings.length > 0 ? { warnings } : {}),
            stdout: output.stdout,
            stderr: output.stderr,
            ...(traceFiles && { traceFiles }),
        };

        let traceAnalysis: TraceAnalysisData | undefined;
        let traceAnalysisFile: string | undefined;

        if (analyzer && tracePathForRun) {
            log(
                `\nRunning analyze-trace${analyzer.source === "npx" ? " (npx)" : ""} for:\n${tracePathForRun}`,
            );

            const analysisOutputPath = resolve(
                runOutputDirectory,
                `${targetName}-trace-analysis.txt`,
            );

            try {
                const analysisResult = await runTraceAnalysis(
                    analyzer,
                    !quiet,
                );

                await writeFile(
                    analysisOutputPath,
                    `${analysisResult.output}\n`,
                    "utf8",
                );

                traceAnalysis = {
                    tracePath: tracePathForRun,
                    command: analysisResult.command,
                    exitCode: analysisResult.exitCode,
                    signal: analysisResult.signal,
                    status: traceAnalysisStatus(analysisResult),
                    output: analysisResult.output,
                    outputFile: analysisOutputPath,
                };
                traceAnalysisFile = analysisOutputPath;

                log(
                    `Trace analysis written to:\n${analysisOutputPath}`,
                );

                if (traceAnalysis.status === "nothing-found") {
                    log("analyze-trace found no hot spots.");
                } else if (traceAnalysis.status === "failed") {
                    warn(
                        analysisResult.signal
                            ? `analyze-trace was stopped by ${analysisResult.signal}.`
                            : `analyze-trace exited with code ${String(analysisResult.exitCode)}.`,
                    );
                }
            } catch (error) {
                traceAnalysis = {
                    tracePath: tracePathForRun,
                    command: [...analyzer.command],
                    exitCode: null,
                    signal: null,
                    status: "failed",
                    output: "",
                    error: (error as Error).message,
                };

                warn(
                    `Warning: Failed to run analyze-trace: ${(error as Error).message}`,
                );
            }
        }

        const resultWithAnalysis: DiagnosticsResult = {
            ...result,
            ...(traceAnalysis ? { traceAnalysis } : {}),
            ...(fixReport ? { fixReport } : {}),
        };

        const outputPath = resolve(
            runOutputDirectory,
            `${targetName}-ts-diagnostics.json`,
        );

        reportWritten = true;

        await writeFile(
            outputPath,
            `${JSON.stringify(
                resultWithAnalysis,
                null,
                2,
            )}\n`,
            "utf8",
        );

        log(
            `\nJSON diagnostics written to:\n${outputPath}`,
        );

        let reportOutputPath: string | undefined;

        if (reportFormat !== null) {
            reportOutputPath = resolve(
                runOutputDirectory,
                `${targetName}-ts-diagnostics.html`,
            );

            await renderReport({
                templatePath: resolve(
                    __dirname,
                    "theme",
                    "layouts",
                    "detail-layout.html",
                ),
                outputPath: reportOutputPath,
                reportData: resultWithAnalysis,
            });

            log(
                `HTML report written to:\n${reportOutputPath}`,
            );
        }

        if (result.exitCode !== 0 && !quiet) {
            console.error(
                `\n${compilerLabel(result)} ${describeCompilerFailure(result)}.`,
            );
        }

        return {
            result: resultWithAnalysis,
            files: {
                outputDir: runOutputDirectory,
                json: outputPath,
                ...(reportOutputPath !== undefined ? { html: reportOutputPath } : {}),
                ...(traceAnalysisFile !== undefined ? { traceAnalysis: traceAnalysisFile } : {}),
            },
        };
    } finally {
        if (adapter.teardown) {
            try {
                await adapter.teardown(ctx);
            } catch (error) {
                // Printed even when quiet: there is no other place to report
                // it, and it must not hide the run's own result or error.
                console.warn(
                    `Warning: the "${adapter.name}" compiler adapter's teardown failed: ` +
                    `${(error as Error)?.message ?? String(error)}`,
                );
            }
        }

        // The run did not get as far as a report: do not leave an empty run
        // folder behind. A folder with files in it (a partial trace) stays.
        if (!reportWritten) {
            await rmdir(runOutputDirectory).catch(() => undefined);
        }
    }
}
