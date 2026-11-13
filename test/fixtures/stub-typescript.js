// Preloaded with `node --require` by test/typescript-versions.test.js. Changes
// what `require("typescript")` returns inside the process, without touching
// the TypeScript installed in the repository. Selected by TSD_TEST_TYPESCRIPT:
//   "7"         TypeScript 7: only `version` and `versionMajorMinor`
//   "missing"   not installed
//   "forbidden" any load throws (guards against loading it at import time)
const Module = require("node:module");

const mode = process.env.TSD_TEST_TYPESCRIPT;
const originalLoad = Module._load;

Module._load = function load(request, ...rest) {
    if (request === "typescript") {
        if (mode === "7") return { version: "7.0.2", versionMajorMinor: "7.0" };
        if (mode === "missing") {
            const error = new Error("Cannot find module 'typescript'");
            error.code = "MODULE_NOT_FOUND";
            throw error;
        }
        if (mode === "forbidden") throw new Error("typescript was loaded at import time");
    }
    return originalLoad.call(this, request, ...rest);
};
