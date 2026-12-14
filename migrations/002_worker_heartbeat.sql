CREATE TABLE worker_heartbeat (
  name text PRIMARY KEY,
  checked_at timestamptz NOT NULL,
  healthy boolean NOT NULL
);
