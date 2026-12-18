"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.CORE_OPTION_NAMES = exports.ADAPTER_PACKAGE_PREFIX = void 0;
exports.validateAdapter = validateAdapter;
exports.resolveAdapterModule = resolveAdapterModule;
exports.loadAdapter = loadAdapter;
const node_fs_1 = require("node:fs");
const node_module_1 = require("node:module");
const node_path_1 = require("node:path");
const node_process_1 = __importDefault(require("node:process"));
const node_url_1 = require("node:url");
const tsc_1 = require("./tsc");
const usage_error_1 = require("../usage-error");
/** Package name prefix tried first for `--compiler <value>`. */
exports.ADAPTER_PACKAGE_PREFIX = "@push-based/tsc-diagnostics-";
/**
 * Long flag names of `tsc-diagnostics diagnostics`. An adapter may not
 * declare an option with one of these names.
 */
exports.CORE_OPTION_NAMES = [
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
function isObject(value) {
    return typeof value === "object" && value !== null;
}
function isOptionalFunction(value) {
    return value === undefined || typeof value === "function";
}
/**
 * Checks that `candidate` is a usable compiler adapter and returns it.
 * Throws an error that names `source` (where the adapter came from) and
 * what is wrong.
 */
function validateAdapter(candidate, source) {
    const fail = (problem) => {
        throw new usage_error_1.UsageError(`Invalid compiler adapter from ${source}: ${problem}`);
    };
    if (!isObject(candidate)) {
        return fail("expected an object.");
    }
    const adapter = candidate;
    if (typeof adapter.name !== "string" || adapter.name.trim() === "") {
        fail("`name` must be a non-empty string.");
    }
    for (const flag of ["supportsBuild", "supportsTrace"]) {
        if (typeof adapter[flag] !== "boolean") {
            fail(`\`${flag}\` must be true or false.`);
        }
    }
    for (const hook of ["resolveCli", "buildArgs", "run", "setup", "teardown", "validate"]) {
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
    if (adapter.nxExternalDependencies !== undefined &&
        (!Array.isArray(adapter.nxExternalDependencies) ||
            !adapter.nxExternalDependencies.every((item) => typeof item === "string"))) {
        fail("`nxExternalDependencies` must be an array of strings.");
    }
    if (adapter.options !== undefined) {
        if (!Array.isArray(adapter.options)) {
            fail("`options` must be an array.");
        }
        const seen = new Set();
        for (const option of adapter.options ?? []) {
            if (!isObject(option) || typeof option.name !== "string") {
                fail("every entry of `options` needs a `name`.");
            }
            const { name, type } = option;
            if (!OPTION_NAME.test(name)) {
                fail(`option name "${name}" must be letters, digits and "-", ` +
                    'without the leading "--".');
            }
            if (exports.CORE_OPTION_NAMES.includes(name)) {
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
    return adapter;
}
/**
 * The adapter in a loaded module: `default` or `adapter`. For a CommonJS
 * module, `import()` puts `module.exports` on `default`, so
 * `default.adapter` and `default.default` (a compiled ES module) count too.
 */
function pickAdapterExport(loaded) {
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
    return candidates.find((candidate) => isObject(candidate) && typeof candidate.name === "string");
}
function describeResolveFailure(error) {
    const code = error.code;
    if (code === "MODULE_NOT_FOUND") {
        return "not found";
    }
    return (error.message ?? String(error)).split("\n")[0];
}
/** The conditions Node.js matches in a package's `exports` for `import()`. */
const IMPORT_CONDITIONS = new Set(["import", "node", "default"]);
/**
 * The target of one `exports` entry under the import conditions: a string,
 * `null` when the entry says "not exported", undefined when nothing matches.
 */
function resolveExportsTarget(target, star) {
    if (typeof target === "string") {
        return star === undefined ? target : target.split("*").join(star);
    }
    if (target === null) {
        return null;
    }
    if (Array.isArray(target)) {
        for (const entry of target) {
            const resolved = resolveExportsTarget(entry, star);
            if (typeof resolved === "string")
                return resolved;
        }
        return undefined;
    }
    if (isObject(target)) {
        for (const [condition, value] of Object.entries(target)) {
            if (!IMPORT_CONDITIONS.has(condition))
                continue;
            const resolved = resolveExportsTarget(value, star);
            if (resolved !== undefined)
                return resolved;
        }
    }
    return undefined;
}
/** The file a package's `exports` gives for `subpath` (`.` or `./x`) under the import conditions. */
function resolveExportsForImport(packageFolder, exportsField, subpath) {
    const isSubpathMap = isObject(exportsField) && Object.keys(exportsField).some((key) => key.startsWith("."));
    let target;
    let star;
    if (!isSubpathMap) {
        if (subpath !== ".")
            return undefined;
        target = exportsField;
    }
    else {
        const map = exportsField;
        if (Object.prototype.hasOwnProperty.call(map, subpath)) {
            target = map[subpath];
        }
        else {
            // Subpath patterns ("./features/*.js"). As in Node.js, the longest
            // prefix before the "*" wins, and among equal prefixes the longest pattern.
            let bestPrefix = -1;
            let bestLength = -1;
            for (const key of Object.keys(map)) {
                const starAt = key.indexOf("*");
                if (starAt === -1 || starAt !== key.lastIndexOf("*"))
                    continue;
                const prefix = key.slice(0, starAt);
                const suffix = key.slice(starAt + 1);
                if (subpath.length > prefix.length + suffix.length &&
                    subpath.startsWith(prefix) &&
                    subpath.endsWith(suffix) &&
                    (prefix.length > bestPrefix || (prefix.length === bestPrefix && key.length > bestLength))) {
                    bestPrefix = prefix.length;
                    bestLength = key.length;
                    target = map[key];
                    star = subpath.slice(prefix.length, subpath.length - suffix.length);
                }
            }
            if (bestPrefix === -1)
                return undefined;
        }
    }
    const resolved = resolveExportsTarget(target, star);
    if (typeof resolved !== "string" || !resolved.startsWith("./")) {
        return undefined;
    }
    const file = (0, node_path_1.resolve)(packageFolder, resolved);
    const fromPackage = (0, node_path_1.relative)(packageFolder, file);
    const inside = fromPackage !== "" && !fromPackage.startsWith("..") && !(0, node_path_1.isAbsolute)(fromPackage);
    return inside && (0, node_fs_1.existsSync)(file) ? file : undefined;
}
/**
 * Resolves a package request the way `import()` does, for a package whose
 * `exports` has no entry for `require()` (an ES module package that only
 * lists the `import` condition). `require.resolve` fails for those with
 * ERR_PACKAGE_PATH_NOT_EXPORTED, and Node.js has no API that resolves with
 * the import conditions from another folder, so this reads `exports` itself.
 */
function resolvePackageForImport(request, requireFromCwd) {
    const parts = request.split("/");
    const nameLength = request.startsWith("@") ? 2 : 1;
    const name = parts.slice(0, nameLength).join("/");
    const rest = parts.slice(nameLength).join("/");
    const subpath = rest === "" ? "." : `./${rest}`;
    for (const folder of requireFromCwd.resolve.paths(name) ?? []) {
        const packageFolder = (0, node_path_1.join)(folder, name);
        const manifest = (0, node_path_1.join)(packageFolder, "package.json");
        if (!(0, node_fs_1.existsSync)(manifest))
            continue;
        try {
            const { exports: exportsField } = JSON.parse((0, node_fs_1.readFileSync)(manifest, "utf8"));
            return exportsField === undefined
                ? undefined
                : resolveExportsForImport(packageFolder, exportsField, subpath);
        }
        catch {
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
function resolveAdapterModule(value, cwd = node_process_1.default.cwd()) {
    const requireFromCwd = (0, node_module_1.createRequire)((0, node_path_1.join)(cwd, "noop.js"));
    const isPath = value.startsWith(".") || (0, node_path_1.isAbsolute)(value);
    const candidates = [];
    if (!isPath) {
        if (!value.startsWith("@")) {
            candidates.push({
                label: `package "${exports.ADAPTER_PACKAGE_PREFIX}${value}"`,
                request: `${exports.ADAPTER_PACKAGE_PREFIX}${value}`,
                isPackage: true,
            });
        }
        candidates.push({ label: `package "${value}"`, request: value, isPackage: true });
    }
    const asPath = (0, node_path_1.resolve)(cwd, value);
    candidates.push({ label: `path ${asPath}`, request: asPath, isPackage: false });
    const tried = [];
    for (const candidate of candidates) {
        try {
            return requireFromCwd.resolve(candidate.request);
        }
        catch (error) {
            if (candidate.isPackage && error.code === "ERR_PACKAGE_PATH_NOT_EXPORTED") {
                const file = resolvePackageForImport(candidate.request, requireFromCwd);
                if (file !== undefined)
                    return file;
            }
            tried.push(`  - ${candidate.label}: ${describeResolveFailure(error)}`);
        }
    }
    throw new usage_error_1.UsageError([
        `Could not find the compiler adapter "${value}" (resolved from ${cwd}). Tried:`,
        ...tried,
        "",
        'Use "tsc" for the built-in TypeScript compiler, install the adapter package, ' +
            "or pass a path to the adapter module.",
    ].join("\n"));
}
/**
 * Loads the adapter for `--compiler <value>`: `tsc` is built in; anything
 * else is resolved with `resolveAdapterModule` and loaded with `import()`,
 * so ES modules and CommonJS modules both work.
 */
async function loadAdapter(value, cwd = node_process_1.default.cwd()) {
    if (value === tsc_1.tscAdapter.name) {
        return tsc_1.tscAdapter;
    }
    const file = resolveAdapterModule(value, cwd);
    let loaded;
    try {
        // `module` is node16, so this stays a real import() in the CommonJS output.
        loaded = await import((0, node_url_1.pathToFileURL)(file).href);
    }
    catch (error) {
        throw new usage_error_1.UsageError(`Could not load the compiler adapter "${value}" from ${file}: ${error.message}`);
    }
    const adapter = pickAdapterExport(loaded);
    if (!adapter) {
        throw new usage_error_1.UsageError(`${file} (from --compiler "${value}") does not export a compiler adapter ` +
            "as `default` or `adapter`.");
    }
    return validateAdapter(adapter, file);
}
