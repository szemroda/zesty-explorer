/**
 * A new id for a session token, so nothing read with one token shows with another. It takes the
 * token because the React Compiler runs a call without arguments once and keeps its result.
 */
export function credentialRevision(sessionToken: string): string {
  return sessionToken ? crypto.randomUUID() : 'no-credentials';
}
