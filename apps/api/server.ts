import { createApi } from './api';
import { config } from './config';
import { migrate, openDatabase } from './db';
import { seedDemo } from './seed';
import { makeWorker, runWorker } from './worker';
import { queueWakeup } from './wakeup';

const cfg = config();
const db = await openDatabase({ url: cfg.databaseUrl, folder: cfg.folder });
await migrate(db);
if (!cfg.demo && await db.one("SELECT 1 FROM connections WHERE provider='DEMO' LIMIT 1")) {
  await db.close();
  throw new Error('Use a separate database for real operation. Demo data was detected.');
}
if (cfg.demo) await seedDemo(db);
const worker = cfg.inlineWorker ? runWorker(makeWorker(db, { aiEnabled: cfg.aiEnabled, facebookEnabled: cfg.externalEnabled, openAiKey: cfg.openAiKey, encryptionKey: cfg.encryptionKey })) : undefined;
const wakeup = cfg.redisUrl ? queueWakeup(cfg.redisUrl) : undefined;
const api = await createApi(db, cfg, worker?.status, () => { worker?.wake(); wakeup?.notify(); });
await api.listen({ host: '0.0.0.0', port: cfg.port });
console.log('Tuyển Dụng AI · port', cfg.port, cfg.demo ? '· DEMO' : '');
async function stop() {
  await api.close();
  await worker?.close();
  await wakeup?.close();
  await db.close();
}
process.once('SIGTERM', () => void stop());
process.once('SIGINT', () => void stop());
