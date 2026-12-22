/**
 * Variants for `tsc-diagnostics sweep`: one compile per compiler-option
 * override, compared against a baseline compile of the same tsconfig.
 */
/** Why a `skip` variant is not run. */
export type SweepSkipKind = 
/** Only affects the language service (editors), not a batch compile. */
"editor"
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
export declare const EMIT_ONLY_OPTIONS: ReadonlySet<string>;
/** True when the variant only changes emitted output (see `SweepVariant.emitOnly`). */
export declare function isEmitOnlyVariant(variant: SweepVariant): boolean;
/** A variant that sets `incremental: true` runs twice: cold, then warm. */
export declare function isIncrementalVariant(variant: SweepVariant): boolean;
/** The variants `sweep` runs when no `--variants` file is given. */
export declare const DEFAULT_SWEEP_VARIANTS: readonly SweepVariant[];
/**
 * Checks a variant list (for example the parsed `--variants` file) and
 * returns it as `SweepVariant[]`. Throws on the first invalid entry, naming
 * it by position and name. `skip` entries may leave out `override`.
 */
export declare function validateSweepVariants(value: unknown, source?: string): SweepVariant[];
/**
 * Keeps the variants whose name contains one of `substrings`. An empty
 * list keeps everything. The baseline is not a variant and always runs.
 */
export declare function filterSweepVariants(variants: readonly SweepVariant[], substrings: readonly string[]): SweepVariant[];
