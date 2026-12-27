import type { WorkCopy } from './work-copy.js';
export interface Sandbox {
    run(command: string): Promise<string>;
    close(): Promise<void>;
}
/** Must start with a letter or digit so it can't be read as a docker option. */
export declare function assertValidImage(image: string): void;
export declare function dockerRunArgs(options: {
    name: string;
    image: string;
    dir: string;
    uid: number;
    gid: number;
    command: string;
}): string[];
/**
 * Prepare a sandbox for model-written commands. Every failure here throws:
 * there is no fallback that runs commands directly on the runner.
 * The caller closes the working copy, after closing the sandbox.
 */
export declare function createSandbox(copy: WorkCopy, image: string, timeoutMs?: number): Promise<Sandbox>;
