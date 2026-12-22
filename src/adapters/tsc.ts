import { existsSync, statSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import process from "node:process";
import type { CompilerAdapter, CompilerContext } from "../adapter.types";
import type { DiagnosticMode } from "../diagnostic.types";
import { UsageError } from "../usage-error";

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
export function findTypeScriptCli(
    options: Pick<CompilerContext, "targetRoot" | "typescriptPath">,
): string {
    const candidates: string[] = [];

    if (options.typescriptPath) {
        const suppliedPath = isAbsolute(
            options.typescriptPath,
        )
            ? options.typescriptPath
            : resolve(
                process.cwd(),
                options.typescriptPath,
            );

        candidates.push(
            suppliedPath,
            resolve(suppliedPath, "bin", "tsc"),
            resolve(suppliedPath, "lib", "tsc.js"),
        );
    }

    candidates.push(
        resolve(
            options.targetRoot,
            "node_modules",
            "typescript",
            "bin",
            "tsc",
        ),
        resolve(
            options.targetRoot,
            "node_modules",
            "typescript",
            "lib",
            "tsc.js",
        ),
        resolve(
            process.cwd(),
            "node_modules",
            "typescript",
            "bin",
            "tsc",
        ),
        resolve(
            process.cwd(),
            "node_modules",
            "typescript",
            "lib",
            "tsc.js",
        ),
    );

    try {
        const packageJsonPath = require.resolve(
            "typescript/package.json",
            {
                paths: [
                    options.targetRoot,
                    process.cwd(),
                ],
            },
        );

        const packageRoot = dirname(packageJsonPath);

        candidates.push(
            resolve(packageRoot, "bin", "tsc"),
            resolve(packageRoot, "lib", "tsc.js"),
        );
    } catch {
        // TypeScript is not resolvable from the target or tool project.
    }

    // Only files qualify: a `--typescript` package folder must resolve to its
    // bin/tsc, not be executed as a directory (which runs the library entry).
    const cliPath = candidates.find(
        (candidate) => existsSync(candidate) && statSync(candidate).isFile(),
    );

    if (!cliPath) {
        throw new UsageError(
            [
                "Could not find the TypeScript compiler.",
                "",
                "Install TypeScript in the target workspace:",
                "  npm install --save-dev typescript",
                "",
                "Or provide it explicitly:",
                "  --typescript /path/to/node_modules/typescript",
            ].join("\n"),
        );
    }

    return cliPath;
}

/**
 * The arguments `tsc` gets for one run. Also passed to every Mode A adapter
 * as `baseArgs`.
 */
export function buildCompilerArguments(
    options: CompilerArgumentOptions,
    tracePath?: string,
): string[] {
    const compilerArgs: string[] = [];

    if (options.build) {
        compilerArgs.push("--build");

        if (options.project) {
            compilerArgs.push(options.project);
        }
    } else if (options.project) {
        compilerArgs.push(
            "--project",
            options.project,
        );
    }

    compilerArgs.push(
        options.mode === "diagnostics"
            ? "--diagnostics"
            : "--extendedDiagnostics",
        "--pretty",
        String(options.pretty),
    );

    if (tracePath) {
        compilerArgs.push(
            "--generateTrace",
            tracePath,
        );
    }

    compilerArgs.push(...options.extraArgs);

    return compilerArgs;
}

/** The built-in adapter: runs the TypeScript compiler's `tsc` script. */
export const tscAdapter: CompilerAdapter = {
    name: "tsc",
    supportsBuild: true,
    supportsTrace: true,
    resolveCli: (ctx) => findTypeScriptCli(ctx),
    buildArgs: (_ctx, baseArgs) => baseArgs,
};
