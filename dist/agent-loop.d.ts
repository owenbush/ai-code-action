import { type LanguageModel, type LanguageModelUsage } from 'ai';
export interface AgentLoopOptions {
    model: LanguageModel;
    tools: Record<string, any>;
    system?: string;
    prompt: string;
    maxSteps: number;
    maxTotalTokens: number;
    schema?: string;
    githubToken: string;
}
export interface AgentLoopResult {
    text: string;
    json?: string;
    steps: number;
    toolCalls: any[];
    usage: LanguageModelUsage;
    /** False if a limit stopped the model before it was done. */
    finished: boolean;
}
/**
 * Append PR content to the task as clearly marked data. The random tag stops
 * the content from closing the block early and posing as instructions.
 */
export declare function buildUserPrompt(prompt: string, untrusted: string | null, tag?: string): string;
/** Stop condition: true once the steps so far have used the token budget. */
export declare function tokenBudget(max: number): ({ steps }: {
    steps: {
        usage: {
            totalTokens?: number;
        };
    }[];
}) => boolean;
/** One log line with the tokens used across all steps. */
export declare function formatUsage(usage: Pick<LanguageModelUsage, 'inputTokens' | 'outputTokens' | 'totalTokens'>): string;
export declare function runAgentLoop(options: AgentLoopOptions): Promise<AgentLoopResult>;
