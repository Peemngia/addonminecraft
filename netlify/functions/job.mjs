import { store, json, userFromToken } from './_shared.mjs';
// หน้าเว็บถามผลงานที่ AI กำลังทำ (polling) — ต้องล็อกอิน และดูได้เฉพาะงานของตัวเอง
export default async (req) => {
  const u = await userFromToken(req.headers.get('x-token') || '');
  if (!u) return json({ error: 'กรุณาเข้าสู่ระบบ' }, 401);
  const id = new URL(req.url).searchParams.get('id') || '';
  if (!/^[0-9a-f-]{36}$/.test(id)) return json({ error: 'bad id' }, 400);
  const j = await store('jobs').get(id, { type: 'json' });
  if (!j) return json({ status: 'pending' });
  if (j.owner && j.owner !== u.name) return json({ error: 'ไม่พบงานนี้' }, 404);
  if (j.stage && !j.data && !j.error) return json({ status: 'pending', stage: j.stage });
  await store('jobs').delete(id);
  return json(j.error ? { error: j.error } : { status: 'done', data: j.data });
};
