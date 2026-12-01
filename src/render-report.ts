import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { DiagnosticsResult } from "./diagnostic.types";
import { injectScriptData } from "./serialize-for-script";
import { spliceMarkerBlock } from "./theme-splice";

export interface RenderOptions {
    templatePath: string;
    outputPath: string;
    reportData: DiagnosticsResult;
}

export async function renderReport(
    options: RenderOptions,
): Promise<void> {
    const template = await readFile(
        options.templatePath,
        "utf8",
    );
    const sharedStyles = await readFile(
        resolve(__dirname, "theme", "design-tokens.css"),
        "utf8",
    );
    const sharedScript = await readFile(
        resolve(__dirname, "theme", "shared-report.js"),
        "utf8",
    );

    const html = injectScriptData(
        spliceMarkerBlock(
            spliceMarkerBlock(template, "SHARED_STYLES", sharedStyles),
            "SHARED_SCRIPT",
            sharedScript,
        ),
        "REPORT_DATA",
        options.reportData,
    );

    await writeFile(
        options.outputPath,
        html,
        "utf8",
    );
}
