// Tests for the `diagnostics` flags -n/--name, --note, --output-dir,
// --node-options, absolute -p, and unique run folders.
const { after, describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const {
    cli,
    typescriptPath,
    removeTempFolders,
    createWorkspace,
    renderReportPage,
} = require("./helpers");

after(removeTempFolders);

const ws = createWorkspace();
ws.createProject("app-a", "export const a: number = 1;\n");
ws.createProject("app-b", "export const b: number = 2;\n");
ws.write("packages/app-a/tsconfig.custom.json", JSON.stringify({
    extends: "./tsconfig.json",
}));
ws.write("shared/tsconfig.app-a.json", JSON.stringify({
    compilerOptions: { strict: true, noEmit: true, skipLibCheck: true },
    files: ["../packages/app-a/src/index.ts"],
}));

const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const runFolders = (base) => (fs.existsSync(base) ? fs.readdirSync(base).sort() : []);
const defaultBase = (project) => path.join(ws.root, "packages", project, "ts-diagnostics");

/** Runs `diagnostics` with `args`, all before `--typescript` (so no `--` in `args`). */
function diagnostics(...args) {
    return ws.diagnostics(...args);
}

/** Same as diagnostics(), but asynchronous, so several runs can overlap. */
function diagnosticsAsync(...args) {
    return new Promise((resolve, reject) => {
        const env = { ...process.env };
        delete env.TSD_OUTPUT;
        const child = spawn(process.execPath, [cli, "diagnostics", ...args, "--typescript", typescriptPath], {
            cwd: ws.root,
            env,
            stdio: ["ignore", "pipe", "pipe"],
        });
        let output = "";
        child.stdout.on("data", (chunk) => { output += chunk; });
        child.stderr.on("data", (chunk) => { output += chunk; });
        child.once("error", reject);
        child.once("close", (status) => resolve({ status, output }));
    });
}

/** The single report file below `base` (one run folder, one file). */
function onlyReport(base, file) {
    const folders = runFolders(base);
    assert.equal(folders.length, 1, `one run folder in ${base}: ${folders.join(", ")}`);
    const full = path.join(base, folders[0], file);
    assert.ok(fs.existsSync(full), `${full} exists`);
    return full;
}

function freshOutputDir(name) {
    const dir = path.join(ws.root, "out", name);
    fs.rmSync(dir, { recursive: true, force: true });
    return dir;
}

describe("diagnostics --output-dir", () => {
    test("writes <dir>/<timestamp>/ without a ts-diagnostics folder", () => {
        fs.rmSync(defaultBase("app-b"), { recursive: true, force: true });
        const outputDir = freshOutputDir("exact");
        const result = diagnostics("packages/app-b", "--output-dir", outputDir);
        assert.equal(result.status, 0, result.output);
        const json = onlyReport(outputDir, "app-b-ts-diagnostics.json");
        assert.match(path.basename(path.dirname(json)), /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d$/);
        assert.equal(fs.existsSync(path.join(outputDir, "ts-diagnostics")), false);
        assert.equal(fs.existsSync(defaultBase("app-b")), false);
    });

    test("a relative path is resolved against the current directory", () => {
        const outputDir = freshOutputDir("relative");
        const result = diagnostics("packages/app-b", "--output-dir", path.join("out", "relative"));
        assert.equal(result.status, 0, result.output);
        onlyReport(outputDir, "app-b-ts-diagnostics.json");
    });

    test("cannot be combined with -o", () => {
        const outputDir = freshOutputDir("with-o");
        const result = diagnostics("packages/app-b", "--output-dir", outputDir, "-o", path.join(ws.root, "out", "o"));
        assert.equal(result.status, 1, result.output);
        assert.match(result.output, /--output-dir and -o\/--output-base cannot be combined/);
        assert.equal(fs.existsSync(outputDir), false);
        assert.equal(fs.existsSync(path.join(ws.root, "out", "o")), false);
    });

    test("wins over TSD_OUTPUT", () => {
        const outputDir = freshOutputDir("env");
        const envOutput = path.join(ws.root, "out", "env-tsd-output");
        const result = ws.run(cli, [
            "diagnostics", "packages/app-b", "--output-dir", outputDir, "--typescript", typescriptPath,
        ], { env: { ...process.env, TSD_OUTPUT: envOutput } });
        assert.equal(result.status, 0, result.output);
        onlyReport(outputDir, "app-b-ts-diagnostics.json");
        assert.equal(fs.existsSync(envOutput), false);
    });

    test("-o still writes <dir>/ts-diagnostics/<timestamp>/", () => {
        const outputBase = freshOutputDir("output-base");
        const result = diagnostics("packages/app-b", "-o", outputBase);
        assert.equal(result.status, 0, result.output);
        onlyReport(path.join(outputBase, "ts-diagnostics"), "app-b-ts-diagnostics.json");
    });
});
