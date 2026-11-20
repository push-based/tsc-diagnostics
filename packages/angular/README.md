# @push-based/tsc-diagnostics-angular

Angular compiler (`ngc`) adapter for [`@push-based/tsc-diagnostics`](https://github.com/push-based/tsc-diagnostics#readme). It gives Angular projects the same TypeScript performance statistics, JSON and HTML reports, `aggregate` and `compare` as plain TypeScript projects.

Stock `ngc` accepts `--diagnostics` and `--extendedDiagnostics` but prints nothing. This adapter compiles through the public API of `@angular/compiler-cli` and prints the statistics `tsc` would print.

## Install

```bash
npm install --save-dev @push-based/tsc-diagnostics @push-based/tsc-diagnostics-angular
```

Peer dependencies, installed in your project: `@push-based/tsc-diagnostics`, `@angular/compiler-cli` 19 or newer, and a `typescript` version that compiler-cli supports.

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
- `--trace` writes `trace.json` and `types.json`.
- `--build` and arguments after `--` are not supported.

See the [Angular section](https://github.com/push-based/tsc-diagnostics#angular) of the main README for what is measured and how.

## License

MIT
