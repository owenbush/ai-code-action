export interface OutputOptions {
    text: string;
    json?: string;
    comment: boolean;
    githubToken: string;
}
/** Anyone can post a comment containing the marker, so check the author too. */
export declare function isOwnMarkerComment(comment: {
    body?: string;
    user: {
        login: string;
    } | null;
}, ownLogin: string): boolean;
/** Show images as links: loading one could send data to an outside server. */
export declare function neutralizeImages(markdown: string): string;
export declare function writeOutput(options: OutputOptions): Promise<void>;
