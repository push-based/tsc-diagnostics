"use strict";

const { after, describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const { cli, dist, typescriptPath, createWorkspace, removeTempFolders } = require("./helpers");

const sweepAdapter = path.join(__dirname, "fixtures", "sweep", "sweep-adapter.cjs");

const ws = createWorkspace();
after(removeTempFolders);

// A small project that emits into build/ (which a sweep must never create).
ws.write("app/tsconfig.json", JSON.stringify({
    compilerOptions: {
        strict: true,
        target: "es2020",
        module: "commonjs",
        declaration: true,
        skipLibCheck: true,
        outDir: "build",
        types: [],
    },
    include: ["src"],
}, null, 2));
ws.write("app/src/index.ts", "export const value: number = 1;\nexport function unused(): number {\n    const local = 2;\n    return value;\n}\n");
ws.write("app/src/helper.js", "exports.helper = function helper() { return 1; };\n");

const appRoot = path.join(ws.root, "app");
// Paths reported by the CLI are real paths (on macOS the temp folder is a
// symlink: /var -> /private/var).
const realAppRoot = fs.realpathSync(appRoot);

let counter = 0;

/** Usage errors print their message alone: no "Unhandled error:", no stack trace. */
function assertNoStackTrace(output) {
    assert.doesNotMatch(output, /Unhandled error|^\s+at /m);
}

/** Writes a variants file and returns its path. */
function variantsFile(variants) {
    counter += 1;
    const file = path.join(ws.root, `variants-${counter}.json`);
    fs.writeFileSync(file, JSON.stringify(variants, null, 2));
    return file;
}

function freshOutputDir(label) {
    counter += 1;
    return path.join(ws.root, "out", `${label}-${counter}`);
}

function sweep(...args) {
    return ws.run(cli, ["sweep", ...args]);
}

function tscSweep(...args) {
    return sweep(...args, "--typescript", typescriptPath, "--no-warmup");
}

function readJson(file) {
    return JSON.parse(fs.readFileSync(file, "utf8"));
}

function readSummary(outputDir) {
    return readJson(path.join(outputDir, "sweep-summary.json"));
}

function leftoverConfigs(folder = appRoot) {
    return fs.readdirSync(folder).filter((file) => file.startsWith("tsconfig.tsd-sweep-"));
}

function assertProjectUntouched() {
    assert.deepEqual(leftoverConfigs(), [], "no temporary tsconfig is left");
    assert.equal(fs.existsSync(path.join(appRoot, "build")), false, "the project's outDir was not created");
    assert.equal(fs.existsSync(path.join(appRoot, "ts-diagnostics")), false, "nothing written into the default output folder");
}

/** Every run report (`<run>/<name>-ts-diagnostics.json`) below a sweep folder. */
function runReports(outputDir) {
    return fs.readdirSync(outputDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .flatMap((entry) => fs.readdirSync(path.join(outputDir, entry.name))
            .filter((file) => file.endsWith("-ts-diagnostics.json"))
            .map((file) => path.join(outputDir, entry.name, file)));
}

function readLog(file) {
    return fs.readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line));
}

describe("sweep command", () => {
    test("baseline plus variants: run reports with notes, one compare report, both summary files", () => {
        const outputDir = freshOutputDir("basic");
        const result = tscSweep(
            "app",
            "--variants", variantsFile([
                { name: "allowJs=true", override: { allowJs: true }, category: "measure", impact: "Adds the JS file." },
                { name: "removeComments=true", override: { removeComments: true }, category: "measure" },
                { name: "incremental", override: { incremental: true }, category: "measure" },
                { name: "editor options", category: "skip", kind: "editor", reason: "Editors only." },
            ]),
            "--output-dir", outputDir,
        );

        assert.equal(result.status, 0, result.output);
        assertProjectUntouched();

        const summary = readSummary(outputDir);
        assert.equal(summary.schemaVersion, 1);
        assert.equal(summary.compiler, "tsc");
        assert.equal(summary.emit, true);
        assert.equal(summary.target.name, "app-sweep");
        assert.equal(summary.target.project, path.join(realAppRoot, "tsconfig.json"));
        assert.equal(summary.rules.minFilesRatio, 0.5);
        assert.equal(summary.baseline.status, "ok");
        assert.equal(summary.baseline.delta, null);

        assert.deepEqual(
            summary.variants.map((row) => [row.name, row.status]),
            [
                ["allowJs=true", "ok"],
                ["removeComments=true", "ok"],
                ["incremental (cold)", "ok"],
                ["incremental (warm)", "ok"],
                ["editor options", "skipped"],
            ],
        );

        const allowJs = summary.variants[0];
        assert.equal(allowJs.impact, "Adds the JS file.");
        assert.equal(allowJs.files, summary.baseline.files + 1);
        assert.deepEqual(allowJs.delta.files, { absolute: 1, percent: allowJs.delta.files.percent });
        assert.ok(allowJs.delta.files.percent > 0);
        assert.equal(summary.variants[1].delta.files.absolute, 0);
        for (const key of ["programTime", "checkTime", "emitTime", "totalTime"]) {
            assert.equal(typeof allowJs[key], "number", key);
            assert.equal(typeof allowJs.delta[key].absolute, "number", key);
        }

        const skipped = summary.variants[4];
        assert.equal(skipped.kind, "editor");
        assert.equal(skipped.reason, "Editors only.");
        assert.equal(skipped.report, null);
        assert.equal(skipped.totalTime, null);

        // One report per run, all with the same name and the variant as note.
        const reports = runReports(outputDir).map(readJson);
        assert.equal(reports.length, 5);
        assert.ok(reports.every((report) => report.targetName === "app-sweep"));
        assert.deepEqual(
            reports.map((report) => report.note).sort(),
            ["allowJs=true", "baseline", "incremental (cold)", "incremental (warm)", "removeComments=true"],
        );
        assert.equal(readJson(path.join(outputDir, summary.variants[0].report)).note, "allowJs=true");

        const htmlFiles = fs.readdirSync(outputDir).filter((file) => /^app-sweep-compare-.*\.html$/.test(file));
        assert.equal(htmlFiles.length, 1);
        assert.equal(summary.compare.html, htmlFiles[0]);
        assert.equal(readJson(path.join(outputDir, summary.compare.json)).reports.length, 5);

        const csv = fs.readFileSync(path.join(outputDir, "sweep-summary.csv"), "utf8");
        const csvLines = csv.trimEnd().split("\r\n");
        assert.equal(csvLines.length, 1 + 1 + 5);
        assert.match(csvLines[0], /^name,status,reason,impact,kind,override,exitCode,compileErrors,files,programTime,/);
        assert.match(csvLines[1], /^baseline,ok,/);
        // RFC 4180: a field with quotes is quoted and its quotes doubled.
        assert.match(csvLines[2], /^allowJs=true,ok,,Adds the JS file\.,,"\{""allowJs"":true\}",0,0,/);
        assert.match(csvLines[6], /^editor options,skipped,Editors only\.,,editor,,,,,,,,,/);

        assert.match(result.stdout, /Sweep summary/);
        assert.match(result.stdout, /\[1\/5\] baseline/);
    });

    test("statuses: a config error is rejected, a new compile error is failed, an existing value is unchanged", () => {
        const outputDir = freshOutputDir("statuses");
        const result = tscSweep(
            "app",
            "--variants", variantsFile([
                { name: "module=nope", override: { module: "nope" }, category: "measure" },
                { name: "noUnusedLocals=true", override: { noUnusedLocals: true }, category: "measure" },
                { name: "skipLibCheck=true", override: { skipLibCheck: true }, category: "measure" },
            ]),
            "--output-dir", outputDir,
        );

        assert.equal(result.status, 0, result.output);
        assertProjectUntouched();

        const [invalid, unused, unchanged] = readSummary(outputDir).variants;
        assert.equal(invalid.status, "rejected");
        assert.match(invalid.reason, /^config error: TS6046: Argument for '--module' option must be/);
        assert.equal(invalid.delta, null);

        // TS6133 is attached to a source position: a compile error, not a config error.
        assert.equal(unused.status, "failed");
        assert.match(unused.reason, /^1 compile error \(baseline: 0\)$/);

        assert.equal(unchanged.status, "unchanged");
        assert.equal(unchanged.report, null);
    });

    test("--only keeps matching variants; the baseline always runs", () => {
        const outputDir = freshOutputDir("only");
        const result = tscSweep(
            "app",
            "--variants", variantsFile([
                { name: "allowJs=true", override: { allowJs: true }, category: "measure" },
                { name: "removeComments=true", override: { removeComments: true }, category: "measure" },
                { name: "sourceMap=true", override: { sourceMap: true }, category: "measure" },
            ]),
            "--only", "allow,Map",
            "--output-dir", outputDir,
        );

        assert.equal(result.status, 0, result.output);
        const summary = readSummary(outputDir);
        assert.equal(summary.baseline.status, "ok");
        assert.deepEqual(summary.variants.map((row) => row.name), ["allowJs=true", "sourceMap=true"]);
        assert.equal(runReports(outputDir).length, 3);
    });

    test("--only that matches nothing fails before any compile", () => {
        const outputDir = freshOutputDir("only-none");
        const result = tscSweep("app", "--only", "nothing-like-this", "--output-dir", outputDir);

        assert.equal(result.status, 1);
        assert.match(result.output, /--only nothing-like-this matches no variant/);
        assertNoStackTrace(result.output);
        assert.equal(fs.existsSync(outputDir), false);
    });

    test("an invalid --variants file fails before any compile and names the entry", () => {
        const outputDir = freshOutputDir("bad-variants");
        const result = tscSweep(
            "app",
            "--variants", variantsFile([
                { name: "fine", override: { skipLibCheck: false }, category: "measure" },
                { name: "broken", override: { skipLibCheck: false }, category: "sometimes" },
            ]),
            "--output-dir", outputDir,
        );

        assert.equal(result.status, 1);
        assert.match(result.output, /entry 2 \("broken"\): "category" must be "measure" or "skip"/);
        assertNoStackTrace(result.output);
        assert.equal(fs.existsSync(outputDir), false);
        assertProjectUntouched();

        const notJson = path.join(ws.root, "not-json.json");
        fs.writeFileSync(notJson, "{ nope");
        const second = tscSweep("app", "--variants", notJson, "--output-dir", outputDir);
        assert.equal(second.status, 1);
        assert.match(second.output, /not valid JSON/);
        assertNoStackTrace(second.output);
        assert.equal(fs.existsSync(outputDir), false);
    });

    test("--build is rejected", () => {
        const result = tscSweep("app", "--build");

        assert.equal(result.status, 1);
        assert.match(result.output, /sweep does not support --build/);
        assertNoStackTrace(result.output);
        assertProjectUntouched();
    });

    test("arguments after -- that would replace the tsconfig or move the output are rejected", () => {
        // A response file could set any of these options, so it is rejected
        // wherever the compiler would read it: on its own and after an
        // option that takes no value or another kind of value.
        ws.write("app/arguments.txt", "--outDir hijacked\n");
        const rejected = [
            [["--project", "tsconfig.json"], "--project"],
            [["-p", "tsconfig.json"], "-p"],
            [["--outDir", "build"], "--outDir"],
            [["-OUTFILE", "build/bundle.js"], "-OUTFILE"],
            [["--declarationDir=build/types"], "--declarationDir=build/types"],
            [["--noEmit", "--tsBuildInfoFile", "build/app.tsbuildinfo"], "--tsBuildInfoFile"],
            [["--build"], "--build"],
            [["@arguments.txt"], "@arguments.txt"],
            [["--listFiles", "@arguments.txt"], "@arguments.txt"],
            [["--noEmit", "false", "@arguments.txt"], "@arguments.txt"],
            [["--types", "@scope/name", "@arguments.txt"], "@arguments.txt"],
        ];

        for (const [extraArgs, flag] of rejected) {
            const result = tscSweep("app", "--", ...extraArgs);

            assert.equal(result.status, 1, extraArgs.join(" "));
            assert.ok(result.output.includes(`sweep does not accept "${flag}" after --`), result.output);
            assertNoStackTrace(result.output);
        }
        assertProjectUntouched();

        const { findRejectedExtraArgument } = require(path.join(dist, "sweep.js"));
        fs.rmSync(path.join(appRoot, "arguments.txt"));
        assert.equal(fs.existsSync(path.join(appRoot, "hijacked")), false);
        const acceptedArguments = [
            [],
            ["--noEmit"],
            ["--listFiles", "--types", "@scope/name"],
            ["--jsxImportSource", "@scope/jsx", "-customConditions", "@scope/source"],
            ["--rootDir", "src"],
        ];
        for (const accepted of acceptedArguments) {
            assert.equal(findRejectedExtraArgument(accepted), undefined, accepted.join(" "));
        }
    });

    test("the warm-up run is not recorded", () => {
        const outputDir = freshOutputDir("warmup");
        const result = sweep(
            "app",
            "--typescript", typescriptPath,
            "--variants", variantsFile([{ name: "removeComments=true", override: { removeComments: true }, category: "measure" }]),
            "--output-dir", outputDir,
        );

        assert.equal(result.status, 0, result.output);
        assert.match(result.stdout, /warm-up .* \(not recorded\)/);
        assert.equal(runReports(outputDir).length, 2);
        assertProjectUntouched();
    });

    test("main usage lists sweep, and sweep --help prints its usage", () => {
        assert.match(ws.run(cli, ["--help"]).stdout, /^\s+sweep\s+/m);
        const help = sweep("--help");
        assert.equal(help.status, 0);
        assert.match(help.stdout, /tsc-diagnostics sweep <target-root>/);
        assert.match(help.stdout, /--variants <file\.json>/);
    });
});

describe("sweep with a compiler adapter", () => {
    function adapterSweep(variants, ...args) {
        const outputDir = freshOutputDir("adapter");
        const log = path.join(ws.root, `adapter-log-${counter}.jsonl`);
        const result = sweep(
            "app",
            "--compiler", sweepAdapter,
            "--fixture-log", log,
            "--no-warmup",
            "--variants", variantsFile(variants),
            "--output-dir", outputDir,
            ...args,
        );
        return { result, outputDir, log };
    }

    test("works without tsc: far fewer files and collapsed emit are rejected", () => {
        const { result, outputDir, log } = adapterSweep([
            { name: "few files", override: { fixtureFewFiles: true }, category: "measure" },
            { name: "no emit", override: { fixtureNoEmit: true }, category: "measure" },
            { name: "same", override: { fixtureSame: true }, category: "measure" },
        ]);

        assert.equal(result.status, 0, result.output);
        assertProjectUntouched();

        const summary = readSummary(outputDir);
        assert.equal(summary.compiler, "fixture-sweep");
        assert.equal(summary.baseline.files, 100);

        const [few, noEmit, same] = summary.variants;
        assert.equal(few.status, "rejected");
        assert.match(few.reason, /compiled 10 files, less than 50% of the baseline's 100/);
        assert.equal(noEmit.status, "rejected");
        assert.match(noEmit.reason, /emit time collapsed/);
        assert.equal(same.status, "ok");
        assert.deepEqual(same.delta.totalTime, { absolute: 0, percent: 0 });

        // Every temporary tsconfig sat next to the target tsconfig, existed
        // during the run, extended it and redirected the output.
        const runs = readLog(log);
        assert.equal(runs.length, 4);
        for (const run of runs) {
            assert.equal(path.dirname(run.project), realAppRoot);
            assert.match(path.basename(run.project), /^tsconfig\.tsd-sweep-[a-z0-9-]+-\d+-[0-9a-f]{8}\.json$/);
            assert.equal(run.exists, true);
            assert.equal(run.config.extends, "./tsconfig.json");
            assert.ok(!path.resolve(run.config.compilerOptions.outDir).startsWith(realAppRoot));
            assert.equal(run.config.compilerOptions.incremental, false);
        }
        // The project's own outDir is excluded, as TypeScript does by default.
        assert.deepEqual(runs[0].config.exclude.map((dir) => path.resolve(dir)), [path.join(realAppRoot, "build")]);
        assert.equal(runs[1].config.compilerOptions.fixtureFewFiles, true);
    });

    test("--no-emit sets noEmit, passes the adapter's no-emit flag, and skips emit-only variants", () => {
        const { result, outputDir, log } = adapterSweep(
            [
                { name: "removeComments=true", override: { removeComments: true }, category: "measure" },
                { name: "same", override: { fixtureSame: true }, category: "measure" },
            ],
            "--no-emit",
        );

        assert.equal(result.status, 0, result.output);
        const summary = readSummary(outputDir);
        assert.equal(summary.emit, false);
        assert.equal(summary.variants[0].status, "skipped");
        assert.match(summary.variants[0].reason, /only changes emitted output; this sweep does not emit/);
        assert.equal(summary.variants[1].status, "ok");

        const runs = readLog(log);
        assert.equal(runs.length, 2);
        assert.ok(runs.every((run) => run.config.compilerOptions.noEmit === true && run.noEmitOption === true));
    });

    test("a baseline with compile errors stays the reference, and the sweep exits 1", () => {
        const { result, outputDir } = adapterSweep(
            [{ name: "same", override: { fixtureSame: true }, category: "measure" }],
            "--fixture-errors", "2",
        );

        assert.equal(result.status, 1, result.output);
        assert.match(result.stderr, /The baseline failed/);
        const summary = readSummary(outputDir);
        assert.equal(summary.baseline.status, "failed");
        assert.equal(summary.baseline.compileErrors, 2);
        assert.equal(summary.variants[0].status, "ok");
    });

    test("a variant that throws is skipped; a baseline that throws stops the sweep; no temporary tsconfig is left", () => {
        const first = adapterSweep([
            { name: "throws", override: { fixtureThrow: true }, category: "measure" },
            { name: "same", override: { fixtureSame: true }, category: "measure" },
        ]);

        assert.equal(first.result.status, 0, first.result.output);
        const [thrown, same] = readSummary(first.outputDir).variants;
        assert.equal(thrown.status, "skipped");
        assert.match(thrown.reason, /the run could not start: fixture run failed on purpose/);
        assert.equal(same.status, "ok");
        assertProjectUntouched();

        const second = adapterSweep(
            [{ name: "same", override: { fixtureSame: true }, category: "measure" }],
            "--fixture-throw-all",
        );

        assert.equal(second.result.status, 1);
        assert.match(second.result.output, /fixture run failed on purpose/);
        assert.equal(fs.existsSync(path.join(second.outputDir, "sweep-summary.json")), false);
        assertProjectUntouched();
    });
});

describe("sweep temporary tsconfig", () => {
    const { buildRunConfig, loadTypeScriptForConfig, readTargetConfig } = require(path.join(dist, "sweep-tsconfig.js"));
    const runDirectory = path.join(ws.root, "run");
    const appConfig = path.join(appRoot, "tsconfig.json");
    /** What the sweep reads from a tsconfig with the TypeScript API. */
    const readInfo = (configPath) =>
        readTargetConfig(configPath, loadTypeScriptForConfig(path.dirname(configPath), typescriptPath));

    test("an outFile set by a variant is redirected like the target's own", () => {
        for (const outFile of [path.join(appRoot, "build", "bundle.js"), "build/bundle.js"]) {
            const { compilerOptions } = buildRunConfig(readInfo(appConfig), { module: "amd", outFile }, { runDirectory }, false);
            assert.equal(compilerOptions.outFile, path.join(runDirectory, "out", "emit", "bundle.js"));
            assert.equal(compilerOptions.outDir, undefined);
        }

        // Without the TypeScript API as well.
        const { compilerOptions } = buildRunConfig(
            { configPath: appConfig, unreadable: "no TypeScript package found" },
            { module: "amd", outFile: path.join(appRoot, "build", "bundle.js") },
            { runDirectory },
            false,
        );
        assert.equal(compilerOptions.outFile, path.join(runDirectory, "out", "emit", "bundle.js"));
    });

    test("a declarationDir or tsBuildInfoFile set by a variant does not point into the project", () => {
        const info = readInfo(appConfig);
        const types = path.join(appRoot, "build", "types");

        // The project emits declarations: they go to the run folder.
        assert.equal(
            buildRunConfig(info, { declarationDir: types }, { runDirectory }, false).compilerOptions.declarationDir,
            path.join(runDirectory, "out", "declarations"),
        );
        // No declarations in this run: the option is unset.
        assert.equal(
            buildRunConfig(info, { declaration: false, declarationDir: types }, { runDirectory }, false).compilerOptions.declarationDir,
            null,
        );

        const { compilerOptions } = buildRunConfig(
            info,
            { tsBuildInfoFile: path.join(appRoot, "build", "app.tsbuildinfo") },
            { runDirectory },
            false,
        );
        assert.equal(compilerOptions.incremental, false);
        assert.equal(compilerOptions.tsBuildInfoFile, null);
    });

    test("a variant that turns incremental off does not keep the target's tsBuildInfoFile", () => {
        ws.write("incremental/tsconfig.json", JSON.stringify({
            compilerOptions: { strict: true, incremental: true, tsBuildInfoFile: "build/app.tsbuildinfo", outDir: "build", types: [] },
            include: ["src"],
        }));
        const info = readInfo(path.join(ws.root, "incremental", "tsconfig.json"));

        // The baseline and a variant that says nothing about it: turned off.
        assert.deepEqual(
            (({ incremental, tsBuildInfoFile }) => ({ incremental, tsBuildInfoFile }))(buildRunConfig(info, {}, { runDirectory }, false).compilerOptions),
            { incremental: false, tsBuildInfoFile: null },
        );
        // A variant that turns it off itself: the file would be a config error (TS5111).
        for (const incremental of [false, null]) {
            const { compilerOptions } = buildRunConfig(info, { incremental }, { runDirectory }, false);
            assert.equal(compilerOptions.incremental, false);
            assert.equal(compilerOptions.tsBuildInfoFile, null);
        }
        // A variant that turns it on: the file goes to the run folder.
        assert.equal(
            buildRunConfig(info, { incremental: true }, { runDirectory }, false).compilerOptions.tsBuildInfoFile,
            path.join(runDirectory, "build.tsbuildinfo"),
        );
    });

    test("without the TypeScript API, the target's output folders stay excluded and its outFile is redirected", () => {
        // Options come from an extended file, with comments, a path relative
        // to that file and one relative to the target (${configDir}).
        ws.write("raw/tsconfig.base.json", [
            "{",
            "  // shared",
            '  "compilerOptions": { "declaration": true, "outDir": "dist", "declarationDir": "${configDir}/types", },',
            "}",
        ].join("\n"));
        ws.write("raw/app/tsconfig.json", JSON.stringify({ extends: "../tsconfig.base.json" }));
        ws.write("raw/app/tsconfig.excluded.json", JSON.stringify({ extends: "./tsconfig.json", exclude: ["old"] }));
        ws.write("raw/app/tsconfig.bundle.json", JSON.stringify({
            extends: ["./tsconfig.json"],
            compilerOptions: { module: "amd", outDir: null, outFile: "bundle/app.js" },
        }));
        const withoutApi = (name) =>
            readTargetConfig(path.join(ws.root, "raw", "app", name), { problem: "no TypeScript package found" });
        const emit = path.join(runDirectory, "out", "emit");

        // Moving outDir would make the compiler read the old output; it stays excluded.
        assert.deepEqual(buildRunConfig(withoutApi("tsconfig.json"), {}, { runDirectory }, false), {
            compilerOptions: { outDir: emit, declarationDir: null, tsBuildInfoFile: null },
            exclude: [path.join(ws.root, "raw", "dist"), path.join(ws.root, "raw", "app", "types")],
        });
        // The tsconfig has its own exclude: the compiler adds nothing by default, so neither does the sweep.
        assert.equal(buildRunConfig(withoutApi("tsconfig.excluded.json"), {}, { runDirectory }, false).exclude, undefined);
        // A bundle: outFile is redirected, the unset outDir is not excluded.
        assert.deepEqual(buildRunConfig(withoutApi("tsconfig.bundle.json"), {}, { runDirectory }, false), {
            compilerOptions: { outDir: emit, declarationDir: null, tsBuildInfoFile: null, outFile: path.join(emit, "bundle.js") },
            exclude: [path.join(ws.root, "raw", "app", "types")],
        });
    });

    test("without the TypeScript API, several extended files that share a base each count in full", () => {
        // first and second both extend common; first unsets what common sets.
        ws.write("diamond/common.json", JSON.stringify({
            compilerOptions: { module: "amd", outFile: "bundle/app.js", declarationDir: "types", types: [] },
        }));
        ws.write("diamond/first.json", JSON.stringify({
            extends: "./common.json",
            compilerOptions: { outFile: null, declarationDir: null },
        }));
        ws.write("diamond/second.json", JSON.stringify({ extends: "./common.json" }));
        ws.write("diamond/src/index.ts", "export const value = 1;\n");
        const emit = path.join(runDirectory, "out", "emit");
        const cases = [
            // The later file wins: second brings common's settings back.
            { order: ["./first.json", "./second.json"], set: true },
            // And here first unsets them again.
            { order: ["./second.json", "./first.json"], set: false },
        ];

        for (const { order, set } of cases) {
            const configPath = path.join(ws.root, "diamond", "tsconfig.json");
            ws.write("diamond/tsconfig.json", JSON.stringify({ extends: order, include: ["src"] }));

            // What the compiler itself reads from these files.
            const { options } = readInfo(configPath);
            assert.equal(options.outFile !== undefined, set, `the compiler, ${order.join(" then ")}`);
            assert.equal(options.declarationDir !== undefined, set, `the compiler, ${order.join(" then ")}`);

            const withoutApi = readTargetConfig(configPath, { problem: "no TypeScript package found" });
            assert.deepEqual(
                buildRunConfig(withoutApi, {}, { runDirectory }, false),
                set
                    ? {
                        compilerOptions: { outDir: emit, declarationDir: null, tsBuildInfoFile: null, outFile: path.join(emit, "bundle.js") },
                        exclude: [path.join(ws.root, "diamond", "types")],
                    }
                    : { compilerOptions: { outDir: emit, declarationDir: null, tsBuildInfoFile: null } },
                order.join(" then "),
            );
        }
    });

    test("an extends cycle does not hang the reading without the TypeScript API", () => {
        ws.write("cycle/a.json", JSON.stringify({ extends: "./b.json", compilerOptions: { outDir: "dist" } }));
        ws.write("cycle/b.json", JSON.stringify({ extends: "./a.json" }));
        const info = readTargetConfig(path.join(ws.root, "cycle", "a.json"), { problem: "no TypeScript package found" });

        assert.deepEqual(info.rawOutput, { outDir: path.join(ws.root, "cycle", "dist") });
    });

    test("on TypeScript 6 and later, a missing rootDir is set to the file system root", () => {
        const info = readInfo(appConfig);
        const root = path.parse(appRoot).root;
        const major = Number(info.ts.versionMajorMinor.split(".")[0]);

        // With the installed TypeScript.
        assert.equal(
            buildRunConfig(info, {}, { runDirectory }, false).compilerOptions.rootDir,
            major >= 6 ? root : undefined,
        );

        // As TypeScript 6, whatever is installed.
        const asVersion6 = { ...info, ts: Object.create(info.ts, { versionMajorMinor: { value: "6.0" } }) };
        assert.equal(buildRunConfig(asVersion6, {}, { runDirectory }, false).compilerOptions.rootDir, root);
        // A rootDir from the variant is kept.
        assert.equal(buildRunConfig(asVersion6, { rootDir: "src" }, { runDirectory }, false).compilerOptions.rootDir, "src");
    });

    test("the target's references are read, also from a tsconfig with comments and without the TypeScript API", () => {
        ws.write("refs-unit/lib/tsconfig.json", JSON.stringify({ compilerOptions: { composite: true } }));
        ws.write("refs-unit/app/tsconfig.json", [
            "{",
            '  // A comment, and a URL that is not one: "https://example.com/schema"',
            '  "$schema": "https://example.com/schema", /* block */',
            '  "compilerOptions": { "strict": true, },',
            '  "references": [{ "path": "../lib" }, { "path": "../lib/tsconfig.json", "circular": true, },],',
            "}",
        ].join("\n"));
        const configPath = path.join(ws.root, "refs-unit", "app", "tsconfig.json");
        const lib = path.join(ws.root, "refs-unit", "lib");
        const expected = [{ path: lib }, { path: path.join(lib, "tsconfig.json"), circular: true }];
        const normalized = (references) => references.map((reference) => ({ ...reference, path: path.resolve(reference.path) }));

        assert.deepEqual(normalized(readInfo(configPath).references), expected);

        const withoutApi = readTargetConfig(configPath, { problem: "no TypeScript package found" });
        assert.deepEqual(normalized(withoutApi.references), expected);
        assert.deepEqual(
            normalized(buildRunConfig(withoutApi, {}, { runDirectory }, false).references),
            expected,
        );
        // A tsconfig without references gets none.
        assert.equal(buildRunConfig(readInfo(appConfig), {}, { runDirectory }, false).references, undefined);
    });

    test("without the TypeScript API, outDir is redirected and declarationDir and tsBuildInfoFile are unset", () => {
        const config = buildRunConfig(
            { configPath: path.join(appRoot, "tsconfig.json"), unreadable: "no TypeScript package found" },
            { removeComments: true },
            { runDirectory },
            true,
        );

        assert.deepEqual(config, {
            compilerOptions: {
                removeComments: true,
                outDir: path.join(runDirectory, "out", "emit"),
                declarationDir: null,
                tsBuildInfoFile: null,
                noEmit: true,
            },
        });
    });
});

describe("sweep on real projects", () => {
    test("a root file that imports from outside its folder compiles in the baseline", () => {
        // TypeScript 6 needs a rootDir next to the redirected outDir (TS5011).
        // One derived from the root files alone ("src") fails with TS6059.
        ws.write("outside/tsconfig.json", JSON.stringify({
            compilerOptions: { strict: true, target: "es2020", module: "commonjs", types: [] },
            files: ["src/main.ts"],
        }));
        ws.write("outside/shared.ts", "export const shared = 1;\n");
        ws.write("outside/src/main.ts", 'import { shared } from "../shared";\nexport const main = shared;\n');
        const outputDir = freshOutputDir("outside");
        const result = tscSweep(
            "outside",
            "--variants", variantsFile([{ name: "removeComments=true", override: { removeComments: true }, category: "measure" }]),
            "--output-dir", outputDir,
        );

        assert.equal(result.status, 0, result.output);
        const summary = readSummary(outputDir);
        assert.equal(summary.baseline.status, "ok");
        assert.equal(summary.baseline.compileErrors, 0);
        assert.equal(summary.variants[0].status, "ok");
        assert.deepEqual(leftoverConfigs(path.join(ws.root, "outside")), []);
    });

    test("the target's project references apply to every run", () => {
        // The referenced project is not built. With the reference, tsc asks for
        // its output (TS6305), as it does for the project itself. Without it,
        // the run would compile the referenced sources and measure another program.
        ws.write("refs/lib/tsconfig.json", JSON.stringify({
            compilerOptions: { composite: true, strict: true, module: "commonjs", outDir: "dist", rootDir: "src", types: [] },
            include: ["src"],
        }));
        ws.write("refs/lib/src/index.ts", "export const lib = 1;\n");
        ws.write("refs/app/tsconfig.json", JSON.stringify({
            compilerOptions: { strict: true, module: "commonjs", outDir: "dist", rootDir: "..", types: [] },
            include: ["src"],
            references: [{ path: "../lib" }],
        }));
        ws.write("refs/app/src/main.ts", 'import { lib } from "../../lib/src/index";\nexport const main = lib;\n');
        const outputDir = freshOutputDir("refs");
        const log = path.join(ws.root, "refs-log.jsonl");

        // The temporary tsconfig repeats the reference with an absolute path.
        const viaAdapter = sweep(
            "refs/app",
            "--compiler", sweepAdapter,
            "--fixture-log", log,
            "--no-warmup",
            "--variants", variantsFile([{ name: "same", override: { fixtureSame: true }, category: "measure" }]),
            "--output-dir", freshOutputDir("refs-adapter"),
        );
        assert.equal(viaAdapter.status, 0, viaAdapter.output);
        const runs = readLog(log);
        assert.equal(runs.length, 2);
        for (const run of runs) {
            assert.deepEqual(
                run.config.references.map((reference) => path.resolve(reference.path)),
                [path.join(fs.realpathSync(ws.root), "refs", "lib")],
            );
        }

        // And tsc honours it.
        const result = tscSweep(
            "refs/app",
            "--variants", variantsFile([{ name: "removeComments=true", override: { removeComments: true }, category: "measure" }]),
            "--output-dir", outputDir,
        );
        assert.equal(result.status, 1, result.output);
        const baseline = runReports(outputDir).map(readJson).find((report) => report.note === "baseline");
        assert.match(JSON.stringify(baseline), /TS6305/);
        assert.equal(fs.existsSync(path.join(ws.root, "refs", "lib", "dist")), false, "the referenced project was not built");
    });
});

describe("runSweep API", () => {
    test("two sweeps at the same time on tsconfigs in one folder do not collide", async () => {
        const { runSweep } = require(path.join(dist, "index.js"));
        const options = (outputDir) => ({
            targetRoot: appRoot,
            compiler: require(sweepAdapter),
            variants: [
                { name: "same", override: { fixtureSame: true }, category: "measure" },
                { name: "incremental", override: { incremental: true }, category: "measure" },
            ],
            outputDir,
            quiet: true,
        });

        const outcomes = await Promise.all([
            runSweep(options(freshOutputDir("parallel"))),
            runSweep(options(freshOutputDir("parallel"))),
        ]);

        for (const outcome of outcomes) {
            assert.equal(outcome.exitCode, 0);
            // "same", then the cold and the warm run of "incremental".
            assert.deepEqual(outcome.summary.variants.map((variant) => variant.status), ["ok", "ok", "ok"]);
        }
        assertProjectUntouched();
    });

    test("returns the summary and file paths without printing", async () => {
        const { runSweep, DEFAULT_SWEEP_VARIANTS } = require(path.join(dist, "index.js"));
        const outputDir = freshOutputDir("api");
        const logs = [];
        const original = console.log;
        console.log = (...parts) => logs.push(parts.join(" "));
        let outcome;
        try {
            outcome = await runSweep({
                targetRoot: appRoot,
                compiler: require(sweepAdapter),
                variants: [{ name: "same", override: { fixtureSame: true }, category: "measure" }],
                outputDir,
                warmup: false,
                quiet: true,
            });
        } finally {
            console.log = original;
        }

        assert.deepEqual(logs, []);
        assert.equal(outcome.exitCode, 0);
        assert.equal(outcome.summary.variants[0].status, "ok");
        assert.equal(outcome.files.outputDir, outputDir);
        assert.ok(fs.existsSync(outcome.files.summaryJson));
        assert.ok(fs.existsSync(outcome.files.summaryCsv));
        assert.ok(fs.existsSync(outcome.files.compareHtml));
        assertProjectUntouched();

        // The default list has impact text on every measured variant and a reason on every skipped one.
        assert.ok(DEFAULT_SWEEP_VARIANTS.length > 10);
        for (const variant of DEFAULT_SWEEP_VARIANTS) {
            assert.ok(variant.category === "measure" ? variant.impact : variant.reason, variant.name);
        }
    });

    test("rejects extra arguments that would move the output", async () => {
        const { runSweep } = require(path.join(dist, "index.js"));
        await assert.rejects(
            runSweep({ targetRoot: appRoot, extraArgs: ["--outDir", "build"], quiet: true }),
            /sweep does not accept "--outDir" after --/,
        );
        assertProjectUntouched();
    });

    test("rejects invalid variants", async () => {
        const { runSweep } = require(path.join(dist, "index.js"));
        await assert.rejects(
            runSweep({ targetRoot: appRoot, variants: [{ name: "baseline", override: { a: 1 }, category: "measure" }] }),
            /"baseline" is reserved/,
        );
    });
});
