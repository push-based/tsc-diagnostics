import process from "node:process";

/**
 * An error whose message is meant for the person running the command: an
 * unknown flag, options that cannot be combined, a compiler adapter that
 * cannot be found. The CLI prints only the message of a `UsageError`; any
 * other error is printed with its stack trace, since it points at a bug.
 *
 * Adapters may throw it too. An error from another copy of this package is
 * recognised by its `name`, so `error.name = "UsageError"` works as well.
 */
export class UsageError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "UsageError";
    }
}

/** True for a `UsageError`, also one created by another copy of this package. */
export function isUsageError(error: unknown): error is Error {
    return error instanceof UsageError || (error instanceof Error && error.name === "UsageError");
}

/**
 * Ends a command-line run that threw: prints the message of a `UsageError`,
 * or "Unhandled error:" plus the stack trace of anything else, and exits
 * with code 1.
 */
export function exitWithCliError(error: unknown): never {
    if (isUsageError(error)) {
        console.error(error.message);
    } else {
        console.error("Unhandled error:", error);
    }
    process.exit(1);
}
