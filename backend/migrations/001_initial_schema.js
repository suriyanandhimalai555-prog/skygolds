/**
 * Migration 001 — Initial schema
 * Creates all tables, triggers, indexes and constraints for the platform.
 * @param {import('node-pg-migrate').MigrationBuilder} pgm
 */
exports.up = async (pgm) => {
  // ─── Extensions ──────────────────────────────────────────────────────────────
  pgm.sql(`CREATE EXTENSION IF NOT EXISTS "citext"`);
  pgm.sql(`CREATE EXTENSION IF NOT EXISTS "btree_gist"`);

  // ─── Shared updated_at trigger ───────────────────────────────────────────────
  pgm.sql(`
    CREATE OR REPLACE FUNCTION set_updated_at()
    RETURNS TRIGGER LANGUAGE plpgsql AS $$
    BEGIN
      NEW.updated_at = now();
      RETURN NEW;
    END;
    $$
  `);

  // ─── Append-only guard functions ─────────────────────────────────────────────
  pgm.sql(`
    CREATE OR REPLACE FUNCTION prevent_ledger_mutation()
    RETURNS TRIGGER LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'Ledger rows are immutable — create a reversing entry instead (table: %)', TG_TABLE_NAME;
    END;
    $$
  `);

  // ─── users ───────────────────────────────────────────────────────────────────
  pgm.sql(`
    CREATE TABLE users (
      id                  uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
      email               citext        UNIQUE NOT NULL,
      password_hash       text          NOT NULL,
      role                text          NOT NULL DEFAULT 'user'
                            CHECK (role IN ('user', 'verifier', 'super_admin')),
      full_name           text          NOT NULL,
      phone               text,
      referral_code       text          UNIQUE NOT NULL,
      parent_id           uuid          REFERENCES users(id),
      is_active           boolean       NOT NULL DEFAULT true,
      commission_override jsonb,
      last_login_at       timestamptz,
      email_verified_at   timestamptz,
      kyc_verified_at     timestamptz,
      deactivated_at      timestamptz,
      deleted_at          timestamptz,
      created_at          timestamptz   NOT NULL DEFAULT now(),
      updated_at          timestamptz   NOT NULL DEFAULT now(),
      CONSTRAINT no_self_referral CHECK (id <> parent_id)
    )
  `);
  pgm.sql(`CREATE INDEX idx_users_parent_id     ON users(parent_id)`);
  pgm.sql(`CREATE INDEX idx_users_referral_code ON users(referral_code)`);
  pgm.sql(`CREATE INDEX idx_users_role          ON users(role)`);
  pgm.sql(`CREATE INDEX idx_users_not_deleted   ON users(id) WHERE deleted_at IS NULL`);
  pgm.sql(`
    CREATE TRIGGER trg_users_updated_at
      BEFORE UPDATE ON users
      FOR EACH ROW EXECUTE FUNCTION set_updated_at()
  `);

  // ─── uploaded_files ──────────────────────────────────────────────────────────
  pgm.sql(`
    CREATE TABLE uploaded_files (
      id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
      owner_id      uuid        NOT NULL REFERENCES users(id),
      kind          text        NOT NULL CHECK (kind IN ('deposit_proof', 'kyc', 'other')),
      stored_name   text        NOT NULL,
      original_name text        NOT NULL,
      mime          text        NOT NULL,
      byte_size     integer     NOT NULL,
      sha256        text        NOT NULL,
      width         integer,
      height        integer,
      created_at    timestamptz NOT NULL DEFAULT now()
    )
  `);
  pgm.sql(`CREATE INDEX idx_uploaded_files_owner  ON uploaded_files(owner_id)`);
  pgm.sql(`CREATE INDEX idx_uploaded_files_sha256 ON uploaded_files(sha256)`);

  // ─── kyc_documents ───────────────────────────────────────────────────────────
  pgm.sql(`
    CREATE TABLE kyc_documents (
      id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id       uuid        NOT NULL REFERENCES users(id),
      doc_type      text        NOT NULL CHECK (doc_type IN ('pan', 'aadhaar', 'bank_proof', 'other')),
      file_id       uuid        NOT NULL REFERENCES uploaded_files(id),
      status        text        NOT NULL DEFAULT 'pending'
                      CHECK (status IN ('pending', 'approved', 'rejected')),
      review_reason text,
      reviewed_by   uuid        REFERENCES users(id),
      reviewed_at   timestamptz,
      created_at    timestamptz NOT NULL DEFAULT now(),
      updated_at    timestamptz NOT NULL DEFAULT now()
    )
  `);
  pgm.sql(`CREATE INDEX idx_kyc_user_id ON kyc_documents(user_id)`);
  pgm.sql(`CREATE INDEX idx_kyc_status  ON kyc_documents(status)`);
  pgm.sql(`
    CREATE TRIGGER trg_kyc_documents_updated_at
      BEFORE UPDATE ON kyc_documents
      FOR EACH ROW EXECUTE FUNCTION set_updated_at()
  `);

  // ─── fx_rates ────────────────────────────────────────────────────────────────
  pgm.sql(`
    CREATE TABLE fx_rates (
      id               uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
      pair             text         NOT NULL,
      rate             numeric(18,4) NOT NULL,
      fetched_at       timestamptz  NOT NULL DEFAULT now(),
      source_timestamp timestamptz,
      created_at       timestamptz  NOT NULL DEFAULT now()
    )
  `);
  pgm.sql(`CREATE INDEX idx_fx_rates_pair_fetched ON fx_rates(pair, fetched_at DESC)`);

  // ─── prices ──────────────────────────────────────────────────────────────────
  pgm.sql(`
    CREATE TABLE prices (
      id               uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
      metal            text          NOT NULL CHECK (metal IN ('gold', 'silver')),
      source           text          NOT NULL,
      spot_usd_per_oz  numeric(18,4) NOT NULL,
      usd_inr          numeric(18,4) NOT NULL,
      inr_per_gram     numeric(18,4) NOT NULL,
      fetched_at       timestamptz   NOT NULL DEFAULT now(),
      source_timestamp timestamptz,
      created_at       timestamptz   NOT NULL DEFAULT now()
    )
  `);
  pgm.sql(`CREATE INDEX idx_prices_metal_fetched ON prices(metal, fetched_at DESC)`);

  // ─── deposits ────────────────────────────────────────────────────────────────
  pgm.sql(`
    CREATE TABLE deposits (
      id                      uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id                 uuid          NOT NULL REFERENCES users(id),
      metal                   text          NOT NULL CHECK (metal IN ('gold', 'silver')),
      amount_inr              numeric(18,2) NOT NULL CHECK (amount_inr > 0),
      status                  text          NOT NULL DEFAULT 'pending'
                                CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled', 'reversed')),
      locked_rate             numeric(18,4),
      grams_credited          numeric(18,6),
      price_id                uuid          REFERENCES prices(id),
      utr                     text          NOT NULL,
      proof_file_id           uuid          REFERENCES uploaded_files(id),
      rejection_reason        text,
      reviewed_by             uuid          REFERENCES users(id),
      submitted_at            timestamptz   NOT NULL DEFAULT now(),
      screenshot_uploaded_at  timestamptz,
      rate_locked_at          timestamptz,
      reviewed_at             timestamptz,
      credited_at             timestamptz,
      rejected_at             timestamptz,
      reversed_at             timestamptz,
      created_at              timestamptz   NOT NULL DEFAULT now(),
      updated_at              timestamptz   NOT NULL DEFAULT now(),
      CONSTRAINT utr_unique UNIQUE (utr)
    )
  `);
  pgm.sql(`CREATE INDEX idx_deposits_user_id        ON deposits(user_id)`);
  pgm.sql(`CREATE INDEX idx_deposits_status          ON deposits(status)`);
  pgm.sql(`CREATE INDEX idx_deposits_submitted_at    ON deposits(submitted_at)`);
  pgm.sql(`CREATE INDEX idx_deposits_status_sub      ON deposits(status, submitted_at)`);
  pgm.sql(`CREATE INDEX idx_deposits_utr             ON deposits(utr)`);
  pgm.sql(`CREATE INDEX idx_deposits_metal           ON deposits(metal)`);
  pgm.sql(`
    CREATE TRIGGER trg_deposits_updated_at
      BEFORE UPDATE ON deposits
      FOR EACH ROW EXECUTE FUNCTION set_updated_at()
  `);

  // ─── deposit_status_history ──────────────────────────────────────────────────
  pgm.sql(`
    CREATE TABLE deposit_status_history (
      id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
      deposit_id  uuid        NOT NULL REFERENCES deposits(id),
      from_status text,
      to_status   text        NOT NULL,
      actor_id    uuid        REFERENCES users(id),
      reason      text,
      created_at  timestamptz NOT NULL DEFAULT now()
    )
  `);
  pgm.sql(`CREATE INDEX idx_dsh_deposit_id ON deposit_status_history(deposit_id)`);
  pgm.sql(`CREATE INDEX idx_dsh_created_at ON deposit_status_history(created_at)`);

  // ─── wallet_balances (maintained INR balance — used for locking) ─────────────
  pgm.sql(`
    CREATE TABLE wallet_balances (
      user_id     uuid          PRIMARY KEY REFERENCES users(id),
      balance_inr numeric(18,2) NOT NULL DEFAULT 0,
      created_at  timestamptz   NOT NULL DEFAULT now(),
      updated_at  timestamptz   NOT NULL DEFAULT now()
    )
  `);
  pgm.sql(`
    CREATE TRIGGER trg_wallet_balances_updated_at
      BEFORE UPDATE ON wallet_balances
      FOR EACH ROW EXECUTE FUNCTION set_updated_at()
  `);

  // ─── wallet_ledger (INR, append-only) ────────────────────────────────────────
  pgm.sql(`
    CREATE TABLE wallet_ledger (
      id            uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id       uuid          NOT NULL REFERENCES users(id),
      entry_type    text          NOT NULL
                      CHECK (entry_type IN ('commission', 'sell_back', 'withdrawal', 'reversal', 'adjustment')),
      direction     text          NOT NULL CHECK (direction IN ('credit', 'debit')),
      amount_inr    numeric(18,2) NOT NULL CHECK (amount_inr > 0),
      balance_after numeric(18,2) NOT NULL,
      ref_type      text,
      ref_id        uuid,
      posted_at     timestamptz   NOT NULL DEFAULT now(),
      created_at    timestamptz   NOT NULL DEFAULT now()
    )
  `);
  pgm.sql(`CREATE INDEX idx_wl_user_posted   ON wallet_ledger(user_id, posted_at DESC)`);
  pgm.sql(`CREATE INDEX idx_wl_entry_type    ON wallet_ledger(entry_type)`);
  pgm.sql(`CREATE INDEX idx_wl_ref           ON wallet_ledger(ref_type, ref_id)`);
  pgm.sql(`
    CREATE TRIGGER trg_wallet_ledger_immutable
      BEFORE UPDATE OR DELETE ON wallet_ledger
      FOR EACH ROW EXECUTE FUNCTION prevent_ledger_mutation()
  `);

  // ─── holdings (maintained grams — used for locking) ──────────────────────────
  pgm.sql(`
    CREATE TABLE holdings (
      user_id      uuid          NOT NULL REFERENCES users(id),
      metal        text          NOT NULL CHECK (metal IN ('gold', 'silver')),
      grams        numeric(18,6) NOT NULL DEFAULT 0,
      invested_inr numeric(18,2) NOT NULL DEFAULT 0,
      created_at   timestamptz   NOT NULL DEFAULT now(),
      updated_at   timestamptz   NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, metal)
    )
  `);
  pgm.sql(`
    CREATE TRIGGER trg_holdings_updated_at
      BEFORE UPDATE ON holdings
      FOR EACH ROW EXECUTE FUNCTION set_updated_at()
  `);

  // ─── metal_ledger (grams, append-only) ───────────────────────────────────────
  pgm.sql(`
    CREATE TABLE metal_ledger (
      id            uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id       uuid          NOT NULL REFERENCES users(id),
      metal         text          NOT NULL CHECK (metal IN ('gold', 'silver')),
      entry_type    text          NOT NULL
                      CHECK (entry_type IN ('deposit_credit', 'commission', 'sell_back', 'reversal', 'adjustment')),
      direction     text          NOT NULL CHECK (direction IN ('credit', 'debit')),
      grams         numeric(18,6) NOT NULL CHECK (grams > 0),
      balance_after numeric(18,6) NOT NULL,
      ref_type      text,
      ref_id        uuid,
      posted_at     timestamptz   NOT NULL DEFAULT now(),
      created_at    timestamptz   NOT NULL DEFAULT now()
    )
  `);
  pgm.sql(`CREATE INDEX idx_ml_user_metal_posted ON metal_ledger(user_id, metal, posted_at DESC)`);
  pgm.sql(`
    CREATE TRIGGER trg_metal_ledger_immutable
      BEFORE UPDATE OR DELETE ON metal_ledger
      FOR EACH ROW EXECUTE FUNCTION prevent_ledger_mutation()
  `);

  // ─── referral_rules ──────────────────────────────────────────────────────────
  pgm.sql(`
    CREATE TABLE referral_rules (
      id                          uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
      name                        text          NOT NULL,
      mode                        text          NOT NULL DEFAULT 'unilevel'
                                    CHECK (mode IN ('unilevel', 'binary')),
      commission_basis            text          NOT NULL DEFAULT 'amount_inr'
                                    CHECK (commission_basis IN ('amount_inr', 'grams')),
      payout_form                 text          NOT NULL DEFAULT 'inr_wallet'
                                    CHECK (payout_form IN ('inr_wallet', 'metal_grams')),
      min_deposit_to_qualify      numeric(18,2) NOT NULL DEFAULT 0,
      qualifying_purchases        text          NOT NULL DEFAULT 'every'
                                    CHECK (qualifying_purchases IN ('first_only', 'every')),
      max_depth                   integer       NOT NULL DEFAULT 3,
      sponsor_min_own_purchase    numeric(18,2) NOT NULL DEFAULT 0,
      inactive_ancestor_behavior  text          NOT NULL DEFAULT 'skip'
                                    CHECK (inactive_ancestor_behavior IN ('skip', 'roll_up')),
      cap_per_deposit             numeric(18,2),
      cap_daily                   numeric(18,2),
      cap_weekly                  numeric(18,2),
      cap_monthly                 numeric(18,2),
      effective_from              timestamptz   NOT NULL,
      effective_to                timestamptz,
      is_active                   boolean       NOT NULL DEFAULT true,
      deleted_at                  timestamptz,
      created_at                  timestamptz   NOT NULL DEFAULT now(),
      updated_at                  timestamptz   NOT NULL DEFAULT now()
    )
  `);
  pgm.sql(`CREATE INDEX idx_rr_effective ON referral_rules(effective_from, effective_to)`);
  pgm.sql(`CREATE INDEX idx_rr_active    ON referral_rules(is_active) WHERE deleted_at IS NULL`);
  pgm.sql(`
    CREATE TRIGGER trg_referral_rules_updated_at
      BEFORE UPDATE ON referral_rules
      FOR EACH ROW EXECUTE FUNCTION set_updated_at()
  `);

  // ─── referral_rule_levels ────────────────────────────────────────────────────
  pgm.sql(`
    CREATE TABLE referral_rule_levels (
      id          uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
      rule_id     uuid          NOT NULL REFERENCES referral_rules(id) ON DELETE CASCADE,
      level       integer       NOT NULL CHECK (level >= 1),
      percentage  numeric(9,4)  NOT NULL CHECK (percentage >= 0 AND percentage <= 100),
      enabled     boolean       NOT NULL DEFAULT true,
      created_at  timestamptz   NOT NULL DEFAULT now(),
      updated_at  timestamptz   NOT NULL DEFAULT now(),
      UNIQUE (rule_id, level)
    )
  `);
  pgm.sql(`CREATE INDEX idx_rrl_rule_id ON referral_rule_levels(rule_id)`);
  pgm.sql(`
    CREATE TRIGGER trg_rrl_updated_at
      BEFORE UPDATE ON referral_rule_levels
      FOR EACH ROW EXECUTE FUNCTION set_updated_at()
  `);

  // ─── commissions ─────────────────────────────────────────────────────────────
  pgm.sql(`
    CREATE TABLE commissions (
      id                uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
      deposit_id        uuid          NOT NULL REFERENCES deposits(id),
      earner_id         uuid          NOT NULL REFERENCES users(id),
      source_user_id    uuid          NOT NULL REFERENCES users(id),
      level             integer       NOT NULL,
      rule_id           uuid          REFERENCES referral_rules(id),
      basis             text          NOT NULL CHECK (basis IN ('amount_inr', 'grams')),
      amount_inr        numeric(18,2),
      grams             numeric(18,6),
      payout_form       text          NOT NULL CHECK (payout_form IN ('inr_wallet', 'metal_grams')),
      status            text          NOT NULL DEFAULT 'earned'
                          CHECK (status IN ('earned', 'paid', 'reversed')),
      wallet_ledger_id  uuid          REFERENCES wallet_ledger(id),
      metal_ledger_id   uuid          REFERENCES metal_ledger(id),
      earned_at         timestamptz   NOT NULL DEFAULT now(),
      paid_at           timestamptz,
      created_at        timestamptz   NOT NULL DEFAULT now(),
      updated_at        timestamptz   NOT NULL DEFAULT now()
    )
  `);
  pgm.sql(`CREATE INDEX idx_comm_earner_id     ON commissions(earner_id)`);
  pgm.sql(`CREATE INDEX idx_comm_deposit_id    ON commissions(deposit_id)`);
  pgm.sql(`CREATE INDEX idx_comm_earner_earned ON commissions(earner_id, earned_at)`);
  pgm.sql(`CREATE INDEX idx_comm_status        ON commissions(status)`);
  pgm.sql(`
    CREATE TRIGGER trg_commissions_updated_at
      BEFORE UPDATE ON commissions
      FOR EACH ROW EXECUTE FUNCTION set_updated_at()
  `);

  // ─── withdrawals ─────────────────────────────────────────────────────────────
  pgm.sql(`
    CREATE TABLE withdrawals (
      id               uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id          uuid          NOT NULL REFERENCES users(id),
      kind             text          NOT NULL CHECK (kind IN ('inr_wallet', 'sell_back')),
      metal            text          CHECK (metal IN ('gold', 'silver')),
      amount_inr       numeric(18,2),
      grams            numeric(18,6),
      sell_rate        numeric(18,4),
      status           text          NOT NULL DEFAULT 'pending'
                         CHECK (status IN ('pending', 'approved', 'rejected', 'paid')),
      rejection_reason text,
      reviewed_by      uuid          REFERENCES users(id),
      payout_ref       text,
      requested_at     timestamptz   NOT NULL DEFAULT now(),
      approved_at      timestamptz,
      paid_at          timestamptz,
      rejected_at      timestamptz,
      created_at       timestamptz   NOT NULL DEFAULT now(),
      updated_at       timestamptz   NOT NULL DEFAULT now()
    )
  `);
  pgm.sql(`CREATE INDEX idx_withdrawals_user_id       ON withdrawals(user_id)`);
  pgm.sql(`CREATE INDEX idx_withdrawals_status         ON withdrawals(status)`);
  pgm.sql(`CREATE INDEX idx_withdrawals_status_req     ON withdrawals(status, requested_at)`);
  pgm.sql(`
    CREATE TRIGGER trg_withdrawals_updated_at
      BEFORE UPDATE ON withdrawals
      FOR EACH ROW EXECUTE FUNCTION set_updated_at()
  `);

  // ─── withdrawal_status_history ───────────────────────────────────────────────
  pgm.sql(`
    CREATE TABLE withdrawal_status_history (
      id             uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
      withdrawal_id  uuid        NOT NULL REFERENCES withdrawals(id),
      from_status    text,
      to_status      text        NOT NULL,
      actor_id       uuid        REFERENCES users(id),
      reason         text,
      created_at     timestamptz NOT NULL DEFAULT now()
    )
  `);
  pgm.sql(`CREATE INDEX idx_wsh_withdrawal_id ON withdrawal_status_history(withdrawal_id)`);

  // ─── treasury_inventory (company-held metal — admin-editable, audited) ───────
  pgm.sql(`
    CREATE TABLE treasury_inventory (
      id          uuid          PRIMARY KEY DEFAULT gen_random_uuid(),
      metal       text          NOT NULL UNIQUE CHECK (metal IN ('gold', 'silver')),
      grams_held  numeric(18,6) NOT NULL DEFAULT 0 CHECK (grams_held >= 0),
      updated_by  uuid          REFERENCES users(id),
      note        text,
      created_at  timestamptz   NOT NULL DEFAULT now(),
      updated_at  timestamptz   NOT NULL DEFAULT now()
    )
  `);
  pgm.sql(`
    CREATE TRIGGER trg_treasury_updated_at
      BEFORE UPDATE ON treasury_inventory
      FOR EACH ROW EXECUTE FUNCTION set_updated_at()
  `);

  // ─── settings ────────────────────────────────────────────────────────────────
  pgm.sql(`
    CREATE TABLE settings (
      id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
      key         text        UNIQUE NOT NULL,
      value       jsonb       NOT NULL,
      value_type  text        NOT NULL CHECK (value_type IN ('number', 'string', 'bool', 'json')),
      grp         text        NOT NULL CHECK (grp IN ('price', 'deposits', 'withdrawals', 'referrals', 'general')),
      description text,
      updated_by  uuid        REFERENCES users(id),
      changed_at  timestamptz,
      deleted_at  timestamptz,
      created_at  timestamptz NOT NULL DEFAULT now(),
      updated_at  timestamptz NOT NULL DEFAULT now()
    )
  `);
  pgm.sql(`CREATE INDEX idx_settings_key ON settings(key)`);
  pgm.sql(`CREATE INDEX idx_settings_grp ON settings(grp)`);
  pgm.sql(`
    CREATE TRIGGER trg_settings_updated_at
      BEFORE UPDATE ON settings
      FOR EACH ROW EXECUTE FUNCTION set_updated_at()
  `);

  // ─── settings_history ────────────────────────────────────────────────────────
  pgm.sql(`
    CREATE TABLE settings_history (
      id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
      setting_key  text        NOT NULL,
      old_value    jsonb,
      new_value    jsonb       NOT NULL,
      actor_id     uuid        REFERENCES users(id),
      changed_at   timestamptz NOT NULL DEFAULT now()
    )
  `);
  pgm.sql(`CREATE INDEX idx_sh_setting_key ON settings_history(setting_key, changed_at)`);

  // ─── audit_logs ──────────────────────────────────────────────────────────────
  pgm.sql(`
    CREATE TABLE audit_logs (
      id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
      actor_id     uuid        REFERENCES users(id),
      action       text        NOT NULL,
      entity_type  text        NOT NULL,
      entity_id    uuid,
      old_value    jsonb,
      new_value    jsonb,
      ip           inet,
      created_at   timestamptz NOT NULL DEFAULT now()
    )
  `);
  pgm.sql(`CREATE INDEX idx_al_entity     ON audit_logs(entity_type, entity_id)`);
  pgm.sql(`CREATE INDEX idx_al_actor_id   ON audit_logs(actor_id)`);
  pgm.sql(`CREATE INDEX idx_al_created_at ON audit_logs(created_at)`);

  // ─── login_events ────────────────────────────────────────────────────────────
  pgm.sql(`
    CREATE TABLE login_events (
      id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id    uuid        REFERENCES users(id),
      email      text        NOT NULL,
      success    boolean     NOT NULL,
      ip         inet,
      user_agent text,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  pgm.sql(`CREATE INDEX idx_le_user_id    ON login_events(user_id, created_at)`);
  pgm.sql(`CREATE INDEX idx_le_email      ON login_events(email, created_at)`);

  // ─── notifications ───────────────────────────────────────────────────────────
  pgm.sql(`
    CREATE TABLE notifications (
      id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id    uuid        NOT NULL REFERENCES users(id),
      type       text        NOT NULL,
      title      text        NOT NULL,
      body       text,
      ref_type   text,
      ref_id     uuid,
      read_at    timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  pgm.sql(`CREATE INDEX idx_notif_user_unread ON notifications(user_id, read_at, created_at)`);

  // ─── sessions (connect-pg-simple) ────────────────────────────────────────────
  pgm.sql(`
    CREATE TABLE sessions (
      sid     varchar     NOT NULL COLLATE "default",
      sess    json        NOT NULL,
      expire  timestamp(6) NOT NULL,
      CONSTRAINT session_pkey PRIMARY KEY (sid) NOT DEFERRABLE INITIALLY IMMEDIATE
    )
  `);
  pgm.sql(`CREATE INDEX idx_sessions_expire ON sessions(expire)`);
};

exports.down = async (pgm) => {
  const tables = [
    "sessions",
    "notifications",
    "login_events",
    "audit_logs",
    "settings_history",
    "settings",
    "treasury_inventory",
    "withdrawal_status_history",
    "withdrawals",
    "commissions",
    "referral_rule_levels",
    "referral_rules",
    "metal_ledger",
    "holdings",
    "wallet_ledger",
    "wallet_balances",
    "deposit_status_history",
    "deposits",
    "prices",
    "fx_rates",
    "kyc_documents",
    "uploaded_files",
    "users",
  ];
  for (const t of tables) {
    pgm.sql(`DROP TABLE IF EXISTS ${t} CASCADE`);
  }
  pgm.sql(`DROP FUNCTION IF EXISTS prevent_ledger_mutation() CASCADE`);
  pgm.sql(`DROP FUNCTION IF EXISTS set_updated_at() CASCADE`);
  pgm.sql(`DROP EXTENSION IF EXISTS btree_gist`);
  pgm.sql(`DROP EXTENSION IF EXISTS citext`);
};
