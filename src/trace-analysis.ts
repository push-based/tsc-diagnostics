import { spawn } from "node:child_process";
import process from "node:process";

export interface TraceAnalysisResult {
    command: string[];
    exitCode: number | null;
    signal: NodeJS.Signals | null;
    output: string;
}

export async function runTraceAnalysis(
    tracePath: string,
    targetRoot: string,
    echo = true,
): Promise<TraceAnalysisResult> {
    return new Promise<TraceAnalysisResult>(
        (resolveAnalysis, rejectAnalysis) => {
            const child = spawn(
                "npx",
                [
                    "--yes",
                    "@typescript/analyze-trace",
                    tracePath,
                ],
                {
                    cwd: targetRoot,
                    env: process.env,
                    stdio: ["ignore", "pipe", "pipe"],
                },
            );

            let stdout = "";
            let stderr = "";

            child.stdout.setEncoding("utf8");
            child.stderr.setEncoding("utf8");

            child.stdout.on("data", (chunk: string) => {
                stdout += chunk;
                if (echo) process.stdout.write(chunk);
            });

            child.stderr.on("data", (chunk: string) => {
                stderr += chunk;
                if (echo) process.stderr.write(chunk);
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
        },
    );
}
