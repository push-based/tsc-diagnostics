// Tests for the Angular adapter. They run the root CLI (`dist/cli.js`, so the
// root package must be built) against the fixture library in
// test/fixtures/lib, where @angular/* resolves from this package's
// node_modules. The adapter is passed by absolute path, or as `angular`.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = join(packageRoot, "..", "..");
const cli = join(repoRoot, "dist", "cli.js");
const runner = join(packageRoot, "dist", "ngc-runner.js");
const fixture = join(packageRoot, "test", "fixtures", "lib");
const fixtureOutDir = join(fixture, "out");

const requireFromFixture = createRequire(join(fixture, "noop.js"));
const compilerCliPackageJson = requireFromFixture.resolve("@angular/compiler-cli/package.json");
// The TypeScript compiler-cli loads, which is the one the runner measures.
const tscScript = createRequire(compilerCliPackageJson).resolve("typescript/bin/tsc");
const typescriptVersion = createRequire(compilerCliPackageJson)("typescript/package.json").version;
const compilerCliVersion = JSON.parse(readFileSync(compilerCliPackageJson, "utf8")).version;

const { adapter, EMIT_DIR_PREFIX } = await import(pathToFileURL(join(packageRoot, "dist", "index.js")).href);
const core = createRequire(import.meta.url)(join(repoRoot, "dist", "index.js"));

const scratch = mkdtempSync(join(tmpdir(), "tsd-angular-test-"));
// os.tmpdir() of the CLI and runner processes: the adapter's temp emit
// folders land here, so the tests can check that none is left behind.
const childTemp = join(scratch, "tmp");
mkdirSync(childTemp);
const childEnv = { ...process.env, TMPDIR: childTemp, TEMP: childTemp, TMP: childTemp };

let outputCounter = 0;

after(() => {
    rmSync(scratch, { recursive: true, force: true });
});

function leftoverEmitDirs() {
    return readdirSync(childTemp).filter((name) => name.startsWith(EMIT_DIR_PREFIX));
}

/** Runs `tsc-diagnostics diagnostics <fixture> --compiler <adapter> ...args`. */
function diagnostics(args, { compiler = packageRoot, cwd = repoRoot, target = fixture } = {}) {
    const outputDir = join(scratch, `out-${++outputCounter}`);
    const result = spawnSync(
        process.execPath,
        [cli, "diagnostics", target, "--compiler", compiler, "--output-dir", outputDir, ...args],
        { cwd, env: childEnv, encoding: "utf8" },
    );
    const runs = existsSync(outputDir) ? readdirSync(outputDir) : [];
    const runDir = runs.length === 1 ? join(outputDir, runs[0]) : undefined;
    const jsonFile = runDir && readdirSync(runDir).find((name) => name.endsWith("-ts-diagnostics.json"));
    const report = jsonFile ? JSON.parse(readFileSync(join(runDir, jsonFile), "utf8")) : undefined;

    return { ...result, runDir, report };
}

/** Runs the runner script directly and returns the labels of its statistics. */
function runnerLabels(mode, noEmit) {
    const emitDir = mkdtempSync(join(scratch, "emit-"));
    const result = spawnSync(
        process.execPath,
        [
            runner,
            JSON.stringify({
                targetRoot: fixture,
                project: join(fixture, "tsconfig.json"),
                mode,
                ...(noEmit ? {} : { emitDir }),
                noEmit,
                pretty: false,
                extraArgs: [],
            }),
        ],
        { cwd: fixture, encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stderr);
    return statisticLabels(result.stdout);
}

function statisticLabels(output) {
    return output
        .split(/\r?\n/)
        .map((line) => /^([A-Za-z][^:]*):\s+\S/.exec(line)?.[1])
        .filter(Boolean);
}

function metricValue(report, key) {
    assert.ok(report.metrics[key], `metric ${key} missing; have ${Object.keys(report.metrics).join(", ")}`);
    return report.metrics[key].value;
}

before(() => {
    assert.ok(existsSync(cli), "build the root package first (npm run build at the repository root)");
    rmSync(fixtureOutDir, { recursive: true, force: true });
});

describe("diagnostics --compiler <angular adapter>", () => {
    test("extendedDiagnostics writes a report with counts and timings", () => {
        const run = diagnostics(["--mode", "extendedDiagnostics"]);

        assert.equal(run.status, 0, run.stderr);
        assert.equal(run.report.compiler, "ngc");
        assert.equal(run.report.exitCode, 0);
        assert.equal(run.report.warnings, undefined);
        assert.ok(metricValue(run.report, "files") > 0);
        assert.ok(metricValue(run.report, "types") > 0);
        assert.ok(metricValue(run.report, "checkTime") > 0);
        assert.ok(metricValue(run.report, "emitTime") > 0, "emits into a temp folder by default");
        assert.ok(metricValue(run.report, "linesOfTypeScript") > 0);
    });

    test("diagnostics mode prints tsc's short statistics", () => {
        const run = diagnostics([]);

        assert.equal(run.status, 0, run.stderr);
        assert.ok(metricValue(run.report, "lines") > 0);
        assert.ok(metricValue(run.report, "emitTime") > 0);
        assert.equal(run.report.metrics.linesOfTypeScript, undefined);
    });

    test("a default run writes nothing into the project and removes its temp folder", () => {
        const run = diagnostics(["--mode", "extendedDiagnostics"]);

        assert.equal(run.status, 0, run.stderr);
        assert.equal(existsSync(fixtureOutDir), false, "the tsconfig's outDir must not be created");
        assert.deepEqual(leftoverEmitDirs(), []);
    });

    test("every output option of the compile points into the temp folder", async () => {
        const { redirectEmitOptions } = await import(pathToFileURL(join(packageRoot, "dist", "runner-arguments.js")).href);
        const emitDir = join(scratch, "emit");

        // A bundle (module amd or system with outFile) has its own destination; outDir does not move it.
        const bundle = { module: 2, outDir: "dist", outFile: "dist/bundle.js", declarationDir: "types", incremental: true };
        redirectEmitOptions(bundle, emitDir);
        assert.deepEqual(bundle, {
            module: 2,
            outDir: emitDir,
            outFile: join(emitDir, "bundle.js"),
            declarationDir: join(emitDir, "declarations"),
            incremental: true,
            tsBuildInfoFile: join(emitDir, "tsconfig.tsbuildinfo"),
        });

        // Options the project does not use are not added.
        const plain = { outDir: "dist" };
        redirectEmitOptions(plain, emitDir);
        assert.deepEqual(plain, { outDir: emitDir });
    });

    test("--no-emit gives an emit time of 0 and creates no temp folder", () => {
        const run = diagnostics(["--mode", "extendedDiagnostics", "--no-emit"]);

        assert.equal(run.status, 0, run.stderr);
        assert.equal(metricValue(run.report, "emitTime"), 0);
        assert.equal(existsSync(fixtureOutDir), false);
        assert.deepEqual(leftoverEmitDirs(), []);
    });

    test("a template type error fails the run and does not become a metric", () => {
        const run = diagnostics(["-p", "tsconfig.template-error.json"]);

        assert.notEqual(run.status, 0);
        assert.equal(run.report.exitCode, 1);
        assert.match(run.report.stdout, /template-error\.component\.ts\(\d+,\d+\): error TS\d+: Property 'toFixed' does not exist/);
        // Statistics are still printed, and only they are metrics.
        assert.ok(metricValue(run.report, "files") > 0);
        for (const key of Object.keys(run.report.metrics)) {
            assert.doesNotMatch(key, /component|error/i);
        }
        assert.equal(existsSync(fixtureOutDir), false);
        assert.deepEqual(leftoverEmitDirs(), []);
    });

    test("angularCompilerOptions.extendedDiagnostics configures the extended template checks", () => {
        // Angular's option shares its name with TypeScript's boolean
        // `extendedDiagnostics`; the runner must leave the object alone.
        const byDefault = diagnostics(["--no-emit", "-p", "tsconfig.extended-check.json"]);
        assert.equal(byDefault.status, 0, byDefault.stdout + byDefault.stderr);
        assert.match(byDefault.report.stdout, /warning NG8101/);

        const suppressed = diagnostics(["--no-emit", "-p", "tsconfig.extended-check-suppressed.json"]);
        assert.equal(suppressed.status, 0, suppressed.stdout + suppressed.stderr);
        assert.doesNotMatch(suppressed.report.stdout, /NG8101/);

        const asError = diagnostics(["--no-emit", "-p", "tsconfig.extended-check-error.json"]);
        assert.notEqual(asError.status, 0);
        assert.equal(asError.report.exitCode, 1);
        assert.match(asError.report.stdout, /error NG8101/);
        // Core counts the error although its code is not a TypeScript one.
        assert.match(asError.stdout + asError.stderr, /ngc exited with code 1 \(1 compile error\)/);

        // The statistics do not depend on the setting, also with the
        // TypeScript-style extended statistics requested.
        const extended = diagnostics(["--no-emit", "--mode", "extendedDiagnostics", "-p", "tsconfig.extended-check-suppressed.json"]);
        assert.equal(extended.status, 0, extended.stdout + extended.stderr);
        assert.doesNotMatch(extended.report.stdout, /NG8101/);
        assert.ok(metricValue(extended.report, "files") > 0);
        assert.equal(extended.report.warnings, undefined);
    });

    test("the runner's version line is on stderr and is not a metric", () => {
        const run = diagnostics([]);

        assert.match(
            run.report.stderr,
            new RegExp(`^ngc-runner: typescript ${typescriptVersion.replaceAll(".", "\\.")}, compiler-cli `, "m"),
        );
        assert.deepEqual(
            Object.keys(run.report.metrics).filter((key) => /ngc|runner|typescript/i.test(key)),
            [],
        );
    });

    test("--build is rejected", () => {
        const run = diagnostics(["--build"]);

        assert.notEqual(run.status, 0);
        assert.match(run.stderr, /The "ngc" compiler adapter does not support --build\./);
        assert.deepEqual(leftoverEmitDirs(), []);
    });

    test("arguments after -- are rejected", () => {
        const run = diagnostics(["--", "--strict"]);

        assert.notEqual(run.status, 0);
        assert.match(run.stderr, /does not accept arguments after -- \(got: --strict\)/);
        assert.doesNotMatch(run.stderr, /Unhandled error|^\s+at /m);
        assert.deepEqual(leftoverEmitDirs(), []);
    });

    test("--compiler angular finds the package by name", () => {
        const run = diagnostics(["--no-emit"], { compiler: "angular" });

        assert.equal(run.status, 0, run.stderr);
        assert.equal(run.report.compiler, "ngc");
    });

    test("a project without @angular/compiler-cli fails with a clear message", () => {
        const project = mkdtempSync(join(tmpdir(), "tsd-angular-missing-"));

        try {
            writeFileSync(join(project, "tsconfig.json"), "{}\n");
            writeFileSync(join(project, "index.ts"), "export const x = 1;\n");
            const run = diagnostics([], { target: project });

            assert.notEqual(run.status, 0);
            assert.match(run.stderr, /could not find @angular\/compiler-cli from /);
            assert.doesNotMatch(run.stderr, /Unhandled error|^\s+at /m);
            assert.deepEqual(leftoverEmitDirs(), []);
        } finally {
            rmSync(project, { recursive: true, force: true });
        }
    });
});

describe("--trace", () => {
    test("writes trace.json and types.json", async () => {
        // Through the API, so analyze-trace (downloaded with npx) is not run.
        const { result, files } = await core.runDiagnostics({
            targetRoot: fixture,
            mode: "extendedDiagnostics",
            compiler: packageRoot,
            trace: true,
            analyzeTrace: false,
            outputDir: join(scratch, "trace"),
            quiet: true,
        });

        assert.equal(result.exitCode, 0, result.stderr);
        assert.deepEqual([...result.traceFiles].sort(), ["trace.json", "types.json"]);
        for (const name of ["trace.json", "types.json"]) {
            assert.ok(JSON.parse(readFileSync(join(files.outputDir, name), "utf8")).length > 0);
        }
        assert.ok(metricValue(result, "tracingTime") >= 0);
    });
});

describe("statistics labels match tsc", () => {
    for (const mode of ["diagnostics", "extendedDiagnostics"]) {
        const tscLabels = () => {
            const tsc = spawnSync(
                process.execPath,
                [tscScript, "-p", join(fixture, "tsconfig.json"), `--${mode}`, "--noEmit"],
                { cwd: fixture, encoding: "utf8" },
            );
            assert.equal(tsc.status, 0, tsc.stdout);
            return statisticLabels(tsc.stdout);
        };

        for (const noEmit of [false, true]) {
            test(`--${mode}${noEmit ? " --no-emit" : ""} prints every label tsc ${typescriptVersion} prints, in its order`, () => {
                const expected = tscLabels();
                const actual = runnerLabels(mode, noEmit).filter((label) => expected.includes(label));

                assert.ok(expected.length > 10);
                assert.deepEqual(actual, expected);
            });
        }
    }
});

describe("validate", () => {
    const output = (stdout, exitCode = 0) => ({
        command: ["node", "ngc-runner.js"],
        exitCode,
        signal: null,
        stdout,
        stderr: "ngc-runner: typescript 6.0.3, compiler-cli 22.3.0\n",
    });

    test("warns with both versions when a successful run printed no statistics", () => {
        assert.deepEqual(adapter.validate({}, output("")), [
            "ngc printed no statistics; the adapter could not read TypeScript performance counters " +
            "(TypeScript 6.0.3, compiler-cli 22.3.0)",
        ]);
    });

    test("does not warn when statistics were printed or the compile failed", () => {
        assert.deepEqual(adapter.validate({}, output("Files:   12\nCheck time:   0.10s\n")), []);
        assert.deepEqual(adapter.validate({}, output("", 1)), []);
    });

    test("the warning ends up in the report when the runner prints nothing", async () => {
        // A stand-in runner that prints only the version line.
        const stub = join(scratch, "silent-runner.mjs");
        writeFileSync(
            stub,
            `process.stderr.write("ngc-runner: typescript ${typescriptVersion}, compiler-cli ${compilerCliVersion}\\n");\n`,
        );
        const { result } = await core.runDiagnostics({
            targetRoot: fixture,
            compiler: { ...adapter, run: (ctx) => ctx.spawnNode(stub, []) },
            reportFormat: null,
            outputDir: join(scratch, "silent"),
            quiet: true,
        });

        assert.equal(result.exitCode, 0);
        assert.deepEqual(result.metrics, {});
        assert.deepEqual(result.warnings, [
            "ngc printed no statistics; the adapter could not read TypeScript performance counters " +
            `(TypeScript ${typescriptVersion}, compiler-cli ${compilerCliVersion})`,
        ]);
    });
});
