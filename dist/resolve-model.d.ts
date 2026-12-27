import { type LanguageModel } from 'ai';
/** The API key is sent to this address, so it must be encrypted or local. */
export declare function parseBaseUrl(raw: string): string;
export declare function resolveModel(provider: string, model: string | undefined, apiKey: string, baseUrl?: string): LanguageModel;
