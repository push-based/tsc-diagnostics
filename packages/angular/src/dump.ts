// Runs a build with the dump preload and collects the tsconfig.diagnose.json
// files it wrote. Used by `tsc-diagnostics-angular dump`.
import { spawn } from "node:child_process";
import type { StdioOptions } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Path of the preload, next to this file in `dist/`. */
export const dumpPreloadPath = fileURLToPath(new URL("./dump-preload.cjs", import.meta.url));

/** File name of every dump. */
export const DUMP_FILE_NAME = "tsconfig.diagnose.json";

/** One tsconfig.diagnose.json written during the build. */
export interface DumpedConfig {
    /** Absolute path of the written file. */
    path: string;
    /**
     * The entry point's `flatModuleId` for libraries, else the path of the
     * tsconfig the builder read. That path can change from build to build
     * (Nx generates one with a new id each time), so use the dump's folder
     * as a stable key, not this field.
     */
    entryPoint: string;
    /** The tsconfig the builder read, when it named one. */
    tsconfig?: string;
    /** Number of root files in the dump. */
    files: number;
    /** Root files left out because they do not exist on disk (type-check shims, flat module index). */
    droppedSyntheticFiles: number;
    /** Number of files in the build's TypeScript program, when the preload could read it. */
    programFiles?: number;
    /** Version of the TypeScript the build's compiler-cli loaded. */
    typescript?: string;
    /** Process and thread that wrote the dump. */
    pid: number;
    mainThread: boolean;
    threadId: number;
}

export interface DumpOptions {
    /** Output root. Dumps go to `<outDir>/<folder relative to cwd>/tsconfig.diagnose.json`. */
    outDir: string;
    /** The build command and its arguments. Run without a shell. */
    command: readonly string[];
    /** Working directory of the build (default: `process.cwd()`). The layout is relative to it. */
    cwd?: string;
    /** Environment of the build (default: `process.env`). `NODE_OPTIONS` in it is kept. */
    env?: NodeJS.ProcessEnv;
    /**
     * Where the build's stdout goes: `"inherit"` (default) or `"stderr"`.
     * The command uses `"stderr"` with `--json`, so its own stdout stays JSON.
     */
    buildStdout?: "inherit" | "stderr";
}

export interface DumpResult {
    /** The build's exit code (1 when it was ended by a signal). */
    exitCode: number;
    /** The dumps, in the order they were written; one per output file. */
    files: DumpedConfig[];
    /** Problems the preload reported (an unsupported compiler-cli version, for example). */
    warnings: string[];
}

/**
 * Quotes a value for `NODE_OPTIONS`. Node splits that variable at spaces and
 * reads `\` inside double quotes as an escape, so a Windows path has to have
 * its backslashes doubled.
 */
export function quoteNodeOption(value: string): string {
    return `"${value.replace(/[\\"]/g, (char) => `\\${char}`)}"`;
}

/** `NODE_OPTIONS` with `--require <preload>` appended, keeping what is already there. */
export function nodeOptionsWithPreload(existing: string | undefined, preload: string = dumpPreloadPath): string {
    const require = `--require ${quoteNodeOption(preload)}`;
    return existing && existing.trim() !== "" ? `${existing} ${require}` : require;
}

function parseLog(content: string): { files: DumpedConfig[]; warnings: string[] } {
    const byPath = new Map<string, DumpedConfig>();
    const warnings: string[] = [];

    for (const line of content.split(/\r?\n/)) {
        if (line.trim() === "") continue;
        let entry: Record<string, unknown>;
        try {
            entry = JSON.parse(line);
        } catch {
            continue;
        }
        if (typeof entry.warning === "string") {
            if (!warnings.includes(entry.warning)) warnings.push(entry.warning);
            continue;
        }
        if (typeof entry.out !== "string") continue;

        // A file written twice (two compilations with the same key) keeps its
        // last content; list it once, at the position of the last write.
        byPath.delete(entry.out);
        byPath.set(entry.out, {
            path: entry.out,
            entryPoint: String(entry.entryPoint ?? entry.out),
            ...(typeof entry.tsconfig === "string" ? { tsconfig: entry.tsconfig } : {}),
            files: Number(entry.files),
            droppedSyntheticFiles: Number(entry.droppedSyntheticFiles ?? 0),
            ...(typeof entry.programFiles === "number" ? { programFiles: entry.programFiles } : {}),
            ...(typeof entry.typescript === "string" ? { typescript: entry.typescript } : {}),
            pid: Number(entry.pid),
            mainThread: entry.mainThread === true,
            threadId: Number(entry.threadId),
        });
    }

    return { files: [...byPath.values()], warnings };
}

function runBuild(
    command: readonly string[],
    cwd: string,
    env: NodeJS.ProcessEnv,
    buildStdout: "inherit" | "stderr",
): Promise<number> {
    const stdio: StdioOptions = buildStdout === "stderr" ? ["inherit", process.stderr, "inherit"] : "inherit";

    return new Promise((resolvePromise, reject) => {
        const child = spawn(command[0], command.slice(1), { cwd, env, stdio });
        child.once("error", (error: NodeJS.ErrnoException) => {
            const hint =
                process.platform === "win32" && (error.code === "ENOENT" || error.code === "EINVAL")
                    ? " The build command runs without a shell: on Windows, run the tool's script with node " +
                      "(for example `node node_modules/ng-packagr/cli/main.js …`) instead of a .cmd shim such as npx."
                    : "";
            reject(new Error(`Could not start the build command "${command[0]}": ${error.message}.${hint}`));
        });
        child.once("close", (code) => resolvePromise(code ?? 1));
    });
}

/**
 * Runs `command` with the dump preload and returns the build's exit code and
 * the tsconfig.diagnose.json files written. It does not fail when nothing
 * was dumped: check `files.length`.
 */
export async function dump(options: DumpOptions): Promise<DumpResult> {
    if (options.command.length === 0) {
        throw new Error("dump needs a build command.");
    }
    const cwd = resolve(options.cwd ?? process.cwd());
    const outDir = resolve(cwd, options.outDir);
    const baseEnv = options.env ?? process.env;

    const logDir = await mkdtemp(join(tmpdir(), "tsd-dump-"));
    const log = join(logDir, "dumps.jsonl");

    try {
        const env: NodeJS.ProcessEnv = {
            ...baseEnv,
            TSD_DUMP_DIR: outDir,
            TSD_DUMP_ROOT: cwd,
            TSD_DUMP_LOG: log,
            NODE_OPTIONS: nodeOptionsWithPreload(baseEnv.NODE_OPTIONS),
        };
        const exitCode = await runBuild(options.command, cwd, env, options.buildStdout ?? "inherit");
        const content = await readFile(log, "utf8").catch(() => "");

        return { exitCode, ...parseLog(content) };
    } finally {
        await rm(logDir, { recursive: true, force: true });
    }
}
