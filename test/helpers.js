// Shared helpers for the test suite.
//
// - One test file per feature area: test/<area>.test.js. `npm test` runs only
//   the files matching test/*.test.js (see scripts/run-tests.js).
// - Fixtures (projects, fake adapters, ...) go in test/fixtures/. They are
//   never executed as tests.
// - Helpers shared between test files live here. Each test file creates its
//   own temporary workspace with createWorkspace() and removes it in an
//   `after` hook with removeTempFolders().
//
// Tests run against the built package in dist/ (what actually gets published).
// Run with `npm test`, which builds first.
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");

const repoRoot = path.join(__dirname, "..");
const dist = path.join(repoRoot, "dist");
const cli = path.join(dist, "cli.js");
const typescriptPath = path.dirname(require.resolve("typescript/package.json", { paths: [repoRoot] }));

const tempFolders = [];

/** Writes `files` (relative path -> content) below `root`. */
function writeFiles(root, files) {
    for (const [relativePath, content] of Object.entries(files)) {
        const file = path.join(root, relativePath);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, content);
    }
}

/** Creates a temporary folder holding `files` (relative path -> content). */
function tempWorkspace(files = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "ts-diagnostics-test-"));
    tempFolders.push(root);
    writeFiles(root, files);
    return root;
}

/** Removes every folder created by tempWorkspace() or createWorkspace(). */
function removeTempFolders() {
    for (const root of tempFolders.splice(0)) {
        fs.rmSync(root, { recursive: true, force: true });
    }
}

function lines(...content) {
    return `${content.join("\n")}\n`;
}

/**
 * A copy of `env` (default: process.env) for a child process whose output a
 * test reads: without TSD_OUTPUT and without FORCE_COLOR. Task runners such
 * as Nx set FORCE_COLOR for the commands they start (`nx release publish`
 * runs this suite through `prepublishOnly`). With it, console.table() colours
 * every cell even when stdout is a pipe, and the tables no longer match as
 * plain text. Windows keeps the spelling a variable was set with, so names
 * are compared in upper case.
 */
function testEnv(env = process.env) {
    const result = {};
    for (const [key, value] of Object.entries(env)) {
        if (!["TSD_OUTPUT", "FORCE_COLOR"].includes(key.toUpperCase())) {
            result[key] = value;
        }
    }
    return result;
}

/**
 * Runs a Node script with testEnv() as its environment; returns spawnSync's
 * result plus `output` (stdout and stderr).
 */
function run(file, args, options = {}) {
    const result = spawnSync(process.execPath, [file, ...args], {
        encoding: "utf8",
        env: testEnv(),
        ...options,
    });
    return { ...result, output: `${result.stdout}\n${result.stderr}` };
}

/**
 * Creates a temporary workspace holding `files` and returns helpers bound to
 * it. Commands run with the workspace as their working directory.
 */
function createWorkspace(files = {}) {
    const root = tempWorkspace(files);

    function write(relativePath, content) {
        writeFiles(root, { [relativePath]: content });
    }

    function createProject(name, source, parent = "packages") {
        write(`${parent}/${name}/tsconfig.json`, JSON.stringify({
            compilerOptions: { strict: true, noEmit: true, skipLibCheck: true },
            include: ["src"],
        }));
        write(`${parent}/${name}/src/index.ts`, source);
    }

    function runInWorkspace(file, args, options = {}) {
        return run(file, args, { cwd: root, ...options });
    }

    function diagnostics(...args) {
        return runInWorkspace(cli, ["diagnostics", ...args, "--typescript", typescriptPath]);
    }

    function reportFiles(project, extension, parent = "packages") {
        const base = path.join(root, parent, project, "ts-diagnostics");
        if (!fs.existsSync(base)) return [];
        return fs.readdirSync(base).flatMap((stamp) =>
            fs.readdirSync(path.join(base, stamp))
                .filter((file) => file.endsWith(`-ts-diagnostics.${extension}`))
                .map((file) => path.join(base, stamp, file)));
    }

    function latestReportFile(project, extension, parent = "packages") {
        // Run folders are named by timestamp, so they sort chronologically.
        const file = reportFiles(project, extension, parent).sort().at(-1);
        assert.ok(file, `a ${extension} report exists for ${project}`);
        return file;
    }

    function aggregate(...args) {
        const output = path.join(root, `agg-${Math.random().toString(36).slice(2)}.json`);
        const result = runInWorkspace(cli, ["aggregate", ...args, "-o", output]);
        assert.equal(result.status, 0, result.output);
        const html = fs.readFileSync(output.replace(/\.json$/, ".html"), "utf8");
        return { result, aggregated: JSON.parse(fs.readFileSync(output, "utf8")), html };
    }

    function cleanup() {
        fs.rmSync(root, { recursive: true, force: true });
    }

    return {
        root,
        write,
        createProject,
        run: runInWorkspace,
        diagnostics,
        reportFiles,
        latestReportFile,
        aggregate,
        cleanup,
    };
}

// Runs the HTML report's own script against a minimal stand-in for the DOM
// (Observable Plot, loaded from a CDN in the browser, is stubbed out) and
// returns a lookup for the elements the script wrote to.
function renderReportPage(htmlFile) {
    const html = fs.readFileSync(htmlFile, "utf8");
    const data = JSON.parse(html.match(/window\.__PB_REPORT_DATA__ = (.*?); \} catch/s)[1]);
    const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1]
        .replace(/^\s*import .*$/m, "");

    // Elements start with the classes the markup gives them (e.g. "hidden").
    const markupClasses = new Map();
    for (const [tag, id] of html.matchAll(/<[a-z]+\b[^>]*\bid="([^"]+)"[^>]*>/g)) {
        markupClasses.set(`#${id}`, (tag.match(/\bclass="([^"]*)"/)?.[1] ?? "").split(/\s+/));
    }

    const elements = new Map();
    const createElement = (selector) => {
        const classes = new Set(markupClasses.get(selector));
        return {
            innerHTML: "",
            textContent: "",
            value: "time",
            dataset: {},
            classList: {
                add: (name) => classes.add(name),
                remove: (name) => classes.delete(name),
                contains: (name) => classes.has(name),
            },
            setAttribute() {},
            replaceChildren() {},
            appendChild() {},
            append() {},
            addEventListener() {},
        };
    };
    const element = (selector) => {
        if (!elements.has(selector)) elements.set(selector, createElement(selector));
        return elements.get(selector);
    };

    vm.runInNewContext(script, {
        window: { __PB_REPORT_DATA__: data },
        document: { querySelector: element, getElementById: (id) => element(`#${id}`), createElement: () => createElement() },
        Plot: new Proxy({}, { get: (_, name) => (name === "plot" ? () => createElement() : () => ({})) }),
    });
    return element;
}

/**
 * Writes a stand-in `npx` into `binDir` that prints `line` and then its own
 * arguments on a second line. On Windows it is `npx.cmd`, which only starts
 * through a shell, like the real one.
 */
function writeFakeNpx(binDir, line) {
    fs.mkdirSync(binDir, { recursive: true });
    if (process.platform === "win32") {
        fs.writeFileSync(path.join(binDir, "npx.cmd"), `@echo off\r\necho ${line}\r\necho %*\r\n`);
    } else {
        fs.writeFileSync(path.join(binDir, "npx"), `#!/bin/sh\necho ${line}\necho "$@"\n`, { mode: 0o755 });
    }
}

/**
 * testEnv(env) with `dir` first on PATH. Windows spells the variable `Path`;
 * every spelling is replaced by a single `PATH`.
 */
function envWithPathFirst(dir, env = process.env) {
    const result = {};
    let current = "";
    for (const [key, value] of Object.entries(testEnv(env))) {
        if (key.toUpperCase() === "PATH") {
            current = value ?? "";
        } else {
            result[key] = value;
        }
    }
    result.PATH = current ? `${dir}${path.delimiter}${current}` : dir;
    return result;
}

module.exports = {
    writeFakeNpx,
    envWithPathFirst,
    repoRoot,
    dist,
    cli,
    typescriptPath,
    tempWorkspace,
    removeTempFolders,
    createWorkspace,
    lines,
    run,
    renderReportPage,
};
