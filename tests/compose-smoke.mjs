import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { setTimeout } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';

const origin = process.env.DEMO_URL ?? 'http://127.0.0.1:3102';
const project = process.env.COMPOSE_PROJECT_NAME;
if (!project?.startsWith('tdai-verification')) throw new Error('Use an isolated Compose project prefixed tdai-verification.');
const dockerArgs = ['compose', ...(process.env.COMPOSE_FILE ? process.env.COMPOSE_FILE.split(':').flatMap((file) => ['-f', file]) : [])];
const compose = (...arguments_) => execFileSync('docker', [...dockerArgs, ...arguments_], { stdio: 'inherit' });
const read = async (path) => {
  const response = await fetch(origin + path, { headers });
  assert.ok(response.ok, path + ' ' + response.status);
  return response.json();
};
const post = async (path, data) => {
  const response = await fetch(origin + path, { method: 'POST', headers, body: JSON.stringify(data) });
  assert.ok(response.ok, path + ' ' + response.status);
  return response.json();
};
const headers = { 'Content-Type': 'application/json', 'X-Recruitment-Request': '1' };
const login = await fetch(origin + '/api/login', {
  method: 'POST', headers, body: JSON.stringify({ org: 'an-phat', email: 'admin@tuyendung.demo', password: 'Demo2026@Ai' }),
});
assert.equal(login.status, 200);
headers.cookie = login.headers.get('set-cookie').split(';')[0];
const jobs = await read('/api/jobs');
const connections = await read('/api/connections');
const event = {
  connection_id: connections.find((item) => item.provider === 'DEMO').id,
  event: {
    external_id: randomUUID(), external_user: 'compose-' + randomUUID(), occurred_at: new Date().toISOString(),
    kind: 'MESSAGE', text: 'Em hỏi lương và tăng ca?', job_id: jobs.find((item) => item.code === 'AP-101').id, demo_name: 'Kiểm thử phục hồi',
  },
};
try {
  compose('stop', 'worker', 'queue');
  const result = await post('/api/demo/events', event);
  assert.ok(result.conversation_id);
  assert.equal((await post('/api/demo/events', event)).duplicate, true);
  const path = '/api/conversations/' + result.conversation_id;
  const queued = await read(path);
  assert.equal(queued.messages.length, 1);
  assert.equal(queued.messages[0].direction, 'INBOUND');
  compose('start', 'worker');
  let complete;
  for (let attempt = 0; attempt < 28; attempt++) {
    const thread = await read(path);
    complete = thread.messages.filter((message) => message.direction === 'OUTBOUND');
    if (complete.length) break;
    await setTimeout(500);
  }
  assert.equal(complete?.length, 1);
  assert.match(complete[0].body, /Lương cơ bản.*5.800.000/);
  compose('start', 'queue');
  await setTimeout(1500);
  const after = await read(path);
  assert.equal(after.messages.filter((message) => message.direction === 'OUTBOUND').length, 1);
  console.log('PASS: PostgreSQL giữ việc khi worker và Redis dừng, worker gửi đúng một lần trong demo sau khi quay lại.');
} finally {
  compose('start', 'worker', 'queue');
}
