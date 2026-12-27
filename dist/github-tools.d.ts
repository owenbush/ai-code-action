export type Preset = 'code-review' | 'issue-triage' | 'repo-explorer' | 'ci-ops' | 'maintainer';
export interface GithubToolOptions {
    token: string;
    preset: Preset;
    allowWrites: boolean;
    trustedEvent: boolean;
    owner: string;
    repo: string;
}
export declare function isToolAllowed(name: string, { allowWrites, trustedEvent }: Pick<GithubToolOptions, 'allowWrites' | 'trustedEvent'>): boolean;
/** Validate a call's arguments, returning the arguments to actually use. */
export declare function guardArgs(name: string, args: Record<string, any>, { owner, repo, trustedEvent }: Pick<GithubToolOptions, 'owner' | 'repo' | 'trustedEvent'>): Record<string, any>;
export declare function resolveGithubTools(options: GithubToolOptions): Record<string, any>;
