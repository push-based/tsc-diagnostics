// tsconfig dump preload: `NODE_OPTIONS="--require <this file>"`.
//
// Writes one tsconfig.diagnose.json per Angular compilation in a build, without
// editing node_modules and without touching ng-packagr or @angular/build
// internals. It wraps the methods of the public `NgtscProgram` class of
// @angular/compiler-cli: every Angular builder creates one per compilation,
// and the instance holds the final options and root files. The first call on
// each instance writes that program's options and root files.
//
// CommonJS on purpose: it is loaded with --require in every Node process of a
// build, worker threads included.
//
// Environment:
//   TSD_DUMP_DIR   required. Output root. Layout:
//                  <TSD_DUMP_DIR>/<folder relative to TSD_DUMP_ROOT>/tsconfig.diagnose.json
//   TSD_DUMP_ROOT  optional. Folder the layout is relative to (default: the
//                  process's current directory). `tsc-diagnostics-angular dump`
//                  sets it to its own working directory.
//   TSD_DUMP_LOG   optional. File that gets one JSON line per dump, and one
//                  `{ "warning": … }` line per problem.
import fs = require("node:fs");
import path = require("node:path");
import nodeModule = require("node:module");
import url = require("node:url");
import workerThreads = require("node:worker_threads");

const OUT = process.env.TSD_DUMP_DIR;
const ROOT = process.env.TSD_DUMP_ROOT || process.cwd();
const LOG = process.env.TSD_DUMP_LOG;
const TAG = "[tsc-diagnostics-angular dump]";

/** The subset of compiler-cli's `NgtscProgram` the preload reads. */
interface ProgramLike {
    options?: Record<string, unknown>;
    host?: { inputFiles?: readonly string[] };
    getTsProgram?: () => {
        getRootFileNames(): readonly string[];
        getSourceFiles(): readonly { fileName: string; isDeclarationFile: boolean }[];
    };
}

/** The subset of TypeScript the preload uses. */
interface TypeScriptLike {
    version?: string;
    sys?: unknown;
    convertToTSConfig?: (
        parsed: { options: Record<string, unknown>; fileNames: string[]; raw: object; errors: unknown[] },
        configFileName: string,
        host: unknown,
    ) => { compilerOptions?: Record<string, unknown> };
}

function packageVersion(): string {
    try {
        const packageJson = path.join(__dirname, "..", "package.json");
        return JSON.parse(fs.readFileSync(packageJson, "utf8")).version;
    } catch {
        return "unknown";
    }
}

function appendLog(entry: object): void {
    if (!LOG) return;
    try {
        fs.appendFileSync(LOG, `${JSON.stringify(entry)}\n`);
    } catch (error) {
        process.stderr.write(`${TAG} could not write to ${LOG}: ${(error as Error).message}\n`);
    }
}

/** Prints a problem on stderr and reports it to the `dump` command. */
function warn(message: string): void {
    process.stderr.write(`${TAG} ${message}\n`);
    appendLog({ warning: message, pid: process.pid, threadId: workerThreads.threadId });
}

if (OUT) {
    let entry: string | undefined;
    try {
        entry = nodeModule.createRequire(path.join(ROOT, "noop.js")).resolve("@angular/compiler-cli");
    } catch {
        // No Angular in this process's workspace (for example a package
        // manager or Nx daemon process): nothing to do.
    }
    if (entry) {
        const resolved = entry;
        // compiler-cli is an ES module. Its namespace object is the same one
        // the builder gets, so patching the class prototype here affects the builder.
        let ng: Record<string, unknown> | undefined;
        try {
            // Node 20.19+ and 22.12+ can require() an ES module. Loading it
            // synchronously matters: an import() still in flight when the
            // builder require()s the same module fails with
            // ERR_REQUIRE_ESM_RACE_CONDITION.
            ng = require(resolved);
        } catch (error) {
            if ((error as NodeJS.ErrnoException)?.code !== "ERR_REQUIRE_ESM") {
                warn(`could not load @angular/compiler-cli: ${(error as Error)?.message}`);
            }
        }
        if (ng) {
            patch(ng, resolved);
        } else {
            // Older Node: nobody can require() it there, so import() is safe.
            import(url.pathToFileURL(resolved).href).then(
                (loaded: Record<string, unknown>) => patch(loaded, resolved),
                (error: unknown) => warn(`could not load @angular/compiler-cli: ${(error as Error)?.message}`),
            );
        }
    }
}

function patch(ng: Record<string, unknown>, entry: string): void {
    const ctor = ng.NgtscProgram;
    const proto =
        typeof ctor === "function" ? (ctor.prototype as Record<string, unknown> | undefined) : undefined;
    if (!proto) {
        warn(`@angular/compiler-cli (${entry}) has no NgtscProgram export; nothing will be dumped.`);
        return;
    }
    const seen = new WeakSet<object>();
    for (const name of Object.getOwnPropertyNames(proto)) {
        const descriptor = Object.getOwnPropertyDescriptor(proto, name);
        const original = descriptor?.value;
        if (name === "constructor" || typeof original !== "function") continue;
        proto[name] = function (this: ProgramLike, ...args: unknown[]) {
            if (!seen.has(this)) {
                seen.add(this);
                try {
                    dump(this, entry);
                } catch (error) {
                    warn(`failed: ${(error as Error)?.stack ?? String(error)}`);
                }
            }
            return original.apply(this, args);
        };
    }
}

/**
 * Where the dump of a program goes, relative to the output root. A folder
 * outside ROOT goes under `_outside-root/<absolute path without its root>`,
 * so nothing is ever written outside the output root.
 */
function relativeKey(keyDir: string): string {
    const relative = path.relative(ROOT, keyDir);
    if (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)) {
        return relative;
    }
    const parsed = path.parse(path.resolve(keyDir));
    const drive = parsed.root.replace(/[:\\/]/g, "");
    return path.join("_outside-root", drive, path.relative(parsed.root, keyDir));
}

/** Deepest folder that contains every file, or undefined for none (or files on different drives). */
function commonDirectory(files: readonly string[]): string | undefined {
    const caseInsensitive = process.platform === "win32" || process.platform === "darwin";
    const key = (part: string) => (caseInsensitive ? part.toLowerCase() : part);
    let common: string[] | undefined;
    for (const file of files) {
        const parts = path.dirname(path.resolve(file)).split(path.sep);
        if (!common) {
            common = parts;
            continue;
        }
        let length = 0;
        while (length < common.length && length < parts.length && key(common[length]) === key(parts[length])) length++;
        common = common.slice(0, length);
    }
    if (!common || common.length === 0) return undefined;
    // ["", "a"] is "/a"; [""] is "/"; ["C:"] is "C:\".
    return common.length === 1 ? `${common[0]}${path.sep}` : common.join(path.sep);
}

function dump(program: ProgramLike, entry: string): void {
    const options = program.options;
    if (!options || typeof options !== "object") {
        warn("this @angular/compiler-cli version does not keep its options on NgtscProgram; no dump.");
        return;
    }
    // The TypeScript copy compiler-cli itself uses.
    const ts = nodeModule.createRequire(entry)("typescript") as TypeScriptLike;
    if (typeof ts.convertToTSConfig !== "function") {
        warn(
            `the TypeScript ${ts.version ?? "(unknown version)"} that @angular/compiler-cli loads has no ` +
            "convertToTSConfig; no dump.",
        );
        return;
    }

    // Root files as the builder passed them. The program adds synthetic files
    // (type-check shims, the flat module index) that do not exist on disk.
    let tsProgram: ReturnType<NonNullable<ProgramLike["getTsProgram"]>> | undefined;
    try {
        tsProgram = program.getTsProgram?.();
    } catch {
        // Not created yet: the root files then come from the host only.
    }
    const inputFiles = program.host?.inputFiles ?? tsProgram?.getRootFileNames() ?? [];
    const files = [...new Set(inputFiles)].filter((file) => fs.existsSync(file));

    // Where the dump goes. Libraries (ng-packagr sets flatModuleId per entry
    // point): the entry point's rootDir. Everything else: the tsconfig's folder,
    // with Nx's generated tmp/<projectRoot>/build/tsconfig.generated.*.json
    // mapped back to the project root.
    const configFile = typeof options.configFilePath === "string" ? path.resolve(options.configFilePath) : undefined;
    let keyDir: string;
    if (options.flatModuleId && typeof options.rootDir === "string") {
        keyDir = options.rootDir;
    } else if (configFile) {
        const generated = configFile.match(/^(.*)[/\\]tmp[/\\](.+?)[/\\]build[/\\]tsconfig[^/\\]*\.json$/);
        keyDir = generated ? path.join(generated[1], generated[2]) : path.dirname(configFile);
    } else if (typeof options.rootDir === "string") {
        keyDir = options.rootDir;
    } else {
        warn("options have neither configFilePath nor rootDir; no dump.");
        return;
    }
    const outFile = path.join(path.resolve(OUT!), relativeKey(keyDir), "tsconfig.diagnose.json");

    // Drop internals. What is left is either a TypeScript option or an Angular one.
    const clean: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(options)) {
        if (key.startsWith("_") || typeof value === "function" || value === undefined) continue;
        if (key === "configFilePath" || key === "pathsBasePath") continue;
        clean[key] = value;
    }

    // Angular's `extendedDiagnostics` is an object and shares its name with a
    // boolean TypeScript option. Keep it away from TypeScript's serializer.
    const forTypeScript = { ...clean };
    if (forTypeScript.extendedDiagnostics !== null && typeof forTypeScript.extendedDiagnostics === "object") {
        delete forTypeScript.extendedDiagnostics;
    }

    // TypeScript's own serializer (behind `tsc --showConfig`): converts every
    // enum and lib name, and returns only options TypeScript knows.
    const compilerOptions =
        ts.convertToTSConfig({ options: forTypeScript, fileNames: [], raw: {}, errors: [] }, outFile, ts.sys)
            .compilerOptions ?? {};

    // The serializer makes paths relative to the dump. Put absolute ones back,
    // for every option, so the dump reads the same wherever it is stored.
    for (const key of Object.keys(compilerOptions)) {
        const original = clean[key];
        if (typeof original === "string" && path.isAbsolute(original)) compilerOptions[key] = original;
        if (
            Array.isArray(original) &&
            original.length > 0 &&
            original.every((value) => typeof value === "string" && path.isAbsolute(value))
        ) {
            compilerOptions[key] = original;
        }
    }

    // `paths` without `baseUrl` resolve against the tsconfig that declared them
    // (TypeScript keeps that folder in the internal `pathsBasePath`). The dump
    // is stored elsewhere, so make those targets absolute.
    if (clean.paths && !clean.baseUrl && typeof options.pathsBasePath === "string") {
        const basePath = options.pathsBasePath;
        compilerOptions.paths = Object.fromEntries(
            Object.entries(clean.paths as Record<string, string[]>).map(([pattern, targets]) => [
                pattern,
                targets.map((target) => path.resolve(basePath, target)),
            ]),
        );
    }

    // A build that sets neither rootDir nor outDir (@angular/build reads the
    // tsconfig with outDir unset and bundles in memory) never checks that the
    // sources are under rootDir. The adapter emits into a temporary outDir,
    // and TypeScript 6 then defaults rootDir to the folder of the tsconfig,
    // which for a dump stored elsewhere fails with TS6059. Pin rootDir to the
    // folder that holds the program's own sources (TypeScript 5's default).
    if (clean.rootDir === undefined && clean.outDir === undefined && tsProgram) {
        const sources = tsProgram
            .getSourceFiles()
            .filter((file) => !file.isDeclarationFile && !/[/\\]node_modules[/\\]/.test(file.fileName))
            .map((file) => file.fileName);
        const rootDir = commonDirectory(sources);
        if (rootDir) compilerOptions.rootDir = rootDir;
    }

    // Everything TypeScript did not take is Angular's.
    const angularCompilerOptions: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(clean)) {
        if (!(key in compilerOptions)) angularCompilerOptions[key] = value;
    }

    const label = (typeof options.flatModuleId === "string" && options.flatModuleId) || configFile || keyDir;
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(
        outFile,
        `${JSON.stringify(
            {
                _entryPoint: label,
                _tsconfig: configFile,
                _generatedAt: new Date().toISOString(),
                _dumpedBy: `@push-based/tsc-diagnostics-angular ${packageVersion()}`,
                compilerOptions,
                angularCompilerOptions,
                files,
            },
            null,
            2,
        )}\n`,
    );
    process.stderr.write(`${TAG} ${label} -> ${outFile}\n`);

    appendLog({
        out: outFile,
        entryPoint: label,
        tsconfig: configFile,
        pid: process.pid,
        mainThread: workerThreads.isMainThread,
        threadId: workerThreads.threadId,
        files: files.length,
        droppedSyntheticFiles: inputFiles.length - files.length,
        programFiles: tsProgram?.getSourceFiles().length,
        typescript: ts.version,
        tsOptions: Object.keys(compilerOptions).length,
        angularOptions: Object.keys(angularCompilerOptions).sort(),
    });
}
