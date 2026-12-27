import type { ChangeSet } from './changes.js';
export interface PublishOptions {
    set: ChangeSet;
    /** The commit the changes were made on. */
    commit: string;
    title: string;
    text: string;
    finished: boolean;
    githubToken: string;
    secrets: string[];
}
/**
 * Propose the changes in a new pull request. Everything goes through GitHub's
 * API: no git command runs, so hooks and git config can't come into it.
 */
export declare function publishChanges(options: PublishOptions): Promise<string>;
