import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from './config';
import { ApiError, audit, cipher, decipher, id, lockOrg, managers, required, secret, sha, type User } from './core';
import type { Database } from './db';
import { ingest } from './domain';
import { facebookEvents, graph, GRAPH_VERSION, validSignature } from './providers';

type Auth = (request: FastifyRequest) => Promise<User>;
const SCOPES = ['pages_show_list','pages_manage_metadata','pages_read_engagement','pages_read_user_content','pages_manage_posts','pages_manage_engagement','pages_messaging'];
const PAGE_FIELDS = 'id,name,access_token,tasks';
const channels = {
  can_publish: ['pages_manage_posts'],
  can_receive_messages: ['pages_messaging','pages_manage_metadata'],
  can_reply_messages: ['pages_messaging'],
  can_receive_comments: ['pages_manage_metadata','pages_read_engagement','pages_read_user_content'],
  can_reply_comments: ['pages_manage_engagement','pages_read_engagement'],
  can_private_reply: [],
  can_send_followup: [],
} as const;
export function metaRoutes(app: FastifyInstance, db: Database, config: Config, auth: Auth) {
  const enabled = () => { if (!config.externalEnabled) throw new ApiError(404, 'Facebook thật chưa được cấu hình.'); };
  const redirectUri = config.origin + '/api/facebook/oauth/callback';
  app.post('/api/facebook/oauth/start', async (request) => {
    enabled();
    const user = await auth(request);
    managers(user);
    const state = secret();
    await db.rows("DELETE FROM oauth_flows WHERE org_id=$1 AND member_id=$2 AND expires_at<now()", [user.org_id, user.id]);
    await db.rows("INSERT INTO oauth_flows(state_hash,org_id,member_id,expires_at) VALUES($1,$2,$3,now()+interval '10 minutes')",
      [sha(state), user.org_id, user.id]);
    const url = new URL('https://www.facebook.com/' + GRAPH_VERSION + '/dialog/oauth');
    url.search = new URLSearchParams({ client_id: config.oauthId!, redirect_uri: redirectUri, state, scope: SCOPES.join(','), response_type: 'code' }).toString();
    return { url: url.toString() };
  });
  app.get('/api/facebook/oauth/callback', async (request, reply) => {
    enabled();
    const user = await auth(request);
    managers(user);
    const data = z.object({ state: z.string().min(25).max(120), code: z.string().min(1).max(2500) }).parse(request.query);
    const key = sha(data.state);
    const record = await db.one("DELETE FROM oauth_flows WHERE state_hash=$1 AND org_id=$2 AND member_id=$3 AND expires_at>now() AND pages_cipher IS NULL RETURNING state_hash",
      [key, user.org_id, user.id]);
    required(record, 'Phiên OAuth đã hết hạn hoặc không hợp lệ.');
    const makeQuery = (values: Record<string, string>) => '?' + new URLSearchParams(values);
    const token = await graph('/oauth/access_token' + makeQuery({ client_id: config.oauthId!, client_secret: config.oauthSecret!, redirect_uri: redirectUri, code: data.code }));
    const extended = await graph('/oauth/access_token' + makeQuery({ grant_type: 'fb_exchange_token', client_id: config.oauthId!,
      client_secret: config.oauthSecret!, fb_exchange_token: token.access_token }));
    const permissions = await graph('/me/permissions', { token: extended.access_token });
    const pageResponse = await graph('/me/accounts?fields=' + PAGE_FIELDS + '&limit=100', { token: extended.access_token });
    const pages = z.array(z.object({ id: z.string().regex(/^\d+$/), name: z.string(), access_token: z.string(), tasks: z.array(z.string()).default([]) })).max(100).parse(pageResponse.data);
    const scopes = (permissions.data ?? []).filter((item: any) => item.status === 'granted').map((item: any) => item.permission);
    const content = cipher(JSON.stringify({ scopes, pages }), config.encryptionKey!, user.org_id + ':' + key);
    await db.rows("INSERT INTO oauth_flows(state_hash,org_id,member_id,expires_at,pages_cipher) VALUES($1,$2,$3,now()+interval '10 minutes',$4)",
      [key, user.org_id, user.id, content]);
    return reply.redirect('/connections?oauth=' + key);
  });
  app.get('/api/facebook/pages/:id', async (request) => {
    enabled();
    const user = await auth(request);
    managers(user);
    const key = z.object({ id: z.string().regex(/^[a-f0-9]{64}$/) }).parse(request.params).id;
    const row = required(await db.one('SELECT pages_cipher FROM oauth_flows WHERE state_hash=$1 AND org_id=$2 AND member_id=$3 AND expires_at>now() AND pages_cipher IS NOT NULL',
      [key, user.org_id, user.id]));
    const json = JSON.parse(decipher(row.pages_cipher, config.encryptionKey!, user.org_id + ':' + key));
    return json.pages.map((page: {id: string; name: string}) => ({ id: page.id, name: page.name }));
  });
  app.post('/api/facebook/connect', async (request) => {
    enabled();
    const user = await auth(request);
    managers(user);
    const input = z.object({ flow: z.string().regex(/^[a-f0-9]{64}$/), page: z.string().regex(/^\d+$/), reviewed: z.boolean() }).parse(request.body);
    const row = required(await db.one('SELECT pages_cipher FROM oauth_flows WHERE state_hash=$1 AND org_id=$2 AND member_id=$3 AND expires_at>now() AND pages_cipher IS NOT NULL',
      [input.flow, user.org_id, user.id]));
    const { pages, scopes } = JSON.parse(decipher(row.pages_cipher, config.encryptionKey!, user.org_id + ':' + input.flow));
    const page = required(pages.find((entry: any) => entry.id === input.page));
    const org = user.org_id;
    const query = new URLSearchParams({ input_token: page.access_token });
    const assessment = await graph('/debug_token?' + query, { token: config.oauthId! + '|' + config.oauthSecret! });
    const inspected = assessment?.data;
    if (!inspected?.is_valid || String(inspected.app_id) !== config.oauthId) throw new ApiError(409, 'Token Page không hợp lệ cho Meta App này.');
    const epochs = [inspected.expires_at, inspected.data_access_expires_at].filter((epoch) => typeof epoch === 'number' && epoch > 0);
    const expires = epochs.length ? new Date(Math.min(...epochs) * 1000) : null;
    if (expires && expires <= new Date()) throw new ApiError(409, 'Token Page đã hết hạn. Hãy chạy OAuth lại.');
    const confirmedScopes = new Set((inspected.scopes ?? []).filter((entry: string) => scopes.includes(entry)));
    const targets = Array.isArray(inspected.granular_scopes) ? inspected.granular_scopes : [];
    for (const grant of targets) {
      if (Array.isArray(grant.target_ids) && grant.target_ids.length && !grant.target_ids.map(String).includes(input.page)) confirmedScopes.delete(grant.scope);
    }
    let key = '';
    let credentialRevision = 0;
    let webhookFields: string[] = [];
    let anyCapability = false;
    await db.transaction(async (q) => {
      await lockOrg(q, org);
      await q.rows('SELECT pg_advisory_xact_lock(hashtext($1))', ['facebook:' + config.oauthId + ':' + input.page]);
      const existing = await q.one("SELECT id,org_id FROM connections WHERE provider='FACEBOOK' AND app_id=$1 AND page_id=$2", [config.oauthId, input.page]);
      if (existing && existing.org_id !== org) throw new ApiError(409, 'Trang này đã được ánh xạ tới một tổ chức.');
      key = existing?.id ?? id();
      const capabilities = Object.fromEntries(Object.entries(channels).map(([capability, requiredScopes]) => {
        const enabled = input.reviewed && requiredScopes.length > 0 && requiredScopes.every((scope) => confirmedScopes.has(scope));
        return [capability, { enabled, reason: !requiredScopes.length ? 'UNSUPPORTED_LIVE' : !input.reviewed ? 'PENDING_APP_REVIEW' : enabled ? 'OPERATOR_CONFIRMED_SCOPE' : 'MISSING_SCOPE' }];
      }));
      anyCapability = Object.values(capabilities).some((capability) => capability.enabled);
      if (capabilities.can_receive_comments.enabled) webhookFields.push('feed');
      if (capabilities.can_receive_messages.enabled) webhookFields.push('messages','message_echoes','message_reads','message_deliveries');
      const token = cipher(page.access_token, config.encryptionKey!, org + ':' + key);
      const mapped = required(await q.one(`INSERT INTO connections(org_id,id,provider,app_id,page_id,name,status,capabilities,token_cipher,token_expires_at,credential_revision)
        VALUES($1,$2,'FACEBOOK',$3,$4,$5,'PENDING_APPROVAL',$6,$7,$8,1)
        ON CONFLICT(org_id,id) DO UPDATE SET name=EXCLUDED.name,status='PENDING_APPROVAL',capabilities=EXCLUDED.capabilities,
        token_cipher=EXCLUDED.token_cipher,token_expires_at=EXCLUDED.token_expires_at,blocked_until=NULL,last_error=NULL,mode='MANUAL',stopped=true,publish_enabled=false,
        credential_revision=connections.credential_revision+1 RETURNING credential_revision`,
        [org, key, config.oauthId, input.page, page.name, JSON.stringify(capabilities), token, expires]));
      credentialRevision = mapped.credential_revision;
      await audit(q, org, user.id, 'FACEBOOK_PAGE_MAPPED', key);
    });
    if (!input.reviewed) return { id: key, status: 'PENDING_APPROVAL' };
    if (!anyCapability) {
      await db.rows("UPDATE connections SET status='LIMITED',last_error='MISSING_SCOPE' WHERE org_id=$1 AND id=$2 AND credential_revision=$3", [org, key, credentialRevision]);
      return { id: key, status: 'LIMITED' };
    }
    try {
      if (webhookFields.length) {
        const result = await graph('/' + input.page + '/subscribed_apps', { token: page.access_token, method: 'POST', json: true, body: JSON.stringify({ subscribed_fields: webhookFields.join(',') }) });
        if (result.success !== true) throw new Error('Subscription unconfirmed');
      }
      const current = await db.one("UPDATE connections SET status='CONNECTED' WHERE org_id=$1 AND id=$2 AND credential_revision=$3 RETURNING id",
        [org, key, credentialRevision]);
      if (!current) throw new ApiError(409, 'Cấu hình kết nối đã thay đổi. Tải lại để kiểm tra.');
      await db.rows('DELETE FROM oauth_flows WHERE state_hash=$1 AND org_id=$2', [input.flow, org]);
      await audit(db, org, user.id, webhookFields.length ? 'FACEBOOK_PAGE_SUBSCRIBED' : 'FACEBOOK_PAGE_READY', key);
      return { id: key, status: 'CONNECTED' };
    } catch (error) {
      if (error instanceof ApiError) throw error;
      await db.rows(`UPDATE connections SET status='LIMITED',last_error='WEBHOOK_SUBSCRIPTION_FAILED',
        capabilities=jsonb_set(jsonb_set(capabilities,'{can_receive_messages}','{"enabled":false,"reason":"WEBHOOK_SUBSCRIPTION_FAILED"}'),
        '{can_receive_comments}','{"enabled":false,"reason":"WEBHOOK_SUBSCRIPTION_FAILED"}') WHERE org_id=$1 AND id=$2 AND credential_revision=$3`,
        [org, key, credentialRevision]);
      return { id: key, status: 'LIMITED' };
    }
  });
  app.delete('/api/facebook/:id', async (request) => {
    enabled();
    const user = await auth(request);
    managers(user);
    const target = z.object({ id: z.string().max(100) }).parse(request.params).id;
    await db.transaction(async (q) => {
      await lockOrg(q, user.org_id);
      required(await q.one(`UPDATE connections SET status='NOT_CONFIGURED',stopped=true,mode='MANUAL',publish_enabled=false,
        capabilities='{}',token_cipher=NULL,token_expires_at=NULL,blocked_until=NULL,last_error=NULL,credential_revision=credential_revision+1
        WHERE org_id=$1 AND id=$2 AND provider='FACEBOOK' RETURNING id`, [user.org_id, target]));
      await audit(q, user.org_id, user.id, 'FACEBOOK_DISCONNECTED_LOCALLY', target);
    });
    return { ok: true };
  });
  app.get('/api/webhooks/facebook', async (request, reply) => {
    enabled();
    const query = z.object({ 'hub.mode': z.literal('subscribe'), 'hub.verify_token': z.string(), 'hub.challenge': z.string().max(150) }).parse(request.query);
    if (sha(query['hub.verify_token']) !== sha(config.verifyToken!)) throw new ApiError(403, 'Webhook không hợp lệ.');
    return reply.type('text/plain').send(query['hub.challenge']);
  });
  app.post('/api/webhooks/facebook', async (request) => {
    enabled();
    const raw = (request as FastifyRequest & { rawPayload?: Buffer }).rawPayload;
    const signature = request.headers['x-hub-signature-256'];
    if (!raw || !validSignature(raw, typeof signature === 'string' ? signature : undefined, config.oauthSecret!)) throw new ApiError(403, 'Webhook không hợp lệ.');
    for (const { page, event } of facebookEvents(request.body)) {
      const connector = await db.one("SELECT id,org_id FROM connections WHERE provider='FACEBOOK' AND app_id=$1 AND page_id=$2 AND status IN ('CONNECTED','LIMITED','TOKEN_EXPIRED')", [config.oauthId, page]);
      if (connector) await ingest(db, connector.org_id, connector.id, event);
    }
    return { received: true };
  });
}
