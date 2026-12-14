import { config } from './config';
import { id, lockOrg, passwordHash } from './core';
import { migrate, openDatabase } from './db';
import { eraseCandidate } from './operations';
import { seedDemo } from './seed';

const cfg = config();
const mode = process.argv[2];
const db = await openDatabase({ url: cfg.databaseUrl, folder: cfg.folder });
try {
  await migrate(db);
  if (mode === 'seed') {
    if (!cfg.demo || cfg.production) throw new Error('Demo seeding is disabled.');
    await seedDemo(db);
  } else if (mode === 'create-owner') {
    const { ORGANIZATION_NAME: name, ORGANIZATION_SLUG: slug, OWNER_NAME: owner, OWNER_EMAIL: email, OWNER_PASSWORD: password } = process.env;
    if (cfg.demo || !name || !slug?.match(/^[a-z0-9-]{3,50}$/) || !owner || !email?.includes('@') || !password || password.length < 12) {
      throw new Error('Provide real-mode org metadata and an owner password of at least 12 characters.');
    }
    await db.transaction(async (q) => {
      const org = id();
      await q.rows('INSERT INTO organizations(id,name,slug) VALUES($1,$2,$3)', [org, name, slug]);
      await q.rows("INSERT INTO members(org_id,id,email,name,password_hash,role) VALUES($1,$2,$3,$4,$5,'OWNER')", [org, id(), email.toLowerCase(), owner, passwordHash(password)]);
    });
  } else if (mode === 'retention') {
    const orgs = await db.rows('SELECT id FROM organizations');
    for (const organization of orgs) {
      await db.transaction(async (q) => {
        const org = await lockOrg(q, organization.id);
        const expired = await q.rows(`SELECT c.id FROM candidates c WHERE c.org_id=$1 AND c.redacted_at IS NULL
          AND GREATEST(c.created_at,
            COALESCE((SELECT max(updated_at) FROM conversations t WHERE t.org_id=c.org_id AND t.candidate_id=c.id),c.created_at),
            COALESCE((SELECT max(updated_at) FROM applications a WHERE a.org_id=c.org_id AND a.candidate_id=c.id),c.created_at))
            < now()-($2::int * interval '1 day') ORDER BY c.created_at LIMIT 250`, [org.id, org.retention_days]);
        for (const candidate of expired) await eraseCandidate(q, org.id, candidate.id, 'RETENTION');
        await q.rows("DELETE FROM inbound_events WHERE org_id=$1 AND received_at < now()-($2::int * interval '1 day')", [org.id, org.retention_days]);
        await q.rows("DELETE FROM sessions WHERE org_id=$1 AND expires_at<now()", [org.id]);
        await q.rows("DELETE FROM oauth_flows WHERE org_id=$1 AND expires_at<now()", [org.id]);
        console.log('Retention records processed:', expired.length);
      });
    }
  } else if (mode !== 'migrate') throw new Error('Expected migrate, seed, create-owner or retention.');
  console.log('Completed:', mode);
} finally {
  await db.close();
}
