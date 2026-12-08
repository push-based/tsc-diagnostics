import type { CompilerAdapter, CompilerContext } from "../adapter.types";
import type { DiagnosticMode } from "../diagnostic.types";
/** The options `buildCompilerArguments` reads. */
export interface CompilerArgumentOptions {
    mode: DiagnosticMode;
    build: boolean;
    /** The tsconfig path as the user gave it (relative to the target root, or absolute). */
    project?: string;
    pretty: boolean;
    extraArgs: string[];
}
/**
 * Finds the `tsc` entry point: `--typescript`, then the target root's
 * `node_modules`, then the working directory's, then whatever
 * `require.resolve` finds from either.
 */
export declare function findTypeScriptCli(options: Pick<CompilerContext, "targetRoot" | "typescriptPath">): string;
/**
 * The arguments `tsc` gets for one run. Also passed to every Mode A adapter
 * as `baseArgs`.
 */
export declare function buildCompilerArguments(options: CompilerArgumentOptions, tracePath?: string): string[];
/** The built-in adapter: runs the TypeScript compiler's `tsc` script. */
export declare const tscAdapter: CompilerAdapter;
