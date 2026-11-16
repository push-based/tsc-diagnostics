import { existsSync, statSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import process from "node:process";
import type { CliOptions } from "../ts-diagnostics";

export function findTypeScriptCli(
    options: CliOptions,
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
        throw new Error(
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

export function buildCompilerArguments(
    options: CliOptions,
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
