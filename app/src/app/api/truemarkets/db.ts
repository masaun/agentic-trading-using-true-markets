/**
 * The connection to Supabase PostgreSQL. No imports from this app: the scripts in db/ load this file with Node alone.
 */
import postgres from "postgres";

/** A storage failure. Its message is safe to show in the browser. */
export class StoreError extends Error {}

const LOCAL = ["localhost", "127.0.0.1", "[::1]"];

/** No message may quote the connection string: it holds the database password. */
export function connect(connectionString: string | undefined) {
  const value = connectionString?.trim();
  const hint = 'Copy the "Transaction pooler" string (port 6543) from the Connect panel of the Supabase project.';
  if (!value) throw new StoreError(`Set SUPABASE_DATABASE_URL on the server. ${hint}`);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new StoreError(`SUPABASE_DATABASE_URL is not a valid URL (percent-encode special characters in the password). ${hint}`);
  }
  if (url.protocol !== "postgresql:" && url.protocol !== "postgres:") {
    throw new StoreError(`SUPABASE_DATABASE_URL must start with postgresql://. The https://….supabase.co project URL does not work. ${hint}`);
  }
  return postgres(value, {
    // The transaction pooler does not support prepared statements.
    prepare: false,
    max: 3,
    idle_timeout: 20,
    connect_timeout: 10,
    onnotice: () => {},
    // TLS for any remote database, unless the URL chooses its own sslmode.
    ...(url.searchParams.has("sslmode") ? {} : { ssl: LOCAL.includes(url.hostname) ? false : ("require" as const) }),
  });
}

// globalThis so every route bundle shares one pool in dev.
const g = globalThis as unknown as { __sql?: ReturnType<typeof connect> };

/** Runs queries on the shared pool. Driver errors are logged here and replaced by a message without server details. */
export async function query<T>(run: (sql: ReturnType<typeof connect>) => PromiseLike<T>): Promise<T> {
  const sql = (g.__sql ??= connect(process.env.SUPABASE_DATABASE_URL));
  try {
    return await run(sql);
  } catch (e: any) {
    console.error("Database query failed:", e?.code ?? e?.name, e?.message);
    // 3F000: no such schema. 42P01: no such table. 42703: no such column.
    if (["3F000", "42P01", "42703"].includes(e?.code)) throw new StoreError("The database tables are missing or out of date: run `npm run db:setup` in app/.");
    throw new StoreError("The database request failed. Try again, and check SUPABASE_DATABASE_URL and the server log if it persists.");
  }
}
