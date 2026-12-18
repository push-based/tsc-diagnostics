import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { isAbsolute, join, relative, resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import type { CompilerAdapter } from "../adapter.types";
import { tscAdapter } from "./tsc";
import { UsageError } from "../usage-error";

/** Package name prefix tried first for `--compiler <value>`. */
export const ADAPTER_PACKAGE_PREFIX = "@push-based/tsc-diagnostics-";

/**
 * Long flag names of `tsc-diagnostics diagnostics`. An adapter may not
 * declare an option with one of these names.
 */
export const CORE_OPTION_NAMES: readonly string[] = [
    "mode",
    "project",
    "name",
    "note",
    "reportFormat",
    "typescript",
    "trace",
    "analyze-trace",
    "no-analyze-trace",
    "allow-npx",
    "output-base",
    "output-dir",
    "node-options",
    "build",
    "pretty",
    "fix",
    "help",
    "compiler",
];

const OPTION_NAME = /^[A-Za-z0-9][A-Za-z0-9-]*$/;

function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null;
}

function isOptionalFunction(value: unknown): boolean {
    return value === undefined || typeof value === "function";
}

/**
 * Checks that `candidate` is a usable compiler adapter and returns it.
 * Throws an error that names `source` (where the adapter came from) and
 * what is wrong.
 */
export function validateAdapter(candidate: unknown, source: string): CompilerAdapter {
    const fail = (problem: string): never => {
        throw new UsageError(`Invalid compiler adapter from ${source}: ${problem}`);
    };

    if (!isObject(candidate)) {
        return fail("expected an object.");
    }

    const adapter = candidate as Partial<CompilerAdapter> & Record<string, unknown>;

    if (typeof adapter.name !== "string" || adapter.name.trim() === "") {
        fail("`name` must be a non-empty string.");
    }

    for (const flag of ["supportsBuild", "supportsTrace"] as const) {
        if (typeof adapter[flag] !== "boolean") {
            fail(`\`${flag}\` must be true or false.`);
        }
    }

    for (const hook of ["resolveCli", "buildArgs", "run", "setup", "teardown", "validate"] as const) {
        if (!isOptionalFunction(adapter[hook])) {
            fail(`\`${hook}\` must be a function.`);
        }
    }

    if (adapter.run && adapter.resolveCli) {
        fail("implement either `run` (Mode B) or `resolveCli` (Mode A), not both.");
    }

    if (!adapter.run && !adapter.resolveCli) {
        fail("implement `run` (Mode B) or `resolveCli` (Mode A).");
    }

    if (adapter.run && adapter.buildArgs) {
        fail("`buildArgs` is only used with `resolveCli`; remove it or use Mode A.");
    }

    if (
        adapter.nxExternalDependencies !== undefined &&
        (!Array.isArray(adapter.nxExternalDependencies) ||
            !adapter.nxExternalDependencies.every((item) => typeof item === "string"))
    ) {
        fail("`nxExternalDependencies` must be an array of strings.");
    }

    if (adapter.options !== undefined) {
        if (!Array.isArray(adapter.options)) {
            fail("`options` must be an array.");
        }

        const seen = new Set<string>();

        for (const option of adapter.options ?? []) {
            if (!isObject(option) || typeof option.name !== "string") {
                fail("every entry of `options` needs a `name`.");
            }

            const { name, type } = option;

            if (!OPTION_NAME.test(name)) {
                fail(
                    `option name "${name}" must be letters, digits and "-", ` +
                    'without the leading "--".',
                );
            }

            if (CORE_OPTION_NAMES.includes(name)) {
                fail(`option "--${name}" is already a tsc-diagnostics option.`);
            }

            if (seen.has(name)) {
                fail(`option "--${name}" is declared twice.`);
            }

            seen.add(name);

            if (type !== "boolean" && type !== "string") {
                fail(`option "--${name}" needs \`type\` "boolean" or "string".`);
            }

            if (typeof option.description !== "string") {
                fail(`option "--${name}" needs a \`description\`.`);
            }
        }
    }

    return adapter as CompilerAdapter;
}

/**
 * The adapter in a loaded module: `default` or `adapter`. For a CommonJS
 * module, `import()` puts `module.exports` on `default`, so
 * `default.adapter` and `default.default` (a compiled ES module) count too.
 */
function pickAdapterExport(loaded: unknown): unknown {
    if (!isObject(loaded)) {
        return undefined;
    }

    const fallback = isObject(loaded.default) ? loaded.default : undefined;
    const candidates = [
        loaded.default,
        loaded.adapter,
        fallback?.adapter,
        fallback?.default,
    ];

    return candidates.find(
        (candidate) => isObject(candidate) && typeof candidate.name === "string",
    );
}

function describeResolveFailure(error: unknown): string {
    const code = (error as NodeJS.ErrnoException).code;

    if (code === "MODULE_NOT_FOUND") {
        return "not found";
    }

    return ((error as Error).message ?? String(error)).split("\n")[0];
}

/** The conditions Node.js matches in a package's `exports` for `import()`. */
const IMPORT_CONDITIONS = new Set(["import", "node", "default"]);

/**
 * The target of one `exports` entry under the import conditions: a string,
 * `null` when the entry says "not exported", undefined when nothing matches.
 */
function resolveExportsTarget(target: unknown, star: string | undefined): string | null | undefined {
    if (typeof target === "string") {
        return star === undefined ? target : target.split("*").join(star);
    }

    if (target === null) {
        return null;
    }

    if (Array.isArray(target)) {
        for (const entry of target) {
            const resolved = resolveExportsTarget(entry, star);
            if (typeof resolved === "string") return resolved;
        }

        return undefined;
    }

    if (isObject(target)) {
        for (const [condition, value] of Object.entries(target)) {
            if (!IMPORT_CONDITIONS.has(condition)) continue;

            const resolved = resolveExportsTarget(value, star);
            if (resolved !== undefined) return resolved;
        }
    }

    return undefined;
}

/** The file a package's `exports` gives for `subpath` (`.` or `./x`) under the import conditions. */
function resolveExportsForImport(packageFolder: string, exportsField: unknown, subpath: string): string | undefined {
    const isSubpathMap = isObject(exportsField) && Object.keys(exportsField).some((key) => key.startsWith("."));
    let target: unknown;
    let star: string | undefined;

    if (!isSubpathMap) {
        if (subpath !== ".") return undefined;
        target = exportsField;
    } else {
        const map = exportsField as Record<string, unknown>;

        if (Object.prototype.hasOwnProperty.call(map, subpath)) {
            target = map[subpath];
        } else {
            // Subpath patterns ("./features/*.js"). As in Node.js, the longest
            // prefix before the "*" wins, and among equal prefixes the longest pattern.
            let bestPrefix = -1;
            let bestLength = -1;

            for (const key of Object.keys(map)) {
                const starAt = key.indexOf("*");
                if (starAt === -1 || starAt !== key.lastIndexOf("*")) continue;

                const prefix = key.slice(0, starAt);
                const suffix = key.slice(starAt + 1);

                if (
                    subpath.length > prefix.length + suffix.length &&
                    subpath.startsWith(prefix) &&
                    subpath.endsWith(suffix) &&
                    (prefix.length > bestPrefix || (prefix.length === bestPrefix && key.length > bestLength))
                ) {
                    bestPrefix = prefix.length;
                    bestLength = key.length;
                    target = map[key];
                    star = subpath.slice(prefix.length, subpath.length - suffix.length);
                }
            }

            if (bestPrefix === -1) return undefined;
        }
    }

    const resolved = resolveExportsTarget(target, star);

    if (typeof resolved !== "string" || !resolved.startsWith("./")) {
        return undefined;
    }

    const file = resolve(packageFolder, resolved);
    const fromPackage = relative(packageFolder, file);
    const inside = fromPackage !== "" && !fromPackage.startsWith("..") && !isAbsolute(fromPackage);

    return inside && existsSync(file) ? file : undefined;
}

/**
 * Resolves a package request the way `import()` does, for a package whose
 * `exports` has no entry for `require()` (an ES module package that only
 * lists the `import` condition). `require.resolve` fails for those with
 * ERR_PACKAGE_PATH_NOT_EXPORTED, and Node.js has no API that resolves with
 * the import conditions from another folder, so this reads `exports` itself.
 */
function resolvePackageForImport(request: string, requireFromCwd: NodeRequire): string | undefined {
    const parts = request.split("/");
    const nameLength = request.startsWith("@") ? 2 : 1;
    const name = parts.slice(0, nameLength).join("/");
    const rest = parts.slice(nameLength).join("/");
    const subpath = rest === "" ? "." : `./${rest}`;

    for (const folder of requireFromCwd.resolve.paths(name) ?? []) {
        const packageFolder = join(folder, name);
        const manifest = join(packageFolder, "package.json");

        if (!existsSync(manifest)) continue;

        try {
            const { exports: exportsField } = JSON.parse(readFileSync(manifest, "utf8")) as { exports?: unknown };

            return exportsField === undefined
                ? undefined
                : resolveExportsForImport(packageFolder, exportsField, subpath);
        } catch {
            return undefined;
        }
    }

    return undefined;
}

/**
 * The module file for `--compiler <value>`, resolved from `cwd`:
 *
 * 1. `@push-based/tsc-diagnostics-<value>` as a package,
 * 2. `<value>` as a package,
 * 3. `<value>` as a path relative to `cwd` (or absolute).
 *
 * Steps 1 and 2 are skipped for values starting with `.` or absolute paths;
 * step 1 also for scoped package names. A package is resolved as `require()`
 * resolves it and, when its `exports` has no entry for that, as `import()`
 * resolves it, so CommonJS, dual and ES-module-only packages all work.
 * Throws an error listing every candidate when none resolves.
 */
export function resolveAdapterModule(value: string, cwd: string = process.cwd()): string {
    const requireFromCwd = createRequire(join(cwd, "noop.js"));
    const isPath = value.startsWith(".") || isAbsolute(value);
    const candidates: { label: string; request: string; isPackage: boolean }[] = [];

    if (!isPath) {
        if (!value.startsWith("@")) {
            candidates.push({
                label: `package "${ADAPTER_PACKAGE_PREFIX}${value}"`,
                request: `${ADAPTER_PACKAGE_PREFIX}${value}`,
                isPackage: true,
            });
        }

        candidates.push({ label: `package "${value}"`, request: value, isPackage: true });
    }

    const asPath = resolve(cwd, value);
    candidates.push({ label: `path ${asPath}`, request: asPath, isPackage: false });

    const tried: string[] = [];

    for (const candidate of candidates) {
        try {
            return requireFromCwd.resolve(candidate.request);
        } catch (error) {
            if (candidate.isPackage && (error as NodeJS.ErrnoException).code === "ERR_PACKAGE_PATH_NOT_EXPORTED") {
                const file = resolvePackageForImport(candidate.request, requireFromCwd);
                if (file !== undefined) return file;
            }

            tried.push(`  - ${candidate.label}: ${describeResolveFailure(error)}`);
        }
    }

    throw new UsageError(
        [
            `Could not find the compiler adapter "${value}" (resolved from ${cwd}). Tried:`,
            ...tried,
            "",
            'Use "tsc" for the built-in TypeScript compiler, install the adapter package, ' +
            "or pass a path to the adapter module.",
        ].join("\n"),
    );
}

/**
 * Loads the adapter for `--compiler <value>`: `tsc` is built in; anything
 * else is resolved with `resolveAdapterModule` and loaded with `import()`,
 * so ES modules and CommonJS modules both work.
 */
export async function loadAdapter(value: string, cwd: string = process.cwd()): Promise<CompilerAdapter> {
    if (value === tscAdapter.name) {
        return tscAdapter;
    }

    const file = resolveAdapterModule(value, cwd);
    let loaded: unknown;

    try {
        // `module` is node16, so this stays a real import() in the CommonJS output.
        loaded = await import(pathToFileURL(file).href);
    } catch (error) {
        throw new UsageError(
            `Could not load the compiler adapter "${value}" from ${file}: ${(error as Error).message}`,
        );
    }

    const adapter = pickAdapterExport(loaded);

    if (!adapter) {
        throw new UsageError(
            `${file} (from --compiler "${value}") does not export a compiler adapter ` +
            "as `default` or `adapter`.",
        );
    }

    return validateAdapter(adapter, file);
}
