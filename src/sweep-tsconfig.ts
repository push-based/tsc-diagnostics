/**
 * The temporary tsconfig files of `tsc-diagnostics sweep`.
 *
 * Each run gets a tsconfig next to the target tsconfig that `extends` it,
 * sets the variant's override, and redirects everything the compiler writes
 * into a temporary folder. The target's effective compiler options are read
 * with the TypeScript JavaScript API when it is available (TypeScript 5 and
 * 6), loaded at run time: core never imports `typescript` as a value.
 */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, isAbsolute, join, parse, resolve } from "node:path";
import process from "node:process";
import type * as TypeScript from "typescript";
import { UsageError } from "./usage-error";

type TypeScriptApi = typeof TypeScript;

/** What the sweep knows about the target tsconfig. */
export interface TargetConfigInfo {
    /** Absolute path of the target tsconfig. */
    configPath: string;
    /** Version of the TypeScript API that read it, when it could be read. */
    typescriptVersion?: string;
    /** Effective compiler options, when the TypeScript API could read the config. */
    options?: TypeScript.CompilerOptions;
    /**
     * The config's own project references, with absolute paths. A tsconfig
     * does not inherit them through `extends`, so every temporary tsconfig
     * repeats them.
     */
    references?: ProjectReference[];
    /** True when the config (including what it extends) has an `exclude`. */
    hasExclude?: boolean;
    /**
     * Without the TypeScript API: the output paths the config sets, read
     * from the tsconfig files themselves (absolute paths).
     */
    rawOutput?: RawOutputSettings;
    /** Why the config could not be read with the TypeScript API. */
    unreadable?: string;
    /** Loaded TypeScript API, used to compare overrides with the target's options. */
    ts?: TypeScriptApi;
}

/** Output paths of a tsconfig and what it extends, read without the TypeScript API. */
export interface RawOutputSettings {
    outDir?: string;
    declarationDir?: string;
    outFile?: string;
}

/** One entry of a tsconfig's `references`. */
export interface ProjectReference {
    path: string;
    prepend?: boolean;
    circular?: boolean;
}

function hasConfigApi(value: unknown): value is TypeScriptApi {
    const api = value as Partial<TypeScriptApi> | undefined;
    return (
        typeof api?.getParsedCommandLineOfConfigFile === "function" &&
        typeof api.convertCompilerOptionsFromJson === "function" &&
        typeof api.sys === "object"
    );
}

/** The folder of the package that contains `file`, or `file` itself when it is a folder. */
function packageFolderOf(path: string): string | undefined {
    let current = path;

    for (;;) {
        if (existsSync(join(current, "package.json"))) {
            return current;
        }

        const parent = dirname(current);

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
export function loadTypeScriptForConfig(
    targetRoot: string,
    typescriptPath: string | undefined,
): { ts?: TypeScriptApi; problem?: string } {
    const candidates: string[] = [];

    if (typescriptPath !== undefined) {
        const given = isAbsolute(typescriptPath) ? typescriptPath : resolve(process.cwd(), typescriptPath);
        const folder = packageFolderOf(given);

        if (folder !== undefined) {
            candidates.push(folder);
        }
    }

    for (const from of [targetRoot, process.cwd(), __dirname]) {
        try {
            candidates.push(
                dirname(createRequire(join(from, "noop.js")).resolve("typescript/package.json")),
            );
        } catch {
            // Not resolvable from there.
        }
    }

    for (const candidate of candidates) {
        try {
            const loaded: unknown = require(candidate);

            if (hasConfigApi(loaded)) {
                return { ts: loaded };
            }

            return {
                problem: `TypeScript at ${candidate} has no JavaScript API (TypeScript 7 or later)`,
            };
        } catch {
            // Try the next candidate.
        }
    }

    return { problem: "no TypeScript package found" };
}

/**
 * Removes comments and trailing commas from tsconfig text, so `JSON.parse`
 * can read it. Used only when the TypeScript API is not available.
 */
function stripJsonComments(text: string): string {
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
            } else if (char === '"') {
                inString = false;
            }
        } else if (char === '"') {
            inString = true;
            withoutComments += char;
        } else if (char === "/" && next === "/") {
            while (index < text.length && text[index] !== "\n") index += 1;
            withoutComments += "\n";
        } else if (char === "/" && next === "*") {
            const end = text.indexOf("*/", index + 2);
            index = end === -1 ? text.length : end + 1;
        } else {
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
            } else if (char === '"') {
                inString = false;
            }
        } else if (char === "," && /^\s*[}\]]/.test(withoutComments.slice(index + 1))) {
            // A trailing comma: leave it out.
        } else {
            if (char === '"') inString = true;
            result += char;
        }
    }

    return result;
}

/** A tsconfig file as JSON, or undefined when it cannot be read without the TypeScript API. */
function readRawConfig(configPath: string): Record<string, unknown> | undefined {
    try {
        const text = readFileSync(configPath, "utf8").replace(/^\uFEFF/, "");
        const raw: unknown = JSON.parse(stripJsonComments(text));

        return typeof raw === "object" && raw !== null && !Array.isArray(raw)
            ? raw as Record<string, unknown>
            : undefined;
    } catch {
        return undefined;
    }
}

/** The file an `extends` entry of `configPath` names, or undefined when it is not found. */
function resolveExtends(value: string, configPath: string): string | undefined {
    const candidates = value.startsWith(".") || isAbsolute(value)
        ? [resolve(dirname(configPath), value)]
        : [];

    for (const candidate of candidates) {
        for (const file of [candidate, `${candidate}.json`]) {
            if (existsSync(file) && statSync(file).isFile()) return file;
        }
    }

    if (candidates.length > 0) return undefined;

    const requireFromConfig = createRequire(configPath);

    for (const request of [value, `${value}.json`, `${value}/tsconfig.json`]) {
        try {
            return requireFromConfig.resolve(request);
        } catch {
            // Try the next form.
        }
    }

    return undefined;
}

const RAW_OUTPUT_KEYS = ["outDir", "declarationDir", "outFile"] as const;

/** Output paths while `extends` is followed: null is a path a file unsets. */
type InheritedOutput = { [Key in (typeof RAW_OUTPUT_KEYS)[number]]?: string | null };

/**
 * The output paths one tsconfig file ends up with, and whether it has an
 * `exclude`, following `extends` like the compiler: a file's own value wins
 * over what it extends, and of several extended files the later one wins,
 * also when it unsets a path. Relative paths belong to the file that writes
 * them; `${configDir}` to the target.
 *
 * `ancestors` are the files that led here, to stop at a cycle. Each extended
 * file is read in full every time: two files that extend the same base each
 * bring that base's settings.
 */
function readInheritedOutput(
    configPath: string,
    targetFolder: string,
    ancestors: readonly string[],
): { output: InheritedOutput; hasExclude: boolean } | undefined {
    if (ancestors.includes(configPath) || ancestors.length > 50) return undefined;

    const raw = readRawConfig(configPath);

    if (!raw) return undefined;

    const chain = [...ancestors, configPath];
    const output: InheritedOutput = {};
    let hasExclude = false;
    const bases = Array.isArray(raw.extends) ? raw.extends : [raw.extends];

    for (const base of bases) {
        if (typeof base !== "string") continue;

        const baseFile = resolveExtends(base, configPath);
        const inherited = baseFile !== undefined ? readInheritedOutput(baseFile, targetFolder, chain) : undefined;

        if (inherited) {
            Object.assign(output, inherited.output);
            hasExclude = hasExclude || inherited.hasExclude;
        }
    }

    const own = typeof raw.compilerOptions === "object" && raw.compilerOptions !== null
        ? raw.compilerOptions as Record<string, unknown>
        : {};

    for (const key of RAW_OUTPUT_KEYS) {
        const value = own[key];

        if (typeof value === "string") {
            output[key] = value.startsWith("${configDir}")
                ? resolve(targetFolder, `.${value.slice("${configDir}".length)}`)
                : resolve(dirname(configPath), value);
        } else if (value === null) {
            output[key] = null;
        }
    }

    return { output, hasExclude: hasExclude || raw.exclude !== undefined };
}

/** The output paths the target tsconfig ends up with, read without the TypeScript API. */
function readRawOutputSettings(configPath: string): { output: RawOutputSettings; hasExclude: boolean } | undefined {
    const inherited = readInheritedOutput(configPath, dirname(configPath), []);

    if (!inherited) return undefined;

    const output: RawOutputSettings = {};

    for (const key of RAW_OUTPUT_KEYS) {
        const value = inherited.output[key];

        if (typeof value === "string") output[key] = value;
    }

    return { output, hasExclude: inherited.hasExclude };
}

/**
 * The `references` written in the tsconfig file itself, with absolute paths.
 * Used when the TypeScript API is not available; undefined when the file
 * cannot be read that way.
 */
function readOwnReferences(configPath: string): ProjectReference[] | undefined {
    try {
        const raw = (readRawConfig(configPath) ?? {}) as { references?: unknown };

        if (!Array.isArray(raw.references)) return undefined;

        return raw.references
            .filter((entry): entry is ProjectReference =>
                typeof entry === "object" && entry !== null && typeof (entry as ProjectReference).path === "string")
            .map((entry) => ({
                path: resolve(dirname(configPath), entry.path),
                ...(entry.prepend === true ? { prepend: true } : {}),
                ...(entry.circular === true ? { circular: true } : {}),
            }));
    } catch {
        return undefined;
    }
}

/** Reads the target tsconfig's effective options, references and `exclude`. */
export function readTargetConfig(
    configPath: string,
    loaded: { ts?: TypeScriptApi; problem?: string },
): TargetConfigInfo {
    const { ts } = loaded;

    if (!ts) {
        const references = readOwnReferences(configPath);
        const raw = readRawOutputSettings(configPath);

        return {
            configPath,
            unreadable: loaded.problem ?? "no TypeScript package found",
            ...(references !== undefined && references.length > 0 ? { references } : {}),
            ...(raw ? { rawOutput: raw.output, hasExclude: raw.hasExclude } : {}),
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

        const raw = (parsed.raw ?? {}) as { exclude?: unknown };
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
    } catch (error) {
        return {
            configPath,
            typescriptVersion: ts.version,
            unreadable: `reading the tsconfig failed: ${(error as Error).message}`,
        };
    }
}

/** The override in the compiler's internal form, or undefined when it has invalid entries. */
function convertOverride(
    info: TargetConfigInfo,
    override: Record<string, unknown>,
): TypeScript.CompilerOptions | undefined {
    if (!info.ts) return undefined;

    const converted = info.ts.convertCompilerOptionsFromJson(override, dirname(info.configPath));

    if (converted.errors.length > 0) return undefined;

    return converted.options;
}

/**
 * Defaults that `ts.computedOptions` does not cover and that changed between
 * versions. TypeScript 6 no longer loads every `@types` package by default.
 */
function versionDefault(info: TargetConfigInfo, key: string): unknown {
    const major = Number(info.ts?.versionMajorMinor.split(".")[0] ?? 0);

    if (key === "types" && major >= 6) {
        return [];
    }

    return undefined;
}

/** The target's effective value of one option, including defaults where they are known. */
function effectiveValue(info: TargetConfigInfo, key: string, sample: unknown): { known: boolean; value?: unknown } {
    const options = info.options ?? {};

    if (options[key] !== undefined) {
        return { known: true, value: options[key] };
    }

    const computed = (info.ts as unknown as {
        computedOptions?: Record<string, { computeValue(options: TypeScript.CompilerOptions): unknown }>;
    } | undefined)?.computedOptions?.[key];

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
export function overrideMatchesTarget(
    info: TargetConfigInfo,
    override: Record<string, unknown>,
): boolean {
    if (!info.options || Object.keys(override).length === 0) return false;

    const converted = convertOverride(info, override);

    if (!converted) return false;

    return Object.keys(override).every((key) => {
        if (!(key in converted)) return false;

        const wanted = converted[key];
        const current = effectiveValue(info, key, wanted);

        return current.known && JSON.stringify(current.value) === JSON.stringify(wanted);
    });
}

/** True when the target tsconfig turns emit off (`noEmit`). */
export function targetHasNoEmit(info: TargetConfigInfo): boolean {
    return info.options?.noEmit === true;
}

/** What a run's temporary tsconfig sets on top of the target tsconfig it extends. */
export interface RunConfig {
    compilerOptions: Record<string, unknown>;
    exclude?: string[];
    references?: ProjectReference[];
}

/** Folders the compiler may write to during one run. */
export interface RunOutputFolders {
    /** Per-run folder; removed after the run. */
    runDirectory: string;
    /**
     * `tsBuildInfoFile` for a variant that turns `incremental` on. The cold
     * and the warm run share it.
     */
    incrementalBuildInfo?: string;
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
 * Without the TypeScript API, the target's options are only known as far as
 * `info.rawOutput` has them: `outDir` (and `outFile`) are redirected,
 * `declarationDir` and `tsBuildInfoFile` are unset, which puts declarations
 * and a `.tsbuildinfo` file under the redirected `outDir`, and the target's
 * own output folders are excluded as above.
 */
export function buildRunConfig(
    info: TargetConfigInfo,
    override: Record<string, unknown>,
    folders: RunOutputFolders,
    noEmit: boolean,
): RunConfig {
    const compilerOptions: Record<string, unknown> = { ...override };
    const outDir = join(folders.runDirectory, "out", "emit");
    const references = info.references !== undefined && info.references.length > 0
        ? { references: info.references }
        : {};

    if (!info.options) {
        compilerOptions.outDir = outDir;
        compilerOptions.declarationDir = null;
        compilerOptions.tsBuildInfoFile = null;

        const raw = info.rawOutput ?? {};
        const outFile = override.outFile !== undefined ? override.outFile : raw.outFile;

        if (typeof outFile === "string") {
            compilerOptions.outFile = join(outDir, "bundle.js");
        }

        if (noEmit) compilerOptions.noEmit = true;

        // As with the API below: the compiler excludes the target's own
        // output folders by default, and moving `outDir` would end that.
        const rawOutputFolders = [raw.outDir, raw.declarationDir].filter((dir): dir is string => dir !== undefined);

        return {
            compilerOptions,
            ...(!info.hasExclude && rawOutputFolders.length > 0 ? { exclude: rawOutputFolders } : {}),
            ...references,
        };
    }

    const base = info.options;
    const converted = convertOverride(info, override) ?? {};
    const effective: TypeScript.CompilerOptions = { ...base, ...converted };
    // What the run uses for a path option: the variant's value when it has
    // one (null unsets the option), else the target's.
    const pathOption = (key: "outFile" | "declarationDir" | "tsBuildInfoFile"): unknown =>
        override[key] !== undefined ? override[key] : base[key];

    if (typeof pathOption("outFile") === "string") {
        compilerOptions.outFile = join(outDir, "bundle.js");
    } else {
        compilerOptions.outDir = outDir;
    }

    if (typeof pathOption("declarationDir") === "string") {
        compilerOptions.declarationDir =
            effective.declaration || effective.composite
                ? join(folders.runDirectory, "out", "declarations")
                : null;
    }

    if (override.incremental === true) {
        compilerOptions.tsBuildInfoFile =
            folders.incrementalBuildInfo ?? join(folders.runDirectory, "build.tsbuildinfo");
    } else if (effective.composite) {
        compilerOptions.tsBuildInfoFile = join(folders.runDirectory, "build.tsbuildinfo");
    } else {
        // Not incremental: by default, or because the variant says so. A
        // tsBuildInfoFile without `incremental` is a config error (TS5111),
        // so it is unset in both cases.
        if (override.incremental !== false) {
            compilerOptions.incremental = false;
        }

        if (typeof pathOption("tsBuildInfoFile") === "string") {
            compilerOptions.tsBuildInfoFile = null;
        }
    }

    // Only TypeScript 6 and later need it (TS5011). Earlier versions compute
    // the folder themselves from every emitted file, including imported ones.
    const major = Number(info.ts?.versionMajorMinor.split(".")[0] ?? 0);

    if (major >= 6 && base.rootDir === undefined && override.rootDir === undefined && !effective.composite) {
        compilerOptions.rootDir = parse(dirname(info.configPath)).root;
    }

    if (noEmit) {
        compilerOptions.noEmit = true;

        if (effective.emitDeclarationOnly) {
            compilerOptions.emitDeclarationOnly = false;
        }
    }

    const ownOutput = [base.outDir, base.declarationDir].filter((dir): dir is string => dir !== undefined);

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
export const TEMP_CONFIG_PREFIX = "tsconfig.tsd-sweep-";

export function slugify(name: string): string {
    const slug = name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 40)
        .replace(/-+$/g, "");

    return slug === "" ? "variant" : slug;
}

/** A new id for one sweep; part of its temporary tsconfig file names. */
export function createSweepId(): string {
    return randomBytes(4).toString("hex");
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
export function writeRunConfig(
    configPath: string,
    variantName: string,
    config: RunConfig,
    sweepId: string,
): string {
    const file = join(
        dirname(configPath),
        `${TEMP_CONFIG_PREFIX}${slugify(variantName)}-${process.pid}-${sweepId}.json`,
    );

    const content = {
        extends: `./${basename(configPath)}`,
        compilerOptions: config.compilerOptions,
        ...(config.exclude ? { exclude: config.exclude } : {}),
        ...(config.references ? { references: config.references } : {}),
    };

    writeFileSync(file, `${JSON.stringify(content, null, 2)}\n`, { encoding: "utf8", flag: "wx" });

    return file;
}

/** Removes a file, ignoring a file that is already gone. */
export function removeFile(file: string): void {
    rmSync(file, { force: true });
}

/** Reads a JSON file, with a message that names it on failure. */
export function readJsonFile(file: string, what: string): unknown {
    let text: string;

    try {
        text = readFileSync(file, "utf8");
    } catch (error) {
        throw new UsageError(`Cannot read ${what} ${file}: ${(error as Error).message}`);
    }

    try {
        return JSON.parse(text);
    } catch (error) {
        throw new UsageError(`${what} ${file} is not valid JSON: ${(error as Error).message}`);
    }
}
