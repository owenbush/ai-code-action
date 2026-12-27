/** A throwaway copy of the repo that the model's tools work on. */
export interface WorkCopy {
    dir: string;
    /**
     * Run one task at a time. Models can call tools in parallel, and a running
     * command could swap a file for a link while another tool is opening it.
     */
    exclusive<T>(task: () => Promise<T>): Promise<T>;
    /** Refuse all further use, because something may still be changing files. */
    markUnsafe(reason: string): void;
    close(): Promise<void>;
}
/** Copy the repo without credentials. Links stay links, so none are followed. */
export declare function createWorkCopy(): Promise<WorkCopy>;
