export declare function isTrustedEvent(eventName: string): boolean;
export declare function assertEventAllowed(eventName: string): void;
/** There is no opt-out: strangers must not be able to choose code changes. */
export declare function assertLocalWriteAllowed(eventName: string): void;
export declare function assertShellAllowed(eventName: string, allowOnUntrusted: boolean): void;
