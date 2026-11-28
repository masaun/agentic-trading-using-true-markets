// Creates the tables in schema.sql: `npm run db:setup`. Safe to run again.
import { readFileSync } from "node:fs";
import { connect } from "../src/app/api/truemarkets/db.ts";

let sql;
try {
  sql = connect(process.env.SUPABASE_DATABASE_URL);
  await sql.unsafe(readFileSync(new URL("schema.sql", import.meta.url), "utf8"));
  console.log("The tables in schema tm_app are ready.");
} catch (e) {
  console.error(`Setup failed: ${e.message}`);
  process.exitCode = 1;
} finally {
  await sql?.end();
}
