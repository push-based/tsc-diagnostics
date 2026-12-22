import type { DiagnosticMode } from "./diagnostic.types";

/**
 * A command-line flag a compiler adapter adds to `tsc-diagnostics diagnostics`.
 * `{ name: "no-emit", type: "boolean" }` accepts `--no-emit`;
 * `{ name: "config", type: "string" }` accepts `--config <value>`.
 */
export interface AdapterOptionSpec {
    /** Flag name without the leading `--`. Must not be a flag core already uses. */
    name: string;
    type: "boolean" | "string";
    /** One line, shown in error messages. */
    description: string;
}

/** What one compile produced. */
export interface CompilerRunOutput {
    /** The command that ran, for the report. */
    command: string[];
    exitCode: number | null;
    signal: NodeJS.Signals | null;
    stdout: string;
    stderr: string;
}

/**
 * Everything an adapter knows about one run.
 *
 * Core creates exactly one context object per run and passes that same
 * instance to `resolveCli`, `buildArgs` or `run`, `setup`, `validate` and
 * `teardown`, so an adapter can keep per-run state in a `WeakMap` keyed by it.
 */
export interface CompilerContext {
    /** Absolute path of the project folder; the compiler runs with it as cwd. */
    targetRoot: string;
    /** Absolute tsconfig path, when `-p` was given. */
    project?: string;
    mode: DiagnosticMode;
    build: boolean;
    pretty: boolean;
    /** Directory for the compiler's trace files, when `--trace` was given. */
    tracePath?: string;
    /** This run's report directory. */
    outputDir: string;
    /** Everything after `--`. */
    extraArgs: string[];
    /**
     * Values of the flags the adapter declared in `options`, keyed by the
     * declared `name` verbatim (`"no-emit"`). Declared boolean options are
     * always present (default `false`); string options only when given.
     */
    adapterOptions: Record<string, string | boolean>;
    /** Node.js flags from `--node-options`, to put before the script path. */
    nodeOptions: string[];
    /** `--typescript <path>`, as given. Read by the built-in `tsc` adapter. */
    typescriptPath?: string;
    /** True when the caller asked for no console output. */
    quiet: boolean;
    /**
     * Runs `node [...nodeOptions] <script> [...args]` with `targetRoot` as
     * cwd, colours off unless `pretty`, and the output copied to the console
     * unless `quiet`. Resolves when the process ends, also on a non-zero exit.
     */
    spawnNode(script: string, args: string[]): Promise<CompilerRunOutput>;
}

/**
 * Plugs a compiler into `tsc-diagnostics`. Implement either Mode A
 * (`resolveCli`, optionally `buildArgs`: core spawns the CLI) or Mode B
 * (`run`: the adapter runs the compile), not both.
 *
 * The compiler must print statistics the way `tsc --diagnostics` does:
 * `Label:   value` lines starting in the first column.
 */
export interface CompilerAdapter {
    /** Stored as `compiler` in the report, e.g. `"tsc"`. */
    name: string;
    /** When false, `--build` is rejected before anything runs. */
    supportsBuild: boolean;
    /** When false, `--trace` is rejected before anything runs. */
    supportsTrace: boolean;
    /** Extra command-line flags; see `AdapterOptionSpec`. */
    options?: AdapterOptionSpec[];
    /** Mode A: path of a Node.js script; core runs `node [nodeOptions] <cli> <args>`. */
    resolveCli?(ctx: CompilerContext): string;
    /**
     * Mode A: the arguments for the CLI. `baseArgs` are the arguments `tsc`
     * would get (`--project`/`--build`, `--diagnostics` or
     * `--extendedDiagnostics`, `--pretty`, `--generateTrace`, extra args).
     * Without `buildArgs`, `baseArgs` are used as they are.
     */
    buildArgs?(ctx: CompilerContext, baseArgs: string[]): string[];
    /** Mode B: runs the compile itself, for example with `ctx.spawnNode`. */
    run?(ctx: CompilerContext): Promise<CompilerRunOutput>;
    /** Called before the compile. */
    setup?(ctx: CompilerContext): Promise<void>;
    /** Always called at the end of the run, also when an earlier step threw. */
    teardown?(ctx: CompilerContext): Promise<void>;
    /** Warnings printed and stored in the report, e.g. "no statistics captured". */
    validate?(ctx: CompilerContext, result: CompilerRunOutput): string[];
    /** npm packages whose version affects the result (used for Nx cache inputs). */
    nxExternalDependencies?: string[];
}
