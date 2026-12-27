/** Replace known secrets, and their common base64 forms, in text we publish. */
export declare function redactSecrets(text: string, secrets: string[]): string;
