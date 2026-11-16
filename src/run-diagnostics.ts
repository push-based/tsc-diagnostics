import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import process from "node:process";
import { buildCompilerArguments, findTypeScriptCli } from "./adapters/tsc";
import { DiagnosticsResult } from "./diagnostic.types";
import { parseDiagnostics } from "./parse-diagnostics";
import { renderReport } from "./render-report";
import { runTraceAnalysis } from "./trace-analysis";
import { auditTsconfigSettings, applyTsconfigFixes, printFixReport } from "./tsconfig-checks";
import type { CliOptions } from "./ts-diagnostics";
import { findCompileErrors } from "./utils/metric-utils";

interface TraceAnalysisData {
    tracePath: string;
    command: string[];
    exitCode: number | null;
    signal: NodeJS.Signals | null;
    output: string;
    outputFile?: string;
    error?: string;
}

function buildDateStamp(date: Date): string {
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
async function createRunDirectory(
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
export function reportName(options: CliOptions): string {
    return options.name ?? basename(options.targetRoot);
}

async function spawnCompiler(
    options: CliOptions,
    typescriptCliPath: string,
    tracePath?: string,
): Promise<DiagnosticsResult> {
    const compilerArgs =
        buildCompilerArguments(options, tracePath);

    // Built once, so the recorded command is exactly what is spawned.
    const command = [
        process.execPath,
        ...options.nodeOptions,
        typescriptCliPath,
        ...compilerArgs,
    ];

    const startedAt = new Date();
    const startedTime = process.hrtime.bigint();

    return new Promise<DiagnosticsResult>(
        (resolveRun, reject) => {
            const child = spawn(
                command[0],
                command.slice(1),
                {
                    cwd: options.targetRoot,
                    env: {
                        ...process.env,
                        FORCE_COLOR: options.pretty
                            ? process.env.FORCE_COLOR
                            : "0",
                        NO_COLOR: options.pretty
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
                    process.stdout.write(chunk);
                },
            );

            child.stderr.on(
                "data",
                (chunk: string) => {
                    stderr += chunk;
                    process.stderr.write(chunk);
                },
            );

            child.once("error", reject);

            child.once(
                "close",
                (
                    exitCode: number | null,
                    signal: NodeJS.Signals | null,
                ) => {
                    const finishedAt = new Date();

                    const durationMs =
                        Number(
                            process.hrtime.bigint() -
                            startedTime,
                        ) / 1_000_000;

                    const compilerOutput = [
                        stdout,
                        stderr,
                    ]
                        .filter(Boolean)
                        .join("\n");

                    // Build result asynchronously to capture trace files
                    (async () => {
                        const traceFiles: string[] | undefined =
                            tracePath && existsSync(tracePath)
                                ? await readdir(tracePath)
                                : undefined;

                        resolveRun({
                            schemaVersion: 1,
                            mode: options.mode,
                            targetRoot: options.targetRoot,
                            targetName: reportName(options),
                            ...(options.project && options.project !== 'tsconfig.lib.json' ? { project: options.project } : {}),
                            ...(options.note !== undefined ? { note: options.note } : {}),
                            generatedAt:
                                finishedAt.toISOString(),
                            command,
                            cwd: options.targetRoot,
                            startedAt:
                                startedAt.toISOString(),
                            finishedAt:
                                finishedAt.toISOString(),
                            durationMs,
                            exitCode,
                            signal,
                            metrics:
                                parseDiagnostics(
                                    compilerOutput,
                                ),
                            stdout,
                            stderr,
                            ...(traceFiles && { traceFiles }),
                        });
                    })();
                },
            );
        },
    );
}

/**
 * Describes how a failed tsc run ended, e.g.
 * "exited with code 2 (3 compile errors)".
 */
export function describeCompilerFailure(result: DiagnosticsResult): string {
    const outcome =
        result.exitCode === null
            ? `was terminated by ${result.signal ?? "a signal"}`
            : `exited with code ${result.exitCode}`;
    const errorCount = findCompileErrors(result).length;

    return errorCount > 0
        ? `${outcome} (${errorCount} compile error${errorCount === 1 ? "" : "s"})`
        : outcome;
}

/**
 * Runs diagnostics on one project and writes its JSON and HTML reports.
 * Resolves with the result even when tsc fails (check `exitCode`); rejects
 * only when the run itself cannot happen.
 */
export async function runDiagnostics(options: CliOptions): Promise<DiagnosticsResult> {
    const targetName = reportName(options);

    const typescriptCliPath =
        findTypeScriptCli(options);

    const baseOutputDirectory =
        options.outputDir ??
        resolve(
            options.outputBase ?? options.targetRoot,
            `ts-diagnostics`,
        );

    const runOptions: CliOptions = {
        ...options,
        trace: options.trace,
    };

    if (options.analyzeTrace && !options.trace) {
        throw new Error(
            "--analyze-trace requires --trace flag.",
        );
    }

    const runOutputDirectory = await createRunDirectory(
        baseOutputDirectory,
        buildDateStamp(new Date()),
    );

    const tracePathForRun = options.trace
        ? runOutputDirectory
        : undefined;

    let fixReport: DiagnosticsResult["fixReport"] | undefined;

    if (options.fix) {
        console.log("\nAuditing and applying tsconfig fixes before diagnostics...\n");

        const auditReport = auditTsconfigSettings({
            workspaceRoot: options.targetRoot,
        });

        const appliedFixes = applyTsconfigFixes({
            workspaceRoot: options.targetRoot,
            report: auditReport,
            dryRun: false,
        });

        printFixReport(appliedFixes);
        fixReport = appliedFixes;
    }

    console.log(
        `TypeScript CLI: ${typescriptCliPath}`,
    );

    console.log(
        `\nRunning --${options.mode} in ` +
        `${options.targetRoot}\n`,
    );

    console.log(
        `Run output directory: ${runOutputDirectory}`,
    );

    const result = await spawnCompiler(
        runOptions,
        typescriptCliPath,
        tracePathForRun,
    );

    let traceAnalysis: TraceAnalysisData | undefined;

    if (options.analyzeTrace && tracePathForRun) {
        console.log(
            `\nRunning analyze-trace for:\n${tracePathForRun}`,
        );

        const analysisOutputPath = resolve(
            runOutputDirectory,
            `${targetName}-trace-analysis.txt`,
        );

        try {
            const analysisResult = await runTraceAnalysis(
                tracePathForRun,
                options.targetRoot,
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
                output: analysisResult.output,
                outputFile: analysisOutputPath,
            };

            console.log(
                `Trace analysis written to:\n${analysisOutputPath}`,
            );

            if (analysisResult.exitCode !== 0) {
                console.warn(
                    `analyze-trace exited with code ${String(analysisResult.exitCode)}.`,
                );
            }
        } catch (error) {
            traceAnalysis = {
                tracePath: tracePathForRun,
                command: [
                    "npx",
                    "--yes",
                    "@typescript/analyze-trace",
                    tracePathForRun,
                ],
                exitCode: null,
                signal: null,
                output: "",
                error: (error as Error).message,
            };

            console.warn(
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

    await writeFile(
        outputPath,
        `${JSON.stringify(
            resultWithAnalysis,
            null,
            2,
        )}\n`,
        "utf8",
    );

    console.log(
        `\nJSON diagnostics written to:\n${outputPath}`,
    );

    if (options.reportFormat !== null) {
        const reportOutputPath = resolve(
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

        console.log(
            `HTML report written to:\n${reportOutputPath}`,
        );
    }

    if (result.exitCode !== 0) {
        console.error(
            `\nTypeScript ${describeCompilerFailure(result)}.`,
        );
    }

    return resultWithAnalysis;
}
