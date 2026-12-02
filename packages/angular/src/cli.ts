#!/usr/bin/env node
// tsc-diagnostics-angular dump --out-dir <dir> [--json] -- <build command…>
import { isAbsolute, relative } from "node:path";

import { dump } from "./dump.js";
import type { DumpedConfig } from "./dump.js";

const USAGE = `Usage: tsc-diagnostics-angular dump --out-dir <dir> [--json] -- <build command...>

Runs the build command with a preload that writes the final compiler options
and root files of every Angular compilation to
<dir>/<folder relative to the current directory>/tsconfig.diagnose.json.
Diagnose a dump with:
  tsc-diagnostics diagnostics <project root> --compiler angular -p <dump>

Options:
  --out-dir <dir>  Output root for the dumps (required).
  --json           Print the list of dumps as JSON on stdout. The build's own
                   stdout then goes to stderr. "path" in the list is the
                   dump's absolute path, ready to pass as -p.
  -h, --help       Show this help.

The build command runs without a shell. Exit code: the build's, or 1 when the
build succeeded but nothing was dumped.`;

class UsageError extends Error {}

interface ParsedArgs {
    outDir: string;
    json: boolean;
    command: string[];
}

function parseArgs(argv: readonly string[]): ParsedArgs | "help" {
    const separator = argv.indexOf("--");
    const own = separator === -1 ? argv : argv.slice(0, separator);
    const command = separator === -1 ? [] : argv.slice(separator + 1);

    if (own.includes("-h") || own.includes("--help")) return "help";
    if (own.length === 0) throw new UsageError("Missing command.");

    const [subcommand, ...rest] = own;
    if (subcommand !== "dump") {
        throw new UsageError(`Unknown command "${subcommand}".`);
    }

    let outDir: string | undefined;
    let json = false;
    for (let index = 0; index < rest.length; index++) {
        const arg = rest[index];
        if (arg === "--json") {
            json = true;
        } else if (arg === "--out-dir") {
            outDir = rest[++index];
            if (outDir === undefined) throw new UsageError("--out-dir needs a value.");
        } else if (arg.startsWith("--out-dir=")) {
            outDir = arg.slice("--out-dir=".length);
        } else {
            throw new UsageError(`Unknown argument "${arg}". Put the build command after --.`);
        }
    }

    if (!outDir) throw new UsageError("--out-dir is required.");
    if (command.length === 0) throw new UsageError("Give the build command after --.");

    return { outDir, json, command };
}

function describe(file: DumpedConfig): string {
    const fromCwd = relative(process.cwd(), file.path);
    const where = fromCwd === "" || fromCwd.startsWith("..") || isAbsolute(fromCwd) ? file.path : fromCwd;
    return `  ${file.entryPoint} -> ${where} (${file.files} root files)`;
}

async function main(argv: readonly string[]): Promise<number> {
    let parsed: ParsedArgs | "help";
    try {
        parsed = parseArgs(argv);
    } catch (error) {
        if (error instanceof UsageError) {
            console.error(`${error.message}\n\n${USAGE}`);
            return 2;
        }
        throw error;
    }
    if (parsed === "help") {
        console.log(USAGE);
        return 0;
    }

    const result = await dump({
        outDir: parsed.outDir,
        command: parsed.command,
        buildStdout: parsed.json ? "stderr" : "inherit",
    });

    if (parsed.json) {
        process.stdout.write(`${JSON.stringify(result.files, null, 2)}\n`);
    } else if (result.files.length > 0) {
        console.log(`Wrote ${result.files.length} tsconfig dump(s):`);
        for (const file of result.files) console.log(describe(file));
    }

    if (result.exitCode !== 0) {
        console.error(`The build exited with code ${result.exitCode}.`);
        return result.exitCode;
    }

    if (result.files.length === 0) {
        const lines = [
            "The build succeeded but wrote no tsconfig dump. Usual causes:",
            "  - the build was served from a cache (for Nx, run it with --skip-nx-cache);",
            `  - @angular/compiler-cli cannot be resolved from ${process.cwd()} (run the command from the workspace root);`,
            "  - the build command did not compile an Angular project.",
        ];
        if (result.warnings.length > 0) {
            lines.push("The preload reported:", ...result.warnings.map((warning) => `  - ${warning}`));
        }
        console.error(lines.join("\n"));
        return 1;
    }

    return 0;
}

main(process.argv.slice(2)).then(
    (code) => {
        process.exitCode = code;
    },
    (error: unknown) => {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
    },
);
