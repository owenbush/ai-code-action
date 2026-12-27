/** Replace known secrets, and their common base64 forms, in text we publish. */
export function redactSecrets(text: string, secrets: string[]): string {
  const needles = new Set<string>()
  for (const secret of secrets) {
    if (secret.length < 8) continue
    needles.add(secret)
    for (const form of [secret, `x-access-token:${secret}`]) {
      // Trailing "=" padding is dropped so unpadded copies match too
      needles.add(Buffer.from(form).toString('base64').replace(/=+$/, ''))
    }
  }
  let out = text
  for (const needle of [...needles].sort((a, b) => b.length - a.length)) {
    out = out.split(needle).join('[REDACTED]')
  }
  return out
}
