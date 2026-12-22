"use strict";

const { after, describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { pathToFileURL } = require("node:url");

const {
    cli,
    dist,
    typescriptPath,
    createWorkspace,
    removeTempFolders,
    renderReportPage,
    run,
} = require("./helpers");

const fixtures = path.join(__dirname, "fixtures", "adapters");
const modeA = path.join(fixtures, "mode-a.mjs");
const modeB = path.join(fixtures, "mode-b.cjs");

const ws = createWorkspace();
after(removeTempFolders);

ws.createProject("app", "export const value: number = 1;\n");
ws.createProject("lib", "export const other: number = 2;\n");

// The CLI sees the real path of its working directory (on macOS the temp
// folder is a symlink: /var -> /private/var).
const realRoot = fs.realpathSync(ws.root);

// The Mode A fixture is loaded by a path relative to the working directory.
// That path points to a one-line module inside the workspace that re-exports
// the fixture. A relative path straight to the fixture fails when the temp
// folder and the repository are on different drives, as on Windows CI. The
// fixture stays in the repository, where it can resolve `typescript`.
fs.mkdirSync(path.join(ws.root, "adapters"), { recursive: true });
fs.writeFileSync(
    path.join(ws.root, "adapters", "mode-a.mjs"),
    `export { default } from ${JSON.stringify(pathToFileURL(modeA).href)};\n`,
);
const modeARelative = `.${path.sep}${path.join("adapters", "mode-a.mjs")}`;

let outputCounter = 0;

function freshOutputDir(label) {
    outputCounter += 1;
    return path.join(ws.root, "out", `${label}-${outputCounter}`);
}

/** Every `*-ts-diagnostics.<extension>` file below `outputDir` (one level of run folders). */
function reportsIn(outputDir, extension = "json") {
    if (!fs.existsSync(outputDir)) return [];
    return fs.readdirSync(outputDir).flatMap((folder) =>
        fs.readdirSync(path.join(outputDir, folder))
            .filter((file) => file.endsWith(`-ts-diagnostics.${extension}`))
            .map((file) => path.join(outputDir, folder, file)));
}

function onlyReport(outputDir, extension = "json") {
    const files = reportsIn(outputDir, extension);
    assert.equal(files.length, 1, `exactly one ${extension} report in ${outputDir}: ${files.join(", ")}`);
    return files[0];
}

function readJson(file) {
    return JSON.parse(fs.readFileSync(file, "utf8"));
}

function readMarker(file) {
    return fs.readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line));
}

// buildCompilerArguments at f1e81b9 (1.0.0), recorded before the move into
// the built-in adapter: mode x build x project x trace x pretty x extra args.
// Input is { mode, build, pretty, extraArgs, project?, tracePath? }.
const GOLDEN_ARGUMENTS = [
    [{"mode":"diagnostics","build":false,"pretty":false,"extraArgs":[]}, ["--diagnostics","--pretty","false"]],
    [{"mode":"diagnostics","build":false,"pretty":false,"extraArgs":["--incremental","false"]}, ["--diagnostics","--pretty","false","--incremental","false"]],
    [{"mode":"diagnostics","build":false,"pretty":true,"extraArgs":[]}, ["--diagnostics","--pretty","true"]],
    [{"mode":"diagnostics","build":false,"pretty":true,"extraArgs":["--incremental","false"]}, ["--diagnostics","--pretty","true","--incremental","false"]],
    [{"mode":"diagnostics","build":false,"pretty":false,"extraArgs":[],"tracePath":"/out/run"}, ["--diagnostics","--pretty","false","--generateTrace","/out/run"]],
    [{"mode":"diagnostics","build":false,"pretty":false,"extraArgs":["--incremental","false"],"tracePath":"/out/run"}, ["--diagnostics","--pretty","false","--generateTrace","/out/run","--incremental","false"]],
    [{"mode":"diagnostics","build":false,"pretty":true,"extraArgs":[],"tracePath":"/out/run"}, ["--diagnostics","--pretty","true","--generateTrace","/out/run"]],
    [{"mode":"diagnostics","build":false,"pretty":true,"extraArgs":["--incremental","false"],"tracePath":"/out/run"}, ["--diagnostics","--pretty","true","--generateTrace","/out/run","--incremental","false"]],
    [{"mode":"diagnostics","build":false,"pretty":false,"extraArgs":[],"project":"tsconfig.lib.json"}, ["--project","tsconfig.lib.json","--diagnostics","--pretty","false"]],
    [{"mode":"diagnostics","build":false,"pretty":false,"extraArgs":["--incremental","false"],"project":"tsconfig.lib.json"}, ["--project","tsconfig.lib.json","--diagnostics","--pretty","false","--incremental","false"]],
    [{"mode":"diagnostics","build":false,"pretty":true,"extraArgs":[],"project":"tsconfig.lib.json"}, ["--project","tsconfig.lib.json","--diagnostics","--pretty","true"]],
    [{"mode":"diagnostics","build":false,"pretty":true,"extraArgs":["--incremental","false"],"project":"tsconfig.lib.json"}, ["--project","tsconfig.lib.json","--diagnostics","--pretty","true","--incremental","false"]],
    [{"mode":"diagnostics","build":false,"pretty":false,"extraArgs":[],"project":"tsconfig.lib.json","tracePath":"/out/run"}, ["--project","tsconfig.lib.json","--diagnostics","--pretty","false","--generateTrace","/out/run"]],
    [{"mode":"diagnostics","build":false,"pretty":false,"extraArgs":["--incremental","false"],"project":"tsconfig.lib.json","tracePath":"/out/run"}, ["--project","tsconfig.lib.json","--diagnostics","--pretty","false","--generateTrace","/out/run","--incremental","false"]],
    [{"mode":"diagnostics","build":false,"pretty":true,"extraArgs":[],"project":"tsconfig.lib.json","tracePath":"/out/run"}, ["--project","tsconfig.lib.json","--diagnostics","--pretty","true","--generateTrace","/out/run"]],
    [{"mode":"diagnostics","build":false,"pretty":true,"extraArgs":["--incremental","false"],"project":"tsconfig.lib.json","tracePath":"/out/run"}, ["--project","tsconfig.lib.json","--diagnostics","--pretty","true","--generateTrace","/out/run","--incremental","false"]],
    [{"mode":"diagnostics","build":false,"pretty":false,"extraArgs":[],"project":"/repo/libs/ui/tsconfig.json"}, ["--project","/repo/libs/ui/tsconfig.json","--diagnostics","--pretty","false"]],
    [{"mode":"diagnostics","build":false,"pretty":false,"extraArgs":["--incremental","false"],"project":"/repo/libs/ui/tsconfig.json"}, ["--project","/repo/libs/ui/tsconfig.json","--diagnostics","--pretty","false","--incremental","false"]],
    [{"mode":"diagnostics","build":false,"pretty":true,"extraArgs":[],"project":"/repo/libs/ui/tsconfig.json"}, ["--project","/repo/libs/ui/tsconfig.json","--diagnostics","--pretty","true"]],
    [{"mode":"diagnostics","build":false,"pretty":true,"extraArgs":["--incremental","false"],"project":"/repo/libs/ui/tsconfig.json"}, ["--project","/repo/libs/ui/tsconfig.json","--diagnostics","--pretty","true","--incremental","false"]],
    [{"mode":"diagnostics","build":false,"pretty":false,"extraArgs":[],"project":"/repo/libs/ui/tsconfig.json","tracePath":"/out/run"}, ["--project","/repo/libs/ui/tsconfig.json","--diagnostics","--pretty","false","--generateTrace","/out/run"]],
    [{"mode":"diagnostics","build":false,"pretty":false,"extraArgs":["--incremental","false"],"project":"/repo/libs/ui/tsconfig.json","tracePath":"/out/run"}, ["--project","/repo/libs/ui/tsconfig.json","--diagnostics","--pretty","false","--generateTrace","/out/run","--incremental","false"]],
    [{"mode":"diagnostics","build":false,"pretty":true,"extraArgs":[],"project":"/repo/libs/ui/tsconfig.json","tracePath":"/out/run"}, ["--project","/repo/libs/ui/tsconfig.json","--diagnostics","--pretty","true","--generateTrace","/out/run"]],
    [{"mode":"diagnostics","build":false,"pretty":true,"extraArgs":["--incremental","false"],"project":"/repo/libs/ui/tsconfig.json","tracePath":"/out/run"}, ["--project","/repo/libs/ui/tsconfig.json","--diagnostics","--pretty","true","--generateTrace","/out/run","--incremental","false"]],
    [{"mode":"diagnostics","build":true,"pretty":false,"extraArgs":[]}, ["--build","--diagnostics","--pretty","false"]],
    [{"mode":"diagnostics","build":true,"pretty":false,"extraArgs":["--incremental","false"]}, ["--build","--diagnostics","--pretty","false","--incremental","false"]],
    [{"mode":"diagnostics","build":true,"pretty":true,"extraArgs":[]}, ["--build","--diagnostics","--pretty","true"]],
    [{"mode":"diagnostics","build":true,"pretty":true,"extraArgs":["--incremental","false"]}, ["--build","--diagnostics","--pretty","true","--incremental","false"]],
    [{"mode":"diagnostics","build":true,"pretty":false,"extraArgs":[],"tracePath":"/out/run"}, ["--build","--diagnostics","--pretty","false","--generateTrace","/out/run"]],
    [{"mode":"diagnostics","build":true,"pretty":false,"extraArgs":["--incremental","false"],"tracePath":"/out/run"}, ["--build","--diagnostics","--pretty","false","--generateTrace","/out/run","--incremental","false"]],
    [{"mode":"diagnostics","build":true,"pretty":true,"extraArgs":[],"tracePath":"/out/run"}, ["--build","--diagnostics","--pretty","true","--generateTrace","/out/run"]],
    [{"mode":"diagnostics","build":true,"pretty":true,"extraArgs":["--incremental","false"],"tracePath":"/out/run"}, ["--build","--diagnostics","--pretty","true","--generateTrace","/out/run","--incremental","false"]],
    [{"mode":"diagnostics","build":true,"pretty":false,"extraArgs":[],"project":"tsconfig.lib.json"}, ["--build","tsconfig.lib.json","--diagnostics","--pretty","false"]],
    [{"mode":"diagnostics","build":true,"pretty":false,"extraArgs":["--incremental","false"],"project":"tsconfig.lib.json"}, ["--build","tsconfig.lib.json","--diagnostics","--pretty","false","--incremental","false"]],
    [{"mode":"diagnostics","build":true,"pretty":true,"extraArgs":[],"project":"tsconfig.lib.json"}, ["--build","tsconfig.lib.json","--diagnostics","--pretty","true"]],
    [{"mode":"diagnostics","build":true,"pretty":true,"extraArgs":["--incremental","false"],"project":"tsconfig.lib.json"}, ["--build","tsconfig.lib.json","--diagnostics","--pretty","true","--incremental","false"]],
    [{"mode":"diagnostics","build":true,"pretty":false,"extraArgs":[],"project":"tsconfig.lib.json","tracePath":"/out/run"}, ["--build","tsconfig.lib.json","--diagnostics","--pretty","false","--generateTrace","/out/run"]],
    [{"mode":"diagnostics","build":true,"pretty":false,"extraArgs":["--incremental","false"],"project":"tsconfig.lib.json","tracePath":"/out/run"}, ["--build","tsconfig.lib.json","--diagnostics","--pretty","false","--generateTrace","/out/run","--incremental","false"]],
    [{"mode":"diagnostics","build":true,"pretty":true,"extraArgs":[],"project":"tsconfig.lib.json","tracePath":"/out/run"}, ["--build","tsconfig.lib.json","--diagnostics","--pretty","true","--generateTrace","/out/run"]],
    [{"mode":"diagnostics","build":true,"pretty":true,"extraArgs":["--incremental","false"],"project":"tsconfig.lib.json","tracePath":"/out/run"}, ["--build","tsconfig.lib.json","--diagnostics","--pretty","true","--generateTrace","/out/run","--incremental","false"]],
    [{"mode":"diagnostics","build":true,"pretty":false,"extraArgs":[],"project":"/repo/libs/ui/tsconfig.json"}, ["--build","/repo/libs/ui/tsconfig.json","--diagnostics","--pretty","false"]],
    [{"mode":"diagnostics","build":true,"pretty":false,"extraArgs":["--incremental","false"],"project":"/repo/libs/ui/tsconfig.json"}, ["--build","/repo/libs/ui/tsconfig.json","--diagnostics","--pretty","false","--incremental","false"]],
    [{"mode":"diagnostics","build":true,"pretty":true,"extraArgs":[],"project":"/repo/libs/ui/tsconfig.json"}, ["--build","/repo/libs/ui/tsconfig.json","--diagnostics","--pretty","true"]],
    [{"mode":"diagnostics","build":true,"pretty":true,"extraArgs":["--incremental","false"],"project":"/repo/libs/ui/tsconfig.json"}, ["--build","/repo/libs/ui/tsconfig.json","--diagnostics","--pretty","true","--incremental","false"]],
    [{"mode":"diagnostics","build":true,"pretty":false,"extraArgs":[],"project":"/repo/libs/ui/tsconfig.json","tracePath":"/out/run"}, ["--build","/repo/libs/ui/tsconfig.json","--diagnostics","--pretty","false","--generateTrace","/out/run"]],
    [{"mode":"diagnostics","build":true,"pretty":false,"extraArgs":["--incremental","false"],"project":"/repo/libs/ui/tsconfig.json","tracePath":"/out/run"}, ["--build","/repo/libs/ui/tsconfig.json","--diagnostics","--pretty","false","--generateTrace","/out/run","--incremental","false"]],
    [{"mode":"diagnostics","build":true,"pretty":true,"extraArgs":[],"project":"/repo/libs/ui/tsconfig.json","tracePath":"/out/run"}, ["--build","/repo/libs/ui/tsconfig.json","--diagnostics","--pretty","true","--generateTrace","/out/run"]],
    [{"mode":"diagnostics","build":true,"pretty":true,"extraArgs":["--incremental","false"],"project":"/repo/libs/ui/tsconfig.json","tracePath":"/out/run"}, ["--build","/repo/libs/ui/tsconfig.json","--diagnostics","--pretty","true","--generateTrace","/out/run","--incremental","false"]],
    [{"mode":"extendedDiagnostics","build":false,"pretty":false,"extraArgs":[]}, ["--extendedDiagnostics","--pretty","false"]],
    [{"mode":"extendedDiagnostics","build":false,"pretty":false,"extraArgs":["--incremental","false"]}, ["--extendedDiagnostics","--pretty","false","--incremental","false"]],
    [{"mode":"extendedDiagnostics","build":false,"pretty":true,"extraArgs":[]}, ["--extendedDiagnostics","--pretty","true"]],
    [{"mode":"extendedDiagnostics","build":false,"pretty":true,"extraArgs":["--incremental","false"]}, ["--extendedDiagnostics","--pretty","true","--incremental","false"]],
    [{"mode":"extendedDiagnostics","build":false,"pretty":false,"extraArgs":[],"tracePath":"/out/run"}, ["--extendedDiagnostics","--pretty","false","--generateTrace","/out/run"]],
    [{"mode":"extendedDiagnostics","build":false,"pretty":false,"extraArgs":["--incremental","false"],"tracePath":"/out/run"}, ["--extendedDiagnostics","--pretty","false","--generateTrace","/out/run","--incremental","false"]],
    [{"mode":"extendedDiagnostics","build":false,"pretty":true,"extraArgs":[],"tracePath":"/out/run"}, ["--extendedDiagnostics","--pretty","true","--generateTrace","/out/run"]],
    [{"mode":"extendedDiagnostics","build":false,"pretty":true,"extraArgs":["--incremental","false"],"tracePath":"/out/run"}, ["--extendedDiagnostics","--pretty","true","--generateTrace","/out/run","--incremental","false"]],
    [{"mode":"extendedDiagnostics","build":false,"pretty":false,"extraArgs":[],"project":"tsconfig.lib.json"}, ["--project","tsconfig.lib.json","--extendedDiagnostics","--pretty","false"]],
    [{"mode":"extendedDiagnostics","build":false,"pretty":false,"extraArgs":["--incremental","false"],"project":"tsconfig.lib.json"}, ["--project","tsconfig.lib.json","--extendedDiagnostics","--pretty","false","--incremental","false"]],
    [{"mode":"extendedDiagnostics","build":false,"pretty":true,"extraArgs":[],"project":"tsconfig.lib.json"}, ["--project","tsconfig.lib.json","--extendedDiagnostics","--pretty","true"]],
    [{"mode":"extendedDiagnostics","build":false,"pretty":true,"extraArgs":["--incremental","false"],"project":"tsconfig.lib.json"}, ["--project","tsconfig.lib.json","--extendedDiagnostics","--pretty","true","--incremental","false"]],
    [{"mode":"extendedDiagnostics","build":false,"pretty":false,"extraArgs":[],"project":"tsconfig.lib.json","tracePath":"/out/run"}, ["--project","tsconfig.lib.json","--extendedDiagnostics","--pretty","false","--generateTrace","/out/run"]],
    [{"mode":"extendedDiagnostics","build":false,"pretty":false,"extraArgs":["--incremental","false"],"project":"tsconfig.lib.json","tracePath":"/out/run"}, ["--project","tsconfig.lib.json","--extendedDiagnostics","--pretty","false","--generateTrace","/out/run","--incremental","false"]],
    [{"mode":"extendedDiagnostics","build":false,"pretty":true,"extraArgs":[],"project":"tsconfig.lib.json","tracePath":"/out/run"}, ["--project","tsconfig.lib.json","--extendedDiagnostics","--pretty","true","--generateTrace","/out/run"]],
    [{"mode":"extendedDiagnostics","build":false,"pretty":true,"extraArgs":["--incremental","false"],"project":"tsconfig.lib.json","tracePath":"/out/run"}, ["--project","tsconfig.lib.json","--extendedDiagnostics","--pretty","true","--generateTrace","/out/run","--incremental","false"]],
    [{"mode":"extendedDiagnostics","build":false,"pretty":false,"extraArgs":[],"project":"/repo/libs/ui/tsconfig.json"}, ["--project","/repo/libs/ui/tsconfig.json","--extendedDiagnostics","--pretty","false"]],
    [{"mode":"extendedDiagnostics","build":false,"pretty":false,"extraArgs":["--incremental","false"],"project":"/repo/libs/ui/tsconfig.json"}, ["--project","/repo/libs/ui/tsconfig.json","--extendedDiagnostics","--pretty","false","--incremental","false"]],
    [{"mode":"extendedDiagnostics","build":false,"pretty":true,"extraArgs":[],"project":"/repo/libs/ui/tsconfig.json"}, ["--project","/repo/libs/ui/tsconfig.json","--extendedDiagnostics","--pretty","true"]],
    [{"mode":"extendedDiagnostics","build":false,"pretty":true,"extraArgs":["--incremental","false"],"project":"/repo/libs/ui/tsconfig.json"}, ["--project","/repo/libs/ui/tsconfig.json","--extendedDiagnostics","--pretty","true","--incremental","false"]],
    [{"mode":"extendedDiagnostics","build":false,"pretty":false,"extraArgs":[],"project":"/repo/libs/ui/tsconfig.json","tracePath":"/out/run"}, ["--project","/repo/libs/ui/tsconfig.json","--extendedDiagnostics","--pretty","false","--generateTrace","/out/run"]],
    [{"mode":"extendedDiagnostics","build":false,"pretty":false,"extraArgs":["--incremental","false"],"project":"/repo/libs/ui/tsconfig.json","tracePath":"/out/run"}, ["--project","/repo/libs/ui/tsconfig.json","--extendedDiagnostics","--pretty","false","--generateTrace","/out/run","--incremental","false"]],
    [{"mode":"extendedDiagnostics","build":false,"pretty":true,"extraArgs":[],"project":"/repo/libs/ui/tsconfig.json","tracePath":"/out/run"}, ["--project","/repo/libs/ui/tsconfig.json","--extendedDiagnostics","--pretty","true","--generateTrace","/out/run"]],
    [{"mode":"extendedDiagnostics","build":false,"pretty":true,"extraArgs":["--incremental","false"],"project":"/repo/libs/ui/tsconfig.json","tracePath":"/out/run"}, ["--project","/repo/libs/ui/tsconfig.json","--extendedDiagnostics","--pretty","true","--generateTrace","/out/run","--incremental","false"]],
    [{"mode":"extendedDiagnostics","build":true,"pretty":false,"extraArgs":[]}, ["--build","--extendedDiagnostics","--pretty","false"]],
    [{"mode":"extendedDiagnostics","build":true,"pretty":false,"extraArgs":["--incremental","false"]}, ["--build","--extendedDiagnostics","--pretty","false","--incremental","false"]],
    [{"mode":"extendedDiagnostics","build":true,"pretty":true,"extraArgs":[]}, ["--build","--extendedDiagnostics","--pretty","true"]],
    [{"mode":"extendedDiagnostics","build":true,"pretty":true,"extraArgs":["--incremental","false"]}, ["--build","--extendedDiagnostics","--pretty","true","--incremental","false"]],
    [{"mode":"extendedDiagnostics","build":true,"pretty":false,"extraArgs":[],"tracePath":"/out/run"}, ["--build","--extendedDiagnostics","--pretty","false","--generateTrace","/out/run"]],
    [{"mode":"extendedDiagnostics","build":true,"pretty":false,"extraArgs":["--incremental","false"],"tracePath":"/out/run"}, ["--build","--extendedDiagnostics","--pretty","false","--generateTrace","/out/run","--incremental","false"]],
    [{"mode":"extendedDiagnostics","build":true,"pretty":true,"extraArgs":[],"tracePath":"/out/run"}, ["--build","--extendedDiagnostics","--pretty","true","--generateTrace","/out/run"]],
    [{"mode":"extendedDiagnostics","build":true,"pretty":true,"extraArgs":["--incremental","false"],"tracePath":"/out/run"}, ["--build","--extendedDiagnostics","--pretty","true","--generateTrace","/out/run","--incremental","false"]],
    [{"mode":"extendedDiagnostics","build":true,"pretty":false,"extraArgs":[],"project":"tsconfig.lib.json"}, ["--build","tsconfig.lib.json","--extendedDiagnostics","--pretty","false"]],
    [{"mode":"extendedDiagnostics","build":true,"pretty":false,"extraArgs":["--incremental","false"],"project":"tsconfig.lib.json"}, ["--build","tsconfig.lib.json","--extendedDiagnostics","--pretty","false","--incremental","false"]],
    [{"mode":"extendedDiagnostics","build":true,"pretty":true,"extraArgs":[],"project":"tsconfig.lib.json"}, ["--build","tsconfig.lib.json","--extendedDiagnostics","--pretty","true"]],
    [{"mode":"extendedDiagnostics","build":true,"pretty":true,"extraArgs":["--incremental","false"],"project":"tsconfig.lib.json"}, ["--build","tsconfig.lib.json","--extendedDiagnostics","--pretty","true","--incremental","false"]],
    [{"mode":"extendedDiagnostics","build":true,"pretty":false,"extraArgs":[],"project":"tsconfig.lib.json","tracePath":"/out/run"}, ["--build","tsconfig.lib.json","--extendedDiagnostics","--pretty","false","--generateTrace","/out/run"]],
    [{"mode":"extendedDiagnostics","build":true,"pretty":false,"extraArgs":["--incremental","false"],"project":"tsconfig.lib.json","tracePath":"/out/run"}, ["--build","tsconfig.lib.json","--extendedDiagnostics","--pretty","false","--generateTrace","/out/run","--incremental","false"]],
    [{"mode":"extendedDiagnostics","build":true,"pretty":true,"extraArgs":[],"project":"tsconfig.lib.json","tracePath":"/out/run"}, ["--build","tsconfig.lib.json","--extendedDiagnostics","--pretty","true","--generateTrace","/out/run"]],
    [{"mode":"extendedDiagnostics","build":true,"pretty":true,"extraArgs":["--incremental","false"],"project":"tsconfig.lib.json","tracePath":"/out/run"}, ["--build","tsconfig.lib.json","--extendedDiagnostics","--pretty","true","--generateTrace","/out/run","--incremental","false"]],
    [{"mode":"extendedDiagnostics","build":true,"pretty":false,"extraArgs":[],"project":"/repo/libs/ui/tsconfig.json"}, ["--build","/repo/libs/ui/tsconfig.json","--extendedDiagnostics","--pretty","false"]],
    [{"mode":"extendedDiagnostics","build":true,"pretty":false,"extraArgs":["--incremental","false"],"project":"/repo/libs/ui/tsconfig.json"}, ["--build","/repo/libs/ui/tsconfig.json","--extendedDiagnostics","--pretty","false","--incremental","false"]],
    [{"mode":"extendedDiagnostics","build":true,"pretty":true,"extraArgs":[],"project":"/repo/libs/ui/tsconfig.json"}, ["--build","/repo/libs/ui/tsconfig.json","--extendedDiagnostics","--pretty","true"]],
    [{"mode":"extendedDiagnostics","build":true,"pretty":true,"extraArgs":["--incremental","false"],"project":"/repo/libs/ui/tsconfig.json"}, ["--build","/repo/libs/ui/tsconfig.json","--extendedDiagnostics","--pretty","true","--incremental","false"]],
    [{"mode":"extendedDiagnostics","build":true,"pretty":false,"extraArgs":[],"project":"/repo/libs/ui/tsconfig.json","tracePath":"/out/run"}, ["--build","/repo/libs/ui/tsconfig.json","--extendedDiagnostics","--pretty","false","--generateTrace","/out/run"]],
    [{"mode":"extendedDiagnostics","build":true,"pretty":false,"extraArgs":["--incremental","false"],"project":"/repo/libs/ui/tsconfig.json","tracePath":"/out/run"}, ["--build","/repo/libs/ui/tsconfig.json","--extendedDiagnostics","--pretty","false","--generateTrace","/out/run","--incremental","false"]],
    [{"mode":"extendedDiagnostics","build":true,"pretty":true,"extraArgs":[],"project":"/repo/libs/ui/tsconfig.json","tracePath":"/out/run"}, ["--build","/repo/libs/ui/tsconfig.json","--extendedDiagnostics","--pretty","true","--generateTrace","/out/run"]],
    [{"mode":"extendedDiagnostics","build":true,"pretty":true,"extraArgs":["--incremental","false"],"project":"/repo/libs/ui/tsconfig.json","tracePath":"/out/run"}, ["--build","/repo/libs/ui/tsconfig.json","--extendedDiagnostics","--pretty","true","--generateTrace","/out/run","--incremental","false"]],
];

describe("built-in tsc adapter", () => {
    const { buildCompilerArguments, tscAdapter } = require(path.join(dist, "adapters", "tsc.js"));

    test("builds the same arguments as 1.0.0", () => {
        assert.equal(GOLDEN_ARGUMENTS.length, 96);
        for (const [input, expected] of GOLDEN_ARGUMENTS) {
            const { tracePath, ...options } = input;
            assert.deepEqual(buildCompilerArguments(options, tracePath), expected, JSON.stringify(input));
        }
    });

    test("passes the base arguments through unchanged", () => {
        for (const [input, expected] of GOLDEN_ARGUMENTS) {
            const { tracePath, ...options } = input;
            const ctx = { ...options, targetRoot: "/repo", tracePath, adapterOptions: {}, nodeOptions: [] };
            assert.deepEqual(tscAdapter.buildArgs(ctx, buildCompilerArguments(options, tracePath)), expected);
        }
        assert.equal(tscAdapter.name, "tsc");
        assert.equal(tscAdapter.supportsBuild, true);
        assert.equal(tscAdapter.supportsTrace, true);
    });

    test("is the default and is named in the report and the output", () => {
        const outputDir = freshOutputDir("tsc");
        const result = ws.diagnostics("packages/app", "--output-dir", outputDir);
        assert.equal(result.status, 0, result.output);
        assert.match(result.stdout, /^Compiler: tsc$/m);
        assert.match(result.stdout, /^Compiler CLI: .*tsc/m);
        const report = readJson(onlyReport(outputDir));
        assert.equal(report.schemaVersion, 2);
        assert.equal(report.compiler, "tsc");
        assert.equal("warnings" in report, false);
        assert.ok(report.metrics.files.value > 0);
    });

    test("--compiler tsc is the same adapter", () => {
        const outputDir = freshOutputDir("tsc-explicit");
        const result = ws.diagnostics("packages/app", "--compiler", "tsc", "--output-dir", outputDir);
        assert.equal(result.status, 0, result.output);
        assert.equal(readJson(onlyReport(outputDir)).compiler, "tsc");
    });
});

describe("Mode A adapter (ES module, relative path)", () => {
    test("receives its declared flags and is named in the report", () => {
        const outputDir = freshOutputDir("mode-a");
        const result = ws.diagnostics(
            "packages/app",
            "--compiler", modeARelative,
            "--fixture-flag",
            "--fixture-label", "hello",
            "-p", "tsconfig.json",
            "--output-dir", outputDir,
        );
        assert.equal(result.status, 0, result.output);
        assert.match(result.stdout, /^Compiler: fixture-mode-a$/m);

        const json = onlyReport(outputDir);
        const report = readJson(json);
        assert.equal(report.compiler, "fixture-mode-a");
        assert.ok(report.metrics.files.value > 0);

        const seen = readJson(path.join(path.dirname(json), "fixture-mode-a.json"));
        assert.deepEqual(seen.adapterOptions, { "fixture-flag": true, "fixture-label": "hello" });
        // baseArgs carry -p as given; ctx.project is absolute.
        assert.deepEqual(seen.baseArgs.slice(0, 2), ["--project", "tsconfig.json"]);
        assert.equal(seen.project, path.join(realRoot, "packages", "app", "tsconfig.json"));
    });

    test("declared boolean flags default to false, string flags are absent", () => {
        const outputDir = freshOutputDir("mode-a-defaults");
        const result = ws.diagnostics("packages/app", "--compiler", modeARelative, "--output-dir", outputDir);
        assert.equal(result.status, 0, result.output);
        const seen = readJson(path.join(path.dirname(onlyReport(outputDir)), "fixture-mode-a.json"));
        assert.deepEqual(seen.adapterOptions, { "fixture-flag": false });
    });
});

describe("Mode B adapter (CommonJS, absolute path)", () => {
    test("its statistics become metrics and its warnings are stored and shown", () => {
        const outputDir = freshOutputDir("mode-b");
        const result = ws.diagnostics("packages/app", "--compiler", modeB, "--output-dir", outputDir);
        assert.equal(result.status, 0, result.output);
        assert.match(result.stderr, /Warning: fixture warning: canned output from fixture-compiler/);

        const report = readJson(onlyReport(outputDir));
        assert.equal(report.schemaVersion, 2);
        assert.equal(report.compiler, "fixture-mode-b");
        assert.deepEqual(report.command, ["fixture-compiler", "--project", "(none)"]);
        assert.equal(report.metrics.files.value, 12);
        assert.equal(report.metrics.checkTime.value, 0.42);
        assert.equal(report.metrics.totalTime.value, 0.9);
        assert.deepEqual(report.warnings, ["fixture warning: canned output from fixture-compiler"]);

        const page = renderReportPage(onlyReport(outputDir, "html"));
        assert.match(page("#metadata").innerHTML, />Compiler<\/dt>[\s\S]*?fixture-mode-b/);
        assert.match(page("#adapterWarnings").innerHTML, /fixture warning: canned output from fixture-compiler/);
        assert.equal(page("#adapterWarnings").classList.contains("hidden"), false);
        // "All metrics" names the compiler that produced them, not tsc.
        assert.equal(page("#metricsSource").textContent, `fixture-mode-b --${report.mode}`);
    });

    test("a run without warnings hides the warnings notice", () => {
        const outputDir = freshOutputDir("tsc-no-warnings");
        assert.equal(ws.diagnostics("packages/app", "--output-dir", outputDir).status, 0);
        const page = renderReportPage(onlyReport(outputDir, "html"));
        assert.equal(page("#adapterWarnings").classList.contains("hidden"), true);
        assert.match(page("#metadata").innerHTML, />Compiler<\/dt>[\s\S]*?>tsc</);
        assert.equal(page("#metricsSource").textContent, `tsc --${readJson(onlyReport(outputDir)).mode}`);
    });

    test("ctx.spawnNode runs a script with --node-options and its output is parsed", () => {
        const outputDir = freshOutputDir("mode-b-spawn");
        const result = ws.diagnostics(
            "packages/app",
            "--compiler", modeB,
            "--fixture-spawn",
            "--node-options", "--max-old-space-size=512",
            "--output-dir", outputDir,
        );
        assert.equal(result.status, 0, result.output);
        // The script's output is copied to the console.
        assert.match(result.stdout, /Arguments: --from-spawn/);

        const report = readJson(onlyReport(outputDir));
        assert.deepEqual(report.command, [
            process.execPath,
            "--max-old-space-size=512",
            path.join(fixtures, "print-statistics.js"),
            "--from-spawn",
        ]);
        assert.match(report.stdout, /Exec arguments: --max-old-space-size=512/);
        assert.equal(report.metrics.files.value, 3);
    });
});

describe("adapter teardown", () => {
    function runFailing(step) {
        const outputDir = freshOutputDir(`teardown-${step}`);
        const marker = path.join(ws.root, "out", `marker-${step}-${outputCounter}.txt`);
        const result = ws.diagnostics(
            "packages/app",
            "--compiler", modeB,
            "--fixture-fail", step,
            "--fixture-marker", marker,
            "--output-dir", outputDir,
        );
        return { result, outputDir, marker };
    }

    test("runs after a failing compile, and the report is written", () => {
        const { result, outputDir, marker } = runFailing("compile");
        assert.equal(result.status, 2, result.output);
        assert.match(result.stderr, /fixture-mode-b exited with code 2 \(2 compile errors\)/);
        assert.equal(readJson(onlyReport(outputDir)).exitCode, 2);
        assert.deepEqual(readMarker(marker), [{ steps: ["setup", "run", "validate", "teardown"] }]);
    });

    test("errors with the compiler's own code prefix are counted and listed", () => {
        const { result, outputDir } = runFailing("compile");
        assert.equal(result.status, 2, result.output);

        // Console summary, analysis and HTML notice agree: the TS error and
        // the FX error count, the FX warning does not.
        const { findCompileErrors } = require(dist);
        const report = readJson(onlyReport(outputDir));
        assert.deepEqual(findCompileErrors(report), [
            "src/index.ts(1,7): error TS2322: Type 'string' is not assignable to type 'number'.",
            "src/view.html(3,9): error FX8001: 'fx-card' is not a known element.",
        ]);

        const notice = renderReportPage(onlyReport(outputDir, "html"))("#compileFailureNotice");
        assert.equal(notice.classList.contains("hidden"), false, "notice is shown");
        assert.match(notice.innerHTML, /fixture-mode-b exited with code 2 \(2 compile errors\)/);
        assert.match(notice.innerHTML, /error FX8001/);
        assert.doesNotMatch(notice.innerHTML, /FX8101/);
    });

    test("runs after run() throws, and no report or run folder is left", () => {
        const { result, outputDir, marker } = runFailing("run");
        assert.equal(result.status, 1, result.output);
        assert.match(result.output, /fixture run failed on purpose/);
        assert.deepEqual(readMarker(marker), [{ steps: ["setup", "run", "teardown"] }]);
        assert.deepEqual(fs.readdirSync(outputDir), []);
    });

    test("runs after setup() throws", () => {
        const { result, outputDir, marker } = runFailing("setup");
        assert.equal(result.status, 1, result.output);
        assert.match(result.output, /fixture setup failed on purpose/);
        // One context object for the whole run: the steps were recorded on it.
        assert.deepEqual(readMarker(marker), [{ steps: ["setup", "teardown"] }]);
        assert.deepEqual(reportsIn(outputDir), []);
    });
});

describe("adapter capabilities and flags", () => {
    test("--build with supportsBuild: false fails before anything is written", () => {
        const outputDir = freshOutputDir("no-build");
        const result = ws.diagnostics("packages/app", "--compiler", modeB, "--build", "--output-dir", outputDir);
        assert.equal(result.status, 1);
        assert.match(result.output, /The "fixture-mode-b" compiler adapter does not support --build\./);
        assert.equal(fs.existsSync(outputDir), false);
    });

    test("--trace with supportsTrace: false fails before anything is written", () => {
        const outputDir = freshOutputDir("no-trace");
        const result = ws.diagnostics("packages/app", "--compiler", modeB, "--trace", "--output-dir", outputDir);
        assert.equal(result.status, 1);
        assert.match(result.output, /The "fixture-mode-b" compiler adapter does not support --trace\./);
        assert.equal(fs.existsSync(outputDir), false);
    });

    test("a flag that no adapter declares is rejected", () => {
        const result = ws.diagnostics("packages/app", "--compiler", modeB, "--no-such-flag");
        assert.equal(result.status, 1);
        assert.match(result.output, /Unknown option: --no-such-flag \(the "fixture-mode-b" compiler adapter adds --fixture-fail, --fixture-marker, --fixture-spawn\)/);
    });

    test("an adapter's flag is rejected when running with tsc", () => {
        const result = ws.diagnostics("packages/app", "--fixture-flag");
        assert.equal(result.status, 1);
        assert.match(result.output, /Unknown option: --fixture-flag \(the "tsc" compiler adapter adds no options\)/);
    });

    test("a string flag needs a value", () => {
        // Without the helper's trailing --typescript, which would be taken as the value.
        const result = ws.run(cli, ["diagnostics", "packages/app", "--compiler", modeB, "--fixture-marker"]);
        assert.equal(result.status, 1);
        assert.match(result.output, /Missing value for --fixture-marker/);
    });

    test("--compiler does-not-exist lists every candidate it tried", () => {
        const result = ws.diagnostics("packages/app", "--compiler", "does-not-exist");
        assert.equal(result.status, 1);
        assert.match(result.output, /Could not find the compiler adapter "does-not-exist"/);
        assert.match(result.output, /package "@push-based\/tsc-diagnostics-does-not-exist": not found/);
        assert.match(result.output, /package "does-not-exist": not found/);
        assert.ok(result.output.includes(`path ${path.join(realRoot, "does-not-exist")}: not found`), result.output);
    });

    test("expected errors print one message without a stack trace", () => {
        const stackLine = /^\s+at /m;
        const cases = [
            [["--compiler", "does-not-exist"], /^Could not find the compiler adapter "does-not-exist"/],
            [["--no-such-flag"], /Unknown option: --no-such-flag/],
            [["--name", "a/b"], /Invalid --name "a\/b"/],
            [["--output-dir", "x", "-o", "y"], /--output-dir and -o\/--output-base cannot be combined/],
        ];
        for (const [args, message] of cases) {
            const result = ws.diagnostics("packages/app", ...args);
            assert.equal(result.status, 1, args.join(" "));
            assert.match(result.stderr, message);
            assert.doesNotMatch(result.output, /Unhandled error/, args.join(" "));
            assert.doesNotMatch(result.output, stackLine, args.join(" "));
        }
    });

    test("an adapter can throw a UsageError; any other error keeps its stack trace", () => {
        const adapter = (name, error) => [
            "module.exports = {",
            `    name: ${JSON.stringify(name)},`,
            "    supportsBuild: false,",
            "    supportsTrace: false,",
            `    run: async () => { ${error} },`,
            "};",
        ].join("\n");
        // Created by name, as an adapter would without importing this package.
        ws.write("adapters/usage.cjs", adapter("usage", 'const e = new Error("set FOO first"); e.name = "UsageError"; throw e;'));
        ws.write("adapters/bug.cjs", adapter("bug", 'throw new Error("adapter bug");'));

        const usage = ws.diagnostics("packages/app", "--compiler", path.join(ws.root, "adapters", "usage.cjs"));
        assert.equal(usage.status, 1);
        assert.match(usage.stderr, /^set FOO first$/m);
        assert.doesNotMatch(usage.output, /Unhandled error|^\s+at /m);

        const bug = ws.diagnostics("packages/app", "--compiler", path.join(ws.root, "adapters", "bug.cjs"));
        assert.equal(bug.status, 1);
        assert.match(bug.stderr, /Unhandled error: Error: adapter bug/);
        assert.match(bug.stderr, /^\s+at /m);
    });

    test("UsageError is exported", () => {
        const { UsageError } = require(dist);
        const error = new UsageError("message");
        assert.ok(error instanceof Error);
        assert.equal(error.name, "UsageError");
        assert.equal(error.message, "message");
    });

    test("an adapter package named @push-based/tsc-diagnostics-<name> is found from the working directory", () => {
        // CommonJS with `exports.adapter`: import() exposes it as default.adapter.
        ws.write("node_modules/@push-based/tsc-diagnostics-canned/package.json", JSON.stringify({
            name: "@push-based/tsc-diagnostics-canned",
            version: "0.0.0",
            main: "index.js",
        }));
        ws.write("node_modules/@push-based/tsc-diagnostics-canned/index.js", [
            "exports.adapter = {",
            '    name: "canned",',
            "    supportsBuild: false,",
            "    supportsTrace: false,",
            "    run: async () => ({ command: ['canned'], exitCode: 0, signal: null, stdout: 'Files:   7\\n', stderr: '' }),",
            "};",
        ].join("\n"));
        const outputDir = freshOutputDir("package");
        const result = ws.diagnostics("packages/app", "--compiler", "canned", "--output-dir", outputDir);
        assert.equal(result.status, 0, result.output);
        const report = readJson(onlyReport(outputDir));
        assert.equal(report.compiler, "canned");
        assert.equal(report.metrics.files.value, 7);
    });

    test("an ES module adapter package that only exports the import condition is found", () => {
        // require.resolve() fails for it (ERR_PACKAGE_PATH_NOT_EXPORTED); import() loads it.
        ws.write("node_modules/@push-based/tsc-diagnostics-esm-only/package.json", JSON.stringify({
            name: "@push-based/tsc-diagnostics-esm-only",
            version: "0.0.0",
            type: "module",
            // Two patterns with the same prefix: Node.js takes the longer one when both match.
            exports: {
                ".": { import: "./lib/index.js" },
                "./features/*": { import: "./lib/features/*.js" },
                "./features/*.js": { import: "./lib/specific/*.js" },
            },
        }));
        const adapterSource = (name, files) => [
            "export default {",
            `    name: "${name}",`,
            "    supportsBuild: false,",
            "    supportsTrace: false,",
            `    run: async () => ({ command: ['${name}'], exitCode: 0, signal: null, stdout: 'Files:   ${files}\\n', stderr: '' }),`,
            "};",
        ].join("\n");
        ws.write("node_modules/@push-based/tsc-diagnostics-esm-only/lib/index.js", adapterSource("esm-only", 9));
        ws.write("node_modules/@push-based/tsc-diagnostics-esm-only/lib/features/other.js", adapterSource("esm-feature", 11));
        ws.write("node_modules/@push-based/tsc-diagnostics-esm-only/lib/specific/other.js", adapterSource("esm-specific", 13));

        const outputDir = freshOutputDir("esm-only");
        const result = ws.diagnostics("packages/app", "--compiler", "esm-only", "--output-dir", outputDir);
        assert.equal(result.status, 0, result.output);
        const report = readJson(onlyReport(outputDir));
        assert.equal(report.compiler, "esm-only");
        assert.equal(report.metrics.files.value, 9);

        // A subpath that the package exports through a pattern.
        const featureDir = freshOutputDir("esm-feature");
        const feature = ws.diagnostics(
            "packages/app",
            "--compiler", "@push-based/tsc-diagnostics-esm-only/features/other",
            "--output-dir", featureDir,
        );
        assert.equal(feature.status, 0, feature.output);
        assert.equal(readJson(onlyReport(featureDir)).compiler, "esm-feature");

        // Both patterns match "features/other.js"; the longer pattern ("./features/*.js") wins.
        const specificDir = freshOutputDir("esm-specific");
        const specific = ws.diagnostics(
            "packages/app",
            "--compiler", "@push-based/tsc-diagnostics-esm-only/features/other.js",
            "--output-dir", specificDir,
        );
        assert.equal(specific.status, 0, specific.output);
        assert.equal(readJson(onlyReport(specificDir)).compiler, "esm-specific");

        // A subpath that is not exported is still reported as such.
        const missing = ws.diagnostics("packages/app", "--compiler", "@push-based/tsc-diagnostics-esm-only/internal");
        assert.equal(missing.status, 1);
        assert.match(missing.output, /Could not find the compiler adapter/);
        assert.match(missing.output, /is not defined by "exports"/);
    });

    test("an adapter with both run and resolveCli is rejected", () => {
        const result = ws.diagnostics("packages/app", "--compiler", path.join(fixtures, "both-modes.cjs"));
        assert.equal(result.status, 1);
        assert.match(result.output, /Invalid compiler adapter from .*both-modes\.cjs: implement either `run` \(Mode B\) or `resolveCli` \(Mode A\), not both\./);
    });

    test("an adapter may not declare an option core already has", () => {
        const result = ws.diagnostics("packages/app", "--compiler", path.join(fixtures, "reserved-option.cjs"));
        assert.equal(result.status, 1);
        assert.match(result.output, /option "--trace" is already a tsc-diagnostics option/);
    });

    test("several target roots share one adapter", () => {
        const outputBase = freshOutputDir("multi");
        const result = ws.diagnostics("packages/app", "packages/lib", "--compiler", modeB, "-o", outputBase);
        assert.equal(result.status, 0, result.output);
        const reports = reportsIn(path.join(outputBase, "ts-diagnostics")).map(readJson);
        assert.deepEqual(reports.map((report) => report.compiler), ["fixture-mode-b", "fixture-mode-b"]);
    });
});

describe("report schema versions 1 and 2", () => {
    const mixed = path.join(ws.root, "mixed");

    function writeVersion1Report() {
        const file = path.join(mixed, "old", "app-ts-diagnostics.json");
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify({
            schemaVersion: 1,
            mode: "diagnostics",
            targetRoot: path.join(ws.root, "packages", "old-app"),
            targetName: "app",
            generatedAt: "2026-01-01T00:00:00.000Z",
            command: [],
            cwd: path.join(ws.root, "packages", "old-app"),
            startedAt: "2026-01-01T00:00:00.000Z",
            finishedAt: "2026-01-01T00:00:00.000Z",
            durationMs: 100,
            exitCode: 0,
            signal: null,
            metrics: { files: { raw: "5", value: 5, unit: "count" } },
            stdout: "",
            stderr: "",
        }));
        const unsupported = path.join(mixed, "future", "app-ts-diagnostics.json");
        fs.mkdirSync(path.dirname(unsupported), { recursive: true });
        fs.writeFileSync(unsupported, JSON.stringify({ schemaVersion: 3, targetName: "app", metrics: {} }));
    }

    writeVersion1Report();
    const newRun = ws.diagnostics("packages/app", "--output-dir", path.join(mixed, "new"));

    test("aggregate reads both and shows the compiler", () => {
        assert.equal(newRun.status, 0, newRun.output);
        const { result, aggregated } = ws.aggregate("mixed");
        assert.equal(aggregated.schemaVersion, 1);
        assert.deepEqual(aggregated.reports.map((report) => report.schemaVersion).sort(), [1, 2]);
        assert.match(result.stdout, /Compiler/);
        assert.match(result.output, /Skipping .*future.*schemaVersion 3 is not supported \(supported: 1, 2\)/);
    });

    test("the aggregate HTML shows the compiler of a version 1 report as tsc", () => {
        const { html } = ws.aggregate("mixed");
        assert.ok(html.includes('["Compiler", report.compiler ?? "tsc"]'));
    });

    test("the aggregate HTML names the compiler and mode of each report", () => {
        const { html } = ws.aggregate("mixed");
        const start = html.indexOf("function metricsSourceCommand(");
        const end = html.indexOf("function reportLabel(");
        assert.ok(start > 0 && end > start, "helpers found in the HTML report");
        const context = {
            reports: [
                { mode: "diagnostics" },
                { mode: "extendedDiagnostics", compiler: "tsc" },
                { mode: "extendedDiagnostics", compiler: "my-compiler" },
                { mode: "diagnostics" },
            ],
        };
        vm.runInNewContext(`${html.slice(start, end)}\nresult = [metricsSourceCommand(reports[2]), runCommandsLabel(reports)];`, context);
        assert.deepEqual([...context.result], [
            "my-compiler --extendedDiagnostics",
            "tsc --diagnostics, tsc --extendedDiagnostics, my-compiler --extendedDiagnostics",
        ]);
        assert.ok(html.includes('document.getElementById("detailMetricsSource").textContent = metricsSourceCommand(report);'));
        assert.ok(html.includes('document.getElementById("runCommands").textContent = runCommandsLabel(currentDetailReports);'));
    });

    test("compare reads both", () => {
        const compareOut = path.join(ws.root, "out", "mixed-compare");
        const result = ws.run(cli, ["compare", "mixed", "-n", "app", "-o", compareOut]);
        assert.equal(result.status, 0, result.output);
        assert.match(result.output, /Collected 2 report\(s\) for "app"/);
        assert.match(result.output, /schemaVersion 3 is not supported/);
        const json = fs.readdirSync(compareOut).find((file) => file.endsWith(".json"));
        const compared = readJson(path.join(compareOut, json));
        assert.equal(compared.schemaVersion, 1);
        assert.deepEqual(compared.reports.map((report) => report.schemaVersion), [1, 2]);
    });
});

describe("runDiagnostics API", () => {
    /** Runs `body` (an async function of `api`) in a fresh Node process. */
    function runApi(body, resultFile) {
        const script = [
            `const api = require(${JSON.stringify(dist)});`,
            `(${body})(api).then(`,
            `  (value) => require("node:fs").writeFileSync(${JSON.stringify(resultFile)}, JSON.stringify(value)),`,
            `  (error) => require("node:fs").writeFileSync(${JSON.stringify(resultFile)}, JSON.stringify({ rejected: error.message })),`,
            ");",
        ].join("\n");
        return run("-e", [script], { cwd: ws.root });
    }

    test("is exported with the adapter-related helpers", () => {
        const api = require(dist);
        assert.equal(typeof api.runDiagnostics, "function");
        assert.equal(typeof api.parseDiagnostics, "function");
    });

    test("quiet: returns the result and existing file paths, and prints nothing", () => {
        const resultFile = path.join(ws.root, "out", "api-quiet.json");
        const outputDir = freshOutputDir("api-quiet");
        const body = `async (api) => {
            const { result, files } = await api.runDiagnostics({
                targetRoot: "packages/app",
                typescriptPath: ${JSON.stringify(typescriptPath)},
                outputDir: ${JSON.stringify(outputDir)},
                quiet: true,
            });
            return { result, files, exitCode: process.exitCode ?? null };
        }`;
        const child = runApi(body, resultFile);
        assert.equal(child.status, 0, child.output);
        assert.equal(child.stdout, "");
        assert.equal(child.stderr, "");

        const { result, files, exitCode } = readJson(resultFile);
        assert.equal(exitCode, null);
        assert.equal(result.compiler, "tsc");
        assert.equal(result.schemaVersion, 2);
        assert.equal(result.exitCode, 0);
        assert.ok(result.metrics.files.value > 0);
        assert.ok(fs.existsSync(files.json));
        assert.ok(fs.existsSync(files.html));
        assert.equal(path.dirname(files.json), files.outputDir);
        assert.equal(path.dirname(files.outputDir), outputDir);
        assert.deepEqual(readJson(files.json), result);
    });

    test("resolves on a failing compile and takes an adapter object", () => {
        const resultFile = path.join(ws.root, "out", "api-object.json");
        const body = `async (api) => {
            const adapter = require(${JSON.stringify(modeB)});
            const { result, files } = await api.runDiagnostics({
                targetRoot: "packages/app",
                compiler: adapter,
                adapterOptions: { "fixture-fail": "compile" },
                reportFormat: null,
                outputDir: ${JSON.stringify(freshOutputDir("api-object"))},
                quiet: true,
            });
            return { result, files, exitCode: process.exitCode ?? null };
        }`;
        const child = runApi(body, resultFile);
        assert.equal(child.status, 0, child.output);
        assert.equal(child.stdout, "");
        const { result, files, exitCode } = readJson(resultFile);
        assert.equal(exitCode, null);
        assert.equal(result.exitCode, 2);
        assert.equal(result.compiler, "fixture-mode-b");
        assert.equal(files.html, undefined);
        assert.ok(fs.existsSync(files.json));
    });

    test("rejects bad options before anything is written", () => {
        const resultFile = path.join(ws.root, "out", "api-reject.json");
        const outputDir = freshOutputDir("api-reject");
        const body = `async (api) => api.runDiagnostics({
            targetRoot: "packages/app",
            adapterOptions: { "no-emit": true },
            outputDir: ${JSON.stringify(outputDir)},
            quiet: true,
        })`;
        const child = runApi(body, resultFile);
        assert.equal(child.status, 0, child.output);
        assert.deepEqual(readJson(resultFile), {
            rejected: 'The "tsc" compiler adapter has no option "no-emit" (it declares no options).',
        });
        assert.equal(fs.existsSync(outputDir), false);
    });

    test("rejects when the compiler cannot be found and leaves no run folder", () => {
        const resultFile = path.join(ws.root, "out", "api-no-tsc.json");
        const outputDir = freshOutputDir("api-no-tsc");
        const body = `async (api) => api.runDiagnostics({
            targetRoot: "packages/app",
            typescriptPath: "does-not-exist",
            outputDir: ${JSON.stringify(outputDir)},
            quiet: true,
        })`;
        // From a folder without node_modules, so no TypeScript is found.
        const isolated = path.join(require("node:os").tmpdir(), `tsd-api-${process.pid}`);
        fs.mkdirSync(isolated, { recursive: true });
        try {
            const script = `(${body})(require(${JSON.stringify(dist)})).catch((error) => { require("node:fs").writeFileSync(${JSON.stringify(resultFile)}, error.message); })`;
            const child = run("-e", [script], { cwd: isolated });
            assert.equal(child.status, 0, child.output);
        } finally {
            fs.rmSync(isolated, { recursive: true, force: true });
        }
        assert.match(fs.readFileSync(resultFile, "utf8"), /Could not find the TypeScript compiler/);
        assert.deepEqual(fs.readdirSync(outputDir), []);
    });
});
