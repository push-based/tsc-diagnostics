import { createRequire } from "node:module";
import { join } from "node:path";
import type ts from "typescript";
import { UsageError } from "./usage-error";

/** The TypeScript compiler API, as TypeScript 5 and 6 provide it. */
export type TypeScriptApi = typeof ts;

/**
 * Thrown when the installed `typescript` package has no usable JavaScript API.
 * It is a `UsageError`, so the CLI prints the message without a stack trace.
 */
export class TypeScriptApiError extends UsageError {
    constructor(message: string) {
        super(message);
        this.name = "TypeScriptApiError";
    }
}

// What `fix-tsconfig`, `list` and `diagnostics --fix` call. TypeScript 7 (the
// native compiler) exports only `version` and `versionMajorMinor`.
const REQUIRED_FUNCTIONS = [
    "parseConfigFileTextToJson",
    "parseJsonText",
    "parseJsonSourceFileConfigFileContent",
    "flattenDiagnosticMessageText",
    "getLineAndCharacterOfPosition",
    "isObjectLiteralExpression",
] as const;

let cached: TypeScriptApi | undefined;

/**
 * Returns the `typescript` package installed next to this package (a peer
 * dependency, so the consumer's own copy), or throws a TypeScriptApiError when
 * it is missing or does not provide the JavaScript API.
 *
 * TypeScript is loaded on the first call, never when a module is imported:
 * `diagnostics` without `--fix` only spawns `tsc`, so it keeps working with
 * TypeScript 7 or with `--typescript` pointing elsewhere.
 *
 * `resolveFrom` loads `typescript` as seen from that folder instead (not cached).
 */
export function loadTypeScriptApi(resolveFrom?: string): TypeScriptApi {
    if (!resolveFrom && cached) return cached;

    const requireFrom = resolveFrom ? createRequire(join(resolveFrom, "noop.js")) : require;
    let api: unknown;
    try {
        api = requireFrom("typescript");
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "MODULE_NOT_FOUND") throw error;
        throw new TypeScriptApiError(
            "This command needs the TypeScript 5 or 6 JavaScript API, but the \"typescript\" package was not found.\n" +
            "Install it in your workspace, for example: npm install --save-dev typescript@6",
        );
    }

    const candidate = api as Partial<Record<string, unknown>> | undefined;
    const missing = REQUIRED_FUNCTIONS.filter((name) => typeof candidate?.[name] !== "function");
    if (missing.length > 0 || typeof candidate?.sys !== "object" || candidate.sys === null) {
        const version = typeof candidate?.version === "string" ? candidate.version : "(unknown version)";
        throw new TypeScriptApiError(
            `This command needs the TypeScript 5 or 6 JavaScript API. Found TypeScript ${version}, which does not provide it.`,
        );
    }

    if (!resolveFrom) cached = api as TypeScriptApi;
    return api as TypeScriptApi;
}

/** For CLI commands: loads the API, or prints why it cannot and exits with code 1. */
export function loadTypeScriptApiOrExit(): TypeScriptApi {
    try {
        return loadTypeScriptApi();
    } catch (error) {
        if (!(error instanceof TypeScriptApiError)) throw error;
        console.error(`Error: ${error.message}`);
        process.exit(1);
    }
}
