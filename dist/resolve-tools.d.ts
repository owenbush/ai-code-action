import { type GithubToolOptions } from './github-tools.js';
import type { Sandbox } from './sandbox.js';
import type { WorkCopy } from './work-copy.js';
export declare function resolveTools(preset: string, toolFlags: string[], github: Omit<GithubToolOptions, 'preset'>, copy?: WorkCopy, sandbox?: Sandbox): Record<string, any>;
