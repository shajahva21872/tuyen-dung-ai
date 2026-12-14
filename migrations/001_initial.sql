CREATE TABLE organizations (
  id text PRIMARY KEY, name text NOT NULL, slug text NOT NULL UNIQUE,
  automation boolean NOT NULL DEFAULT false,
  retention_days int NOT NULL DEFAULT 180 CHECK (retention_days BETWEEN 30 AND 730),
  quiet_start int NOT NULL DEFAULT 20 CHECK (quiet_start BETWEEN 0 AND 23),
  quiet_end int NOT NULL DEFAULT 8 CHECK (quiet_end BETWEEN 0 AND 23),
  reply_at_night boolean NOT NULL DEFAULT false,
  ai_daily_budget int NOT NULL DEFAULT 0 CHECK (ai_daily_budget BETWEEN 0 AND 10000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE members (
  org_id text NOT NULL REFERENCES organizations(id), id text NOT NULL,
  email text NOT NULL, name text NOT NULL, password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('OWNER','MANAGER','RECRUITER','VIEWER')),
  area text, on_duty boolean NOT NULL DEFAULT true, last_assigned timestamptz,
  PRIMARY KEY(org_id,id), UNIQUE(org_id,email)
);
CREATE TABLE sessions (
  token_hash text PRIMARY KEY, org_id text NOT NULL, member_id text NOT NULL,
  expires_at timestamptz NOT NULL,
  FOREIGN KEY(org_id,member_id) REFERENCES members(org_id,id) ON DELETE CASCADE
);
CREATE TABLE jobs (
  org_id text NOT NULL REFERENCES organizations(id), id text NOT NULL, code text NOT NULL,
  active_version int, latest_version int NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','PENDING_REVIEW','ACTIVE','PAUSED','CLOSED','EXPIRED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(org_id,id), UNIQUE(org_id,code)
);
CREATE TABLE job_versions (
  org_id text NOT NULL, job_id text NOT NULL, version int NOT NULL,
  facts jsonb NOT NULL, valid_from timestamptz NOT NULL, valid_until timestamptz NOT NULL,
  state text NOT NULL CHECK (state IN ('DRAFT','PENDING_REVIEW','APPROVED')),
  created_at timestamptz NOT NULL DEFAULT now(), approved_at timestamptz, approved_by text,
  CHECK (valid_until > valid_from), PRIMARY KEY(org_id,job_id,version),
  FOREIGN KEY(org_id,job_id) REFERENCES jobs(org_id,id),
  FOREIGN KEY(org_id,approved_by) REFERENCES members(org_id,id)
);
CREATE TABLE connections (
  org_id text NOT NULL REFERENCES organizations(id), id text NOT NULL,
  provider text NOT NULL CHECK (provider IN ('DEMO','FACEBOOK')), app_id text NOT NULL, page_id text NOT NULL,
  name text NOT NULL, status text NOT NULL CHECK (status IN ('NOT_CONFIGURED','PENDING_APPROVAL','CONNECTED','TOKEN_EXPIRED','LIMITED','ERROR','MANUAL_ONLY')),
  mode text NOT NULL DEFAULT 'MANUAL' CHECK (mode IN ('MANUAL','ASSISTED','AUTO')), stopped boolean NOT NULL DEFAULT true,
  publish_enabled boolean NOT NULL DEFAULT false, capabilities jsonb NOT NULL DEFAULT '{}',
  token_cipher text, token_expires_at timestamptz, blocked_until timestamptz, last_error text,
  PRIMARY KEY(org_id,id), UNIQUE(provider,app_id,page_id)
);
CREATE TABLE assets (
  org_id text NOT NULL REFERENCES organizations(id), id text NOT NULL,
  mime text NOT NULL, content bytea NOT NULL, creator text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(org_id,id), FOREIGN KEY(org_id,creator) REFERENCES members(org_id,id)
);
CREATE TABLE candidates (
  org_id text NOT NULL REFERENCES organizations(id), id text NOT NULL, name text NOT NULL,
  phone text, phone_original text, area text, start_day date, desired_shift text, housing boolean,
  opted_out_at timestamptz, redacted_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(org_id,id)
);
CREATE TABLE applications (
  org_id text NOT NULL, id text NOT NULL, candidate_id text NOT NULL, job_id text, assignee_id text,
  source text NOT NULL, status text NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW','CONSULTING','CONTACT_REQUESTED','ASSIGNED','CONTACTED','APPOINTMENT','INTERVIEWED','HIRED','STARTED','WITHDRAWN','CLOSED')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(org_id,id),
  FOREIGN KEY(org_id,candidate_id) REFERENCES candidates(org_id,id),
  FOREIGN KEY(org_id,job_id) REFERENCES jobs(org_id,id),
  FOREIGN KEY(org_id,assignee_id) REFERENCES members(org_id,id)
);
CREATE TABLE application_history (
  org_id text NOT NULL, application_id text NOT NULL, status text NOT NULL, changed_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(org_id,application_id) REFERENCES applications(org_id,id) ON DELETE CASCADE
);
CREATE INDEX application_history_application ON application_history(org_id,application_id);
CREATE TABLE identities (
  org_id text NOT NULL, connection_id text NOT NULL, external_id text NOT NULL, candidate_id text NOT NULL,
  PRIMARY KEY(org_id,connection_id,external_id),
  FOREIGN KEY(org_id,connection_id) REFERENCES connections(org_id,id),
  FOREIGN KEY(org_id,candidate_id) REFERENCES candidates(org_id,id)
);
CREATE TABLE conversations (
  org_id text NOT NULL, id text NOT NULL, connection_id text NOT NULL, candidate_id text NOT NULL,
  recipient text NOT NULL, kind text NOT NULL CHECK (kind IN ('MESSAGE','COMMENT')),
  thread_key text NOT NULL, job_id text, application_id text NOT NULL, assignee_id text, owner_id text,
  status text NOT NULL DEFAULT 'BOT_ACTIVE' CHECK (status IN ('BOT_ACTIVE','HANDOFF_PENDING','HUMAN_ACTIVE','PAUSED','CLOSED')),
  revision int NOT NULL DEFAULT 0, unread boolean NOT NULL DEFAULT true,
  last_interaction_at timestamptz, last_interaction_event text, consent_prompt_at timestamptz,
  snippet text NOT NULL DEFAULT '', updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(org_id,id), UNIQUE(org_id,connection_id,kind,thread_key),
  FOREIGN KEY(org_id,connection_id) REFERENCES connections(org_id,id),
  FOREIGN KEY(org_id,candidate_id) REFERENCES candidates(org_id,id),
  FOREIGN KEY(org_id,job_id) REFERENCES jobs(org_id,id),
  FOREIGN KEY(org_id,application_id) REFERENCES applications(org_id,id),
  FOREIGN KEY(org_id,assignee_id) REFERENCES members(org_id,id),
  FOREIGN KEY(org_id,owner_id) REFERENCES members(org_id,id)
);
CREATE TABLE inbound_events (
  org_id text NOT NULL, connection_id text NOT NULL, external_id text NOT NULL, type text NOT NULL,
  body jsonb NOT NULL, occurred_at timestamptz NOT NULL, received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(org_id,connection_id,external_id),
  FOREIGN KEY(org_id,connection_id) REFERENCES connections(org_id,id)
);
CREATE TABLE consents (
  org_id text NOT NULL, id text NOT NULL, candidate_id text NOT NULL, purpose text NOT NULL,
  notice text NOT NULL, source_event text NOT NULL, granted_at timestamptz NOT NULL, revoked_at timestamptz,
  PRIMARY KEY(org_id,id),
  FOREIGN KEY(org_id,candidate_id) REFERENCES candidates(org_id,id)
);
CREATE TABLE messages (
  org_id text NOT NULL, id text NOT NULL, conversation_id text NOT NULL,
  direction text NOT NULL, actor text NOT NULL, body text NOT NULL, external_id text, demo boolean NOT NULL,
  event_at timestamptz NOT NULL DEFAULT now(), facts jsonb NOT NULL DEFAULT '[]',
  PRIMARY KEY(org_id,id), FOREIGN KEY(org_id,conversation_id) REFERENCES conversations(org_id,id)
);
CREATE INDEX messages_thread ON messages(org_id,conversation_id,event_at);
CREATE TABLE posts (
  org_id text NOT NULL, id text NOT NULL, job_id text NOT NULL, job_version int NOT NULL, connection_id text NOT NULL,
  content text NOT NULL, status text NOT NULL DEFAULT 'DRAFT', asset_id text, approved_by text, approved_at timestamptz,
  scheduled_at timestamptz, external_post_id text, url text, reason text, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(org_id,id), UNIQUE(org_id,connection_id,external_post_id),
  FOREIGN KEY(org_id,job_id,job_version) REFERENCES job_versions(org_id,job_id,version),
  FOREIGN KEY(org_id,connection_id) REFERENCES connections(org_id,id),
  FOREIGN KEY(org_id,asset_id) REFERENCES assets(org_id,id),
  FOREIGN KEY(org_id,approved_by) REFERENCES members(org_id,id)
);
CREATE TABLE slots (
  org_id text NOT NULL, id text NOT NULL, starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
  capacity int NOT NULL CHECK(capacity BETWEEN 1 AND 100), location text NOT NULL,
  CHECK(ends_at > starts_at), PRIMARY KEY(org_id,id), FOREIGN KEY(org_id) REFERENCES organizations(id)
);
CREATE TABLE appointments (
  org_id text NOT NULL, id text NOT NULL, application_id text NOT NULL, slot_id text,
  starts_at timestamptz, ends_at timestamptz, status text NOT NULL,
  note text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(org_id,id), FOREIGN KEY(org_id,application_id) REFERENCES applications(org_id,id),
  FOREIGN KEY(org_id,slot_id) REFERENCES slots(org_id,id)
);
CREATE TABLE appointment_history (
  org_id text NOT NULL, appointment_id text NOT NULL, previous jsonb NOT NULL, occurred_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(org_id,appointment_id) REFERENCES appointments(org_id,id)
);
CREATE TABLE tasks (
  org_id text NOT NULL, id text NOT NULL, application_id text NOT NULL, appointment_id text,
  assignee_id text, title text NOT NULL, kind text NOT NULL, due_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'OPEN', priority int NOT NULL DEFAULT 0,
  PRIMARY KEY(org_id,id), FOREIGN KEY(org_id,application_id) REFERENCES applications(org_id,id),
  FOREIGN KEY(org_id,appointment_id) REFERENCES appointments(org_id,id),
  FOREIGN KEY(org_id,assignee_id) REFERENCES members(org_id,id)
);
CREATE TABLE outbox (
  org_id text NOT NULL REFERENCES organizations(id), id text NOT NULL, type text NOT NULL,
  connection_id text NOT NULL, conversation_id text, post_id text, revision int, job_id text, job_version int,
  status text NOT NULL DEFAULT 'PENDING', actor text NOT NULL, payload jsonb NOT NULL DEFAULT '{}',
  due_at timestamptz NOT NULL DEFAULT now(), claimed_at timestamptz, finished_at timestamptz,
  attempts int NOT NULL DEFAULT 0, reason text, policy_version text, provider_id text,
  created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(org_id,id),
  FOREIGN KEY(org_id,conversation_id) REFERENCES conversations(org_id,id),
  FOREIGN KEY(org_id,job_id) REFERENCES jobs(org_id,id),
  FOREIGN KEY(org_id,connection_id) REFERENCES connections(org_id,id),
  FOREIGN KEY(org_id,post_id) REFERENCES posts(org_id,id)
);
CREATE INDEX outbox_ready ON outbox(status,due_at);
CREATE INDEX outbox_thread ON outbox(org_id,conversation_id,status);
CREATE TABLE audit (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, org_id text NOT NULL REFERENCES organizations(id),
  actor text NOT NULL, action text NOT NULL, resource_id text, detail jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_changes ON audit(org_id,seq DESC);
CREATE TABLE ai_usage (
  org_id text NOT NULL REFERENCES organizations(id), id text NOT NULL,
  provider text NOT NULL, tokens int NOT NULL, latency_ms int NOT NULL, outcome text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(org_id,id)
);
CREATE TABLE oauth_flows (
  state_hash text PRIMARY KEY, org_id text NOT NULL, member_id text NOT NULL, expires_at timestamptz NOT NULL, pages_cipher text,
  FOREIGN KEY(org_id,member_id) REFERENCES members(org_id,id)
);
