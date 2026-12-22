// Fixture adapter for sweep tests, Mode B: compiles nothing. It reads the
// temporary tsconfig it is given and prints canned statistics that depend on
// made-up compiler options in the variant's override:
//   fixtureFewFiles: true   -> "Files: 10" instead of 100
//   fixtureNoEmit: true     -> "Emit time: 0.10s" instead of 3.00s
//   fixtureThrow: true      -> run() throws
// --fixture-log <file> appends { project, exists, config } per run.
// --fixture-errors <n> makes every run print n compile errors and exit 2.
// --fixture-throw-all makes every run throw (also the baseline).
const { appendFileSync, existsSync, readFileSync } = require("node:fs");

module.exports = {
    name: "fixture-sweep",
    supportsBuild: false,
    supportsTrace: false,
    options: [
        { name: "fixture-log", type: "string", description: "File each run appends its tsconfig to." },
        { name: "fixture-errors", type: "string", description: "Compile errors every run prints." },
        { name: "fixture-throw-all", type: "boolean", description: "Every run throws." },
        { name: "no-emit", type: "boolean", description: "Set by sweep --no-emit." },
    ],
    async run(ctx) {
        const exists = existsSync(ctx.project);
        const config = JSON.parse(readFileSync(ctx.project, "utf8"));
        const options = config.compilerOptions ?? {};
        const log = ctx.adapterOptions["fixture-log"];

        if (log) {
            appendFileSync(log, `${JSON.stringify({
                project: ctx.project,
                exists,
                config,
                noEmitOption: ctx.adapterOptions["no-emit"],
            })}\n`);
        }

        if (ctx.adapterOptions["fixture-throw-all"] || options.fixtureThrow) {
            throw new Error("fixture run failed on purpose");
        }

        const errorCount = Number(ctx.adapterOptions["fixture-errors"] ?? 0);
        const errors = Array.from(
            { length: errorCount },
            (_, index) => `src/index.ts(${index + 1},1): error TS2322: Type 'string' is not assignable to type 'number'.`,
        );

        return {
            command: ["fixture-sweep", "--project", ctx.project],
            exitCode: errorCount > 0 ? 2 : 0,
            signal: null,
            stdout: [
                ...errors,
                `Files:                         ${options.fixtureFewFiles ? 10 : 100}`,
                "Program time:               0.40s",
                "Check time:                 1.00s",
                `Emit time:                  ${options.fixtureNoEmit ? "0.10" : "3.00"}s`,
                "Total time:                 4.40s",
                "",
            ].join("\n"),
            stderr: "",
        };
    },
};
