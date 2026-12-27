export interface Change {
    path: string;
    /** Null when the file was deleted. */
    content: Buffer | null;
    executable: boolean;
}
export interface ChangeSet {
    changes: Change[];
    /** Changed files that are not published, with the reason. */
    leftOut: {
        path: string;
        reason: string;
    }[];
}
/** The commit the checkout is on. */
export declare function currentCommit(root: string): Promise<string>;
/**
 * Compare the model's copy with the untouched checkout. Ignored files, and
 * files that earlier workflow steps created, are not changes.
 */
export declare function collectChanges(checkout: string, copy: string): Promise<ChangeSet>;
