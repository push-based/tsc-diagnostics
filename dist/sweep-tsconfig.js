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
exports.createSweepId = createSweepId;
exports.writeRunConfig = writeRunConfig;
exports.removeFile = removeFile;
exports.readJsonFile = readJsonFile;
/**
 * The temporary tsconfig files of `tsc-diagnostics sweep`.
 *
 * Each run gets a tsconfig next to the target tsconfig that `extends` it,
 * sets the variant's override, and redirects everything the compiler writes
 * into a temporary folder. The target's effective compiler options are read
 * with the TypeScript JavaScript API when it is available (TypeScript 5 and
 * 6), loaded at run time: core never imports `typescript` as a value.
 */
const node_crypto_1 = require("node:crypto");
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
/**
 * Removes comments and trailing commas from tsconfig text, so `JSON.parse`
 * can read it. Used only when the TypeScript API is not available.
 */
function stripJsonComments(text) {
    let withoutComments = "";
    let inString = false;
    for (let index = 0; index < text.length; index += 1) {
        const char = text[index];
        const next = text[index + 1];
        if (inString) {
            withoutComments += char;
            if (char === "\\" && next !== undefined) {
                withoutComments += next;
                index += 1;
            }
            else if (char === '"') {
                inString = false;
            }
        }
        else if (char === '"') {
            inString = true;
            withoutComments += char;
        }
        else if (char === "/" && next === "/") {
            while (index < text.length && text[index] !== "\n")
                index += 1;
            withoutComments += "\n";
        }
        else if (char === "/" && next === "*") {
            const end = text.indexOf("*/", index + 2);
            index = end === -1 ? text.length : end + 1;
        }
        else {
            withoutComments += char;
        }
    }
    let result = "";
    inString = false;
    for (let index = 0; index < withoutComments.length; index += 1) {
        const char = withoutComments[index];
        if (inString) {
            result += char;
            if (char === "\\" && index + 1 < withoutComments.length) {
                result += withoutComments[index + 1];
                index += 1;
            }
            else if (char === '"') {
                inString = false;
            }
        }
        else if (char === "," && /^\s*[}\]]/.test(withoutComments.slice(index + 1))) {
            // A trailing comma: leave it out.
        }
        else {
            if (char === '"')
                inString = true;
            result += char;
        }
    }
    return result;
}
/**
 * The `references` written in the tsconfig file itself, with absolute paths.
 * Used when the TypeScript API is not available; undefined when the file
 * cannot be read that way.
 */
function readOwnReferences(configPath) {
    try {
        const text = (0, node_fs_1.readFileSync)(configPath, "utf8").replace(/^\uFEFF/, "");
        const raw = JSON.parse(stripJsonComments(text));
        if (!Array.isArray(raw.references))
            return undefined;
        return raw.references
            .filter((entry) => typeof entry === "object" && entry !== null && typeof entry.path === "string")
            .map((entry) => ({
            path: (0, node_path_1.resolve)((0, node_path_1.dirname)(configPath), entry.path),
            ...(entry.prepend === true ? { prepend: true } : {}),
            ...(entry.circular === true ? { circular: true } : {}),
        }));
    }
    catch {
        return undefined;
    }
}
/** Reads the target tsconfig's effective options, references and `exclude`. */
function readTargetConfig(configPath, loaded) {
    const { ts } = loaded;
    if (!ts) {
        const references = readOwnReferences(configPath);
        return {
            configPath,
            unreadable: loaded.problem ?? "no TypeScript package found",
            ...(references !== undefined && references.length > 0 ? { references } : {}),
        };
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
        const references = (parsed.projectReferences ?? []).map((reference) => ({
            path: reference.path,
            ...(reference.prepend === true ? { prepend: true } : {}),
            ...(reference.circular === true ? { circular: true } : {}),
        }));
        return {
            configPath,
            typescriptVersion: ts.version,
            options: parsed.options,
            ...(references.length > 0 ? { references } : {}),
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
/**
 * The `compilerOptions` of a run's temporary tsconfig: the override, plus
 * redirects that keep all output in `folders.runDirectory`.
 *
 * - `outDir` (or `outFile`, when the run uses it) goes to the run folder.
 * - `declarationDir`, when the run sets one, goes to the run folder, or is
 *   unset when the run emits no declarations.
 * - `incremental` is turned off unless the variant turns it on or the
 *   options are `composite` (which requires it); a `.tsbuildinfo` file then
 *   goes to the run folder (or `folders.incrementalBuildInfo`).
 * - `rootDir`, when not set, is set to the root of the file system on
 *   TypeScript 6 and later. TypeScript 6 reports error TS5011 when `outDir`
 *   is set without it. The root holds every source file, also files that
 *   are only imported from outside the tsconfig's folder; a narrower guess
 *   would fail with TS6059. Only the layout of the temporary output changes.
 * - `references` of the target are repeated: `extends` does not inherit them.
 *
 * "The run sets" covers the variant's override as well as the target: a
 * path in a variant is redirected like the target's own.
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
    const references = info.references !== undefined && info.references.length > 0
        ? { references: info.references }
        : {};
    if (!info.options) {
        compilerOptions.outDir = outDir;
        compilerOptions.declarationDir = null;
        compilerOptions.tsBuildInfoFile = null;
        if (typeof override.outFile === "string") {
            compilerOptions.outFile = (0, node_path_1.join)(outDir, "bundle.js");
        }
        if (noEmit)
            compilerOptions.noEmit = true;
        return { compilerOptions, ...references };
    }
    const base = info.options;
    const converted = convertOverride(info, override) ?? {};
    const effective = { ...base, ...converted };
    // What the run uses for a path option: the variant's value when it has
    // one (null unsets the option), else the target's.
    const pathOption = (key) => override[key] !== undefined ? override[key] : base[key];
    if (typeof pathOption("outFile") === "string") {
        compilerOptions.outFile = (0, node_path_1.join)(outDir, "bundle.js");
    }
    else {
        compilerOptions.outDir = outDir;
    }
    if (typeof pathOption("declarationDir") === "string") {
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
        if (typeof pathOption("tsBuildInfoFile") === "string") {
            compilerOptions.tsBuildInfoFile = null;
        }
    }
    // Only TypeScript 6 and later need it (TS5011). Earlier versions compute
    // the folder themselves from every emitted file, including imported ones.
    const major = Number(info.ts?.versionMajorMinor.split(".")[0] ?? 0);
    if (major >= 6 && base.rootDir === undefined && override.rootDir === undefined && !effective.composite) {
        compilerOptions.rootDir = (0, node_path_1.parse)((0, node_path_1.dirname)(info.configPath)).root;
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
        ...references,
    };
}
/**
 * File name of a run's temporary tsconfig:
 * `tsconfig.tsd-sweep-<slug>-<pid>-<sweep id>.json`.
 */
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
/** A new id for one sweep; part of its temporary tsconfig file names. */
function createSweepId() {
    return (0, node_crypto_1.randomBytes)(4).toString("hex");
}
/**
 * Writes the temporary tsconfig next to `configPath` and returns its path.
 * It must sit in the same folder: a tsconfig's folder decides automatic
 * `@types` lookup, the default `include` and how its relative paths resolve.
 *
 * `sweepId` (see `createSweepId`) keeps two sweeps that run at the same time
 * in one process apart, also when their tsconfigs share a folder. The runs
 * of one sweep use the same id, so the cold and the warm run of an
 * incremental variant get the same file name.
 */
function writeRunConfig(configPath, variantName, config, sweepId) {
    const file = (0, node_path_1.join)((0, node_path_1.dirname)(configPath), `${exports.TEMP_CONFIG_PREFIX}${slugify(variantName)}-${node_process_1.default.pid}-${sweepId}.json`);
    const content = {
        extends: `./${(0, node_path_1.basename)(configPath)}`,
        compilerOptions: config.compilerOptions,
        ...(config.exclude ? { exclude: config.exclude } : {}),
        ...(config.references ? { references: config.references } : {}),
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
