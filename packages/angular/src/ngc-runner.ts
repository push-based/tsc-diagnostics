// Child process entry of the Angular adapter:
//
//   node [nodeOptions] ngc-runner.js '<RunnerArguments as JSON>'
//
// Compiles one Angular project through @angular/compiler-cli's public API
// (readConfiguration, performCompilation, formatDiagnostics,
// exitCodeFromResult) and prints statistics the way `tsc --diagnostics` /
// `--extendedDiagnostics` does. Stock `ngc` accepts those flags but prints
// nothing, so this runner records TypeScript's performance counters itself.
import { createRequire } from "node:module";
import { extname, join } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

import type { RunnerArguments } from "./runner-arguments.js";

// Only what this runner uses, so it compiles against any TypeScript and
// compiler-cli version. `performance` and `tracing` are TypeScript internals.
interface SourceFileLike {
    fileName: string;
    isDeclarationFile: boolean;
    getLineStarts(): readonly number[];
}

interface TsProgramLike {
    getSourceFiles(): readonly SourceFileLike[];
    isSourceFileDefaultLibrary(file: SourceFileLike): boolean;
    getTypeChecker(): Record<string, unknown>;
    [key: string]: unknown;
}

interface DiagnosticLike {
    category: number;
}

interface TypeScriptLike {
    version: string;
    DiagnosticCategory: { Message: number };
    sys: { getMemoryUsage?(): number; newLine: string; getCurrentDirectory(): string };
    formatDiagnostics(diagnostics: readonly DiagnosticLike[], host: FormatHost): string;
    performance?: {
        enable(): void;
        isEnabled?(): boolean;
        getDuration(name: string): number;
        forEachMeasure(callback: (name: string, duration: number) => void): void;
    };
    startTracing?(mode: "project" | "build", traceDir: string, configFilePath?: string): void;
    tracing?: { stopTracing?(): void } | undefined;
}

interface FormatHost {
    getCurrentDirectory(): string;
    getCanonicalFileName(fileName: string): string;
    getNewLine(): string;
}

interface NgProgramLike {
    getTsProgram(): TsProgramLike;
    compiler?: { perfRecorder?: { finalize?(): { phases?: Record<string, number> } } };
}

interface CompilerCliLike {
    readConfiguration(project: string): {
        options: Record<string, unknown>;
        rootNames: string[];
        emitFlags: number;
        errors: DiagnosticLike[];
    };
    performCompilation(input: {
        rootNames: string[];
        options: Record<string, unknown>;
        emitFlags: number;
    }): { diagnostics: readonly DiagnosticLike[]; program?: NgProgramLike };
    formatDiagnostics(diagnostics: readonly DiagnosticLike[], host?: FormatHost): string;
    exitCodeFromResult(diagnostics: readonly DiagnosticLike[] | undefined): number;
}

interface Statistic {
    name: string;
    value: number;
    type: "count" | "time" | "memory";
}

/** Prints `message` on stderr and ends the process with exit code 1. */
function fail(message: string): never {
    process.stderr.write(`ngc-runner: ${message}\n`);
    process.exit(1);
}

function readArguments(): RunnerArguments {
    const raw = process.argv[2];

    if (!raw) {
        fail("expected one JSON argument; this script is started by the tsc-diagnostics Angular adapter.");
    }

    try {
        return JSON.parse(raw) as RunnerArguments;
    } catch (error) {
        fail(`could not parse the arguments: ${(error as Error).message}`);
    }
}

async function loadCompiler(targetRoot: string): Promise<{
    ng: CompilerCliLike;
    ts: TypeScriptLike;
    compilerCliVersion: string;
}> {
    const requireFromTarget = createRequire(join(targetRoot, "noop.js"));
    let packageJsonPath: string;

    try {
        packageJsonPath = requireFromTarget.resolve("@angular/compiler-cli/package.json");
    } catch {
        fail(`could not find @angular/compiler-cli from ${targetRoot}. Install it in the project.`);
    }

    const requireFromCompilerCli = createRequire(packageJsonPath);
    const compilerCliVersion = (requireFromCompilerCli(packageJsonPath) as { version: string }).version;

    // compiler-cli is ES-module-only, so it is loaded with import().
    const ng = (await import(
        pathToFileURL(requireFromCompilerCli.resolve("@angular/compiler-cli")).href
    )) as CompilerCliLike;

    // `typescript` must be the copy compiler-cli itself loads. TypeScript keeps
    // its performance counters and tracing state in module-level variables;
    // with any other copy (the project's, if it differs, or this package's),
    // the counters read here would stay empty while compiler-cli's copy does
    // the work.
    const ts = requireFromCompilerCli("typescript") as TypeScriptLike;

    return { ng, ts, compilerCliVersion };
}

const TYPESCRIPT_EXTENSIONS = [".ts", ".tsx", ".mts", ".cts"];
const JAVASCRIPT_EXTENSIONS = [".js", ".jsx", ".mjs", ".cjs"];

/** TypeScript's `getCountKey`: which "Lines of …" bucket a file counts in. */
function lineCountKey(program: TsProgramLike, file: SourceFileLike): string {
    if (program.isSourceFileDefaultLibrary(file)) return "Library";
    if (file.isDeclarationFile) return "Definitions";

    const extension = extname(file.fileName).toLowerCase();

    if (TYPESCRIPT_EXTENSIONS.includes(extension)) return "TypeScript";
    if (JAVASCRIPT_EXTENSIONS.includes(extension)) return "JavaScript";
    if (extension === ".json") return "JSON";
    return "Other";
}

function countLines(program: TsProgramLike): Map<string, number> {
    const counts = new Map<string, number>([
        ["Library", 0],
        ["Definitions", 0],
        ["TypeScript", 0],
        ["JavaScript", 0],
        ["JSON", 0],
        ["Other", 0],
    ]);

    for (const file of program.getSourceFiles()) {
        const key = lineCountKey(program, file);
        counts.set(key, (counts.get(key) ?? 0) + file.getLineStarts().length);
    }

    return counts;
}

/**
 * Calls `name` on the program, or on its type checker when the program does
 * not have it (older TypeScript versions). Undefined when neither has it.
 */
function programCount<T>(program: TsProgramLike, name: string): T | undefined {
    const onProgram = program[name];
    if (typeof onProgram === "function") return onProgram.call(program) as T;

    const checker = program.getTypeChecker();
    const onChecker = checker[name];
    if (typeof onChecker === "function") return onChecker.call(checker) as T;

    return undefined;
}

function statisticValue(statistic: Statistic): string {
    switch (statistic.type) {
        case "count":
            return String(statistic.value);
        case "time":
            return `${(statistic.value / 1000).toFixed(2)}s`;
        case "memory":
            return `${Math.round(statistic.value / 1000)}K`;
    }
}

/** TypeScript's `reportAllStatistics`: labels padded to one column, values right-aligned. */
function formatStatistics(statistics: Statistic[]): string {
    const nameSize = Math.max(0, ...statistics.map((statistic) => statistic.name.length));
    const valueSize = Math.max(0, ...statistics.map((statistic) => statisticValue(statistic).length));

    return statistics
        .map(
            (statistic) =>
                `${statistic.name}:`.padEnd(nameSize + 2) + statisticValue(statistic).padStart(valueSize),
        )
        .join("\n");
}

/**
 * The statistics `tsc` prints, built the way TypeScript 5.9 and 6.0's
 * `reportStatistics` builds them (same labels, order and arithmetic), plus
 * Angular's own phase timings in extended mode.
 */
function collectStatistics(
    ts: TypeScriptLike,
    program: TsProgramLike,
    extended: boolean,
    noEmit: boolean,
    angularPhases: Record<string, number> | undefined,
    warnings: string[],
): Statistic[] {
    const statistics: Statistic[] = [];
    const count = (name: string, value: number | undefined): void => {
        if (value !== undefined) statistics.push({ name, value, type: "count" });
    };
    const time = (name: string, value: number): void => {
        statistics.push({ name, value, type: "time" });
    };

    const memoryUsed = ts.sys.getMemoryUsage ? ts.sys.getMemoryUsage() : process.memoryUsage().heapUsed;

    count("Files", program.getSourceFiles().length);

    const lineCounts = countLines(program);

    if (extended) {
        for (const [key, value] of lineCounts) count(`Lines of ${key}`, value);
    } else {
        count("Lines", [...lineCounts.values()].reduce((sum, value) => sum + value, 0));
    }

    for (const [label, method] of [
        ["Identifiers", "getIdentifierCount"],
        ["Symbols", "getSymbolCount"],
        ["Types", "getTypeCount"],
        ["Instantiations", "getInstantiationCount"],
    ] as const) {
        const value = programCount<number>(program, method);
        if (value === undefined) warnings.push(`this TypeScript version has no ${method}(); "${label}" is missing.`);
        count(label, value);
    }

    statistics.push({ name: "Memory used", value: memoryUsed, type: "memory" });

    const performance = ts.performance;
    const enabled = performance !== undefined && (performance.isEnabled?.() ?? true);
    const duration = (name: string): number => (enabled ? performance.getDuration(name) : 0);
    const programTime = duration("Program");
    const bindTime = duration("Bind");
    const checkTime = duration("Check");
    const emitTime = duration("Emit");

    if (extended) {
        const caches = programCount<Record<string, number>>(program, "getRelationCacheSizes");

        if (caches) {
            count("Assignability cache size", caches.assignable);
            count("Identity cache size", caches.identity);
            count("Subtype cache size", caches.subtype);
            count("Strict subtype cache size", caches.strictSubtype);
        }

        if (enabled) {
            const measures: [string, number][] = [];
            performance.forEachMeasure((name, measured) => {
                if (!name.startsWith("SolutionBuilder::")) measures.push([name, measured]);
            });

            // `tsc --noEmit` still prints "printTime" and "Emit" (as 0.00s).
            // With --no-emit, compiler-cli does not reach TypeScript's
            // printer, so add them as zero where tsc prints them: before
            // "Dump types" (written when tracing stops), else last.
            if (noEmit) {
                const missing = ["printTime", "Emit"].filter(
                    (name) => !measures.some(([measured]) => measured === name),
                );
                const dumpTypes = measures.findIndex(([name]) => name === "Dump types");
                measures.splice(
                    dumpTypes === -1 ? measures.length : dumpTypes,
                    0,
                    ...missing.map((name): [string, number] => [name, 0]),
                );
            }

            for (const [name, measured] of measures) time(`${name} time`, measured);
        }

    } else if (enabled) {
        time("I/O read", duration("I/O Read"));
        time("I/O write", duration("I/O Write"));
        time("Parse time", programTime);
        time("Bind time", bindTime);
        time("Check time", checkTime);
        time("Emit time", emitTime);
    }

    if (enabled) {
        time("Total time", programTime + bindTime + checkTime + emitTime);
    }

    // After tsc's block, so its lines stay exactly as tsc prints them.
    // compiler-cli records phases in microseconds.
    for (const [phase, microseconds] of Object.entries(angularPhases ?? {})) {
        if (microseconds > 0) time(`Angular ${phase} time`, microseconds / 1000);
    }

    return statistics;
}

/** Angular's own perf recorder, when this compiler-cli version exposes it. */
function readAngularPhases(program: NgProgramLike | undefined): Record<string, number> | undefined {
    try {
        const phases = program?.compiler?.perfRecorder?.finalize?.()?.phases;
        return phases && typeof phases === "object" ? phases : undefined;
    } catch {
        return undefined;
    }
}

async function main(): Promise<void> {
    const args = readArguments();

    if (args.extraArgs.length > 0) {
        fail(
            `arguments after -- are not supported by the Angular adapter (got: ${args.extraArgs.join(" ")}). ` +
            "Set compiler options in the tsconfig instead.",
        );
    }

    const { ng, ts, compilerCliVersion } = await loadCompiler(args.targetRoot);

    // Read by the adapter's validate(). Its value has no number, so it is
    // never parsed as a statistic.
    process.stderr.write(`ngc-runner: typescript ${ts.version}, compiler-cli ${compilerCliVersion}\n`);

    const formatHost: FormatHost = {
        getCurrentDirectory: () => ts.sys.getCurrentDirectory(),
        getCanonicalFileName: (fileName) => fileName,
        getNewLine: () => ts.sys.newLine,
    };
    // compiler-cli's formatDiagnostics always prints colours and code frames
    // (as `tsc --pretty`). Without --pretty, print tsc's plain format, with
    // Angular's error codes shown as NG#### the way compiler-cli shows them.
    const format = (diagnostics: readonly DiagnosticLike[]): string =>
        args.pretty
            ? ng.formatDiagnostics(diagnostics, formatHost)
            : ts.formatDiagnostics(diagnostics, formatHost).replace(/\bTS-99(\d+)/g, "NG$1");

    const config = ng.readConfiguration(args.project);

    if (config.errors.length > 0) {
        process.stdout.write(format(config.errors));
        process.exit(1);
    }

    const options: Record<string, unknown> = {
        ...config.options,
        // compiler-cli adds a "Time for diagnostics" message when this is on.
        diagnostics: false,
    };

    // The name is shared: TypeScript's `extendedDiagnostics` is a boolean
    // (statistics, which this runner prints itself), Angular's is an object
    // in angularCompilerOptions that configures the extended template checks
    // (`{ checks, defaultCategory }`). readConfiguration puts both into one
    // options bag, so only the boolean is switched off.
    if (typeof options.extendedDiagnostics === "boolean") {
        options.extendedDiagnostics = false;
    }

    if (args.noEmit) {
        options.noEmit = true;
    } else if (args.emitDir) {
        // Emit for real, so the timings include Angular's code generation,
        // but never into the project's output folders or incremental cache.
        options.outDir = args.emitDir;
        if (options.declarationDir !== undefined) options.declarationDir = join(args.emitDir, "declarations");
        if (options.incremental || options.composite) options.tsBuildInfoFile = join(args.emitDir, "tsconfig.tsbuildinfo");
    }

    const warnings: string[] = [];

    // Like tsc: statistics and tracing start after the tsconfig was read.
    if (ts.performance) {
        ts.performance.enable();
    } else {
        warnings.push(`TypeScript ${ts.version} has no performance API; timings are missing.`);
    }

    let tracing = false;

    if (args.tracePath) {
        if (typeof ts.startTracing === "function") {
            ts.startTracing("project", args.tracePath, config.options.configFilePath as string | undefined);
            // `ts.tracing` only exists once startTracing has run.
            tracing = typeof ts.tracing?.stopTracing === "function";
            if (!tracing) warnings.push(`TypeScript ${ts.version} started tracing but has no stopTracing(); the trace may be incomplete.`);
        } else {
            warnings.push(`TypeScript ${ts.version} has no startTracing(); no trace was written.`);
        }
    }

    const result = ng.performCompilation({
        rootNames: config.rootNames,
        options,
        emitFlags: config.emitFlags,
    });

    // Errors and warnings, as ngc prints them (it leaves out messages).
    const problems = result.diagnostics.filter(
        (diagnostic) => diagnostic.category !== ts.DiagnosticCategory.Message,
    );

    if (problems.length > 0) {
        process.stdout.write(format(problems));
    }

    // tsc stops tracing (and writes types.json) before it reports statistics.
    if (tracing) ts.tracing?.stopTracing?.();

    const tsProgram = result.program?.getTsProgram();

    if (tsProgram) {
        const statistics = collectStatistics(
            ts,
            tsProgram,
            args.mode === "extendedDiagnostics",
            args.noEmit,
            args.mode === "extendedDiagnostics" ? readAngularPhases(result.program) : undefined,
            warnings,
        );
        process.stdout.write(`${formatStatistics(statistics)}\n`);
    } else {
        warnings.push("compiler-cli returned no program; no statistics.");
    }

    for (const warning of warnings) {
        process.stderr.write(`ngc-runner warning: ${warning}\n`);
    }

    process.exitCode = ng.exitCodeFromResult(result.diagnostics);
}

main().catch((error: unknown) => {
    fail(error instanceof Error ? (error.stack ?? error.message) : String(error));
});
