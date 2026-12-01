// Tests for how `diagnostics --trace` runs @typescript/analyze-trace: an
// installed copy, the --allow-npx fallback, and skipping with a warning.
// No test touches the network: the installed copy is a stand-in package in
// node_modules, and `npx` is a stand-in script first on PATH.
const { after, describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
    cli,
    dist,
    typescriptPath,
    removeTempFolders,
    createWorkspace,
    renderReportPage,
    run,
    writeFakeNpx,
    envWithPathFirst,
} = require("./helpers");

after(removeTempFolders);

const PACKAGE = "@typescript/analyze-trace";
const LOCAL_LINE = "fake local analyze-trace";
const NPX_LINE = "fake npx analyze-trace";
const MISSING_WARNING =
    `Trace analysis skipped: ${PACKAGE} is not installed. ` +
    `Install it with "npm install --save-dev ${PACKAGE}", ` +
    "or pass --allow-npx to download it with npx.";

// Two separate folders, so one has the package installed and one does not.
// The workspace root (the CLI's working directory) has no node_modules.
const ws = createWorkspace();
ws.createProject("app", "export const a: number = 1;\n", "with-local/packages");
ws.createProject("app", "export const b: number = 2;\n", "without/packages");

// A stand-in for the real package: prints a known line and its arguments.
// FAKE_ANALYZE_TRACE_EXIT picks the exit code; for 1 it prints the real
// tool's "found nothing" summary.
ws.write(`with-local/node_modules/${PACKAGE}/package.json`, JSON.stringify({
    name: PACKAGE,
    version: "0.11.1",
    bin: { "print-trace-types": "./bin/print-trace-types", "analyze-trace": "./bin/analyze-trace" },
}));
ws.write(`with-local/node_modules/${PACKAGE}/bin/analyze-trace`, [
    "#!/usr/bin/env node",
    "const code = Number(process.env.FAKE_ANALYZE_TRACE_EXIT ?? 0);",
    `console.log(${JSON.stringify(LOCAL_LINE)});`,
    "console.log(JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd() }));",
    'if (code === 1) console.log("Found nothing in 1 project(s)");',
    'if (code === 2) console.error("Internal Error: fake failure");',
    "process.exitCode = code;",
    "",
].join("\n"));

const fakeBin = path.join(ws.root, "fake-bin");
writeFakeNpx(fakeBin, NPX_LINE);

const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
let outputCounter = 0;
const freshOutputDir = (label) => path.join(ws.root, "out", `${label}-${outputCounter++}`);

/** Runs `diagnostics <target> --trace ...args` with the stand-in npx first on PATH. */
function traceRun(target, args = [], { env = {}, cwd = ws.root } = {}) {
    const outputDir = freshOutputDir("trace");
    const result = run(cli, [
        "diagnostics", target, "-n", "app", "--trace",
        "--output-dir", outputDir, "--typescript", typescriptPath, ...args,
    ], { cwd, env: { ...envWithPathFirst(fakeBin), ...env } });
    const runFolders = fs.existsSync(outputDir) ? fs.readdirSync(outputDir) : [];
    assert.equal(runFolders.length, 1, result.output);
    const folder = path.join(outputDir, runFolders[0]);
    const analysisFile = path.join(folder, "app-trace-analysis.txt");
    return {
        result,
        folder,
        report: readJson(path.join(folder, "app-ts-diagnostics.json")),
        analysisFile,
        analysis: fs.existsSync(analysisFile) ? fs.readFileSync(analysisFile, "utf8") : undefined,
    };
}

/** The `{ args, cwd }` line the stand-in package printed. */
function localCall(analysis) {
    const line = analysis.split(/\r?\n/).find((text) => text.startsWith("{"));
    return JSON.parse(line);
}

describe("diagnostics --trace with @typescript/analyze-trace installed", () => {
    test("runs the installed copy with the current Node executable", () => {
        const { result, folder, report, analysisFile, analysis } = traceRun("with-local/packages/app");
        assert.equal(result.status, 0, result.output);
        assert.match(analysis, new RegExp(`^${LOCAL_LINE}$`, "m"));
        assert.doesNotMatch(analysis, new RegExp(NPX_LINE));

        // require.resolve returns the real path (macOS: /var is /private/var).
        const binScript = fs.realpathSync(path.join(ws.root, "with-local", "node_modules", PACKAGE, "bin", "analyze-trace"));
        assert.deepEqual(report.traceAnalysis.command, [process.execPath, binScript, folder]);
        assert.equal(report.traceAnalysis.exitCode, 0);
        assert.equal(report.traceAnalysis.outputFile, analysisFile);
        assert.deepEqual(localCall(analysis).args, [folder]);
        assert.equal("warnings" in report, false);
        assert.ok(fs.existsSync(path.join(folder, "trace.json")));
        assert.match(result.stdout, /Trace analysis written to:/);
    });

    test("is found from the current directory when the target root has none", () => {
        const { result, report, analysis } = traceRun(
            path.join(ws.root, "without", "packages", "app"),
            [],
            { cwd: path.join(ws.root, "with-local") },
        );
        assert.equal(result.status, 0, result.output);
        assert.match(analysis, new RegExp(`^${LOCAL_LINE}$`, "m"));
        assert.equal(report.traceAnalysis.command[0], process.execPath);
    });

    test("is used even with --allow-npx", () => {
        const { result, report, analysis } = traceRun("with-local/packages/app", ["--allow-npx"]);
        assert.equal(result.status, 0, result.output);
        assert.match(analysis, new RegExp(`^${LOCAL_LINE}$`, "m"));
        assert.doesNotMatch(analysis, new RegExp(NPX_LINE));
        assert.equal(report.traceAnalysis.command[0], process.execPath);
    });

    test("finding nothing (exit code 1) is not reported as a failure", () => {
        const { result, report, analysis } = traceRun("with-local/packages/app", [], {
            env: { FAKE_ANALYZE_TRACE_EXIT: "1" },
        });
        assert.equal(result.status, 0, result.output);
        assert.match(analysis, /Found nothing in 1 project\(s\)/);
        assert.equal(report.traceAnalysis.exitCode, 1);
        assert.match(result.stdout, /analyze-trace found no hot spots\./);
        assert.doesNotMatch(result.output, /analyze-trace exited with code/);
    });

    test("an analyzer error is a warning, and the compile result stays", () => {
        const { result, report } = traceRun("with-local/packages/app", [], {
            env: { FAKE_ANALYZE_TRACE_EXIT: "2" },
        });
        assert.equal(result.status, 0, result.output);
        assert.equal(report.exitCode, 0);
        assert.equal(report.traceAnalysis.exitCode, 2);
        assert.match(result.stderr, /analyze-trace exited with code 2\./);
    });

    test("--no-analyze-trace writes the trace without running the analyzer", () => {
        const { result, folder, report, analysis } = traceRun("with-local/packages/app", ["--no-analyze-trace"]);
        assert.equal(result.status, 0, result.output);
        assert.equal(analysis, undefined);
        assert.equal("traceAnalysis" in report, false);
        assert.equal("warnings" in report, false);
        assert.ok(fs.existsSync(path.join(folder, "trace.json")));
        assert.doesNotMatch(result.output, /Running analyze-trace|Trace analysis|Warning/);
    });
});

describe("diagnostics --trace without @typescript/analyze-trace installed", () => {
    test("skips the analysis with a warning on the console, in the JSON and in the HTML", () => {
        const { result, folder, report, analysis } = traceRun("without/packages/app");
        assert.equal(result.status, 0, result.output);
        assert.equal(report.exitCode, 0);
        assert.equal(analysis, undefined);
        assert.equal("traceAnalysis" in report, false);
        assert.deepEqual(report.warnings, [MISSING_WARNING]);
        assert.ok(result.stderr.includes(`Warning: ${MISSING_WARNING}`), result.output);
        assert.doesNotMatch(result.output, new RegExp(NPX_LINE));
        assert.ok(fs.existsSync(path.join(folder, "trace.json")));

        const page = renderReportPage(path.join(folder, "app-ts-diagnostics.html"));
        assert.equal(page("#adapterWarnings").classList.contains("hidden"), false);
        assert.ok(page("#adapterWarnings").innerHTML.includes(`npm install --save-dev ${PACKAGE}`));
        assert.match(page("#adapterWarnings").innerHTML, /This run reported a problem/);
    });

    test("the exit code still follows the compile", () => {
        ws.createProject("broken", "export const c: number = 'x';\n", "without/packages");
        const { result, report, analysis } = traceRun("without/packages/broken");
        assert.equal(report.exitCode, 2);
        assert.equal(result.status, report.exitCode, result.output);
        assert.equal(analysis, undefined);
        assert.deepEqual(report.warnings, [MISSING_WARNING]);
    });

    test("--allow-npx runs npx in the trace folder", () => {
        const { result, folder, report, analysis } = traceRun("without/packages/app", ["--allow-npx"]);
        assert.equal(result.status, 0, result.output);
        const lines = analysis.split(/\r?\n/);
        assert.equal(lines[0], NPX_LINE);
        assert.equal(lines[1], `--yes ${PACKAGE} .`);
        assert.deepEqual(report.traceAnalysis.command, ["npx", "--yes", PACKAGE, "."]);
        assert.equal(report.traceAnalysis.tracePath, folder);
        assert.equal(report.traceAnalysis.exitCode, 0);
        assert.equal("warnings" in report, false);
        assert.match(result.stdout, /Running analyze-trace \(npx\)/);
    });

    test("a failing npx is a warning", () => {
        const failingBin = path.join(ws.root, "failing-bin");
        fs.mkdirSync(failingBin, { recursive: true });
        if (process.platform === "win32") {
            fs.writeFileSync(path.join(failingBin, "npx.cmd"), "@echo off\r\necho npm error network 1>&2\r\nexit /b 1\r\n");
        } else {
            fs.writeFileSync(path.join(failingBin, "npx"), "#!/bin/sh\necho npm error network >&2\nexit 1\n", { mode: 0o755 });
        }
        const outputDir = freshOutputDir("npx-fail");
        const result = run(cli, [
            "diagnostics", "without/packages/app", "-n", "app", "--trace", "--allow-npx",
            "--output-dir", outputDir, "--typescript", typescriptPath,
        ], { cwd: ws.root, env: envWithPathFirst(failingBin) });
        assert.equal(result.status, 0, result.output);
        assert.match(result.stderr, /analyze-trace exited with code 1\./);
        assert.doesNotMatch(result.stdout, /found no hot spots/);
    });

    test("--analyze-trace without --trace still fails", () => {
        const result = ws.run(cli, [
            "diagnostics", "without/packages/app", "--analyze-trace", "--typescript", typescriptPath,
        ]);
        assert.notEqual(result.status, 0);
        assert.match(result.output, /--analyze-trace requires --trace flag\./);
    });
});

describe("runDiagnostics API and analyze-trace", () => {
    /** Runs `runDiagnostics(options)` in a fresh Node process and returns what it resolved with. */
    function runApi(options, { cwd = ws.root, env = envWithPathFirst(fakeBin) } = {}) {
        const resultFile = path.join(ws.root, "out", `api-${outputCounter++}.json`);
        const script = [
            `const api = require(${JSON.stringify(dist)});`,
            `api.runDiagnostics(${JSON.stringify(options)}).then(`,
            `  (value) => require("node:fs").writeFileSync(${JSON.stringify(resultFile)}, JSON.stringify(value)),`,
            `  (error) => require("node:fs").writeFileSync(${JSON.stringify(resultFile)}, JSON.stringify({ rejected: error.message })),`,
            ");",
        ].join("\n");
        const child = run("-e", [script], { cwd, env });
        assert.equal(child.status, 0, child.output);
        return { child, value: readJson(resultFile) };
    }

    const base = (target) => ({
        targetRoot: target,
        typescriptPath,
        trace: true,
        outputDir: freshOutputDir("api"),
        reportFormat: null,
        quiet: true,
    });

    test("without the package: warnings in the result, no analysis file", () => {
        const { child, value } = runApi(base("without/packages/app"));
        assert.equal(child.stdout, "");
        assert.equal(child.stderr, "");
        assert.deepEqual(value.result.warnings, [MISSING_WARNING]);
        assert.equal(value.files.traceAnalysis, undefined);
        assert.equal("traceAnalysis" in value.result, false);
    });

    test("allowNpx: true falls back to npx", () => {
        const { value } = runApi({ ...base("without/packages/app"), allowNpx: true });
        assert.deepEqual(value.result.traceAnalysis.command, ["npx", "--yes", PACKAGE, "."]);
        assert.match(fs.readFileSync(value.files.traceAnalysis, "utf8"), new RegExp(`^${NPX_LINE}\\r?$`, "m"));
    });

    test("with the package: analysis file in files.traceAnalysis", () => {
        const { value } = runApi(base("with-local/packages/app"));
        assert.equal(value.result.traceAnalysis.command[0], process.execPath);
        assert.match(fs.readFileSync(value.files.traceAnalysis, "utf8"), new RegExp(`^${LOCAL_LINE}$`, "m"));
    });
});
