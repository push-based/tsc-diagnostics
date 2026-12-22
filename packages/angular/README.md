# @push-based/tsc-diagnostics-angular

Angular compiler (`ngc`) adapter for [`@push-based/tsc-diagnostics`](https://github.com/push-based/tsc-diagnostics#readme). It gives Angular projects the same TypeScript performance statistics, JSON and HTML reports, `aggregate` and `compare` as plain TypeScript projects.

Stock `ngc` accepts `--diagnostics` and `--extendedDiagnostics` but prints nothing. This adapter compiles through the public API of `@angular/compiler-cli` and prints the statistics `tsc` would print.

## Install

```bash
npm install --save-dev @push-based/tsc-diagnostics @push-based/tsc-diagnostics-angular
```

Peer dependencies, installed in your project: `@push-based/tsc-diagnostics` 1.1 or newer, `@angular/compiler-cli` 19 or newer, and a `typescript` version that compiler-cli supports.

The Node.js version has to satisfy your Angular version: Angular 22 needs Node.js `^22.22.3 || ^24.15.0`, Angular 21 runs on Node.js 20.19 and newer.

## Use

```bash
npx tsc-diagnostics diagnostics ./projects/my-lib -p tsconfig.lib.json --compiler angular --mode extendedDiagnostics
npx tsc-diagnostics diagnostics ./projects/my-lib -p tsconfig.lib.json --compiler angular --no-emit
npx tsc-diagnostics diagnostics ./projects/my-lib -p tsconfig.lib.json --compiler angular --trace
```

- Reports show `ngc` as the compiler.
- By default the project is emitted into a temporary folder that is deleted after the run, so the timings include Angular's code generation and your output folders are never written. `--no-emit` skips emitting; `Emit time` is then `0.00s`.
- `--extendedDiagnostics` adds Angular's own phase timings (`Angular Analysis time`, …) after `Total time`.
- `--trace` writes `trace.json` and `types.json`. Core runs `@typescript/analyze-trace` on them when it is installed; otherwise it skips the analysis with a warning (see [Trace analysis](https://github.com/push-based/tsc-diagnostics#trace-analysis)). `--no-analyze-trace` writes the trace only.
- `--build` and arguments after `--` are not supported.

See the [Angular section](https://github.com/push-based/tsc-diagnostics#angular) of the main README for what is measured and how.

## Dump what a build compiles

ng-packagr, `@angular/build` and Nx change compiler options and root files in memory, so the tsconfig on disk is not what a library or application build compiles. `dump` runs your build with a preload that writes the final options and root files of every Angular compilation to a `tsconfig.diagnose.json`, which the adapter can then diagnose:

```bash
npx tsc-diagnostics-angular dump --out-dir dist/tsconfig-dumps -- npx ng-packagr -p projects/my-lib/ng-package.json
npx tsc-diagnostics diagnostics projects/my-lib --compiler angular -p dist/tsconfig-dumps/projects/my-lib/src/tsconfig.diagnose.json
```

- One file per compilation (one per library entry point), at `<out-dir>/<folder relative to the current directory>/tsconfig.diagnose.json`. Fields: `_entryPoint`, `_tsconfig`, `_generatedAt`, `_dumpedBy`, `compilerOptions`, `angularCompilerOptions`, `files`.
- `--json` prints the list of dumps as JSON on stdout; the build's stdout then goes to stderr. `path` in the list is the dump's absolute path, ready to pass as `-p`. `entryPoint` is the package name for a library entry point and the tsconfig's path for an application; when a tool generates that tsconfig for each build, the path changes every time, so use the dump's folder as a key for an application.
- The build command runs without a shell. The exit code is the build's; a successful build that dumped nothing fails the command (usual causes: a build cache, or no `@angular/compiler-cli` resolvable from the current directory).
- The preload alone: set `TSD_DUMP_DIR=<out-dir>` and add `--require <path>` to `NODE_OPTIONS`, with the path from `node -p "require.resolve('@push-based/tsc-diagnostics-angular/dump-preload')"`.
- From code: `dump({ outDir, command, cwd, env })` returns `{ exitCode, files, warnings }`.

A dump does not capture the builder's compiler host, stylesheet processing or incremental state: the timings come from the adapter compiling the dump, not from the build. Details and the dump format: [Angular section](https://github.com/push-based/tsc-diagnostics#diagnosing-what-a-build-compiles-tsc-diagnostics-angular-dump) of the main README.

## License

MIT
