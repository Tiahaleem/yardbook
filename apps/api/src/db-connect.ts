import type pg from 'pg';
import { rootCertificates } from 'node:tls';

/**
 * How to connect to the database. With DATABASE_CA set (Supabase's certificate), the connection
 * is encrypted and the server's certificate is checked. Same rules as scripts/db-connect.mjs.
 */
export function connectionOptions(url: string, ca?: string): pg.PoolConfig {
  if (!ca) return { connectionString: url };
  const clean = new URL(url);
  for (const key of ['sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'uselibpqcompat']) clean.searchParams.delete(key);
  return { connectionString: clean.href, ssl: { ca: [...rootCertificates, ca.replace(/\\n/g, '\n')], rejectUnauthorized: true } };
}
