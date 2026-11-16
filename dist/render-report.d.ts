import { DiagnosticsResult } from "./diagnostic.types";
export interface RenderOptions {
    templatePath: string;
    outputPath: string;
    reportData: DiagnosticsResult;
}
export declare function renderReport(options: RenderOptions): Promise<void>;
