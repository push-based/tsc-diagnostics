// Fixture adapter, Mode B, CommonJS: run() returns canned compiler output.
// --fixture-fail setup|run|compile makes that step fail; teardown appends a
// line to the --fixture-marker file, so tests can see it ran.
const { appendFileSync } = require("node:fs");
const { join } = require("node:path");

const seen = new WeakMap();

const STATISTICS = [
    "Files:                         12",
    "Lines:                       3456",
    "Identifiers:                 2000",
    "Check time:                 0.42s",
    "Emit time:                  0.05s",
    "Total time:                 0.90s",
].join("\n");

function remember(ctx, step) {
    if (!seen.has(ctx)) seen.set(ctx, []);
    seen.get(ctx).push(step);
}

module.exports = {
    name: "fixture-mode-b",
    supportsBuild: false,
    supportsTrace: false,
    options: [
        { name: "fixture-fail", type: "string", description: "setup, run or compile." },
        { name: "fixture-marker", type: "string", description: "File teardown appends to." },
        { name: "fixture-spawn", type: "boolean", description: "Use ctx.spawnNode." },
    ],
    async setup(ctx) {
        remember(ctx, "setup");
        if (ctx.adapterOptions["fixture-fail"] === "setup") {
            throw new Error("fixture setup failed on purpose");
        }
    },
    async run(ctx) {
        remember(ctx, "run");
        if (ctx.adapterOptions["fixture-fail"] === "run") {
            throw new Error("fixture run failed on purpose");
        }
        if (ctx.adapterOptions["fixture-spawn"]) {
            return ctx.spawnNode(join(__dirname, "print-statistics.js"), ["--from-spawn"]);
        }
        const failed = ctx.adapterOptions["fixture-fail"] === "compile";
        return {
            command: ["fixture-compiler", "--project", ctx.project ?? "(none)"],
            exitCode: failed ? 2 : 0,
            signal: null,
            stdout: failed
                ? [
                      "src/index.ts(1,7): error TS2322: Type 'string' is not assignable to type 'number'.",
                      // An error code with the compiler's own prefix, in tsc's format.
                      "src/view.html(3,9): error FX8001: 'fx-card' is not a known element.",
                      "src/view.html(4,1): warning FX8101: Unused attribute.",
                      STATISTICS,
                      "",
                  ].join("\n")
                : `${STATISTICS}\n`,
            stderr: "",
        };
    },
    validate(ctx, output) {
        remember(ctx, "validate");
        return [`fixture warning: canned output from ${output.command[0]}`];
    },
    async teardown(ctx) {
        remember(ctx, "teardown");
        const marker = ctx.adapterOptions["fixture-marker"];
        if (marker) {
            appendFileSync(marker, `${JSON.stringify({ steps: seen.get(ctx) })}\n`);
        }
    },
};
