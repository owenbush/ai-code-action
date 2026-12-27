import { type GithubToolOptions } from './github-tools.js';
export declare function resolveTools(preset: string, toolFlags: string[], github: Omit<GithubToolOptions, 'preset'>): Record<string, any>;
