import { type GithubToolOptions } from './github-tools.js';
import type { Sandbox } from './sandbox.js';
export declare function resolveTools(preset: string, toolFlags: string[], github: Omit<GithubToolOptions, 'preset'>, sandbox?: Sandbox): Record<string, any>;
