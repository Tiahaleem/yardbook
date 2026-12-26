import { rootCertificates } from 'node:tls';
// How the backend and the migration script connect to the database.
// With DATABASE_CA set (Supabase > Database > Settings > SSL > Download certificate),
// the connection is encrypted AND the server's certificate is checked, so nobody can pretend to be it.
export function connectionOptions(url, ca = process.env.DATABASE_CA) {
  if (!ca) return { connectionString: url };
  const clean = new URL(url);
  for (const key of ['sslmode', 'sslrootcert', 'sslcert', 'sslkey', 'uselibpqcompat']) clean.searchParams.delete(key);
  // Hosts may store the certificate on one line with \n in it; turn those back into new lines.
  return { connectionString: clean.href, ssl: { ca: [...rootCertificates, ca.replace(/\\n/g, '\n')], rejectUnauthorized: true } };
}
