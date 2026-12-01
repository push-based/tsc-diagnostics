// TypeScript is a peer dependency: these tests run against whichever version
// is installed (CI swaps it with `npm install --no-save typescript@<n>`), and
// stub TypeScript 7, which has no JavaScript API, without replacing the
// installed copy. Shared helpers: test/helpers.js.
const { test, describe, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const {
    dist,
    cli,
    typescriptPath,
    tempWorkspace,
    removeTempFolders,
    lines,
    run,
} = require("./helpers");

const { loadTypeScriptApi, TypeScriptApiError } = require(path.join(dist, "typescript-api.js"));

const stub = path.join(__dirname, "fixtures", "stub-typescript.js");
const tsc = path.join(typescriptPath, "bin", "tsc");
const NO_API_MESSAGE =
    "This command needs the TypeScript 5 or 6 JavaScript API. Found TypeScript 7.0.2, which does not provide it.";

after(removeTempFolders);

/** Runs the CLI with `require("typescript")` replaced (see fixtures/stub-typescript.js). */
function runWithTypeScript(mode, args, cwd) {
    const env = { ...process.env, TSD_TEST_TYPESCRIPT: mode };
    delete env.TSD_OUTPUT;
    const result = spawnSync(process.execPath, ["--require", stub, cli, ...args], { cwd, encoding: "utf8", env });
    return { ...result, output: `${result.stdout}\n${result.stderr}` };
}

describe(`fix-tsconfig with the installed TypeScript (${require(path.join(typescriptPath, "package.json")).version})`, () => {
    test("the fixed configs compile without option errors", () => {
        const compilerOptions = { strict: true, target: "ES2022", module: "esnext", moduleResolution: "bundler" };
        const root = tempWorkspace({
            // incremental-disabled, skip-lib-check-disabled, broad include without a node_modules exclude
            "apps/web/tsconfig.app.json": lines(
                "{",
                "  // application",
                `  "compilerOptions": ${JSON.stringify({ ...compilerOptions, outDir: "out" })},`,
                '  "include": ["**/*"],',
                "}",
            ),
            "apps/web/main.ts": "export const web: number = 1;\n",
            // composite without incremental, missing node_modules exclude
            "libs/core/tsconfig.lib.json": JSON.stringify({
                compilerOptions: { ...compilerOptions, composite: true, incremental: false, rootDir: "src", outDir: "out" },
                include: ["src"],
            }),
            "libs/core/src/index.ts": "export const core: string = 'core';\n",
            // incremental without a tsBuildInfoFile
            "libs/util/tsconfig.lib.json": JSON.stringify({
                compilerOptions: { ...compilerOptions, incremental: true, skipLibCheck: true, rootDir: "src", outDir: "out" },
                include: ["src"],
                exclude: ["**/node_modules/**"],
            }),
            "libs/util/src/index.ts": "export const util = true;\n",
        });

        const configs = ["apps/web/tsconfig.app.json", "libs/core/tsconfig.lib.json", "libs/util/tsconfig.lib.json"];
        const compile = (config) => run(tsc, ["-p", path.join(root, config)], { cwd: root });
        const assertCompiles = (config) => {
            const result = compile(config);
            assert.doesNotMatch(result.output, /error TS[56]\d{3}/, `${config}:\n${result.output}`);
            assert.equal(result.status, 0, `${config}:\n${result.output}`);
        };
        // Before the fix, the fixture is valid for this TypeScript version
        // except for the one error the fix repairs, so any error afterwards
        // comes from what fix-tsconfig wrote.
        assertCompiles(configs[0]);
        assert.match(compile(configs[1]).output, /error TS6379: Composite projects may not disable incremental compilation/);
        assertCompiles(configs[2]);
        for (const config of configs) {
            fs.rmSync(path.join(root, path.dirname(config), "out"), { recursive: true, force: true });
        }

        const fixed = run(cli, ["fix-tsconfig", root], { cwd: root });
        assert.equal(fixed.status, 0, fixed.output);
        assert.match(fixed.stdout, /Updated 3 tsconfig file\(s\)/, fixed.output);
        for (const setting of ["incremental", "skipLibCheck", "tsBuildInfoFile", "exclude"]) {
            assert.match(fixed.stdout, new RegExp(setting), `fix-tsconfig changed ${setting}`);
        }

        configs.forEach(assertCompiles);
    });
});

describe("TypeScript JavaScript API check", () => {
    test("returns the installed TypeScript", () => {
        const ts = loadTypeScriptApi();
        assert.equal(ts.version, require(path.join(typescriptPath, "package.json")).version);
        assert.equal(typeof ts.parseJsonText, "function");
    });

    test("rejects TypeScript 7, which exports only its version", () => {
        const root = tempWorkspace({
            "node_modules/typescript/package.json": JSON.stringify({ name: "typescript", version: "7.0.2", main: "index.js" }),
            "node_modules/typescript/index.js": 'module.exports = { version: "7.0.2", versionMajorMinor: "7.0" };\n',
        });
        assert.throws(() => loadTypeScriptApi(root), (error) => {
            assert.ok(error instanceof TypeScriptApiError);
            assert.equal(error.message, NO_API_MESSAGE);
            return true;
        });
    });

    test("loading the package and its commands does not load TypeScript", () => {
        const modules = [
            "index.js",
            "ts-diagnostics.js",
            "aggregate-reports.js",
            "compare-reports.js",
            "list-projects.js",
            "fix-tsconfig-cli.js",
            "tsconfig-checks.js",
            "jsonc-edit.js",
            "run-diagnostics.js",
            "adapters/load.js",
            "adapters/tsc.js",
            "adapter.types.js",
            "parse-diagnostics.js",
            "render-report.js",
            "trace-analysis.js",
            "usage-error.js",
            "sweep.js",
            "sweep-variants.js",
            "sweep-tsconfig.js",
            "sweep-summary.js",
        ].map((file) => path.join(dist, file));
        const result = spawnSync(
            process.execPath,
            ["--require", stub, "-e", `for (const file of ${JSON.stringify(modules)}) require(file);`],
            { encoding: "utf8", env: { ...process.env, TSD_TEST_TYPESCRIPT: "forbidden" } },
        );
        assert.equal(result.status, 0, result.stderr);
    });
});

describe("commands with TypeScript 7 installed", () => {
    const root = tempWorkspace({
        "tsconfig.json": JSON.stringify({ files: [], references: [{ path: "./packages/app" }] }),
        "packages/app/tsconfig.json": JSON.stringify({
            compilerOptions: { strict: true, noEmit: true, skipLibCheck: true },
            include: ["src"],
        }),
        "packages/app/src/index.ts": "export const app: number = 1;\n",
    });
    const project = path.join(root, "packages", "app");

    test("diagnostics still runs: it only spawns tsc", () => {
        const result = runWithTypeScript("7", ["diagnostics", project, "--typescript", typescriptPath], root);
        assert.equal(result.status, 0, result.output);
        assert.ok(fs.existsSync(path.join(project, "ts-diagnostics")), result.output);
    });

    test("fix-tsconfig fails with a clear message", () => {
        const result = runWithTypeScript("7", ["fix-tsconfig", root], root);
        assert.equal(result.status, 1, result.output);
        assert.match(result.stderr, new RegExp(NO_API_MESSAGE.replace(/[.()]/g, "\\$&")));
    });

    test("list fails with a clear message", () => {
        const result = runWithTypeScript("7", ["list"], root);
        assert.equal(result.status, 1, result.output);
        assert.match(result.stderr, new RegExp(NO_API_MESSAGE.replace(/[.()]/g, "\\$&")));
    });

    test("diagnostics --fix fails before changing anything", () => {
        const before = fs.readFileSync(path.join(project, "tsconfig.json"), "utf8");
        const result = runWithTypeScript("7", ["diagnostics", project, "--fix", "--typescript", typescriptPath], root);
        assert.notEqual(result.status, 0, result.output);
        assert.match(result.stderr, new RegExp(NO_API_MESSAGE.replace(/[.()]/g, "\\$&")));
        // A usage error: one line, no "Unhandled error:" and no stack trace.
        assert.doesNotMatch(result.stderr, /Unhandled error|^\s+at /m);
        assert.equal(fs.readFileSync(path.join(project, "tsconfig.json"), "utf8"), before);
    });

    test("without TypeScript, list says to install it", () => {
        const result = runWithTypeScript("missing", ["list"], root);
        assert.equal(result.status, 1, result.output);
        assert.match(result.stderr, /the "typescript" package was not found/);
    });
});
