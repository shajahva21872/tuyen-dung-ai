export interface Config {
  demo: boolean; port: number; databaseUrl?: string; redisUrl?: string; folder?: string; secure: boolean; production: boolean;
  origin?: string; externalEnabled: boolean; oauthId?: string; oauthSecret?: string; verifyToken?: string; encryptionKey?: string;
  openAiKey?: string; aiEnabled: boolean; staticRoot?: string; inlineWorker: boolean;
}
export function config(env = process.env): Config {
  const production = env.NODE_ENV === 'production';
  const demo = env.DEMO_MODE === 'true' || (!production && env.DEMO_MODE !== 'false');
  const result = {
    demo, production, port: Number(env.PORT ?? 3000), databaseUrl: env.DATABASE_URL || undefined, redisUrl: env.REDIS_URL || undefined, folder: env.DEMO_DB_DIR,
    secure: production || env.SECURE_COOKIE === 'true', origin: env.APP_ORIGIN?.replace(/\/$/, ''),
    externalEnabled: !demo && env.FACEBOOK_LIVE_ENABLED === 'true', oauthId: env.META_APP_ID,
    oauthSecret: env.META_APP_SECRET, verifyToken: env.META_WEBHOOK_VERIFY_TOKEN, encryptionKey: env.TOKEN_ENCRYPTION_KEY,
    openAiKey: env.OPENAI_API_KEY, aiEnabled: !demo && env.OPENAI_ENABLED === 'true',
    staticRoot: env.WEB_ROOT ?? 'dist/web', inlineWorker: env.INLINE_WORKER === 'true' || (env.INLINE_WORKER !== 'false' && !env.DATABASE_URL),
  };
  if (production && (demo || !result.databaseUrl || !result.origin?.startsWith('https://') || result.inlineWorker)) {
    throw new Error('Production requires HTTPS APP_ORIGIN, PostgreSQL, DEMO_MODE=false and a separate worker.');
  }
  if (!result.databaseUrl && !demo) throw new Error('DATABASE_URL is required outside demo.');
  if (result.externalEnabled && (!result.oauthId || !result.oauthSecret || !result.verifyToken || !result.origin?.startsWith('https://') ||
    Buffer.from(result.encryptionKey ?? '', 'base64').length !== 32)) throw new Error('Facebook live mode requires OAuth, HTTPS and encryption configuration.');
  if (result.aiEnabled && !result.openAiKey) throw new Error('OPENAI_API_KEY is required for OPENAI_ENABLED.');
  return result;
}
