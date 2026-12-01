import type ts from "typescript";
import { UsageError } from "./usage-error";
/** The TypeScript compiler API, as TypeScript 5 and 6 provide it. */
export type TypeScriptApi = typeof ts;
/**
 * Thrown when the installed `typescript` package has no usable JavaScript API.
 * It is a `UsageError`, so the CLI prints the message without a stack trace.
 */
export declare class TypeScriptApiError extends UsageError {
    constructor(message: string);
}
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
export declare function loadTypeScriptApi(resolveFrom?: string): TypeScriptApi;
/** For CLI commands: loads the API, or prints why it cannot and exits with code 1. */
export declare function loadTypeScriptApiOrExit(): TypeScriptApi;
