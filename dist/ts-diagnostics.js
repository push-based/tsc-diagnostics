#!/usr/bin/env node
"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.renderReport = exports.parseDiagnostics = void 0;
exports.findCompilerArgument = findCompilerArgument;
exports.runDiagnosticsCli = runDiagnosticsCli;
exports.runDiagnosticsMultiCli = runDiagnosticsMultiCli;
const node_path_1 = require("node:path");
const node_process_1 = __importDefault(require("node:process"));
const load_1 = require("./adapters/load");
const tsc_1 = require("./adapters/tsc");
const glob_1 = require("./glob");
const run_diagnostics_1 = require("./run-diagnostics");
const usage_error_1 = require("./usage-error");
var parse_diagnostics_1 = require("./parse-diagnostics");
Object.defineProperty(exports, "parseDiagnostics", { enumerable: true, get: function () { return parse_diagnostics_1.parseDiagnostics; } });
var render_report_1 = require("./render-report");
Object.defineProperty(exports, "renderReport", { enumerable: true, get: function () { return render_report_1.renderReport; } });
const TSD_OUTPUT = node_process_1.default.env.TSD_OUTPUT;
function printUsage() {
    console.log(`
Usage:
  tsc-diagnostics diagnostics <target-root...> [options]
    [-- <extra compiler args>]

Modes:
  diagnostics
  extendedDiagnostics

Options:
  -m, --mode <mode>          Diagnostics mode to run
  -p, --project <path>       Path to tsconfig.json: absolute, or relative to the target root
                             (or to the current directory, when the target root has no such file)
  -n, --name <name>          Report name (default: the target root's folder name).
                             Only with a single target root
  --note <text>              Free-text label stored in the report (shown by compare)
  -f, --reportFormat <format> Format of the report to generate (default: html)
  --typescript <path>        Path to the TypeScript package or tsc entrypoint
  --compiler <name|module>   Compiler adapter (default: tsc). Tries the package
                             @push-based/tsc-diagnostics-<name>, then <name> as a
                             package, then as a path, all from the current directory.
                             The adapter can add its own options
  --trace                    Generate a TypeScript trace (automatically runs analyze-trace)
  --analyze-trace            Explicitly enable analyze-trace (enabled by default with --trace)
  --no-analyze-trace         Write the trace without running analyze-trace
  --allow-npx                When @typescript/analyze-trace is not installed, download and
                             run it with npx. Without this flag the analysis is skipped
                             with a warning; install the package to run it locally:
                             npm install --save-dev @typescript/analyze-trace
  -o, --output-base <path>   Parent directory for generated output (overrides TSD_OUTPUT env var)
  --output-dir <path>        Write the run folder directly into <path>, without a
                             ts-diagnostics/ folder (overrides TSD_OUTPUT; not with -o)
  --node-options <flags>     Node.js flags for the compiler process, split on whitespace,
                             e.g. "--max-old-space-size=8192"
  --build                    Run TypeScript in build mode
  --pretty                   Preserve pretty compiler output
  --fix                      Apply tsconfig performance fixes before diagnostics
  -h, --help                 Show this help

Environment Variables:
  TSD_OUTPUT  Parent directory for all reports (default: ./ts-diagnostics per project)

Output (output-base defaults to the target root; <name> defaults to the target folder name):
  <output-base>/ts-diagnostics/<timestamp>/<name>-ts-diagnostics.json
  <output-base>/ts-diagnostics/<timestamp>/<name>-ts-diagnostics.html
  With --output-dir: <output-dir>/<timestamp>/<name>-ts-diagnostics.json|html
  A run that starts in the same second as an earlier one gets <timestamp>_2, _3, ...

Examples:
  tsc-diagnostics diagnostics ./projects/test-lib-1 \\
    --mode diagnostics \\
    --trace \\
    --analyze-trace

  tsc-diagnostics diagnostics ./projects/test-lib-1 \\
    --mode extendedDiagnostics \\
    --trace \\
    --build \\
    --project tsconfig.json

  tsc-diagnostics diagnostics ./projects/test-lib-1 \\
    --mode extendedDiagnostics \\
    --typescript ../../node_modules/typescript \\
    --project tsconfig.json \\
    -- --incremental false

  # Multiple projects (glob patterns supported)
  tsc-diagnostics diagnostics projects/lib-1 projects/lib-2 --mode extendedDiagnostics

  tsc-diagnostics diagnostics "projects/test-*" --mode extendedDiagnostics

  tsc-diagnostics diagnostics "packages/*" -p tsconfig.prod.json --trace

  tsc-diagnostics diagnostics ./libs/ui \\
    -p /repo/libs/ui/tsconfig.lib.json \\
    --name ui-lib \\
    --note "skipLibCheck on" \\
    --output-dir /repo/dist/tsc-diagnostics/libs/ui \\
    --node-options "--max-old-space-size=8192"
`.trim());
}
function requireValue(args, index, option) {
    const value = args[index];
    if (!value) {
        throw new usage_error_1.UsageError(`Missing value for ${option}`);
    }
    return value;
}
function parseMode(value) {
    if (value === "diagnostics" ||
        value === "extendedDiagnostics") {
        return value;
    }
    throw new usage_error_1.UsageError(`Invalid diagnostics mode "${value}". ` +
        'Expected "diagnostics" or "extendedDiagnostics".');
}
function parseReportFormat(value) {
    if (value === "html") {
        return value;
    }
    throw new usage_error_1.UsageError(`Invalid report format "${value}". ` +
        'Expected "html".');
}
function parseName(value, option) {
    if (value === undefined) {
        throw new usage_error_1.UsageError(`Missing value for ${option}`);
    }
    return (0, run_diagnostics_1.validateReportName)(value, option);
}
function parseNodeOptions(value) {
    return value.split(/\s+/).filter(Boolean);
}
/** Core flags that take a value; the pre-scan for `--compiler` skips their values. */
const VALUE_OPTIONS = new Set([
    "-m", "--mode",
    "-p", "--project",
    "-n", "--name",
    "--note",
    "-f", "--reportFormat",
    "--typescript",
    "-o", "--output-base",
    "--output-dir",
    "--node-options",
    "--compiler",
]);
/**
 * First pass over the options (everything before `--`): returns the value of
 * `--compiler`, so the adapter can be loaded before its own flags are parsed.
 */
function findCompilerArgument(optionArgs) {
    const separatorIndex = optionArgs.indexOf("--");
    const ownArgs = separatorIndex >= 0 ? optionArgs.slice(0, separatorIndex) : optionArgs;
    let compiler = tsc_1.tscAdapter.name;
    for (let index = 0; index < ownArgs.length; index += 1) {
        const argument = ownArgs[index];
        if (argument === "--compiler") {
            compiler = requireValue(ownArgs, index + 1, argument);
        }
        if (VALUE_OPTIONS.has(argument)) {
            index += 1;
        }
    }
    return compiler;
}
function describeUnknownOption(argument, adapter) {
    const declared = (adapter.options ?? []).map((option) => `--${option.name}`);
    if (!argument.startsWith("--")) {
        return `Unknown option: ${argument}`;
    }
    return (`Unknown option: ${argument} ` +
        (declared.length > 0
            ? `(the "${adapter.name}" compiler adapter adds ${declared.join(", ")})`
            : `(the "${adapter.name}" compiler adapter adds no options)`));
}
function parseArgs(argv, adapter = tsc_1.tscAdapter) {
    if (argv.length === 0 ||
        argv.includes("-h") ||
        argv.includes("--help")) {
        printUsage();
        node_process_1.default.exit(argv.length === 0 ? 1 : 0);
    }
    const separatorIndex = argv.indexOf("--");
    const ownArgs = separatorIndex >= 0
        ? argv.slice(0, separatorIndex)
        : argv;
    const extraArgs = separatorIndex >= 0
        ? argv.slice(separatorIndex + 1)
        : [];
    const targetRoot = ownArgs[0];
    if (!targetRoot || targetRoot.startsWith("-")) {
        throw new usage_error_1.UsageError("The first argument must be the TypeScript project root.");
    }
    let mode;
    let reportFormat;
    let analyzeTrace;
    const options = {
        targetRoot: (0, node_path_1.resolve)(targetRoot),
        trace: false,
        analyzeTrace: false,
        allowNpx: false,
        build: false,
        pretty: false,
        fix: false,
        nodeOptions: [],
        extraArgs,
        compiler: adapter.name,
        adapterOptions: {},
    };
    const adapterOptionSpecs = new Map((adapter.options ?? []).map((option) => [`--${option.name}`, option]));
    for (let index = 1; index < ownArgs.length; index += 1) {
        const argument = ownArgs[index];
        switch (argument) {
            case "-m":
            case "--mode":
                mode = parseMode(requireValue(ownArgs, ++index, argument));
                break;
            case "-p":
            case "--project":
                options.project = requireValue(ownArgs, ++index, argument);
                break;
            case "-n":
            case "--name":
                options.name = parseName(ownArgs[++index], argument);
                break;
            case "--note":
                options.note = requireValue(ownArgs, ++index, argument);
                break;
            case "-f":
            case "--reportFormat":
                reportFormat = parseReportFormat(requireValue(ownArgs, ++index, argument));
                break;
            case "--typescript":
                options.typescriptPath = requireValue(ownArgs, ++index, argument);
                break;
            case "--trace":
                options.trace = true;
                break;
            case "--analyze-trace":
                analyzeTrace = true;
                break;
            case "--no-analyze-trace":
                analyzeTrace = false;
                break;
            case "--allow-npx":
                options.allowNpx = true;
                break;
            case "-o":
            case "--output-base":
                options.outputBase = (0, node_path_1.resolve)(requireValue(ownArgs, ++index, argument));
                break;
            case "--output-dir":
                options.outputDir = (0, node_path_1.resolve)(requireValue(ownArgs, ++index, argument));
                break;
            case "--node-options":
                options.nodeOptions.push(...parseNodeOptions(requireValue(ownArgs, ++index, argument)));
                break;
            case "--build":
                options.build = true;
                break;
            case "--pretty":
                options.pretty = true;
                break;
            case "--fix":
                options.fix = true;
                break;
            case "--compiler":
                // Read by findCompilerArgument; the adapter is already loaded.
                requireValue(ownArgs, ++index, argument);
                break;
            default: {
                const adapterOption = adapterOptionSpecs.get(argument);
                if (!adapterOption) {
                    throw new usage_error_1.UsageError(describeUnknownOption(argument, adapter));
                }
                options.adapterOptions[adapterOption.name] =
                    adapterOption.type === "boolean"
                        ? true
                        : requireValue(ownArgs, ++index, argument);
            }
        }
    }
    if (!mode) {
        mode = 'diagnostics';
    }
    if (!reportFormat) {
        reportFormat = 'html';
    }
    // --trace runs analyze-trace unless --no-analyze-trace was given.
    options.analyzeTrace = analyzeTrace ?? options.trace;
    if (options.outputDir && options.outputBase) {
        throw new usage_error_1.UsageError("--output-dir and -o/--output-base cannot be combined. " +
            "Use --output-dir for <dir>/<timestamp>/, or -o for <dir>/ts-diagnostics/<timestamp>/.");
    }
    // Apply environment variable for output path if not provided via CLI.
    // --output-dir wins over TSD_OUTPUT.
    if (!options.outputBase && !options.outputDir && TSD_OUTPUT) {
        options.outputBase = (0, node_path_1.isAbsolute)(TSD_OUTPUT)
            ? TSD_OUTPUT
            : (0, node_path_1.resolve)(node_process_1.default.cwd(), TSD_OUTPUT);
    }
    return {
        ...options,
        reportFormat,
        mode,
    };
}
/**
 * Runs diagnostics on one project and writes its JSON and HTML reports.
 * Resolves with the result even when tsc fails (check `exitCode`); rejects
 * only when the run itself cannot happen.
 */
async function runDiagnosticsCli(args, adapter) {
    const compiler = adapter ?? await (0, load_1.loadAdapter)(findCompilerArgument(args.slice(1)));
    const options = parseArgs(args, compiler);
    const { result } = await (0, run_diagnostics_1.runDiagnostics)({
        ...options,
        compiler,
    });
    return result;
}
async function runDiagnosticsMultiCli(args) {
    const argv = args;
    if (argv.length === 0 ||
        argv.includes("-h") ||
        argv.includes("--help")) {
        printUsage();
        node_process_1.default.exit(argv.length === 0 ? 1 : 0);
    }
    // Extract all target roots (first positional arguments before options)
    const targetRoots = [];
    const unmatchedPatterns = [];
    let argIndex = 0;
    while (argIndex < argv.length && !argv[argIndex].startsWith("-")) {
        const arg = argv[argIndex];
        if ((0, glob_1.isGlobPattern)(arg)) {
            const expanded = (0, glob_1.expandGlobPattern)(arg, { onlyDirectories: true });
            if (expanded.length === 0) {
                unmatchedPatterns.push(arg);
            }
            targetRoots.push(...expanded);
        }
        else {
            targetRoots.push(arg);
        }
        argIndex += 1;
    }
    for (const pattern of unmatchedPatterns) {
        console.warn(`Warning: No project folders match "${pattern}".`);
    }
    if (targetRoots.length === 0) {
        if (unmatchedPatterns.length > 0) {
            console.error("\nNo projects to run diagnostics on. " +
                "Check the pattern(s) above, relative to " +
                `${node_process_1.default.cwd()}.`);
            node_process_1.default.exitCode = 1;
            return;
        }
        throw new usage_error_1.UsageError("The first argument must be one or more project root(s).");
    }
    const optionArgs = argv.slice(argIndex);
    // Every project would get the same report name. Only options before `--`
    // count; after it, arguments belong to the compiler.
    const separatorIndex = optionArgs.indexOf("--");
    const ownOptionArgs = separatorIndex >= 0 ? optionArgs.slice(0, separatorIndex) : optionArgs;
    if (targetRoots.length > 1 &&
        (ownOptionArgs.includes("-n") || ownOptionArgs.includes("--name"))) {
        throw new usage_error_1.UsageError(`-n/--name needs exactly one target root, but ${targetRoots.length} were given ` +
            `(${targetRoots.join(", ")}). Run each project separately to name its report.`);
    }
    // The adapter is loaded once, before any project runs.
    const adapter = await (0, load_1.loadAdapter)(findCompilerArgument(optionArgs));
    // Single project: run normally (with the expanded path, not the raw pattern)
    // and pass the compiler's exit code through.
    if (targetRoots.length === 1) {
        const result = await runDiagnosticsCli([targetRoots[0], ...optionArgs], adapter);
        if (result.exitCode !== 0) {
            // null when tsc was killed by a signal
            node_process_1.default.exitCode = result.exitCode ?? 1;
        }
        return;
    }
    // Multiple projects: show summary
    console.log(`\nRunning diagnostics on ${targetRoots.length} project(s)...\n`);
    const results = [];
    for (let i = 0; i < targetRoots.length; i++) {
        const targetRoot = targetRoots[i];
        const projectNum = i + 1;
        try {
            console.log(`[${projectNum}/${targetRoots.length}] ${targetRoot}...`);
            // Build new args with this target
            const newArgs = [targetRoot, ...optionArgs];
            const result = await runDiagnosticsCli(newArgs, adapter);
            if (result.exitCode === 0) {
                results.push({ project: targetRoot, success: true });
            }
            else {
                results.push({
                    project: targetRoot,
                    success: false,
                    error: `${(0, run_diagnostics_1.compilerLabel)(result)} ${(0, run_diagnostics_1.describeCompilerFailure)(result)}`,
                });
            }
        }
        catch (error) {
            const errorMsg = error.message || String(error);
            console.error(`✗ Failed: ${errorMsg}\n`);
            results.push({
                project: targetRoot,
                success: false,
                error: errorMsg,
            });
        }
    }
    // Summary
    console.log("\n=== Diagnostics Summary ===");
    const succeeded = results.filter((r) => r.success).length;
    const failed = results.filter((r) => !r.success).length;
    console.log(`Total: ${results.length} | ✓ Success: ${succeeded} | ✗ Failed: ${failed}\n`);
    if (failed > 0) {
        console.log("Failed projects:");
        results.filter((r) => !r.success).forEach((r) => {
            console.log(`  • ${r.project}: ${r.error}`);
        });
        node_process_1.default.exitCode = 1;
    }
}
