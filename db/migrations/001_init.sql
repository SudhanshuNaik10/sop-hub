-- SOP Hub schema. Evidence tables are protected by the database itself:
-- the application connects as "sop_app", which has no UPDATE/DELETE on them,
-- and triggers reject changes even from the table owner.

CREATE TABLE companies (
  id   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE
);

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE CHECK (email = lower(email)),
  name          text NOT NULL,
  password_hash text NOT NULL,
  shift         text NOT NULL DEFAULT 'india' CHECK (shift IN ('india', 'uk')),
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Leaving a company sets left_at. Rows are never deleted.
CREATE TABLE memberships (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id),
  company_id uuid NOT NULL REFERENCES companies(id),
  role       text NOT NULL CHECK (role IN ('admin', 'employee')),
  joined_at  timestamptz NOT NULL DEFAULT now(),
  left_at    timestamptz
);
CREATE UNIQUE INDEX memberships_one_active ON memberships (user_id, company_id) WHERE left_at IS NULL;

CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id),
  expires_at timestamptz NOT NULL
);

CREATE TABLE sops (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id            uuid NOT NULL REFERENCES companies(id),
  latest_version_no     int  NOT NULL DEFAULT 1,
  published_version_no  int,
  -- An acknowledgement of this version number or any later one is still valid.
  -- It only moves when a publish requires re-acknowledgement.
  required_version_no   int,
  required_since        timestamptz,
  first_published_at    timestamptz,
  archived_at           timestamptz,
  deleted_at            timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, company_id)
);
CREATE INDEX sops_company ON sops (company_id) WHERE deleted_at IS NULL;

CREATE TABLE sop_versions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sop_id      uuid NOT NULL,
  company_id  uuid NOT NULL,
  version_no  int  NOT NULL,
  title       text NOT NULL,
  body        text NOT NULL,
  change_note text NOT NULL DEFAULT '',
  created_by  uuid NOT NULL REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  search      tsvector GENERATED ALWAYS AS (
                setweight(to_tsvector('english', title), 'A') ||
                setweight(to_tsvector('english', body), 'B')) STORED,
  UNIQUE (sop_id, version_no),
  FOREIGN KEY (sop_id, company_id) REFERENCES sops (id, company_id)
);
CREATE INDEX sop_versions_search ON sop_versions USING gin (search);

CREATE TABLE publications (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sop_id              uuid NOT NULL,
  company_id          uuid NOT NULL,
  version_no          int  NOT NULL,
  requires_ack        boolean NOT NULL,
  required_version_no int  NOT NULL,
  reason              text NOT NULL DEFAULT '',
  published_by        uuid NOT NULL REFERENCES users(id),
  published_at        timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (sop_id, company_id) REFERENCES sops (id, company_id)
);

-- File bytes live in the database: no public URL can exist for them.
CREATE TABLE files (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id  uuid NOT NULL REFERENCES companies(id),
  filename    text NOT NULL,
  size        int  NOT NULL CHECK (size > 0 AND size <= 10485760),
  sha256      text NOT NULL,
  data        bytea NOT NULL,
  uploaded_by uuid NOT NULL REFERENCES users(id),
  uploaded_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE version_files (
  version_id uuid NOT NULL REFERENCES sop_versions(id),
  file_id    uuid NOT NULL REFERENCES files(id),
  PRIMARY KEY (version_id, file_id)
);

CREATE TABLE acknowledgements (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES users(id),
  company_id      uuid NOT NULL,
  sop_id          uuid NOT NULL,
  version_id      uuid NOT NULL REFERENCES sop_versions(id),
  version_no      int  NOT NULL,
  -- Copied at the time of signing so the record stands on its own.
  user_name       text NOT NULL,
  user_email      text NOT NULL,
  content_sha256  text NOT NULL,
  acknowledged_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, version_id),
  FOREIGN KEY (sop_id, company_id) REFERENCES sops (id, company_id)
);

CREATE TABLE audit_events (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at         timestamptz NOT NULL DEFAULT now(),
  actor_id   uuid NOT NULL REFERENCES users(id),
  company_id uuid NOT NULL REFERENCES companies(id),
  action     text NOT NULL,
  sop_id     uuid NOT NULL,
  version_no int,
  details    jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX audit_company ON audit_events (company_id, id DESC);

-- One row per (user, SOP, required version). The primary key is what makes
-- "exactly one reminder" true even with several workers running.
CREATE TABLE reminders (
  user_id             uuid NOT NULL REFERENCES users(id),
  sop_id              uuid NOT NULL REFERENCES sops(id),
  required_version_no int  NOT NULL,
  claimed_at          timestamptz NOT NULL DEFAULT now(),
  sent_at             timestamptz,
  PRIMARY KEY (user_id, sop_id, required_version_no)
);

CREATE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['sop_versions','publications','files','version_files','acknowledgements','audit_events'] LOOP
    EXECUTE format('CREATE TRIGGER %I_immutable BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION forbid_change()', t, t);
    EXECUTE format('CREATE TRIGGER %I_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION forbid_change()', t, t);
  END LOOP;
END $$;
CREATE TRIGGER sops_no_delete BEFORE DELETE ON sops FOR EACH ROW EXECUTE FUNCTION forbid_change();

-- Least-privilege role for the running application.
GRANT USAGE ON SCHEMA public TO sop_app;
GRANT SELECT, INSERT ON companies, users, memberships, sops, sop_versions, publications,
  files, version_files, acknowledgements, audit_events, sessions, reminders TO sop_app;
GRANT UPDATE ON users, memberships, sops, reminders TO sop_app;
GRANT DELETE ON sessions, reminders TO sop_app;
