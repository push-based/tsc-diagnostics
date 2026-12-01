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
