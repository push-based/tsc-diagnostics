"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.runTraceAnalysis = runTraceAnalysis;
const node_child_process_1 = require("node:child_process");
const node_process_1 = __importDefault(require("node:process"));
async function runTraceAnalysis(tracePath, targetRoot, echo = true) {
    return new Promise((resolveAnalysis, rejectAnalysis) => {
        const child = (0, node_child_process_1.spawn)("npx", [
            "--yes",
            "@typescript/analyze-trace",
            tracePath,
        ], {
            cwd: targetRoot,
            env: node_process_1.default.env,
            stdio: ["ignore", "pipe", "pipe"],
        });
        let stdout = "";
        let stderr = "";
        child.stdout.setEncoding("utf8");
        child.stderr.setEncoding("utf8");
        child.stdout.on("data", (chunk) => {
            stdout += chunk;
            if (echo)
                node_process_1.default.stdout.write(chunk);
        });
        child.stderr.on("data", (chunk) => {
            stderr += chunk;
            if (echo)
                node_process_1.default.stderr.write(chunk);
        });
        child.once("error", rejectAnalysis);
        child.once("close", (exitCode, signal) => {
            resolveAnalysis({
                exitCode,
                signal,
                output: [stdout, stderr]
                    .filter(Boolean)
                    .join("\n"),
                command: [
                    "npx",
                    "--yes",
                    "@typescript/analyze-trace",
                    tracePath,
                ],
            });
        });
    });
}
