-- The app server's storage (Supabase PostgreSQL). Run with `npm run db:setup`, or paste into the SQL editor.
-- Safe to run again: nothing is dropped or overwritten.
--
-- The tables live in their own schema, which Supabase's Data API does not expose. Row level security is on with no
-- policy, so no other role can read them even if that changes. The app connects as the owner of the tables.

create schema if not exists tm_app;

-- One True Markets account per browser wallet.
create table if not exists tm_app.users (
  wallet_address  text  primary key check (wallet_address = lower(wallet_address)),
  user_id         text  not null unique,
  external_ref_id text  not null unique,
  username        text  not null,
  external_wallet text  not null,
  wallets         jsonb not null,
  signer          text  not null, -- encrypted with STORE_ENCRYPTION_KEY
  policy          jsonb,          -- used only while no policy is recorded on Base
  created_at      text  not null
);

-- Orders placed from this app. `seq` keeps the order in which they were first saved.
create table if not exists tm_app.orders (
  user_id  text   not null references tm_app.users (user_id),
  order_id text   not null,
  seq      bigint generated always as identity,
  record   jsonb  not null,
  primary key (user_id, order_id)
);
create index if not exists orders_newest on tm_app.orders (user_id, seq desc);

-- Lending / borrowing actions (Aave V4 on Base) signed by the connected wallet. `seq` keeps the order they were saved in.
create table if not exists tm_app.loans (
  user_id text   not null references tm_app.users (user_id),
  loan_id text   not null,
  seq     bigint generated always as identity,
  record  jsonb  not null,
  primary key (user_id, loan_id)
);
create index if not exists loans_newest on tm_app.loans (user_id, seq desc);

-- A signer key reserved before the Gateway user is created with it. The first key saved for a wallet wins.
create table if not exists tm_app.pending_signers (
  external_ref_id text        primary key,
  signer          text        not null, -- encrypted
  created_at      timestamptz not null default now()
);

-- Quotes, chain questions and withdrawal reviews waiting for the user. Single use: taking one deletes it.
create table if not exists tm_app.pending_items (
  kind       text        not null,
  id         text        not null,
  user_id    text        not null,
  data       text        not null, -- encrypted: it holds the payloads the server will sign
  expires_at timestamptz not null,
  primary key (kind, id)
);

-- Locks shared by all server instances. A lock whose holder died is free once it expires.
create table if not exists tm_app.locks (
  key        text        primary key,
  owner      text        not null,
  expires_at timestamptz not null
);

-- The TrueMarketsWalletRegistry on Base (WALLET_REGISTRY_ADDRESS) the server was configured with when it created the
-- row. In users, it is replaced by the registry the server last read the wallet link from. Null: none was configured or
-- the row is older than this column (in users: and no link has been read since). Added here so existing tables get it too.
alter table tm_app.users           add column if not exists true_markets_wallet_registry_contract_address text;
alter table tm_app.orders          add column if not exists true_markets_wallet_registry_contract_address text;
alter table tm_app.pending_signers add column if not exists true_markets_wallet_registry_contract_address text;
alter table tm_app.pending_items   add column if not exists true_markets_wallet_registry_contract_address text;
alter table tm_app.locks           add column if not exists true_markets_wallet_registry_contract_address text;

alter table tm_app.users           enable row level security;
alter table tm_app.orders          enable row level security;
alter table tm_app.loans           enable row level security;
alter table tm_app.pending_signers enable row level security;
alter table tm_app.pending_items   enable row level security;
alter table tm_app.locks           enable row level security;
