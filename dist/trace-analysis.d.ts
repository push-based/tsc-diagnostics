export interface TraceAnalysisResult {
    command: string[];
    exitCode: number | null;
    signal: NodeJS.Signals | null;
    output: string;
}
export declare function runTraceAnalysis(tracePath: string, targetRoot: string, echo?: boolean): Promise<TraceAnalysisResult>;
