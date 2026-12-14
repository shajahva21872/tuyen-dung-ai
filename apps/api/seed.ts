import type { Database } from './db';
import { audit, DEMO_CAPABILITIES, id, passwordHash, type User } from './core';
import { assign, ingest, saveJob, stage, transitionJob } from './domain';
import { makeWorker } from './worker';

export const DEMO_PASSWORD = 'Demo2026@Ai';
export const DEMO_ACCOUNTS = [
  { org: 'an-phat', email: 'admin@tuyendung.demo', label: 'Chủ tổ chức · An Phát' },
  { org: 'an-phat', email: 'linh@tuyendung.demo', label: 'Nhân viên · An Phát' },
  { org: 'an-phat', email: 'report@tuyendung.demo', label: 'Xem báo cáo · An Phát' },
  { org: 'minh-ha', email: 'admin@tuyendung.demo', label: 'Chủ tổ chức · Minh Hà' },
];
type SeedOption = { lean?: boolean };
export async function seedDemo(db: Database, options: SeedOption = {}) {
  let created = false;
  const hash = passwordHash(DEMO_PASSWORD);
  await db.transaction(async (q) => {
    await q.rows('SELECT pg_advisory_xact_lock(129882)');
    if (await q.one("SELECT id FROM organizations WHERE id='demo-an-phat'")) return;
    await q.rows(`INSERT INTO organizations(id,name,slug,automation,reply_at_night)
      VALUES('demo-an-phat','Nhân lực An Phát','an-phat',true,true),('demo-minh-ha','Nhân lực Minh Hà','minh-ha',true,true)`);
    const people = [
      ['demo-an-phat','demo-owner','admin@tuyendung.demo','Phạm Minh Anh','OWNER',null],
      ['demo-an-phat','demo-manager','manager@tuyendung.demo','Trần Thu Hà','MANAGER',null],
      ['demo-an-phat','demo-linh','linh@tuyendung.demo','Nguyễn Khánh Linh','RECRUITER','Bắc Ninh'],
      ['demo-an-phat','demo-huy','huy@tuyendung.demo','Lê Quốc Huy','RECRUITER','Hải Phòng'],
      ['demo-an-phat','demo-thao','thao@tuyendung.demo','Đỗ Phương Thảo','RECRUITER','Hà Nội'],
      ['demo-an-phat','demo-viewer','report@tuyendung.demo','Bùi Mai Anh','VIEWER',null],
      ['demo-minh-ha','demo-owner-b','admin@tuyendung.demo','Vũ Thanh Bình','OWNER',null],
    ];
    for (const [org, key, email, name, role, area] of people) {
      await q.rows('INSERT INTO members(org_id,id,email,name,password_hash,role,area) VALUES($1,$2,$3,$4,$5,$6,$7)', [org, key, email, name, hash, role, area]);
    }
    for (const [org, key, page] of [['demo-an-phat','demo-page-a','Tuyển dụng An Phát'],['demo-minh-ha','demo-page-b','Tuyển dụng Minh Hà']]) {
      await q.rows(`INSERT INTO connections(org_id,id,provider,app_id,page_id,name,status,mode,stopped,publish_enabled,capabilities)
        VALUES($1,$2,'DEMO','demo',$2,$3,'CONNECTED','AUTO',false,true,$4)`, [org, key, page, JSON.stringify(DEMO_CAPABILITIES)]);
    }
    created = true;
  });
  if (!created) return;
  const owner: User = { id: 'demo-owner', org_id: 'demo-an-phat', name: 'Phạm Minh Anh', org_name: 'Nhân lực An Phát', role: 'OWNER' };
  const ownerB: User = { id: 'demo-owner-b', org_id: 'demo-minh-ha', name: 'Vũ Thanh Bình', org_name: 'Nhân lực Minh Hà', role: 'OWNER' };
  const now = Date.now();
  const from = new Date(now - 14 * 86400000).toISOString();
  const until = new Date(now + 50 * 86400000).toISOString();
  const confirmed = new Date(now).toISOString().slice(0, 10);
  const definitions = [
    { code: 'AP-101', title: 'Công nhân lắp ráp', factory: 'Nhà máy Lan Vân', enterprise: 'Điện tử Lan Vân', area: 'Bắc Ninh', address: 'KCN Yên Phong, Bắc Ninh', shift: 'Ca ngày và ca đêm luân phiên', quantity: 60, base_salary: 5_800_000, overtime: 2_100_000, total_min: 8_000_000, total_max: 11_000_000, conditions: 'Phụ thuộc số giờ tăng ca và chuyên cần', housing: 'Có ký túc xá theo tình trạng phòng', meals: 'Suất ăn trong ca', icon: 'factory' },
    { code: 'AP-102', title: 'Nhân viên kho', factory: 'Kho Hải Âu', enterprise: 'Vận tải Hải Âu', area: 'Hải Phòng', address: 'KCN Tràng Duệ, Hải Phòng', shift: 'Ca ngày, 08:00–17:00', quantity: 25, base_salary: 6_400_000, overtime: null, total_min: 7_000_000, total_max: 9_000_000, conditions: 'Phụ thuộc phụ cấp và ca thực tế', housing: null, meals: 'Hỗ trợ tiền ăn theo ca', icon: 'box' },
    { code: 'AP-103', title: 'Công nhân đóng gói', factory: 'Xưởng Sông Mây', enterprise: 'Thực phẩm Sông Mây', area: 'Hà Nội', address: 'KCN Thăng Long, Hà Nội', shift: 'Ca sáng hoặc ca chiều', quantity: 35, base_salary: 5_500_000, overtime: 1_500_000, total_min: 7_500_000, total_max: 9_500_000, conditions: 'Tính theo số ca và chuyên cần', housing: null, meals: null, icon: 'package' },
    { code: 'AP-098', title: 'Công nhân kiểm hàng', factory: 'Xưởng Tân Tường', enterprise: 'Sản xuất Tân Tường', area: 'Hưng Yên', address: 'KCN Phố Nối, Hưng Yên', shift: 'Ca ngày', quantity: 15, base_salary: 5_600_000, overtime: null, total_min: null, total_max: null, conditions: null, housing: null, meals: null, icon: 'clipboard' },
  ];
  const jobs: string[] = [];
  for (const job of definitions) {
    const data = await saveJob(db, owner, { code: job.code, facts: { ...job, unit: 'MONTH', tax: 'GROSS', contract: 'Hợp đồng lao động',
      agency: 'Nhân lực An Phát', description: 'Vị trí sản xuất tại doanh nghiệp hư cấu. Dữ liệu dùng để minh họa.',
      source: 'Biên bản xác minh minh họa', verified_on: confirmed, documents: 'Hồ sơ xin việc cơ bản, bổ sung theo hướng dẫn nhân viên' },
      valid_from: from, valid_until: until });
    jobs.push(data.id);
    await transitionJob(db, owner, data.id, 'submit', 1);
    await transitionJob(db, owner, data.id, 'approve', 1);
  }
  await transitionJob(db, owner, jobs[3], 'close', 1);
  const separate = await saveJob(db, ownerB, { code: 'MH-201', facts: { title: 'Nhân viên kiểm kê', enterprise: 'Kho Minh Hà (hư cấu)',
    area: 'Đà Nẵng', source: 'Tài liệu minh họa Minh Hà', verified_on: confirmed, base_salary: 6_100_000, unit: 'MONTH' }, valid_from: from, valid_until: until });
  await transitionJob(db, ownerB, separate.id, 'submit', 1);
  await transitionJob(db, ownerB, separate.id, 'approve', 1);
  if (options.lean) return;

  const names = ['Nguyễn Văn Nam','Phạm Thị Hương','Trần Đức Anh','Lê Minh Trang','Đỗ Thị Hoa','Nguyễn Hoàng Long','Vũ Ngọc Mai','Bùi Văn Sơn','Hoàng Thị Vy','Đặng Minh Đức','Phan Thảo My','Lương Quốc Việt','Cao Minh Ngọc','Võ Thị Oanh'];
  const districts = ['Bắc Ninh','Hải Phòng','Hà Nội'];
  const initial = [
    'Cho em hỏi tổng thu nhập với lương cơ bản ạ','Cho em hỏi kho làm ở đâu ạ','Em muốn gặp nhân viên để trao đổi ạ',
    'Bên mình còn tuyển không ạ','Có hỗ trợ chỗ ở không ạ','Em muốn hỏi ca làm và giờ làm','Chào trang, em quan tâm vị trí ạ',
  ];
  const worker = makeWorker(db);
  const scope = owner.org_id;
  // Historical interests go through the same ingestion, CRM and assignment paths as incoming webhooks.
  const perDay = [2, 4, 3, 6, 4, 7, 8];
  let index = 0;
  const dashboardHistory: { app: string; thread: string; index: number }[] = [];
  for (const [day, volume] of perDay.entries()) {
    for (let item = 0; item < volume; item++, index++) {
      const active = day === perDay.length - 1 && item < 6;
      const time = new Date(now - (active ? (6 - item) * 2_500 : (6 - day) * 86400000 + (volume - item) * 220_000));
      const result = await ingest(db, scope, 'demo-page-a', { external_id: 'seed-in-' + index, external_user: 'demo-person-' + (!active && item % 3 === 2 ? index - 1 : index),
        thread_key: !active && item % 3 === 2 ? 'seed-comment-' + index : undefined,
        kind: (!active && item % 3 === 2) || item % 4 === 3 ? 'COMMENT' : 'MESSAGE', text: initial[(active ? item : index) % initial.length],
        occurred_at: time.toISOString(), job_id: jobs[index % 3], demo_name: names[(active ? item : index) % names.length], attachment: false }, 0);
      if (!('application_id' in result) || !result.application_id || !result.conversation_id) continue;
      const { application_id: application, conversation_id: thread } = result;
      await db.transaction(async (q) => {
        await q.rows('UPDATE applications SET created_at=$3,updated_at=$3 WHERE org_id=$1 AND id=$2', [scope, application, time]);
        await q.rows('UPDATE conversations SET updated_at=$3 WHERE org_id=$1 AND id=$2', [scope, thread, time]);
        if (!active) {
          await q.rows("UPDATE outbox SET status='BLOCKED',reason='HISTORICAL_DEMO' WHERE org_id=$1 AND conversation_id=$2 AND status='PENDING'", [scope, thread]);
          await q.rows("UPDATE conversations SET status='HUMAN_ACTIVE',unread=false WHERE org_id=$1 AND id=$2", [scope, thread]);
          const employee = ['demo-linh','demo-huy','demo-thao'][index % 3];
          await assign(q, scope, application, employee, owner.id);
          await q.rows("UPDATE conversations SET owner_id=$3,status='HUMAN_ACTIVE',updated_at=$4 WHERE org_id=$1 AND id=$2", [scope, thread, employee, time]);
          await q.rows('UPDATE candidates SET area=$3 WHERE org_id=$1 AND id=(SELECT candidate_id FROM applications WHERE org_id=$1 AND id=$2)', [scope, application, districts[index % 3]]);
          await stage(q, scope, application, 'CONTACTED');
          if (index % 2 === 0) {
            await stage(q, scope, application, 'APPOINTMENT');
            await q.rows(`INSERT INTO appointments(org_id,id,application_id,starts_at,ends_at,status,note)
              VALUES($1,$2,$3,$4,$5,'COMPLETED','Lịch hẹn minh họa')`,
              [scope, id(), application, new Date(time.getTime() + 60 * 60_000), new Date(time.getTime() + 90 * 60_000)]);
          }
          if (index % 4 === 0) await stage(q, scope, application, 'INTERVIEWED');
          if (index % 6 === 0) await stage(q, scope, application, 'HIRED');
          if (index % 9 === 0) await stage(q, scope, application, 'STARTED');
          if (index % 3 === 0) {
            await q.rows(`INSERT INTO messages(org_id,id,conversation_id,direction,actor,body,external_id,demo,event_at)
              VALUES($1,$2,$3,'OUTBOUND','HUMAN','Chào bạn, mình đã ghi nhận câu hỏi và sẽ hỗ trợ bạn trao đổi về đơn tuyển.',$4,true,$5)`,
              [scope, id(), thread, 'seed-out-' + index, new Date(time.getTime() + 65_000)]);
          }
        } else dashboardHistory.push({ app: application, thread, index });
      });
    }
  }
  for (let count = 0; count < 30 && await worker.tick(); count++) { /* drain demo outbox */ }
  const pending = dashboardHistory.slice(-3);
  await db.transaction(async (q) => {
    for (const entry of pending) {
      await q.rows('UPDATE conversations SET unread=true WHERE org_id=$1 AND id=$2', [scope, entry.thread]);
    }
    for (let n = 0; n < 3; n++) {
      await q.rows('INSERT INTO slots(org_id,id,starts_at,ends_at,capacity,location) VALUES($1,$2,$3,$4,$5,$6)', [scope, 'demo-slot-' + n,
        new Date(now + (n + 1) * 86400000), new Date(now + (n + 1) * 86400000 + 3_600_000), n === 0 ? 1 : 5, 'Văn phòng tuyển dụng An Phát']);
    }
    const post = id();
    await q.rows(`INSERT INTO posts(org_id,id,job_id,job_version,connection_id,content,status)
      VALUES($1,$2,$3,1,'demo-page-a',$4,'DRAFT')`, [scope, post, jobs[0], 'Tuyển dụng công nhân lắp ráp tại KCN Yên Phong. Nhắn tin cho trang để tìm hiểu ca làm và thông tin đã xác minh.']);
    await audit(q, scope, 'SYSTEM', 'DEMO_SEEDED');
  });
  await ingest(db, ownerB.org_id, 'demo-page-b', { external_id: 'seed-b-1', external_user: 'demo-minhha-person', kind: 'MESSAGE', text: 'Cho em hỏi lương ạ', occurred_at: new Date().toISOString(),
    demo_name: 'Nguyễn Bảo Minh', job_id: separate.id, attachment: false }, 0);
  for (let count = 0; count < 4 && await worker.tick(); count++) { /* drain demo outbox */ }
}
