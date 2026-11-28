import { store, sha, getSettings, month, json } from './_shared.mjs';
export default async (req) => {
  const q = new URL(req.url).searchParams;
  if (q.get('config')) { const s = await getSettings(); return json({ enabled: s.enabled, announcement: s.announcement }); }
  if (q.get('me')) {
    const t = req.headers.get('x-token') || '', r = t && await store('users').get(sha(t), { type: 'json' });
    if (!r) return json({ error: 'Token ไม่ถูกต้อง' }, 401);
    const s = await getSettings();
    return json({ name: r.name, used: r.month === month() ? r.used : 0, quota: r.quota ?? s.defaultQuota, expires: r.expires || null, disabled: !!r.disabled });
  }
  const id = q.get('id') || '';
  if (!/^[0-9a-f-]{36}$/.test(id)) return json({ error: 'bad id' }, 400);
  const j = await store('jobs').get(id, { type: 'json' });
  if (!j) return json({ status: 'pending' });
  await store('jobs').delete(id);
  return json(j.error ? { error: j.error } : { status: 'done', data: j.data });
};
