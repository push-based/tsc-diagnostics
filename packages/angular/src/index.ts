// The Angular compiler (ngc) adapter for @push-based/tsc-diagnostics.
//
//   tsc-diagnostics diagnostics <project> --compiler angular [--no-emit]
//
// Type-only import: core is not linked into node_modules during development
// (it is the workspace root, not a workspace), and at run time everything
// comes through the context.
import type {
    CompilerAdapter,
    CompilerContext,
    CompilerRunOutput,
} from "@push-based/tsc-diagnostics";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { RunnerArguments } from "./runner-arguments.js";

export { dump, dumpPreloadPath, DUMP_FILE_NAME, nodeOptionsWithPreload } from "./dump.js";
export type { DumpedConfig, DumpOptions, DumpResult } from "./dump.js";

/** Prefix of the temporary emit folders in `os.tmpdir()`. */
export const EMIT_DIR_PREFIX = "tsd-ngc-";

/** Path of the child process script, next to this file in `dist/`. */
export const runnerPath = fileURLToPath(new URL("./ngc-runner.js", import.meta.url));

/** Per-run temporary emit folder, keyed by the run's context. */
const emitDirs = new WeakMap<CompilerContext, string>();

/** The line the runner prints on stderr first: `ngc-runner: typescript <v>, compiler-cli <v>`. */
const VERSION_LINE = /^ngc-runner: typescript (\S+), compiler-cli (\S+)$/m;

function noEmit(ctx: CompilerContext): boolean {
    return ctx.adapterOptions["no-emit"] === true;
}

/**
 * An error for the person running the command. Core's CLI prints an error
 * named "UsageError" without a stack trace; naming it here avoids a run-time
 * import of core.
 */
function usageError(message: string): Error {
    const error = new Error(message);
    error.name = "UsageError";
    return error;
}

/** Throws a readable error when the project cannot load `@angular/compiler-cli`. */
function assertCompilerCliInstalled(targetRoot: string): void {
    try {
        createRequire(join(targetRoot, "noop.js")).resolve("@angular/compiler-cli/package.json");
    } catch {
        throw usageError(
            `The Angular adapter could not find @angular/compiler-cli from ${targetRoot}. ` +
            "Install it in the project (it is a peer dependency of @push-based/tsc-diagnostics-angular).",
        );
    }
}

export const adapter: CompilerAdapter = {
    name: "ngc",
    supportsBuild: false,
    supportsTrace: true,
    options: [
        {
            name: "no-emit",
            type: "boolean",
            description: "Compile without emitting (the timings then leave out code generation).",
        },
    ],
    nxExternalDependencies: ["@angular/compiler-cli", "typescript"],

    async setup(ctx) {
        if (ctx.extraArgs.length > 0) {
            throw usageError(
                `The Angular adapter does not accept arguments after -- (got: ${ctx.extraArgs.join(" ")}). ` +
                "Set compiler options in the tsconfig instead.",
            );
        }

        assertCompilerCliInstalled(ctx.targetRoot);

        if (!noEmit(ctx)) {
            emitDirs.set(ctx, await mkdtemp(join(tmpdir(), EMIT_DIR_PREFIX)));
        }
    },

    run(ctx): Promise<CompilerRunOutput> {
        const args: RunnerArguments = {
            targetRoot: ctx.targetRoot,
            project: ctx.project ?? join(ctx.targetRoot, "tsconfig.json"),
            mode: ctx.mode,
            ...(ctx.tracePath !== undefined ? { tracePath: ctx.tracePath } : {}),
            ...(emitDirs.has(ctx) ? { emitDir: emitDirs.get(ctx) } : {}),
            noEmit: noEmit(ctx),
            pretty: ctx.pretty,
            extraArgs: ctx.extraArgs,
        };

        return ctx.spawnNode(runnerPath, [JSON.stringify(args)]);
    },

    validate(_ctx, output) {
        const printedStatistics = /^(Files|Check time):\s+\S/m.test(output.stdout);

        if (output.exitCode !== 0 || printedStatistics) {
            return [];
        }

        const versions = VERSION_LINE.exec(output.stderr);
        const typescriptVersion = versions?.[1] ?? "unknown";
        const compilerCliVersion = versions?.[2] ?? "unknown";

        return [
            "ngc printed no statistics; the adapter could not read TypeScript performance counters " +
            `(TypeScript ${typescriptVersion}, compiler-cli ${compilerCliVersion})`,
        ];
    },

    async teardown(ctx) {
        const emitDir = emitDirs.get(ctx);

        if (emitDir !== undefined) {
            emitDirs.delete(ctx);
            await rm(emitDir, { recursive: true, force: true });
        }
    },
};

export default adapter;
