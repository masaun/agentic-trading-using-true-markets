// Copies the accounts of the earlier file store (.data/) into the database: `npm run db:migrate`.
// Only the accounts the app used (":live") are copied. Rows already in the database are left as they are, the files
// are not changed, and no key is printed. Safe to run again.
import { readFileSync } from "node:fs";
import { connect } from "../src/app/api/truemarkets/db.ts";
import { context, decrypt, encrypt } from "../src/app/api/truemarkets/secrets.ts";

/** A missing file is empty. */
function read(name) {
  try {
    return JSON.parse(readFileSync(new URL(`../.data/${name}`, import.meta.url), "utf8"));
  } catch (e) {
    if (e.code === "ENOENT") return {};
    // A JSON error can quote the file, which holds private keys.
    throw new Error(`.data/${name} could not be read (${e.code ?? "invalid JSON"})`);
  }
}

const short = (address) => `${address.slice(0, 6)}…${address.slice(-4)}`;

let sql;
try {
  const users = Object.entries(read("users.json")).filter(([key]) => /^wallet:0x[0-9a-f]{40}:live$/.test(key));
  const pending = Object.entries(read("pending-signers.json"));
  sql = connect(process.env.SUPABASE_DATABASE_URL);
  await sql.begin(async (tx) => {
    for (const [, u] of users) {
      const wallet = u.externalWallet.toLowerCase();
      const bound = context.signer(u.externalWallet, u.userId);
      const added = await tx`
        insert into tm_app.users (wallet_address, user_id, external_ref_id, username, external_wallet, wallets, signer, policy, created_at)
        values (${wallet}, ${u.userId}, ${u.externalRefId}, ${u.username}, ${u.externalWallet}, ${tx.json(u.wallets)},
                ${encrypt(u.signer, bound)}, ${u.policy ? tx.json(u.policy) : null}, ${u.createdAt})
        on conflict (wallet_address) do nothing returning user_id`;
      // Read back, so that a key is only reported as copied if the app can use it.
      const [row] = await tx`select user_id, external_wallet, signer from tm_app.users where wallet_address = ${wallet}`;
      const stored = decrypt(row.signer, context.signer(row.external_wallet, row.user_id));
      if (row.user_id !== u.userId || stored.privateKeyHex !== u.signer.privateKeyHex) {
        throw new Error(`The database already holds a different account or signer key for ${short(wallet)}. Nothing was copied.`);
      }
      let orders = 0;
      // The file lists the newest first. Inserting the oldest first keeps that order.
      for (const rec of [...(u.orders ?? [])].reverse()) {
        const r = await tx`
          insert into tm_app.orders (user_id, order_id, record) values (${u.userId}, ${rec.orderId}, ${tx.json(rec)})
          on conflict (user_id, order_id) do nothing returning order_id`;
        orders += r.length;
      }
      console.log(`${short(wallet)}: account ${added.length ? "copied" : "already there"}, ${orders} order(s) copied`);
    }
    for (const [externalRefId, signer] of pending) {
      await tx`
        insert into tm_app.pending_signers (external_ref_id, signer)
        values (${externalRefId}, ${encrypt(signer, context.pendingSigner(externalRefId))})
        on conflict (external_ref_id) do nothing`;
    }
  });
  console.log(`Done: ${users.length} account(s) and ${pending.length} pending signer key(s) in .data/ are in the database.`);
} catch (e) {
  console.error(`Migration failed: ${e.message}`);
  process.exitCode = 1;
} finally {
  await sql?.end();
}
