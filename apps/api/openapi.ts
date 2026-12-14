import { z } from 'zod';
import { factsSchema, STAGES } from './core';
import { eventSchema } from './domain';

const methods: Record<string, string[]> = {
  '/api/config': ['get'], '/api/health': ['get'], '/api/ready': ['get'], '/api/session': ['get'], '/api/login': ['post'], '/api/logout': ['post'],
  '/api/jobs': ['get','post'], '/api/jobs/{id}': ['put'], '/api/jobs/{id}/versions': ['get'], '/api/jobs/{id}/transition': ['post'],
  '/api/inbox': ['get'], '/api/conversations/{id}': ['get'], '/api/conversations/{id}/action': ['post'], '/api/conversations/{id}/send': ['post'],
  '/api/conversations/{id}/approve-draft': ['post'], '/api/conversations/{id}/followup': ['post'], '/api/events': ['get'],
  '/api/applications': ['get'], '/api/applications/{id}': ['get','patch'], '/api/applications/{id}/merge': ['post'], '/api/export/applications': ['get'],
  '/api/calendar': ['get'], '/api/slots': ['post'], '/api/appointments': ['post'], '/api/appointments/{id}': ['patch'], '/api/tasks/{id}/complete': ['post'],
  '/api/posts': ['get','post'], '/api/posts/variants': ['post'], '/api/posts/{id}': ['patch'], '/api/deliveries/{id}/review': ['post'],
  '/api/assets': ['post'], '/api/assets/{id}': ['get'], '/api/team': ['get','post'], '/api/team/{id}': ['patch'],
  '/api/connections': ['get'], '/api/connections/{id}': ['patch'], '/api/settings': ['get','patch'], '/api/reports': ['get'], '/api/audit': ['get'],
  '/api/demo/events': ['post'], '/api/followup-notice': ['get'], '/api/facebook/oauth/start': ['post'], '/api/facebook/oauth/callback': ['get'],
  '/api/facebook/pages/{id}': ['get'], '/api/facebook/connect': ['post'], '/api/facebook/{id}': ['delete'], '/api/webhooks/facebook': ['get','post'],
};
const string = { type: 'string' };
const boolean = { type: 'boolean' };
const integer = { type: 'integer' };
const date = { type: 'string', format: 'date' };
const timestamp = { type: 'string', format: 'date-time' };
const nullable = (schema: object) => ({ anyOf: [schema, { type: 'null' }] });
const enumString = (...values: string[]) => ({ type: 'string', enum: values });
const shape = (properties: Record<string, object>, required: string[] = []) => ({ type: 'object', properties, ...(required.length ? { required } : {}) });
const job = shape({ code: string, facts: { $ref: '#/components/schemas/JobFacts' }, valid_from: timestamp, valid_until: timestamp, expected_version: integer },
  ['code','facts','valid_from','valid_until']);
const states = ['PROPOSED','CONFIRMED','CANCELLED','COMPLETED','NO_SHOW'];
const mode = enumString('MANUAL','ASSISTED','AUTO');
const bodies: Record<string, object> = {
  '/api/login': shape({ org: string, email: { type: 'string', format: 'email' }, password: { ...string, writeOnly: true } }, ['org','email','password']),
  '/api/jobs': job, '/api/jobs/{id}': job,
  '/api/jobs/{id}/transition': shape({ action: enumString('submit','approve','close','pause','resume'), version: integer }, ['action','version']),
  '/api/conversations/{id}/action': shape({ action: enumString('takeover','resume','pause','read','close') }, ['action']),
  '/api/conversations/{id}/send': shape({ text: { ...string, maxLength: 1600 }, revision: integer }, ['text','revision']),
  '/api/conversations/{id}/approve-draft': shape({ action_id: string }, ['action_id']),
  '/api/conversations/{id}/followup': shape({ appointment_id: string, due_at: timestamp }, ['appointment_id','due_at']),
  '/api/applications/{id}': shape({ status: enumString(...STAGES), assignee_id: nullable(string), auto_assign: boolean, name: string, area: nullable(string),
    start_day: nullable(date), desired_shift: nullable(string), housing: nullable(boolean), phone: nullable(string), stop_contact: boolean, erase: boolean }),
  '/api/applications/{id}/merge': shape({ source_candidate_id: string, confirmed: { const: true } }, ['source_candidate_id','confirmed']),
  '/api/slots': shape({ starts_at: timestamp, ends_at: timestamp, capacity: integer, location: string }, ['starts_at','ends_at','capacity','location']),
  '/api/appointments': shape({ application_id: string, slot_id: nullable(string), note: string }, ['application_id']),
  '/api/appointments/{id}': shape({ slot_id: nullable(string), status: enumString(...states), note: string }),
  '/api/posts': shape({ job_id: string, connection_id: string, content: string, asset_id: nullable(string), job_version: integer }, ['job_id','connection_id','content']),
  '/api/posts/variants': shape({ job_id: string, style: enumString('formal','friendly'), cta: enumString('message','comment') }, ['job_id','style','cta']),
  '/api/posts/{id}': shape({ action: enumString('edit','submit','approve','schedule','cancel'), content: string, scheduled_at: timestamp, fault: enumString('SEND_TIMEOUT','TOKEN_EXPIRED','RATE_LIMIT') }, ['action']),
  '/api/deliveries/{id}/review': shape({ outcome: enumString('CHECKED_WITH_PROVIDER','NO_PROVIDER_EVIDENCE') }, ['outcome']),
  '/api/assets': shape({ mime: enumString('image/png','image/jpeg','image/webp'), data: { type: 'string', contentEncoding: 'base64' } }, ['mime','data']),
  '/api/connections/{id}': shape({ mode, stopped: boolean, publish_enabled: boolean, reset_demo: boolean }),
  '/api/team': shape({ name: string, email: { type: 'string', format: 'email' }, password: { ...string, minLength: 12, writeOnly: true },
    role: enumString('MANAGER','RECRUITER','VIEWER'), area: string }, ['name','email','password','role']),
  '/api/team/{id}': shape({ on_duty: boolean, area: nullable(string) }, ['on_duty','area']),
  '/api/settings': shape({ automation: boolean, reply_at_night: boolean, quiet_start: integer, quiet_end: integer, retention_days: integer, ai_daily_budget: integer },
    ['automation','reply_at_night','quiet_start','quiet_end','retention_days','ai_daily_budget']),
  '/api/demo/events': shape({ connection_id: string, event: { $ref: '#/components/schemas/DemoEvent' } }, ['connection_id','event']),
  '/api/facebook/connect': shape({ flow: string, page: string, reviewed: boolean }, ['flow','page','reviewed']),
  '/api/webhooks/facebook': shape({ object: { const: 'page' }, entry: { type: 'array', items: { type: 'object' } } }, ['object','entry']),
};
const queryFields: Record<string, Record<string, object>> = {
  '/api/inbox': { q: string, job: string, assignee: string, kind: enumString('MESSAGE','COMMENT'), unread: enumString('true','false'),
    status: enumString('BOT_ACTIVE','HANDOFF_PENDING','HUMAN_ACTIVE','PAUSED','CLOSED') },
  '/api/reports': { days: { ...integer, minimum: 1, maximum: 90, default: 7 }, from: date, until: date },
  '/api/facebook/oauth/callback': { state: string, code: string },
  '/api/webhooks/facebook': { 'hub.mode': { const: 'subscribe' }, 'hub.verify_token': string, 'hub.challenge': string },
};
const media: Record<string, string> = {
  '/api/export/applications': 'text/csv',
  '/api/events': 'text/event-stream',
  '/api/assets/{id}': 'image/*',
};
export function openapi() {
  const publicPaths = ['/api/config','/api/health','/api/ready','/api/login','/api/webhooks/facebook'];
  return {
    openapi: '3.1.0', info: { title: 'Tuyển Dụng AI', version: '0.1.0' },
    components: {
      securitySchemes: {
        session: { type: 'apiKey', in: 'cookie', name: 'td_session' },
        metaSignature: { type: 'apiKey', in: 'header', name: 'X-Hub-Signature-256' },
      },
      schemas: {
        JobFacts: z.toJSONSchema(factsSchema, { io: 'input', unrepresentable: 'any' }),
        DemoEvent: z.toJSONSchema(eventSchema.extend({ demo_conversation: z.string().optional() }), { io: 'input' }),
        Error: shape({ error: string, fields: { type: 'array', items: string } }, ['error']),
      },
    },
    paths: Object.fromEntries(Object.entries(methods).map(([path, verbs]) => [path, Object.fromEntries(verbs.map((verb) => {
      const webhook = path === '/api/webhooks/facebook';
      const writes = verb !== 'get' && !webhook;
      const needsBody = verb !== 'get' && bodies[path];
      const redirect = path === '/api/facebook/oauth/callback';
      return [verb, {
        tags: [path.split('/')[2]], operationId: verb + path.replace(/[^a-zA-Z]/g, '_'),
        security: webhook && verb === 'post' ? [{ metaSignature: [] }] : publicPaths.includes(path) ? [] : [{ session: [] }],
        parameters: [
          ...(path.includes('{id}') ? [{ name: 'id', in: 'path', required: true, schema: string }] : []),
          ...(writes ? [{ name: 'X-Recruitment-Request', in: 'header', required: true, schema: { const: '1' } }] : []),
          ...(verb === 'get' ? Object.entries(queryFields[path] ?? {}).map(([name, schema]) => ({ name, in: 'query', schema,
            required: webhook || redirect })) : []),
        ],
        ...(needsBody ? { requestBody: { required: true, content: { 'application/json': { schema: bodies[path] } } } } : {}),
        responses: {
          ...(redirect ? { '302': { description: 'Trở lại màn hình quản lý kết nối' } } : {
            '200': { description: 'Thành công hoặc đã nhận tác vụ. Worker xác nhận trạng thái cuối.',
              content: { [webhook && verb === 'get' ? 'text/plain' : media[path] ?? 'application/json']: {} } },
          }),
          ...Object.fromEntries([
            ['400','Dữ liệu không hợp lệ'],['401','Chưa đăng nhập'],['403','Không có quyền'],['404','Không tìm thấy trong phạm vi truy cập'],
            ['409','Xung đột dữ liệu hoặc trạng thái'],['429','Đạt giới hạn tần suất'],['503','Dịch vụ chưa sẵn sàng'],
          ].map(([status, description]) => [status, { description, content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } }])),
        },
      }];
    }))])),
  };
}
