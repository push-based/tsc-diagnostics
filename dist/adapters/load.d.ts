import type { CompilerAdapter } from "../adapter.types";
/** Package name prefix tried first for `--compiler <value>`. */
export declare const ADAPTER_PACKAGE_PREFIX = "@push-based/tsc-diagnostics-";
/**
 * Long flag names of `tsc-diagnostics diagnostics`. An adapter may not
 * declare an option with one of these names.
 */
export declare const CORE_OPTION_NAMES: readonly string[];
/**
 * Checks that `candidate` is a usable compiler adapter and returns it.
 * Throws an error that names `source` (where the adapter came from) and
 * what is wrong.
 */
export declare function validateAdapter(candidate: unknown, source: string): CompilerAdapter;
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
export declare function resolveAdapterModule(value: string, cwd?: string): string;
/**
 * Loads the adapter for `--compiler <value>`: `tsc` is built in; anything
 * else is resolved with `resolveAdapterModule` and loaded with `import()`,
 * so ES modules and CommonJS modules both work.
 */
export declare function loadAdapter(value: string, cwd?: string): Promise<CompilerAdapter>;
