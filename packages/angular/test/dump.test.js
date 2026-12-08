// Tests for `tsc-diagnostics-angular dump` and the dump preload. They run real
// builds of the workspace in test/fixtures/dump: an ng-packagr library with a
// secondary entry point, and an application built with @angular/build's
// application builder through test/build-app.mjs. The root package must be
// built (the adapter is run through the root CLI on the dumps).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = join(packageRoot, "..", "..");
const coreCli = join(repoRoot, "dist", "cli.js");
const dumpCli = join(packageRoot, "dist", "cli.js");
const preload = join(packageRoot, "dist", "dump-preload.cjs");
const workspace = join(packageRoot, "test", "fixtures", "dump");
const workspaceOut = join(workspace, "out");
const buildApp = join(packageRoot, "test", "build-app.mjs");

const fromWorkspace = createRequire(join(workspace, "noop.js"));
const ngPackagr = join(dirname(fromWorkspace.resolve("ng-packagr/package.json")), "src", "cli", "main.js");

const { nodeOptionsWithPreload } = await import(pathToFileURL(join(packageRoot, "dist", "index.js")).href);

// A space in the scratch path checks that paths reach the build intact.
const scratch = mkdtempSync(join(tmpdir(), "tsd dump test-"));
let counter = 0;

function freshDir(name) {
    const dir = join(scratch, `${name}-${++counter}`);
    mkdirSync(dir, { recursive: true });
    return dir;
}

/** Runs `tsc-diagnostics-angular dump --out-dir <outDir> --json -- ...command`. */
function runDump(command, { cwd = workspace, env = process.env, outDir = freshDir("dumps") } = {}) {
    const result = spawnSync(process.execPath, [dumpCli, "dump", "--out-dir", outDir, "--json", "--", ...command], {
        cwd,
        env,
        encoding: "utf8",
    });
    let files;
    try {
        files = JSON.parse(result.stdout);
    } catch {
        files = undefined;
    }
    return { ...result, outDir, files };
}

function readDump(file) {
    return JSON.parse(readFileSync(file, "utf8"));
}

/** Runs the root CLI with the Angular adapter on a dump and returns the report. */
function diagnoseDump(targetRoot, dumpFile) {
    const outputDir = freshDir("report");
    const result = spawnSync(
        process.execPath,
        [coreCli, "diagnostics", targetRoot, "--compiler", packageRoot, "-p", dumpFile, "--output-dir", outputDir],
        { cwd: repoRoot, encoding: "utf8" },
    );
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    const [run] = readdirSync(outputDir);
    const runDir = join(outputDir, run);
    const json = readdirSync(runDir).find((name) => name.endsWith("-ts-diagnostics.json"));
    return JSON.parse(readFileSync(join(runDir, json), "utf8"));
}

before(() => {
    assert.ok(existsSync(coreCli), "build the root package first (npm run build at the repository root)");
    rmSync(workspaceOut, { recursive: true, force: true });
});

after(() => {
    rmSync(scratch, { recursive: true, force: true });
    rmSync(workspaceOut, { recursive: true, force: true });
});

describe("dump: ng-packagr library with a secondary entry point", () => {
    let run;

    before(() => {
        run = runDump([process.execPath, ngPackagr, "-p", "lib/ng-package.json", "-c", "lib/tsconfig.lib.json"]);
    });

    test("writes one dump per entry point, in the documented layout", () => {
        assert.equal(run.status, 0, run.stderr);
        assert.deepEqual(
            run.files.map((file) => file.entryPoint),
            ["@fixture/dump-lib", "@fixture/dump-lib/extra"],
        );
        // The list has absolute paths, so each can be passed as -p from any folder.
        assert.ok(run.files.every((file) => isAbsolute(file.path)), JSON.stringify(run.files.map((file) => file.path)));
        // <outDir>/<entry point rootDir relative to the cwd>/tsconfig.diagnose.json
        assert.deepEqual(
            run.files.map((file) => relative(run.outDir, file.path)),
            [join("lib", "src", "tsconfig.diagnose.json"), join("lib", "extra", "src", "tsconfig.diagnose.json")],
        );

        const dump = readDump(run.files[0].path);
        assert.deepEqual(Object.keys(dump), [
            "_entryPoint",
            "_tsconfig",
            "_generatedAt",
            "_dumpedBy",
            "compilerOptions",
            "angularCompilerOptions",
            "files",
        ]);
        assert.equal(dump._entryPoint, "@fixture/dump-lib");
        assert.equal(dump._tsconfig, join(workspace, "lib", "tsconfig.lib.json"));
        // Builders may pass forward slashes on Windows.
        assert.deepEqual(dump.files.map((file) => resolve(file)), [join(workspace, "lib", "src", "public-api.ts")]);
        assert.equal(dump.angularCompilerOptions.flatModuleId, "@fixture/dump-lib");
        assert.equal(dump.angularCompilerOptions.strictTemplates, true, "keeps the project's Angular options");
        assert.equal(dump.compilerOptions.target, "es2022", "enums are written as tsconfig strings");
    });

    test("prints the build's own output on stderr with --json", () => {
        assert.match(run.stderr, /Built @fixture\/dump-lib/);
        assert.doesNotMatch(run.stdout, /Built @fixture\/dump-lib/);
    });

    test("the adapter compiles each dump with the build's file count", () => {
        for (const file of run.files) {
            assert.ok(file.programFiles > 0, `the preload read the program's file count for ${file.entryPoint}`);
            const report = diagnoseDump(join(workspace, "lib"), file.path);

            assert.equal(report.exitCode, 0);
            assert.equal(report.metrics.files.value, file.programFiles, file.entryPoint);
        }
    });
});

describe("dump: @angular/build application", () => {
    let run;

    before(() => {
        run = runDump([process.execPath, buildApp, workspace, "app", join(freshDir("app-build"), "app")]);
    });

    test("writes one dump next to the project's tsconfig", () => {
        assert.equal(run.status, 0, run.stderr);
        assert.equal(run.files.length, 1);
        assert.equal(relative(run.outDir, run.files[0].path), join("app", "tsconfig.diagnose.json"));
        assert.equal(run.files[0].entryPoint, join(workspace, "app", "tsconfig.app.json"));
    });

    test("paths without baseUrl come out absolute", () => {
        const dump = readDump(run.files[0].path);

        assert.equal(dump.compilerOptions.baseUrl, undefined);
        assert.deepEqual(dump.compilerOptions.paths, {
            "@fixture/shared": [join(workspace, "app", "src", "shared", "index.ts")],
        });
    });

    test("has no outDir: @angular/build reads the tsconfig with outDir unset", () => {
        const dump = readDump(run.files[0].path);

        assert.equal(dump.compilerOptions.outDir, undefined);
        assert.equal(dump.angularCompilerOptions.outDir, undefined);
    });

    test("pins rootDir to the folder of the program's sources", () => {
        // Without it, TypeScript 6 takes the dump's own folder as rootDir once
        // the adapter sets an outDir, and fails with TS6059.
        const dump = readDump(run.files[0].path);

        assert.equal(dump.compilerOptions.rootDir, join(workspace, "app", "src"));
    });

    test("leaves out root files that do not exist on disk", () => {
        const dump = readDump(run.files[0].path);

        assert.deepEqual(dump.files.map((file) => resolve(file)), [join(workspace, "app", "src", "main.ts")]);
        assert.ok(dump.files.every((file) => isAbsolute(file) && existsSync(file)));
    });

    test("the adapter compiles the dump with the build's file count", () => {
        const [file] = run.files;
        const report = diagnoseDump(join(workspace, "app"), file.path);

        assert.equal(report.exitCode, 0);
        assert.equal(report.metrics.files.value, file.programFiles);
    });
});

describe("dump command", () => {
    test("fails when the build succeeded and nothing was dumped", () => {
        const run = runDump([process.execPath, "-e", "0"]);

        assert.equal(run.status, 1);
        assert.deepEqual(run.files, []);
        assert.match(run.stderr, /wrote no tsconfig dump/);
        assert.match(run.stderr, /cache/);
        assert.match(run.stderr, /@angular\/compiler-cli/);
    });

    test("exits with the build's exit code", () => {
        const run = runDump([process.execPath, "-e", "process.exit(3)"]);

        assert.equal(run.status, 3);
        assert.match(run.stderr, /The build exited with code 3/);
    });

    test("keeps NODE_OPTIONS that was already set", () => {
        const marker = join(freshDir("marker"), "marker.cjs");
        const seen = join(dirname(marker), "seen.txt");
        writeFileSync(marker, `require("node:fs").appendFileSync(${JSON.stringify(seen)}, "marker\\n");\n`);
        const report = join(dirname(marker), "node-options.txt");
        const script = `require("node:fs").writeFileSync(${JSON.stringify(report)}, process.env.NODE_OPTIONS)`;

        const run = runDump([process.execPath, "-e", script], {
            env: { ...process.env, NODE_OPTIONS: `--require ${JSON.stringify(marker)} --max-old-space-size=2048` },
        });

        assert.equal(run.status, 1, "nothing to dump");
        assert.ok(existsSync(seen), "the existing --require still ran");
        const nodeOptions = readFileSync(report, "utf8");
        assert.ok(nodeOptions.startsWith(`--require ${JSON.stringify(marker)} --max-old-space-size=2048 `));
        assert.ok(nodeOptions.includes("dump-preload.cjs"));
    });

    test("rejects a call without a build command", () => {
        const result = spawnSync(process.execPath, [dumpCli, "dump", "--out-dir", scratch], { encoding: "utf8" });

        assert.equal(result.status, 2);
        assert.match(result.stderr, /Give the build command after --/);
    });

    test("NODE_OPTIONS quoting survives spaces and backslashes", () => {
        // A backslash in a file name is only possible outside Windows.
        const name = process.platform === "win32" ? "pre load.cjs" : "pre\\load.cjs";
        const file = join(freshDir("quoting"), "dir with space", name);
        const marker = join(dirname(file), "ran.txt");
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "ok");\n`);

        const result = spawnSync(process.execPath, ["-e", "0"], {
            env: { ...process.env, NODE_OPTIONS: nodeOptionsWithPreload(undefined, file) },
            encoding: "utf8",
        });

        assert.equal(result.status, 0, result.stderr);
        assert.equal(readFileSync(marker, "utf8"), "ok");
    });
});

describe("dump preload feature checks", () => {
    /** A workspace with stand-ins for compiler-cli and TypeScript. */
    const realTypeScript = createRequire(import.meta.url).resolve("typescript");

    function fakeWorkspace({ compilerCli, typescript = `module.exports = require(${JSON.stringify(realTypeScript)});` }) {
        const root = freshDir("fake");
        const cliDir = join(root, "node_modules", "@angular", "compiler-cli");
        const tsDir = join(root, "node_modules", "typescript");
        mkdirSync(cliDir, { recursive: true });
        mkdirSync(tsDir, { recursive: true });
        writeFileSync(join(cliDir, "package.json"), JSON.stringify({ name: "@angular/compiler-cli", main: "index.js" }));
        writeFileSync(join(cliDir, "index.js"), compilerCli);
        writeFileSync(join(tsDir, "package.json"), JSON.stringify({ name: "typescript", main: "index.js" }));
        // The real TypeScript, unless the test replaces it.
        writeFileSync(join(tsDir, "index.js"), typescript);
        return root;
    }

    // A build that creates a program and calls one of its methods.
    const build = [
        process.execPath,
        "-e",
        "const { NgtscProgram } = require('@angular/compiler-cli'); if (NgtscProgram) new NgtscProgram().getTsProgram();",
    ];

    test("no NgtscProgram export", () => {
        const root = fakeWorkspace({ compilerCli: "module.exports = {};" });
        const run = runDump(build, { cwd: root });

        assert.equal(run.status, 1);
        assert.match(run.stderr, /has no NgtscProgram export; nothing will be dumped/);
        assert.match(run.stderr, /The preload reported:/);
    });

    test("no options on the program", () => {
        const root = fakeWorkspace({
            compilerCli: "exports.NgtscProgram = class { getTsProgram() { return undefined; } };",
        });
        const run = runDump(build, { cwd: root });

        assert.equal(run.status, 1);
        assert.match(run.stderr, /does not keep its options on NgtscProgram/);
    });

    test("no convertToTSConfig in TypeScript", () => {
        const root = fakeWorkspace({
            compilerCli:
                "exports.NgtscProgram = class { constructor() { this.options = { configFilePath: __filename }; } getTsProgram() {} };",
            typescript: "module.exports = { version: '0.0.0-fake' };",
        });
        const run = runDump(build, { cwd: root });

        assert.equal(run.status, 1);
        assert.match(run.stderr, /TypeScript 0\.0\.0-fake .* has no convertToTSConfig/);
    });

    test("the preload does nothing without TSD_DUMP_DIR", () => {
        const result = spawnSync(process.execPath, ["--require", preload, "-e", "0"], {
            cwd: workspace,
            env: { ...process.env, TSD_DUMP_DIR: "" },
            encoding: "utf8",
        });

        assert.equal(result.status, 0);
        assert.equal(result.stderr, "");
    });
});
