import { config } from './config';
import { migrate, openDatabase } from './db';
import { makeWorker, runWorker } from './worker';
import { consumeWakeup } from './wakeup';

const cfg = config();
if (!cfg.databaseUrl) throw new Error('The separate worker requires DATABASE_URL.');
const db = await openDatabase({ url: cfg.databaseUrl });
await migrate(db);
if (!cfg.demo && await db.one("SELECT 1 FROM connections WHERE provider='DEMO' LIMIT 1")) {
  await db.close();
  throw new Error('Use a separate database for real operation. Demo data was detected.');
}
const worker = runWorker(makeWorker(db, { aiEnabled: cfg.aiEnabled, facebookEnabled: cfg.externalEnabled, openAiKey: cfg.openAiKey, encryptionKey: cfg.encryptionKey }), cfg.redisUrl ? 950 : 350);
const closeWakeup = cfg.redisUrl ? consumeWakeup(cfg.redisUrl, worker.wake) : undefined;
async function heartbeat() {
  const state = worker.status();
  try {
    await db.rows(`INSERT INTO worker_heartbeat(name,checked_at,healthy) VALUES('outbox',now(),$1)
      ON CONFLICT(name) DO UPDATE SET checked_at=EXCLUDED.checked_at,healthy=EXCLUDED.healthy`,
      [state.healthy && Date.now() - state.last_tick.getTime() < 30_000]);
  } catch { console.error('worker_heartbeat_unavailable'); }
}
const timer = setInterval(() => void heartbeat(), 7_500);
void heartbeat();
console.log('Tuyển Dụng AI · worker');
async function stop() { clearInterval(timer); await closeWakeup?.(); await worker.close(); await db.close(); }
process.once('SIGTERM', () => void stop());
process.once('SIGINT', () => void stop());
