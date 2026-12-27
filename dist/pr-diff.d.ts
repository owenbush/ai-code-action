/** The fields used from GitHub's "list pull request files" response. */
export interface ChangedFile {
    filename: string;
    previous_filename?: string;
    status: string;
    additions: number;
    deletions: number;
    /** Missing for binary files and very large diffs. */
    patch?: string;
}
export declare function isGenerated(filename: string): boolean;
/**
 * List every changed file, then as many diffs as fit. Any file without a full
 * diff says so in the list, so nothing is hidden from the model silently.
 */
export declare function formatChangedFiles(files: ChangedFile[], maxChars?: number, maxListed?: number): string;
