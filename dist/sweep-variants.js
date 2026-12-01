"use strict";
/**
 * Variants for `tsc-diagnostics sweep`: one compile per compiler-option
 * override, compared against a baseline compile of the same tsconfig.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_SWEEP_VARIANTS = exports.EMIT_ONLY_OPTIONS = void 0;
exports.isEmitOnlyVariant = isEmitOnlyVariant;
exports.isIncrementalVariant = isIncrementalVariant;
exports.validateSweepVariants = validateSweepVariants;
exports.filterSweepVariants = filterSweepVariants;
const usage_error_1 = require("./usage-error");
/**
 * Compiler options that only change what is written, not what is
 * type-checked. A variant made only of these is an emit-only variant.
 */
exports.EMIT_ONLY_OPTIONS = new Set([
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
function isEmitOnlyVariant(variant) {
    if (variant.emitOnly !== undefined) {
        return variant.emitOnly;
    }
    const keys = Object.keys(variant.override);
    return keys.length > 0 && keys.every((key) => exports.EMIT_ONLY_OPTIONS.has(key));
}
/** A variant that sets `incremental: true` runs twice: cold, then warm. */
function isIncrementalVariant(variant) {
    return variant.override.incremental === true;
}
/** The variants `sweep` runs when no `--variants` file is given. */
exports.DEFAULT_SWEEP_VARIANTS = [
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
        reason: "disableReferencedProjectLoad, disableSolutionSearching, disableSourceOfProjectReferenceRedirect " +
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
const SKIP_KINDS = new Set(["editor", "structural", "note"]);
function isPlainObject(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function describeEntry(index, entry) {
    const name = isPlainObject(entry) && typeof entry.name === "string" ? ` ("${entry.name}")` : "";
    return `entry ${index + 1}${name}`;
}
/**
 * Checks a variant list (for example the parsed `--variants` file) and
 * returns it as `SweepVariant[]`. Throws on the first invalid entry, naming
 * it by position and name. `skip` entries may leave out `override`.
 */
function validateSweepVariants(value, source = "the variant list") {
    const list = isPlainObject(value) && Array.isArray(value.variants) ? value.variants : value;
    if (!Array.isArray(list)) {
        throw new usage_error_1.UsageError(`Invalid ${source}: expected an array of variants, or { "variants": [...] }.`);
    }
    const names = new Set();
    const variants = [];
    list.forEach((entry, index) => {
        const fail = (problem) => {
            throw new usage_error_1.UsageError(`Invalid ${source}, ${describeEntry(index, entry)}: ${problem}`);
        };
        if (!isPlainObject(entry)) {
            fail("must be an object.");
        }
        const raw = entry;
        if (typeof raw.name !== "string" || raw.name.trim() === "") {
            fail('"name" must be a non-empty string.');
        }
        const name = raw.name;
        if (name === "baseline") {
            fail('"baseline" is reserved for the baseline run.');
        }
        if (names.has(name)) {
            fail(`the name "${name}" is used twice.`);
        }
        if (raw.category !== "measure" && raw.category !== "skip") {
            fail('"category" must be "measure" or "skip".');
        }
        const category = raw.category;
        if (raw.override === undefined && category === "skip") {
            raw.override = {};
        }
        if (!isPlainObject(raw.override)) {
            fail('"override" must be an object of compilerOptions.');
        }
        if (category === "measure" && Object.keys(raw.override).length === 0) {
            fail('"override" of a "measure" variant must set at least one option.');
        }
        for (const field of ["reason", "impact"]) {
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
            override: { ...raw.override },
            category,
            ...(raw.kind !== undefined ? { kind: raw.kind } : {}),
            ...(raw.reason !== undefined ? { reason: raw.reason } : {}),
            ...(raw.impact !== undefined ? { impact: raw.impact } : {}),
            ...(raw.emitOnly !== undefined ? { emitOnly: raw.emitOnly } : {}),
        });
    });
    if (variants.length === 0) {
        throw new usage_error_1.UsageError(`Invalid ${source}: it has no variants.`);
    }
    return variants;
}
/**
 * Keeps the variants whose name contains one of `substrings`. An empty
 * list keeps everything. The baseline is not a variant and always runs.
 */
function filterSweepVariants(variants, substrings) {
    const filters = substrings.map((value) => value.trim()).filter(Boolean);
    return filters.length === 0
        ? [...variants]
        : variants.filter((variant) => filters.some((filter) => variant.name.includes(filter)));
}
