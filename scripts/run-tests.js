#!/usr/bin/env node
// Runs `node --test` on exactly the files matching test/*.test.js (top level
// of test/ only), so helpers and fixtures under test/ are never executed as
// tests. The file list is built here because Node 20 does not expand globs
// for --test and npm scripts on Windows have no shell glob expansion.
//
// Extra arguments are passed to `node --test`, for example:
//   npm test -- --test-name-pattern="aggregate"
const { spawnSync } = require("node:child_process");
const { readdirSync } = require("node:fs");
const { join } = require("node:path");

const root = join(__dirname, "..");
const files = readdirSync(join(root, "test"), { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".test.js"))
    .map((entry) => join("test", entry.name))
    .sort();

if (files.length === 0) {
    console.error("No test files found matching test/*.test.js");
    process.exit(1);
}

const result = spawnSync(process.execPath, ["--test", ...process.argv.slice(2), ...files], {
    cwd: root,
    stdio: "inherit",
});
if (result.error) throw result.error;
process.exit(result.status ?? 1);
