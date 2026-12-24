/**
 * Connection settings shared by every Postgres Dastak talks to: the read-only
 * HCM copy (`DATABASE_URL`) and the team database (`TEAMDB_URL`).
 */

/**
 * How to reach the hackathon Postgres: encrypted, certificate not verified.
 *
 * The sandbox serves a self-signed certificate and the Credentials page says
 * SSL mode `require`. Passing `ssl: { rejectUnauthorized: false }` is not
 * enough on its own: `pg` lets whatever it parses from the connection string
 * override that option, and it reads `sslmode=require` as "verify the
 * certificate". So the `ssl*` parameters are removed from the URL first.
 *
 * `sslmode=disable` is the one value kept: it asks for no TLS at all.
 */
export function pgConfigFor(url: string): {
  connectionString: string;
  ssl: false | { rejectUnauthorized: false };
} {
  try {
    const parsed = new URL(url);
    const disabled = parsed.searchParams.get('sslmode') === 'disable';
    const sslKeys = [...parsed.searchParams.keys()].filter(
      (key) => key.startsWith('ssl') || key === 'uselibpqcompat',
    );
    for (const key of sslKeys) parsed.searchParams.delete(key);
    return {
      connectionString: sslKeys.length ? parsed.toString() : url,
      ssl: disabled ? false : { rejectUnauthorized: false },
    };
  } catch {
    // An unparseable URL is pg's problem to report, not ours to guess at.
    return { connectionString: url, ssl: { rejectUnauthorized: false } };
  }
}
