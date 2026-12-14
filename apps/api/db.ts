import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

export type Row = Record<string, any>;
export interface Query {
  rows<T extends Row = Row>(sql: string, values?: unknown[]): Promise<T[]>;
  one<T extends Row = Row>(sql: string, values?: unknown[]): Promise<T | undefined>;
  exec(sql: string): Promise<void>;
}
export interface Database extends Query {
  transaction<T>(fn: (q: Query) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}
interface Driver {
  query(sql: string, values?: any[]): Promise<{ rows: Row[] }>;
}
function query(driver: Driver, exec?: (sql: string) => Promise<unknown>): Query {
  return {
    async rows<T extends Row>(sql: string, values: unknown[] = []) {
      return (await driver.query(sql, values)).rows as T[];
    },
    async one<T extends Row>(sql: string, values?: unknown[]): Promise<T | undefined> {
      return (await this.rows<T>(sql, values))[0];
    },
    async exec(sql: string) {
      await (exec ? exec(sql) : driver.query(sql));
    },
  };
}
export async function openDatabase(options: { url?: string; folder?: string } = {}): Promise<Database> {
  if (options.url) {
    const pool = new pg.Pool({ connectionString: options.url, max: 12 });
    return {
      ...query(pool),
      async transaction(fn) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const result = await fn(query(client));
          await client.query('COMMIT');
          return result;
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        } finally {
          client.release();
        }
      },
      close: () => pool.end(),
    };
  }
  const folder = options.folder ?? '.data/postgres';
  if (folder !== 'memory://') await mkdir(dirname(resolve(folder)), { recursive: true });
  const client = new PGlite(folder);
  await client.waitReady;
  return {
    ...query(client, (sql) => client.exec(sql)),
    transaction: (fn) => client.transaction((tx) => fn(query(tx, (sql) => tx.exec(sql)))),
    close: () => client.close(),
  };
}
export async function migrate(db: Database) {
  await db.transaction(async (q) => {
    await q.rows('SELECT pg_advisory_xact_lock(129881)');
    await q.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz DEFAULT now())');
    const files = (await readdir('migrations')).filter((name) => name.endsWith('.sql')).sort();
    for (const name of files) {
      if (await q.one('SELECT 1 FROM schema_migrations WHERE name=$1', [name])) continue;
      await q.exec(await readFile(resolve('migrations', name), 'utf8'));
      await q.rows('INSERT INTO schema_migrations(name) VALUES($1)', [name]);
    }
  });
}
