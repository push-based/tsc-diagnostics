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
/** Reads the target tsconfig's effective options, references and `exclude`. */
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
export declare function buildRunConfig(info: TargetConfigInfo, override: Record<string, unknown>, folders: RunOutputFolders, noEmit: boolean): RunConfig;
/**
 * File name of a run's temporary tsconfig:
 * `tsconfig.tsd-sweep-<slug>-<pid>-<sweep id>.json`.
 */
export declare const TEMP_CONFIG_PREFIX = "tsconfig.tsd-sweep-";
export declare function slugify(name: string): string;
/** A new id for one sweep; part of its temporary tsconfig file names. */
export declare function createSweepId(): string;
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
export declare function writeRunConfig(configPath: string, variantName: string, config: RunConfig, sweepId: string): string;
/** Removes a file, ignoring a file that is already gone. */
export declare function removeFile(file: string): void;
/** Reads a JSON file, with a message that names it on failure. */
export declare function readJsonFile(file: string, what: string): unknown;
export {};
