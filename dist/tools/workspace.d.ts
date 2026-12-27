declare const workspace: string;
/**
 * Files that hold credentials inside a checkout:
 * - .git: actions/checkout can store the GitHub token in .git/config
 * - gha-creds-*.json: written by google-github-actions/auth
 */
export declare function isBlockedName(name: string): boolean;
/**
 * Resolve a model-supplied path to a real path inside the workspace.
 * Checked before and after following symlinks: a repo can contain a link to
 * /proc/self/environ or to its own .git directory.
 */
export declare function safePath(requested: string): Promise<string>;
export { workspace };
