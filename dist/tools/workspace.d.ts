declare const workspace: string;
/**
 * Files that hold credentials inside a checkout:
 * - .git: actions/checkout can store the GitHub token in .git/config
 * - gha-creds-*.json: written by google-github-actions/auth
 */
export declare function isBlockedName(name: string): boolean;
/** Changing a workflow could run code with secrets before anyone reviews it. */
export declare function isProtectedPath(relative: string): boolean;
/**
 * Resolve a model-supplied path to a real path inside `root`.
 * Checked before and after following symlinks: a repo can contain a link to
 * /proc/self/environ or to its own .git directory.
 */
export declare function safePath(requested: string, root?: string): Promise<string>;
/**
 * Resolve a path to write, which may not exist yet. Links are refused anywhere
 * in the path, so a write always lands where its name says.
 */
export declare function safeWritePath(requested: string, root: string): Promise<string>;
export { workspace };
