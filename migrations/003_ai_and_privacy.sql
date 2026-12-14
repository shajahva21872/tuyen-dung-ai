ALTER TABLE ai_usage ADD COLUMN input_tokens int NOT NULL DEFAULT 0;
ALTER TABLE ai_usage ADD COLUMN cached_tokens int NOT NULL DEFAULT 0;
ALTER TABLE ai_usage ADD COLUMN output_tokens int NOT NULL DEFAULT 0;
CREATE TABLE candidate_merges (
  org_id text NOT NULL, source_id text NOT NULL, target_id text NOT NULL, actor_id text NOT NULL,
  merged_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(org_id,source_id),
  FOREIGN KEY(org_id,source_id) REFERENCES candidates(org_id,id),
  FOREIGN KEY(org_id,target_id) REFERENCES candidates(org_id,id),
  FOREIGN KEY(org_id,actor_id) REFERENCES members(org_id,id),
  CHECK (source_id<>target_id)
);
CREATE TABLE outbox_reviews (
  org_id text NOT NULL, outbox_id text NOT NULL, actor_id text NOT NULL, outcome text NOT NULL,
  reviewed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(org_id,outbox_id),
  FOREIGN KEY(org_id,outbox_id) REFERENCES outbox(org_id,id),
  FOREIGN KEY(org_id,actor_id) REFERENCES members(org_id,id)
);
