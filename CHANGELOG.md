## 1.1.1 (2026-12-22)

### 🩹 Fixes

- make the tests pass when FORCE_COLOR is set, as under nx release publish ([ad5b93e](https://github.com/push-based/tsc-diagnostics/commit/ad5b93e))

### ❤️ Thank You

- vato

## 1.1.0 (2026-12-22)

### 🚀 Features

- load typescript only when a command needs its JavaScript API ([04009f2](https://github.com/push-based/tsc-diagnostics/commit/04009f2))
- add --output-dir to write the run folder into an exact directory ([cd39f7b](https://github.com/push-based/tsc-diagnostics/commit/cd39f7b))
- add -n/--name to set the report name ([13efd4a](https://github.com/push-based/tsc-diagnostics/commit/13efd4a))
- add --note to label a run ([ff62939](https://github.com/push-based/tsc-diagnostics/commit/ff62939))
- add --node-options to pass Node.js flags to the compiler ([188bf79](https://github.com/push-based/tsc-diagnostics/commit/188bf79))
- accept an absolute -p and label it relative to the target root ([0f404f8](https://github.com/push-based/tsc-diagnostics/commit/0f404f8))
- make typescript a peer dependency ([767c3b2](https://github.com/push-based/tsc-diagnostics/commit/767c3b2))
- make the compiler pluggable with --compiler and compiler adapters ([6dce33f](https://github.com/push-based/tsc-diagnostics/commit/6dce33f))
- export runDiagnostics(options) as the programmatic diagnostics run ([f032f21](https://github.com/push-based/tsc-diagnostics/commit/f032f21))
- take a relative -p from the current directory when the target root has no such file ([2be72eb](https://github.com/push-based/tsc-diagnostics/commit/2be72eb))
- add the Angular compiler adapter package @push-based/tsc-diagnostics-angular ([4fd4dd4](https://github.com/push-based/tsc-diagnostics/commit/4fd4dd4))
- run an installed @typescript/analyze-trace instead of downloading it ([f2feb19](https://github.com/push-based/tsc-diagnostics/commit/f2feb19))
- add --no-analyze-trace to write a trace without analyzing it ([7d0a6c1](https://github.com/push-based/tsc-diagnostics/commit/7d0a6c1))
- show the run note in the compare console table ([ff83216](https://github.com/push-based/tsc-diagnostics/commit/ff83216))
- add a tsconfig dump step to the Angular adapter package ([ff00b11](https://github.com/push-based/tsc-diagnostics/commit/ff00b11))
- add the sweep command ([d6094aa](https://github.com/push-based/tsc-diagnostics/commit/d6094aa))

### 🩹 Fixes

- give every diagnostics run its own folder ([9ce8598](https://github.com/push-based/tsc-diagnostics/commit/9ce8598))
- keep Angular's extendedDiagnostics check configuration in the adapter's compile ([83bd1b9](https://github.com/push-based/tsc-diagnostics/commit/83bd1b9))
- treat runs with different report names as separate projects in aggregate ([7a7cc48](https://github.com/push-based/tsc-diagnostics/commit/7a7cc48))
- show a name given with --name as the aggregate row label ([386e36b](https://github.com/push-based/tsc-diagnostics/commit/386e36b))
- name the compiler that produced the metrics in the HTML reports ([f955c82](https://github.com/push-based/tsc-diagnostics/commit/f955c82))
- shorten only plain paths in the report's Command row ([444ab0c](https://github.com/push-based/tsc-diagnostics/commit/444ab0c))
- print expected CLI errors without a stack trace ([58fe504](https://github.com/push-based/tsc-diagnostics/commit/58fe504))
- print the missing TypeScript API error without a stack trace ([cf66590](https://github.com/push-based/tsc-diagnostics/commit/cf66590))
- print sweep usage errors without a stack trace ([76c395f](https://github.com/push-based/tsc-diagnostics/commit/76c395f))
- print Angular adapter setup errors without a stack trace ([21d20e2](https://github.com/push-based/tsc-diagnostics/commit/21d20e2))
- count compile errors whose code has another prefix than TS ([2197748](https://github.com/push-based/tsc-diagnostics/commit/2197748))
- keep a --name that equals the folder name as the aggregate row label ([50bcbb1](https://github.com/push-based/tsc-diagnostics/commit/50bcbb1))
- skip the trace analysis after a crashed compile and record how it ended ([c8ba2d1](https://github.com/push-based/tsc-diagnostics/commit/c8ba2d1))
- keep sweep runs out of the project and on the target's own program ([a82e301](https://github.com/push-based/tsc-diagnostics/commit/a82e301))
- find adapter packages that only export the import condition ([440ca11](https://github.com/push-based/tsc-diagnostics/commit/440ca11))
- reject sweep arguments that move the output, and keep the fallback and incremental cases isolated ([46c8569](https://github.com/push-based/tsc-diagnostics/commit/46c8569))
- pick the longest matching exports pattern for an adapter package ([389b376](https://github.com/push-based/tsc-diagnostics/commit/389b376))
- redirect an outFile bundle in the Angular adapter's compile ([b7dfad6](https://github.com/push-based/tsc-diagnostics/commit/b7dfad6))
- read every extended tsconfig in full when the TypeScript API is missing ([4ceaa94](https://github.com/push-based/tsc-diagnostics/commit/4ceaa94))
- reject a response file after an option that does not take it as its value ([d941a69](https://github.com/push-based/tsc-diagnostics/commit/d941a69))

### ❤️ Thank You

- vato

## 1.0.0 (2026-11-03)

First standalone release, extracted from `push-based/ts-perf-experiments`.

Published as `@push-based/tsc-diagnostics`. The command is `tsc-diagnostics`. `ts-diagnostics`, `ts-diagnostics-aggregate` and `ts-diagnostics-compare` remain available as aliases.

### Features

- `diagnostics` runs `tsc --diagnostics` or `--extendedDiagnostics` on one or more projects, given as literal paths or glob patterns, and writes a JSON and an HTML report per run.
- `aggregate` collects reports from folders, files or glob patterns into one JSON and HTML overview.
- `compare` renders one project's runs over time as a JSON and HTML trend report.
- `fix-tsconfig` audits tsconfig performance settings and applies fixes, or previews them with `--dry-run`.
- `list` prints the project paths referenced by a root `tsconfig.json`.
- `--trace` generates a TypeScript trace and runs `@typescript/analyze-trace` on it.
- `-o/--output-base` or the `TSD_OUTPUT` environment variable collect all reports in one place.
- The package exports the report types and `analyzeProjectReport`, `analyzeCompareReport` and `analyzeAggregatedReport`.

### Fixes

- The CLI expands glob patterns itself instead of passing them through the shell. This closes a command injection hole and makes globs work on Windows. A pattern that matches one folder now runs on that folder, a pattern that matches nothing fails with an error message, and `aggregate` no longer falls back to scanning the whole current directory.
- HTML reports escape their embedded data and rendered values, so compiler output containing `</script>`, markup, or `$'` can no longer break the page, run script, or make it show the bundled demo data.
- `--typescript <package folder>` now runs that package's `bin/tsc` instead of its library entry, which exited 0 without type-checking.
- The `ts-diagnostics-aggregate` and `ts-diagnostics-compare` bins now run. Before, they exited without doing anything.
- `require("@push-based/tsc-diagnostics")` no longer starts the CLI.
- `diagnostics` on several projects counts a project as failed when tsc exits with a non-zero code. The summary lists it with the exit code and number of compile errors, and the command exits with code 1. Before, only crashes counted, so a project with compile errors was reported as a success.
- The CLI no longer parses compile errors as metrics. It reads only tsc's statistics, so lines such as `src/index.ts(1,14): error TS2322: …` no longer show up as metrics like `srcIndexTs114` in the JSON or the "All metrics" table.
- `findCompileErrors()` now takes the report and reads the errors from its `stdout` and `stderr`, since they are no longer in `metrics`. `analyzeProjectReport` and `analyzeAggregatedReport` still flag compile errors.
- When tsc exits with a non-zero code, the HTML report shows a notice with the exit code, the number of compile errors and the first error lines. Its timing badge reads "Compile failed" instead of "Healthy" or "Check-heavy".
- `aggregate` tells projects apart by folder and `-p` tsconfig instead of by folder name. Same-named projects such as `apps/web` and `libs/web`, or every project matched by `"packages/*/src"`, are no longer dropped, and the summary table and HTML report give each its own label.
- When `aggregate` finds several runs of one project, it keeps the most recent run (by `generatedAt`), not the one with the most files or the highest total time.
- `fix-tsconfig`, `diagnostics --fix` and `list` read tsconfig files with TypeScript's parser. Comments and trailing commas no longer crash the audit or print "Invalid JSON". `extends` resolves the way it does in `tsc`, including packages (`@tsconfig/node20/tsconfig.json`), `extends` arrays and paths without `.json`. The audit reports and skips a config that cannot be parsed, or whose base cannot be found, instead of aborting the run.
- tsconfig discovery no longer assumes the Nx repository layout or shells out to `find`, which failed on Windows. The audit now covers every `tsconfig.json` and `tsconfig.{lib,spec,app,build}.json` at any depth.
- A missing `skipLibCheck` is reported as disabled (TypeScript's default) instead of enabled, `composite` counts as enabling `incremental`, and reference-only solution configs are no longer flagged for `skipLibCheck`.
- tsconfig fixes edit files in place and keep comments and formatting. Adding `exclude` keeps the inherited or default entries it would otherwise replace, and `tsBuildInfoFile` is computed from the config's actual location instead of assuming it is two folders deep.
- `fix-tsconfig --dry-run` no longer prints "No tsconfig changes to apply." after listing the planned changes.
