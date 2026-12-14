import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';

function redisClient(url: string, background: boolean) {
  const parsed = new URL(url);
  if (!['redis:', 'rediss:'].includes(parsed.protocol)) throw new Error('Invalid REDIS_URL protocol.');
  const client = new Redis(url, {
    maxRetriesPerRequest: background ? null : 0,
    enableOfflineQueue: background,
    commandTimeout: background ? undefined : 2_500,
    connectTimeout: 1_200,
    retryStrategy: (attempt) => Math.min(200 * attempt, 2000),
  });
  client.on('error', () => undefined);
  return client;
}
const NAME = 'tdai-outbox-wakeup';

// Redis jobs only wake the consumer. All tenant data and work state live in PostgreSQL.
export function queueWakeup(url: string) {
  const client = redisClient(url, false);
  const queue = new Queue(NAME, { connection: client });
  queue.on('error', () => undefined);
  let lastAt = 0;
  return {
    notify() {
      if (client.status !== 'ready' || Date.now() - lastAt < 250) return;
      lastAt = Date.now();
      void queue.add('wake', {}, { removeOnComplete: true, removeOnFail: 10, jobId: 'wake-' + Math.floor(lastAt / 500) }).catch(() => undefined);
    },
    async close() {
      try { await queue.close(); } finally { client.disconnect(); }
    },
  };
}
export function consumeWakeup(url: string, wake: () => void) {
  const client = redisClient(url, true);
  const consumer = new Worker(NAME, async () => { wake(); }, { connection: client });
  consumer.on('error', () => undefined);
  return async () => {
    try { await consumer.close(true); } finally { client.disconnect(); }
  };
}
