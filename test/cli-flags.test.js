// Tests for the `diagnostics` flags -n/--name, --note, --output-dir,
// --node-options, absolute and current-directory-relative -p, and unique run folders.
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
// The same relative path in the target root (valid) and in the workspace root (broken).
ws.write("packages/app-a/tsconfig.both.json", JSON.stringify({
    extends: "./tsconfig.json",
}));
ws.write("tsconfig.both.json", JSON.stringify({
    files: ["does-not-exist.ts"],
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

describe("diagnostics -n/--name", () => {
    test("names the report files and targetName", () => {
        const outputDir = freshOutputDir("name");
        const result = diagnostics("packages/app-a", "-n", "custom", "--output-dir", outputDir);
        assert.equal(result.status, 0, result.output);
        const json = onlyReport(outputDir, "custom-ts-diagnostics.json");
        assert.equal(readJson(json).targetName, "custom");
        const folder = path.dirname(json);
        assert.ok(fs.existsSync(path.join(folder, "custom-ts-diagnostics.html")));
        assert.equal(fs.readdirSync(folder).some((file) => file.startsWith("app-a-")), false);
    });

    // analyze-trace runs through `npx`; a stand-in on PATH keeps the test
    // offline. Spawning `npx` without a shell does not work on Windows yet.
    test("names the trace analysis file", { skip: process.platform === "win32" && "npx is spawned without a shell" }, () => {
        const outputDir = freshOutputDir("name-trace");
        const bin = path.join(ws.root, "fake-bin");
        fs.mkdirSync(bin, { recursive: true });
        fs.writeFileSync(path.join(bin, "npx"), "#!/bin/sh\necho fake analyze-trace\n", { mode: 0o755 });
        const result = ws.run(cli, [
            "diagnostics", "packages/app-a", "-n", "custom", "--trace",
            "--output-dir", outputDir, "--typescript", typescriptPath,
        ], { env: { ...process.env, TSD_OUTPUT: "", PATH: `${bin}${path.delimiter}${process.env.PATH}` } });
        assert.equal(result.status, 0, result.output);
        const folder = path.dirname(onlyReport(outputDir, "custom-ts-diagnostics.json"));
        assert.equal(fs.readFileSync(path.join(folder, "custom-trace-analysis.txt"), "utf8").trim(), "fake analyze-trace");
        assert.ok(fs.existsSync(path.join(folder, "trace.json")));
    });

    test("--name works as the long form", () => {
        const outputDir = freshOutputDir("name-long");
        const result = diagnostics("packages/app-a", "--name", "long", "--output-dir", outputDir);
        assert.equal(result.status, 0, result.output);
        assert.equal(readJson(onlyReport(outputDir, "long-ts-diagnostics.json")).targetName, "long");
    });

    for (const [value, message] of [
        ["a/b", /must not contain "\/" or "\\"/],
        ["a\\b", /must not contain "\/" or "\\"/],
        ["", /--name must not be empty/],
        ["  ", /--name must not be empty/],
    ]) {
        test(`rejects ${JSON.stringify(value)} and writes nothing`, () => {
            const outputDir = freshOutputDir("name-invalid");
            const result = diagnostics("packages/app-b", "--name", value, "--output-dir", outputDir);
            assert.equal(result.status, 1, result.output);
            assert.match(result.output, message);
            assert.doesNotMatch(result.output, /Running --/);
            assert.equal(fs.existsSync(outputDir), false);
            assert.equal(fs.existsSync(defaultBase("app-b")), false);
        });
    }

    test("a missing value is an error", () => {
        const result = ws.run(cli, ["diagnostics", "packages/app-b", "-n"]);
        assert.equal(result.status, 1, result.output);
        assert.match(result.output, /Missing value for -n/);
        assert.equal(fs.existsSync(defaultBase("app-b")), false);
    });

    test("fails before compiling when two target roots are given", () => {
        const result = diagnostics("packages/app-a", "packages/app-b", "-n", "both");
        assert.equal(result.status, 1, result.output);
        assert.match(result.output, /-n\/--name needs exactly one target root, but 2 were given/);
        assert.doesNotMatch(result.output, /Running --|\[1\/2\]/);
        assert.equal(fs.existsSync(defaultBase("app-b")), false);
    });

    test("fails before compiling when a glob matches two folders", () => {
        const result = diagnostics("packages/app-*", "--name", "both");
        assert.equal(result.status, 1, result.output);
        assert.match(result.output, /needs exactly one target root, but 2 were given/);
        assert.doesNotMatch(result.output, /Running --|\[1\/2\]/);
        assert.equal(fs.existsSync(defaultBase("app-b")), false);
    });

    test("a glob matching one folder may be named", () => {
        const outputDir = freshOutputDir("name-glob");
        const result = diagnostics("packages/app-b*", "-n", "only-b", "--output-dir", outputDir);
        assert.equal(result.status, 0, result.output);
        assert.equal(readJson(onlyReport(outputDir, "only-b-ts-diagnostics.json")).targetName, "only-b");
    });

    test("-n after `--` belongs to the compiler, not to the name check", () => {
        const result = ws.run(cli, [
            "diagnostics", "packages/app-a", "packages/app-b",
            "--typescript", typescriptPath, "--output-dir", freshOutputDir("name-after-separator"),
            "--", "-n",
        ]);
        assert.doesNotMatch(result.output, /needs exactly one target root/);
        assert.match(result.output, /\[1\/2\]/);
    });
});

describe("diagnostics --note", () => {
    test("stores the note in the JSON report", () => {
        const outputDir = freshOutputDir("note");
        const result = diagnostics("packages/app-a", "--note", "skipLibCheck on", "--output-dir", outputDir);
        assert.equal(result.status, 0, result.output);
        assert.equal(readJson(onlyReport(outputDir, "app-a-ts-diagnostics.json")).note, "skipLibCheck on");
    });

    test("leaves `note` out of the JSON without --note", () => {
        const outputDir = freshOutputDir("no-note");
        const result = diagnostics("packages/app-a", "--output-dir", outputDir);
        assert.equal(result.status, 0, result.output);
        assert.equal("note" in readJson(onlyReport(outputDir, "app-a-ts-diagnostics.json")), false);
    });

    test("the detail report shows the note, escaped", () => {
        const outputDir = freshOutputDir("note-html");
        const note = '</script><img src=x onerror=alert(1)> & co';
        const result = diagnostics("packages/app-a", "--note", note, "--output-dir", outputDir);
        assert.equal(result.status, 0, result.output);
        const htmlFile = onlyReport(outputDir, "app-a-ts-diagnostics.html");
        assert.equal(fs.readFileSync(htmlFile, "utf8").includes("</script><img"), false);
        const metadata = renderReportPage(htmlFile)("#metadata").innerHTML;
        assert.match(metadata, />Note</);
        assert.ok(metadata.includes("&lt;/script&gt;&lt;img src=x onerror=alert(1)&gt; &amp; co"), metadata);
        assert.equal(metadata.includes("<img"), false);
    });

    test("the detail report has no Note row without --note", () => {
        const outputDir = freshOutputDir("note-html-none");
        const result = diagnostics("packages/app-a", "--output-dir", outputDir);
        assert.equal(result.status, 0, result.output);
        const metadata = renderReportPage(onlyReport(outputDir, "app-a-ts-diagnostics.html"))("#metadata").innerHTML;
        assert.doesNotMatch(metadata, />Note</);
    });

    test("compare shows the notes of two runs", () => {
        const outputDirs = ["note-compare-a", "note-compare-b"].map(freshOutputDir);
        for (const [index, note] of ["baseline run", "variant run"].entries()) {
            const result = diagnostics("packages/app-a", "--note", note, "--output-dir", outputDirs[index]);
            assert.equal(result.status, 0, result.output);
        }
        const compareOut = path.join(ws.root, "out", "note-compare-report");
        const result = ws.run(cli, ["compare", ...outputDirs, "-o", compareOut]);
        assert.equal(result.status, 0, result.output);
        const html = fs.readFileSync(path.join(compareOut, fs.readdirSync(compareOut).find((f) => f.endsWith(".html"))), "utf8");
        assert.ok(html.includes("baseline run"));
        assert.ok(html.includes("variant run"));

        // The console table has a Note column right after Target.
        const header = result.stdout.split(/\r?\n/).find((line) => line.includes("Target"));
        assert.match(header, /│ Target\s+│ Note\s+│ Generated/);
        assert.match(result.stdout, /│ 'baseline run'\s+│/);
        assert.match(result.stdout, /│ 'variant run'\s+│/);
    });

    test("compare without notes has no Note column", () => {
        const outputDirs = ["no-note-compare-a", "no-note-compare-b"].map(freshOutputDir);
        for (const outputDir of outputDirs) {
            const result = diagnostics("packages/app-a", "--output-dir", outputDir);
            assert.equal(result.status, 0, result.output);
        }
        const result = ws.run(cli, ["compare", ...outputDirs, "-o", path.join(ws.root, "out", "no-note-compare-report")]);
        assert.equal(result.status, 0, result.output);
        assert.match(result.stdout, /│ Target\s+│ Generated/);
        assert.doesNotMatch(result.stdout, /Note/);
    });
});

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

describe("unique run folders", () => {
    test("a run in the same second as an earlier one gets <timestamp>_2", () => {
        const outputDir = freshOutputDir("same-second");
        // Occupy the folder of every second the run could start in.
        const now = Date.now();
        const stamps = [];
        for (let offset = -1; offset <= 30; offset += 1) {
            const stamp = new Date(now + offset * 1000).toISOString().replace(/:/g, "-").replace(/\..+$/, "");
            stamps.push(stamp);
            fs.mkdirSync(path.join(outputDir, stamp), { recursive: true });
            fs.writeFileSync(path.join(outputDir, stamp, "marker.txt"), stamp);
        }
        const result = diagnostics("packages/app-a", "--output-dir", outputDir);
        assert.equal(result.status, 0, result.output);

        const created = runFolders(outputDir).filter((folder) => !stamps.includes(folder));
        assert.equal(created.length, 1, created.join(", "));
        const [folder] = created;
        assert.match(folder, /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d_2$/);
        assert.ok(fs.existsSync(path.join(outputDir, folder, "app-a-ts-diagnostics.json")));
        // The occupied folder was not written to.
        const base = folder.replace(/_2$/, "");
        assert.deepEqual(fs.readdirSync(path.join(outputDir, base)), ["marker.txt"]);
        // Still sorts right after its own second and before the next one.
        const sorted = runFolders(outputDir);
        assert.equal(sorted[sorted.indexOf(base) + 1], folder);
        // Full report paths sort the same way, with either separator.
        for (const separator of ["/", "\\"]) {
            const paths = [folder, base].map((name) => [outputDir, name, "app-a-ts-diagnostics.json"].join(separator));
            assert.equal(paths.sort().at(-1), paths.find((file) => file.includes(folder)));
        }
    });

    test("two runs with the same name started together get two folders", async () => {
        const outputDir = freshOutputDir("parallel");
        const results = await Promise.all([
            diagnosticsAsync("packages/app-a", "-n", "same", "--note", "first", "--output-dir", outputDir),
            diagnosticsAsync("packages/app-a", "-n", "same", "--note", "second", "--output-dir", outputDir),
        ]);
        for (const result of results) assert.equal(result.status, 0, result.output);
        const folders = runFolders(outputDir);
        assert.equal(folders.length, 2, folders.join(", "));
        const notes = folders.map((folder) => readJson(path.join(outputDir, folder, "same-ts-diagnostics.json")).note);
        assert.deepEqual(notes.sort(), ["first", "second"]);
    });

    test("two runs started back to back produce two folders", () => {
        const outputDir = freshOutputDir("back-to-back");
        for (let i = 0; i < 2; i += 1) {
            const result = diagnostics("packages/app-a", "-n", "same", "--output-dir", outputDir);
            assert.equal(result.status, 0, result.output);
        }
        assert.equal(runFolders(outputDir).length, 2);
    });
});

describe("diagnostics --node-options", () => {
    test("passes Node flags before the compiler CLI and records them", () => {
        const outputDir = freshOutputDir("node-options");
        const result = diagnostics(
            "packages/app-a",
            "--node-options", "--max-old-space-size=256 --no-warnings",
            "--output-dir", outputDir,
        );
        assert.equal(result.status, 0, result.output);
        const report = readJson(onlyReport(outputDir, "app-a-ts-diagnostics.json"));
        assert.equal(report.command[0], process.execPath);
        assert.deepEqual(report.command.slice(1, 3), ["--max-old-space-size=256", "--no-warnings"]);
        assert.match(report.command[3], /[\\/]tsc$/);
        assert.equal(report.command[4], "--diagnostics");
    });

    test("extra whitespace is ignored and `--` still separates compiler arguments", () => {
        const outputDir = freshOutputDir("node-options-separator");
        const result = ws.run(cli, [
            "diagnostics", "packages/app-a",
            "--node-options", "  --no-warnings   --title=tsd/run ",
            "--output-dir", outputDir,
            "--typescript", typescriptPath,
            "--", "--noEmit",
        ]);
        assert.equal(result.status, 0, result.output);
        const htmlFile = onlyReport(outputDir, "app-a-ts-diagnostics.html");
        const report = readJson(path.join(path.dirname(htmlFile), "app-a-ts-diagnostics.json"));
        assert.deepEqual(report.command.slice(1, 3), ["--no-warnings", "--title=tsd/run"]);
        assert.equal(report.command.at(-1), "--noEmit");
        // The detail report shortens paths, but not flags that contain one.
        const metadata = renderReportPage(htmlFile)("#metadata").innerHTML;
        assert.match(metadata, /--no-warnings --title=tsd\/run tsc --diagnostics/);
    });

    test("a missing value is an error", () => {
        const result = ws.run(cli, ["diagnostics", "packages/app-a", "--typescript", typescriptPath, "--node-options"]);
        assert.equal(result.status, 1, result.output);
        assert.match(result.output, /Missing value for --node-options/);
    });
});

describe("diagnostics with an absolute -p", () => {
    // The target root is resolved from the real current directory, so the
    // absolute -p must use the real path too (macOS: /var -> /private/var).
    const realRoot = fs.realpathSync(ws.root);
    const absoluteProject = path.join(realRoot, "packages", "app-a", "tsconfig.custom.json");
    const outsideProject = path.join(realRoot, "shared", "tsconfig.app-a.json");

    test("compiles and keeps -p as given in the JSON", () => {
        const outputDir = freshOutputDir("absolute-p");
        const result = diagnostics("packages/app-a", "-p", absoluteProject, "--output-dir", outputDir);
        assert.equal(result.status, 0, result.output);
        const report = readJson(onlyReport(outputDir, "app-a-ts-diagnostics.json"));
        assert.equal(report.exitCode, 0);
        assert.equal(report.project, absoluteProject);
        assert.ok(report.command.includes(absoluteProject));
        assert.ok(report.metrics.files.value > 0);
    });

    test("aggregate shows a label relative to the target root", () => {
        const outputDir = freshOutputDir("absolute-p-aggregate");
        for (const project of [absoluteProject, outsideProject]) {
            const result = diagnostics("packages/app-a", "-p", project, "--output-dir", outputDir);
            assert.equal(result.status, 0, result.output);
        }
        const { result, html } = ws.aggregate(outputDir);
        assert.match(result.stdout, /app-a\/tsconfig\.custom\.json/);
        assert.match(result.stdout, /app-a\/\.\.\/\.\.\/shared\/tsconfig\.app-a\.json/);
        assert.doesNotMatch(result.stdout, /app-a\/\//);

        // The HTML report builds its labels in the page script.
        // The layout has CRLF line endings when Git checks it out on Windows.
        const source = html.match(/function projectLabel\(report\) \{[\s\S]*?\r?\n\}\r?\n/)[0];
        const projectLabel = vm.runInNewContext(`(${source.replace(/^function projectLabel/, "function")})`);
        const targetRoot = path.join(realRoot, "packages", "app-a");
        assert.equal(projectLabel({ targetRoot, project: absoluteProject }), "tsconfig.custom.json");
        assert.equal(projectLabel({ targetRoot, project: outsideProject }), "../../shared/tsconfig.app-a.json");
        assert.equal(projectLabel({ targetRoot, project: "tsconfig.json" }), "tsconfig.json");
        assert.equal(
            projectLabel({ targetRoot: "C:\\repo\\libs\\ui", project: "c:\\repo\\libs\\ui\\tsconfig.lib.json" }),
            "tsconfig.lib.json",
        );
        assert.equal(
            projectLabel({ targetRoot: "/repo/libs/ui", project: "/repo/tsconfig.base.json" }),
            "../../tsconfig.base.json",
        );
    });
});

describe("diagnostics with a -p relative to the current directory", () => {
    const realRoot = fs.realpathSync(ws.root);
    const outsideProject = path.join(realRoot, "shared", "tsconfig.app-a.json");

    test("is used when the target root has no such file", () => {
        const outputDir = freshOutputDir("cwd-relative-p");
        // The workspace root is the current directory of the run.
        const result = diagnostics("packages/app-a", "-p", "shared/tsconfig.app-a.json", "--output-dir", outputDir);
        assert.equal(result.status, 0, result.output);
        assert.match(result.stdout, /Project: .*tsconfig\.app-a\.json \(not found in the target root, taken from the current directory\)/);
        const report = readJson(onlyReport(outputDir, "app-a-ts-diagnostics.json"));
        assert.equal(report.exitCode, 0);
        // Absolute, and the same file (the temp folder can have two spellings:
        // /var and /private/var on macOS, short and long names on Windows).
        assert.ok(path.isAbsolute(report.project), report.project);
        assert.equal(fs.realpathSync(report.project), outsideProject);
        assert.ok(report.command.includes(report.project));
        assert.ok(report.metrics.files.value > 0);
    });

    test("the target root wins when both have the file", () => {
        const outputDir = freshOutputDir("both-relative-p");
        const result = diagnostics("packages/app-a", "-p", "tsconfig.both.json", "--output-dir", outputDir);
        assert.equal(result.status, 0, result.output);
        assert.doesNotMatch(result.stdout, /taken from the current directory/);
        const report = readJson(onlyReport(outputDir, "app-a-ts-diagnostics.json"));
        assert.equal(report.project, "tsconfig.both.json");
        assert.ok(report.command.includes("tsconfig.both.json"));
    });

    test("a path found in neither place is passed on as given", () => {
        const outputDir = freshOutputDir("missing-relative-p");
        const result = diagnostics("packages/app-a", "-p", "nowhere/tsconfig.json", "--output-dir", outputDir);
        assert.notEqual(result.status, 0);
        const report = readJson(onlyReport(outputDir, "app-a-ts-diagnostics.json"));
        assert.equal(report.project, "nowhere/tsconfig.json");
        assert.ok(report.command.includes("nowhere/tsconfig.json"));
    });
});

describe("diagnostics --help", () => {
    test("lists every new flag", () => {
        const { stdout } = ws.run(cli, ["diagnostics", "--help"]);
        for (const flag of ["-n, --name <name>", "--note <text>", "--output-dir <path>", "--node-options <flags>"]) {
            assert.ok(stdout.includes(flag), flag);
        }
        assert.match(stdout, /-p, --project <path>\s+Path to tsconfig\.json: absolute, or relative to the target root/);
    });
});
