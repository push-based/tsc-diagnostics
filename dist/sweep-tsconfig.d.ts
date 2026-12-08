import type * as TypeScript from "typescript";
type TypeScriptApi = typeof TypeScript;
/** What the sweep knows about the target tsconfig. */
export interface TargetConfigInfo {
    /** Absolute path of the target tsconfig. */
    configPath: string;
    /** Version of the TypeScript API that read it, when it could be read. */
    typescriptVersion?: string;
    /** Effective compiler options, when the TypeScript API could read the config. */
    options?: TypeScript.CompilerOptions;
    /** Absolute root file names of the config. */
    fileNames?: string[];
    /** True when the config (including what it extends) has an `exclude`. */
    hasExclude?: boolean;
    /** Why the config could not be read with the TypeScript API. */
    unreadable?: string;
    /** Loaded TypeScript API, used to compare overrides with the target's options. */
    ts?: TypeScriptApi;
}
/**
 * Loads the TypeScript JavaScript API: from `--typescript` when given, else
 * resolved from the target root, the current directory, or this package (a
 * peer dependency). Returns a problem instead when none is found or the one
 * found has no JavaScript API (TypeScript 7).
 */
export declare function loadTypeScriptForConfig(targetRoot: string, typescriptPath: string | undefined): {
    ts?: TypeScriptApi;
    problem?: string;
};
/** Reads the target tsconfig's effective options, files and `exclude`. */
export declare function readTargetConfig(configPath: string, loaded: {
    ts?: TypeScriptApi;
    problem?: string;
}): TargetConfigInfo;
/**
 * True when every option in `override` already has that value in the
 * target tsconfig (explicitly or by default), so the variant would compile
 * exactly what the baseline compiles. False when that cannot be told.
 */
export declare function overrideMatchesTarget(info: TargetConfigInfo, override: Record<string, unknown>): boolean;
/** True when the target tsconfig turns emit off (`noEmit`). */
export declare function targetHasNoEmit(info: TargetConfigInfo): boolean;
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
export declare function buildRunConfig(info: TargetConfigInfo, override: Record<string, unknown>, folders: RunOutputFolders, noEmit: boolean): {
    compilerOptions: Record<string, unknown>;
    exclude?: string[];
};
/** File name of a run's temporary tsconfig: `tsconfig.tsd-sweep-<slug>-<pid>.json`. */
export declare const TEMP_CONFIG_PREFIX = "tsconfig.tsd-sweep-";
export declare function slugify(name: string): string;
/**
 * Writes the temporary tsconfig next to `configPath` and returns its path.
 * It must sit in the same folder: a tsconfig's folder decides automatic
 * `@types` lookup, the default `include` and how its relative paths resolve.
 */
export declare function writeRunConfig(configPath: string, variantName: string, config: {
    compilerOptions: Record<string, unknown>;
    exclude?: string[];
}): string;
/** Removes a file, ignoring a file that is already gone. */
export declare function removeFile(file: string): void;
/** Reads a JSON file, with a message that names it on failure. */
export declare function readJsonFile(file: string, what: string): unknown;
/** True when `child` is `parent` or inside it. */
export declare function isInside(parent: string, child: string): boolean;
export {};
