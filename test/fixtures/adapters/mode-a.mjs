// Fixture adapter, Mode A, ES module: core spawns the repository's own tsc.
// It records what it received in the run folder, so tests can check it.
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const require = createRequire(import.meta.url);

export default {
    name: "fixture-mode-a",
    supportsBuild: true,
    supportsTrace: true,
    options: [
        { name: "fixture-flag", type: "boolean", description: "A boolean flag for tests." },
        { name: "fixture-label", type: "string", description: "A string flag for tests." },
    ],
    resolveCli() {
        return require.resolve("typescript/bin/tsc");
    },
    buildArgs(ctx, baseArgs) {
        writeFileSync(
            join(ctx.outputDir, "fixture-mode-a.json"),
            JSON.stringify({ adapterOptions: ctx.adapterOptions, baseArgs, project: ctx.project ?? null }),
        );
        return baseArgs;
    },
};
