/**
 * Variants for `tsc-diagnostics sweep`: one compile per compiler-option
 * override, compared against a baseline compile of the same tsconfig.
 */

import { UsageError } from "./usage-error";

/** Why a `skip` variant is not run. */
export type SweepSkipKind =
    /** Only affects the language service (editors), not a batch compile. */
    | "editor"
    /** Needs the project to be restructured; not a single-option change. */
    | "structural"
    /** Covered elsewhere (by the sweep itself, or another variant). */
    | "note";

/**
 * One compile of a sweep. `override` goes into the `compilerOptions` of a
 * temporary tsconfig that `extends` the target tsconfig, written in tsconfig
 * JSON form (`{ "moduleResolution": "bundler", "types": [] }`).
 */
export interface SweepVariant {
    /** Unique within a sweep; shown as the run's note. `baseline` is reserved. */
    name: string;
    /** `compilerOptions` to set on top of the target tsconfig. */
    override: Record<string, unknown>;
    /** `measure` runs the variant; `skip` only lists it in the summary. */
    category: "measure" | "skip";
    /** For `skip`: what kind of option it is. */
    kind?: SweepSkipKind;
    /** For `skip`: why it is not run. */
    reason?: string;
    /** One line: what the option changes and why it can matter for speed. */
    impact?: string;
    /**
     * The override only changes emitted output, so it is skipped when the
     * sweep does not emit (`--no-emit`, or `noEmit` in the tsconfig).
     * Default: true when every option in `override` is an emit-only option.
     */
    emitOnly?: boolean;
}

/**
 * Compiler options that only change what is written, not what is
 * type-checked. A variant made only of these is an emit-only variant.
 */
export const EMIT_ONLY_OPTIONS: ReadonlySet<string> = new Set([
    "declaration",
    "declarationDir",
    "declarationMap",
    "emitBOM",
    "emitDeclarationOnly",
    "importHelpers",
    "inlineSourceMap",
    "inlineSources",
    "mapRoot",
    "newLine",
    "noEmitHelpers",
    "outDir",
    "preserveConstEnums",
    "removeComments",
    "sourceMap",
    "sourceRoot",
    "stripInternal",
]);

/** True when the variant only changes emitted output (see `SweepVariant.emitOnly`). */
export function isEmitOnlyVariant(variant: SweepVariant): boolean {
    if (variant.emitOnly !== undefined) {
        return variant.emitOnly;
    }

    const keys = Object.keys(variant.override);

    return keys.length > 0 && keys.every((key) => EMIT_ONLY_OPTIONS.has(key));
}

/** A variant that sets `incremental: true` runs twice: cold, then warm. */
export function isIncrementalVariant(variant: SweepVariant): boolean {
    return variant.override.incremental === true;
}

/** The variants `sweep` runs when no `--variants` file is given. */
export const DEFAULT_SWEEP_VARIANTS: readonly SweepVariant[] = [
    // Type-checking scope
    {
        name: "skipLibCheck=true",
        override: { skipLibCheck: true },
        category: "measure",
        impact: "Skips type-checking all .d.ts files, usually the largest single saving.",
    },
    {
        name: "skipLibCheck=false",
        override: { skipLibCheck: false },
        category: "measure",
        impact: "Type-checks all .d.ts files: what skipLibCheck saves when it is already on.",
    },
    {
        name: "types=[]",
        override: { types: [] },
        category: "measure",
        impact: "Stops loading every @types package automatically (TypeScript 6 default).",
    },
    {
        name: "allowJs=false",
        override: { allowJs: false, checkJs: false },
        category: "measure",
        impact: "Stops including and checking JavaScript files.",
    },
    {
        name: "resolveJsonModule=false",
        override: { resolveJsonModule: false },
        category: "measure",
        impact: "Stops importing .json files as typed modules.",
    },
    // Module resolution
    {
        name: "moduleResolution=bundler",
        override: { module: "esnext", moduleResolution: "bundler" },
        category: "measure",
        impact: "Bundler resolution: fewer lookups than node10, no file extensions required.",
    },
    {
        name: "moduleResolution=node16",
        override: { module: "node16", moduleResolution: "node16" },
        category: "measure",
        impact: "Node.js ESM/CJS resolution with package.json exports.",
    },
    {
        name: "moduleResolution=nodenext",
        override: { module: "nodenext", moduleResolution: "nodenext" },
        category: "measure",
        impact: "Like node16, following the newest Node.js rules.",
    },
    {
        name: "resolvePackageJsonExports=false",
        override: { resolvePackageJsonExports: false },
        category: "measure",
        impact: "Ignores package.json exports maps when resolving packages.",
    },
    {
        name: "resolvePackageJsonImports=false",
        override: { resolvePackageJsonImports: false },
        category: "measure",
        impact: "Ignores package.json imports maps (#subpath imports).",
    },
    {
        name: "preserveSymlinks=true",
        override: { preserveSymlinks: true },
        category: "measure",
        impact: "Does not resolve symlinks; linked packages may then be loaded more than once.",
    },
    // Per-file restrictions
    {
        name: "isolatedModules=true",
        override: { isolatedModules: true },
        category: "measure",
        impact: "Restricts code to what single-file transpilers handle; adds checks.",
    },
    {
        name: "verbatimModuleSyntax=true",
        override: { verbatimModuleSyntax: true },
        category: "measure",
        impact: "Emits imports as written; no import elision analysis.",
    },
    {
        name: "isolatedDeclarations=true",
        override: { isolatedDeclarations: true },
        category: "measure",
        impact: "Requires explicit types on exports so .d.ts files can be emitted per file.",
    },
    // Project mode
    {
        name: "composite=true",
        override: { composite: true },
        category: "measure",
        impact: "Project-reference mode: forces declaration emit and a .tsbuildinfo file.",
    },
    {
        name: "incremental",
        override: { incremental: true },
        category: "measure",
        impact: "Writes a .tsbuildinfo file; the warm run shows what a rebuild costs.",
    },
    // Emit
    {
        name: "declaration=false",
        override: { declaration: false, declarationMap: false, emitDeclarationOnly: false },
        category: "measure",
        impact: "No .d.ts output: removes declaration emit.",
    },
    {
        name: "declarationMap=false",
        override: { declarationMap: false },
        category: "measure",
        impact: "No .d.ts.map files.",
    },
    {
        name: "emitDeclarationOnly=true",
        override: { emitDeclarationOnly: true },
        category: "measure",
        impact: "Writes only .d.ts files, no JavaScript.",
    },
    {
        name: "sourceMap=false",
        override: { sourceMap: false, inlineSourceMap: false, inlineSources: false },
        category: "measure",
        impact: "No source maps of any kind.",
    },
    {
        name: "removeComments=true",
        override: { removeComments: true },
        category: "measure",
        impact: "Drops comments from emitted JavaScript.",
    },
    // Listed, not run
    {
        name: "include / exclude / files",
        override: {},
        category: "skip",
        kind: "structural",
        reason: "Which files belong to the project; change the tsconfig itself and run diagnostics again.",
    },
    {
        name: "references",
        override: {},
        category: "skip",
        kind: "structural",
        reason: "Needs the project split into referenced projects; not a single-option change.",
    },
    {
        name: "rootDir / rootDirs",
        override: {},
        category: "skip",
        kind: "structural",
        reason: "Project layout, not a speed setting.",
    },
    {
        name: "baseUrl / paths",
        override: {},
        category: "skip",
        kind: "structural",
        reason: "Removing mappings breaks the imports that use them.",
    },
    {
        name: "language-service options",
        override: {},
        category: "skip",
        kind: "editor",
        reason:
            "disableReferencedProjectLoad, disableSolutionSearching, disableSourceOfProjectReferenceRedirect " +
            "only affect editors, not a command-line compile.",
    },
    {
        name: "noEmit",
        override: {},
        category: "skip",
        kind: "note",
        reason: "Use sweep --no-emit to compare type-checking only.",
    },
    {
        name: "outDir / declarationDir / tsBuildInfoFile",
        override: {},
        category: "skip",
        kind: "note",
        reason: "The sweep redirects them to a temporary folder for every run.",
    },
];

const SKIP_KINDS: ReadonlySet<string> = new Set(["editor", "structural", "note"]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function describeEntry(index: number, entry: unknown): string {
    const name = isPlainObject(entry) && typeof entry.name === "string" ? ` ("${entry.name}")` : "";
    return `entry ${index + 1}${name}`;
}

/**
 * Checks a variant list (for example the parsed `--variants` file) and
 * returns it as `SweepVariant[]`. Throws on the first invalid entry, naming
 * it by position and name. `skip` entries may leave out `override`.
 */
export function validateSweepVariants(value: unknown, source = "the variant list"): SweepVariant[] {
    const list = isPlainObject(value) && Array.isArray(value.variants) ? value.variants : value;

    if (!Array.isArray(list)) {
        throw new UsageError(
            `Invalid ${source}: expected an array of variants, or { "variants": [...] }.`,
        );
    }

    const names = new Set<string>();
    const variants: SweepVariant[] = [];

    list.forEach((entry: unknown, index) => {
        const fail = (problem: string): never => {
            throw new UsageError(`Invalid ${source}, ${describeEntry(index, entry)}: ${problem}`);
        };

        if (!isPlainObject(entry)) {
            fail("must be an object.");
        }

        const raw = entry as Record<string, unknown>;

        if (typeof raw.name !== "string" || raw.name.trim() === "") {
            fail('"name" must be a non-empty string.');
        }

        const name = raw.name as string;

        if (name === "baseline") {
            fail('"baseline" is reserved for the baseline run.');
        }

        if (names.has(name)) {
            fail(`the name "${name}" is used twice.`);
        }

        if (raw.category !== "measure" && raw.category !== "skip") {
            fail('"category" must be "measure" or "skip".');
        }

        const category = raw.category as SweepVariant["category"];

        if (raw.override === undefined && category === "skip") {
            raw.override = {};
        }

        if (!isPlainObject(raw.override)) {
            fail('"override" must be an object of compilerOptions.');
        }

        if (category === "measure" && Object.keys(raw.override as object).length === 0) {
            fail('"override" of a "measure" variant must set at least one option.');
        }

        for (const field of ["reason", "impact"] as const) {
            if (raw[field] !== undefined && typeof raw[field] !== "string") {
                fail(`"${field}" must be a string.`);
            }
        }

        if (raw.kind !== undefined && (typeof raw.kind !== "string" || !SKIP_KINDS.has(raw.kind))) {
            fail('"kind" must be "editor", "structural" or "note".');
        }

        if (raw.emitOnly !== undefined && typeof raw.emitOnly !== "boolean") {
            fail('"emitOnly" must be true or false.');
        }

        const known = new Set(["name", "override", "category", "kind", "reason", "impact", "emitOnly"]);
        const unknown = Object.keys(raw).find((key) => !known.has(key));

        if (unknown !== undefined) {
            fail(`unknown field "${unknown}".`);
        }

        names.add(name);
        variants.push({
            name,
            override: { ...(raw.override as Record<string, unknown>) },
            category,
            ...(raw.kind !== undefined ? { kind: raw.kind as SweepSkipKind } : {}),
            ...(raw.reason !== undefined ? { reason: raw.reason as string } : {}),
            ...(raw.impact !== undefined ? { impact: raw.impact as string } : {}),
            ...(raw.emitOnly !== undefined ? { emitOnly: raw.emitOnly as boolean } : {}),
        });
    });

    if (variants.length === 0) {
        throw new UsageError(`Invalid ${source}: it has no variants.`);
    }

    return variants;
}

/**
 * Keeps the variants whose name contains one of `substrings`. An empty
 * list keeps everything. The baseline is not a variant and always runs.
 */
export function filterSweepVariants(
    variants: readonly SweepVariant[],
    substrings: readonly string[],
): SweepVariant[] {
    const filters = substrings.map((value) => value.trim()).filter(Boolean);

    return filters.length === 0
        ? [...variants]
        : variants.filter((variant) => filters.some((filter) => variant.name.includes(filter)));
}
