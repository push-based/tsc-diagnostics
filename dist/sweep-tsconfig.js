"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.TEMP_CONFIG_PREFIX = void 0;
exports.loadTypeScriptForConfig = loadTypeScriptForConfig;
exports.readTargetConfig = readTargetConfig;
exports.overrideMatchesTarget = overrideMatchesTarget;
exports.targetHasNoEmit = targetHasNoEmit;
exports.buildRunConfig = buildRunConfig;
exports.slugify = slugify;
exports.writeRunConfig = writeRunConfig;
exports.removeFile = removeFile;
exports.readJsonFile = readJsonFile;
exports.isInside = isInside;
/**
 * The temporary tsconfig files of `tsc-diagnostics sweep`.
 *
 * Each run gets a tsconfig next to the target tsconfig that `extends` it,
 * sets the variant's override, and redirects everything the compiler writes
 * into a temporary folder. The target's effective compiler options are read
 * with the TypeScript JavaScript API when it is available (TypeScript 5 and
 * 6), loaded at run time: core never imports `typescript` as a value.
 */
const node_fs_1 = require("node:fs");
const node_module_1 = require("node:module");
const node_path_1 = require("node:path");
const node_process_1 = __importDefault(require("node:process"));
const usage_error_1 = require("./usage-error");
function hasConfigApi(value) {
    const api = value;
    return (typeof api?.getParsedCommandLineOfConfigFile === "function" &&
        typeof api.convertCompilerOptionsFromJson === "function" &&
        typeof api.sys === "object");
}
/** The folder of the package that contains `file`, or `file` itself when it is a folder. */
function packageFolderOf(path) {
    let current = path;
    for (;;) {
        if ((0, node_fs_1.existsSync)((0, node_path_1.join)(current, "package.json"))) {
            return current;
        }
        const parent = (0, node_path_1.dirname)(current);
        if (parent === current) {
            return undefined;
        }
        current = parent;
    }
}
/**
 * Loads the TypeScript JavaScript API: from `--typescript` when given, else
 * resolved from the target root, the current directory, or this package (a
 * peer dependency). Returns a problem instead when none is found or the one
 * found has no JavaScript API (TypeScript 7).
 */
function loadTypeScriptForConfig(targetRoot, typescriptPath) {
    const candidates = [];
    if (typescriptPath !== undefined) {
        const given = (0, node_path_1.isAbsolute)(typescriptPath) ? typescriptPath : (0, node_path_1.resolve)(node_process_1.default.cwd(), typescriptPath);
        const folder = packageFolderOf(given);
        if (folder !== undefined) {
            candidates.push(folder);
        }
    }
    for (const from of [targetRoot, node_process_1.default.cwd(), __dirname]) {
        try {
            candidates.push((0, node_path_1.dirname)((0, node_module_1.createRequire)((0, node_path_1.join)(from, "noop.js")).resolve("typescript/package.json")));
        }
        catch {
            // Not resolvable from there.
        }
    }
    for (const candidate of candidates) {
        try {
            const loaded = require(candidate);
            if (hasConfigApi(loaded)) {
                return { ts: loaded };
            }
            return {
                problem: `TypeScript at ${candidate} has no JavaScript API (TypeScript 7 or later)`,
            };
        }
        catch {
            // Try the next candidate.
        }
    }
    return { problem: "no TypeScript package found" };
}
/** Reads the target tsconfig's effective options, files and `exclude`. */
function readTargetConfig(configPath, loaded) {
    const { ts } = loaded;
    if (!ts) {
        return { configPath, unreadable: loaded.problem ?? "no TypeScript package found" };
    }
    try {
        const parsed = ts.getParsedCommandLineOfConfigFile(configPath, {}, {
            ...ts.sys,
            onUnRecoverableConfigFileDiagnostic: () => undefined,
        });
        if (!parsed) {
            return { configPath, typescriptVersion: ts.version, unreadable: "the tsconfig could not be parsed" };
        }
        const raw = (parsed.raw ?? {});
        return {
            configPath,
            typescriptVersion: ts.version,
            options: parsed.options,
            fileNames: parsed.fileNames,
            hasExclude: raw.exclude !== undefined,
            ts,
        };
    }
    catch (error) {
        return {
            configPath,
            typescriptVersion: ts.version,
            unreadable: `reading the tsconfig failed: ${error.message}`,
        };
    }
}
/** The override in the compiler's internal form, or undefined when it has invalid entries. */
function convertOverride(info, override) {
    if (!info.ts)
        return undefined;
    const converted = info.ts.convertCompilerOptionsFromJson(override, (0, node_path_1.dirname)(info.configPath));
    if (converted.errors.length > 0)
        return undefined;
    return converted.options;
}
/**
 * Defaults that `ts.computedOptions` does not cover and that changed between
 * versions. TypeScript 6 no longer loads every `@types` package by default.
 */
function versionDefault(info, key) {
    const major = Number(info.ts?.versionMajorMinor.split(".")[0] ?? 0);
    if (key === "types" && major >= 6) {
        return [];
    }
    return undefined;
}
/** The target's effective value of one option, including defaults where they are known. */
function effectiveValue(info, key, sample) {
    const options = info.options ?? {};
    if (options[key] !== undefined) {
        return { known: true, value: options[key] };
    }
    const computed = info.ts?.computedOptions?.[key];
    if (computed && typeof computed.computeValue === "function") {
        return { known: true, value: computed.computeValue(options) };
    }
    const fromVersion = versionDefault(info, key);
    if (fromVersion !== undefined) {
        return { known: true, value: fromVersion };
    }
    // Plain boolean options default to false.
    if (typeof sample === "boolean") {
        return { known: true, value: false };
    }
    return { known: false };
}
/**
 * True when every option in `override` already has that value in the
 * target tsconfig (explicitly or by default), so the variant would compile
 * exactly what the baseline compiles. False when that cannot be told.
 */
function overrideMatchesTarget(info, override) {
    if (!info.options || Object.keys(override).length === 0)
        return false;
    const converted = convertOverride(info, override);
    if (!converted)
        return false;
    return Object.keys(override).every((key) => {
        if (!(key in converted))
            return false;
        const wanted = converted[key];
        const current = effectiveValue(info, key, wanted);
        return current.known && JSON.stringify(current.value) === JSON.stringify(wanted);
    });
}
/** True when the target tsconfig turns emit off (`noEmit`). */
function targetHasNoEmit(info) {
    return info.options?.noEmit === true;
}
const DECLARATION_FILE = /\.d\.([cm]?ts|[^\\/]+\.ts)$/i;
/** The deepest folder that contains every non-declaration root file. */
function commonSourceDirectory(fileNames) {
    const sources = fileNames.filter((file) => !DECLARATION_FILE.test(file)).map((file) => (0, node_path_1.resolve)(file));
    if (sources.length === 0)
        return undefined;
    let common = (0, node_path_1.dirname)(sources[0]);
    for (const file of sources.slice(1)) {
        while (!isInside(common, file)) {
            const parent = (0, node_path_1.dirname)(common);
            if (parent === common)
                return (0, node_path_1.parse)(common).root;
            common = parent;
        }
    }
    return common;
}
/**
 * The `compilerOptions` of a run's temporary tsconfig: the override, plus
 * redirects that keep all output in `folders.runDirectory`.
 *
 * - `outDir` (or `outFile`, when the target uses it) goes to the run folder.
 * - `declarationDir`, when the target sets one, goes to the run folder, or is
 *   unset when the run emits no declarations.
 * - `incremental` is turned off unless the variant turns it on or the
 *   options are `composite` (which requires it); a `.tsbuildinfo` file then
 *   goes to the run folder (or `folders.incrementalBuildInfo`).
 * - `rootDir`, when not set, is set to the folder TypeScript would compute.
 *   TypeScript 6 reports error TS5011 when `outDir` is set without it.
 * - `exclude`: by default TypeScript excludes the target's `outDir` and
 *   `declarationDir`. Moving them would start including the real output, so
 *   the target's folders are excluded explicitly.
 * - `noEmit: true` for a sweep without emit.
 *
 * Without the TypeScript API, the target's options are unknown: `outDir`
 * is redirected and `declarationDir` and `tsBuildInfoFile` are unset, which
 * puts declarations and a `.tsbuildinfo` file under the redirected `outDir`.
 */
function buildRunConfig(info, override, folders, noEmit) {
    const compilerOptions = { ...override };
    const outDir = (0, node_path_1.join)(folders.runDirectory, "out", "emit");
    if (!info.options) {
        compilerOptions.outDir = outDir;
        compilerOptions.declarationDir = null;
        compilerOptions.tsBuildInfoFile = null;
        if (noEmit)
            compilerOptions.noEmit = true;
        return { compilerOptions };
    }
    const base = info.options;
    const converted = convertOverride(info, override) ?? {};
    const effective = { ...base, ...converted };
    if (base.outFile !== undefined && override.outFile === undefined) {
        compilerOptions.outFile = (0, node_path_1.join)(outDir, "bundle.js");
    }
    else {
        compilerOptions.outDir = outDir;
    }
    if (base.declarationDir !== undefined && override.declarationDir === undefined) {
        compilerOptions.declarationDir =
            effective.declaration || effective.composite
                ? (0, node_path_1.join)(folders.runDirectory, "out", "declarations")
                : null;
    }
    if (override.incremental === true) {
        compilerOptions.tsBuildInfoFile =
            folders.incrementalBuildInfo ?? (0, node_path_1.join)(folders.runDirectory, "build.tsbuildinfo");
    }
    else if (effective.composite) {
        compilerOptions.tsBuildInfoFile = (0, node_path_1.join)(folders.runDirectory, "build.tsbuildinfo");
    }
    else if (override.incremental === undefined) {
        compilerOptions.incremental = false;
        if (base.tsBuildInfoFile !== undefined && override.tsBuildInfoFile === undefined) {
            compilerOptions.tsBuildInfoFile = null;
        }
    }
    // Only TypeScript 6 and later need it (TS5011). Earlier versions compute
    // the same folder from every emitted file, including imported ones.
    const major = Number(info.ts?.versionMajorMinor.split(".")[0] ?? 0);
    if (major >= 6 && base.rootDir === undefined && override.rootDir === undefined && !effective.composite) {
        const rootDir = commonSourceDirectory(info.fileNames ?? []);
        if (rootDir !== undefined) {
            compilerOptions.rootDir = rootDir;
        }
    }
    if (noEmit) {
        compilerOptions.noEmit = true;
        if (effective.emitDeclarationOnly) {
            compilerOptions.emitDeclarationOnly = false;
        }
    }
    const ownOutput = [base.outDir, base.declarationDir].filter((dir) => dir !== undefined);
    return {
        compilerOptions,
        ...(!info.hasExclude && ownOutput.length > 0 ? { exclude: ownOutput } : {}),
    };
}
/** File name of a run's temporary tsconfig: `tsconfig.tsd-sweep-<slug>-<pid>.json`. */
exports.TEMP_CONFIG_PREFIX = "tsconfig.tsd-sweep-";
function slugify(name) {
    const slug = name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 40)
        .replace(/-+$/g, "");
    return slug === "" ? "variant" : slug;
}
/**
 * Writes the temporary tsconfig next to `configPath` and returns its path.
 * It must sit in the same folder: a tsconfig's folder decides automatic
 * `@types` lookup, the default `include` and how its relative paths resolve.
 */
function writeRunConfig(configPath, variantName, config) {
    const file = (0, node_path_1.join)((0, node_path_1.dirname)(configPath), `${exports.TEMP_CONFIG_PREFIX}${slugify(variantName)}-${node_process_1.default.pid}.json`);
    const content = {
        extends: `./${(0, node_path_1.basename)(configPath)}`,
        compilerOptions: config.compilerOptions,
        ...(config.exclude ? { exclude: config.exclude } : {}),
    };
    (0, node_fs_1.writeFileSync)(file, `${JSON.stringify(content, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
    return file;
}
/** Removes a file, ignoring a file that is already gone. */
function removeFile(file) {
    (0, node_fs_1.rmSync)(file, { force: true });
}
/** Reads a JSON file, with a message that names it on failure. */
function readJsonFile(file, what) {
    let text;
    try {
        text = (0, node_fs_1.readFileSync)(file, "utf8");
    }
    catch (error) {
        throw new usage_error_1.UsageError(`Cannot read ${what} ${file}: ${error.message}`);
    }
    try {
        return JSON.parse(text);
    }
    catch (error) {
        throw new usage_error_1.UsageError(`${what} ${file} is not valid JSON: ${error.message}`);
    }
}
/** True when `child` is `parent` or inside it. */
function isInside(parent, child) {
    const path = (0, node_path_1.relative)(parent, child);
    return path === "" || (!path.startsWith(`..${node_path_1.sep}`) && path !== ".." && !(0, node_path_1.isAbsolute)(path));
}
