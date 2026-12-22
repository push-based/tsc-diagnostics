import { join } from "node:path";

/** The JSON argument the adapter passes to `ngc-runner.js`. */
export interface RunnerArguments {
    /** Absolute project folder; `@angular/compiler-cli` is resolved from here. */
    targetRoot: string;
    /** Absolute tsconfig path. */
    project: string;
    mode: "diagnostics" | "extendedDiagnostics";
    /** Folder for `trace.json` and `types.json`, when `--trace` was given. */
    tracePath?: string;
    /** Temporary output folder. Unset with `noEmit`. */
    emitDir?: string;
    noEmit: boolean;
    pretty: boolean;
    /** Everything after `--`. The runner rejects anything here. */
    extraArgs: string[];
}

/**
 * Points every output option of a compile at `emitDir`, so a run that emits
 * writes nothing into the project's output folders or incremental cache.
 * `outDir` alone is not enough: an `outFile` bundle, a `declarationDir` and
 * a `tsBuildInfoFile` each have their own destination.
 */
export function redirectEmitOptions(options: Record<string, unknown>, emitDir: string): void {
    options.outDir = emitDir;

    if (options.outFile !== undefined) {
        options.outFile = join(emitDir, "bundle.js");
    }

    if (options.declarationDir !== undefined) {
        options.declarationDir = join(emitDir, "declarations");
    }

    if (options.incremental || options.composite) {
        options.tsBuildInfoFile = join(emitDir, "tsconfig.tsbuildinfo");
    }
}
