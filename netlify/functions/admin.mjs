import { timingSafeEqual } from 'node:crypto';
import { store, sha, getSettings, month, json, callAI, hasKey, keyStatus, PROVIDERS, accounts, cleanName, validName, hashPw, monthly } from './_shared.mjs';
export default async (req) => {
  const b = await req.json().catch(() => ({}));
  const ap = process.env.ADMIN_PASSWORD;
  if (!ap) return json({ error: 'ยังไม่ได้ตั้ง ADMIN_PASSWORD ใน Netlify (ต้องใส่ค่า Value แล้ว Deploy ใหม่)' }, 500);
  if (!timingSafeEqual(Buffer.from(sha(String(b.pw || ''))), Buffer.from(sha(ap)))) {
    await new Promise(r => setTimeout(r, 800)); return json({ error: 'รหัสผ่านไม่ถูกต้อง' }, 401);
  }
  const ac = accounts(), lg = store('logs'), st = await getSettings();
  const row = (id, u) => { monthly(u); const { pass, ...r } = u; return { id, ...r, quota: u.quota ?? st.defaultQuota }; };
  const users = async () => { const { blobs } = await ac.list(); const L = await Promise.all(blobs.map(async x => row(x.key, await ac.get(x.key, { type: 'json' })))); return L.sort((a, z) => String(z.created).localeCompare(String(a.created))); };
  const logs = async n => { const { blobs } = await lg.list(); return Promise.all(blobs.slice(0, n).map(x => lg.get(x.key, { type: 'json' }))); };
  const get = async () => { const id = cleanName(b.id), u = validName(id) ? await ac.get(id, { type: 'json' }) : null; if (!u) throw new Error('ไม่พบบัญชี'); return [id, u]; };
  try {
    switch (b.op) {
      case 'ping': return json({ ok: true });
      case 'overview': { const u = await users(); return json({ users: u.length, active: u.filter(x => x.used > 0).length, requests: u.reduce((a, x) => a + (x.used || 0), 0), tin: u.reduce((a, x) => a + (x.tin || 0), 0), tout: u.reduce((a, x) => a + (x.tout || 0), 0), settings: st, keys: keyStatus(), providers: Object.fromEntries(Object.entries(PROVIDERS).map(([k, v]) => [k, { label: v.label, key: v.key, model: v.model }])), logs: await logs(15) }); }
      case 'users': return json({ users: await users() });
      case 'createUser': {
        const id = cleanName(b.name), pw = String(b.password || '');
        if (!validName(id)) throw new Error('ชื่อผู้ใช้ต้องเป็น a-z 0-9 _ ยาว 3-20 ตัว');
        if (pw.length < 6) throw new Error('รหัสผ่านต้องยาว 6 ตัวขึ้นไป');
        if (await ac.get(id, { type: 'json' })) throw new Error('ชื่อนี้มีอยู่แล้ว');
        await ac.setJSON(id, { pass: hashPw(pw), note: String(b.note || '').slice(0, 200), quota: b.quota === '' || b.quota == null ? null : Math.max(0, Number(b.quota) || 0), credits: Math.max(0, Number(b.credits) || 0), expires: b.expires || null, disabled: false, created: new Date().toISOString(), month: month(), used: 0, tin: 0, tout: 0 });
        return json({ ok: true });
      }
      case 'updateUser': {
        const [id, u] = await get(), p = b.patch || {};
        for (const k of ['note', 'expires']) if (k in p) u[k] = String(p[k] || '').slice(0, 200) || null;
        if ('disabled' in p) u.disabled = !!p.disabled;
        if ('quota' in p) u.quota = p.quota === '' || p.quota == null ? null : Math.max(0, Number(p.quota) || 0);
        if ('credits' in p) u.credits = Math.max(0, Math.round(Number(p.credits) || 0));
        if (p.resetUsage) Object.assign(u, { used: 0, tin: 0, tout: 0, month: month() });
        await ac.setJSON(id, u); return json({ ok: true });
      }
      case 'grant': { const [id, u] = await get(); u.credits = Math.max(0, (u.credits || 0) + Math.round(Number(b.amount) || 0)); await ac.setJSON(id, u); return json({ ok: true, credits: u.credits }); }
      case 'setPassword': { const [id, u] = await get(), pw = String(b.password || ''); if (pw.length < 6) throw new Error('รหัสผ่านต้องยาว 6 ตัวขึ้นไป'); u.pass = hashPw(pw); await ac.setJSON(id, u); return json({ ok: true }); }
      case 'deleteUser': { const [id] = await get(); await ac.delete(id); return json({ ok: true }); }
      case 'saveSettings': {
        const s = b.s || {}, n = (v, a, z, d) => Math.min(z, Math.max(a, Math.round(Number(v)) || d)), r = s.roles || {};
        const role = (k, canOff) => ({ ...(canOff ? { on: !!(r[k] || {}).on } : {}), provider: PROVIDERS[(r[k] || {}).provider] ? r[k].provider : st.roles[k].provider, model: String((r[k] || {}).model || st.roles[k].model).slice(0, 100) });
        await store('config').setJSON('settings', { enabled: !!s.enabled, signupOpen: !!s.signupOpen, defaultQuota: n(s.defaultQuota, 0, 100000, 30), extraPrompt: String(s.extraPrompt || '').slice(0, 4000), announcement: String(s.announcement || '').slice(0, 300), tokens: { 'ละเอียด': n(s.t1, 1000, 32000, 16000), 'ปานกลาง': n(s.t2, 1000, 32000, 8000), 'กระชับ': n(s.t3, 500, 32000, 4000) }, roles: { planner: role('planner', true), builder: role('builder', false), reviewer: role('reviewer', true) } });
        return json({ ok: true });
      }
      case 'logs': return json({ logs: await logs(100) });
      case 'clearLogs': { const { blobs } = await lg.list(); await Promise.all(blobs.map(x => lg.delete(x.key))); return json({ ok: true }); }
      case 'test': {
        const k = ['planner', 'builder', 'reviewer'].includes(b.role) ? b.role : 'builder', R = st.roles[k];
        if (!hasKey(R.provider)) return json({ ok: false, model: R.model, reply: 'ยังไม่ได้ตั้ง ' + PROVIDERS[R.provider].key + ' ใน Netlify' });
        try { const r = await callAI({ provider: R.provider, model: R.model, user: 'ตอบว่า ok', max: 50, quick: true }); return json({ ok: true, model: PROVIDERS[R.provider].label + ' / ' + r.model, reply: r.text.slice(0, 80) }); }
        catch (e) { return json({ ok: false, model: PROVIDERS[R.provider].label + ' / ' + R.model, reply: /abort|timeout/i.test(e.name + e.message) ? 'ตอบช้าเกิน 8 วินาที (น่าจะคนใช้เยอะ) ลองกดใหม่ หรือข้ามไปลองสร้าง addon จริงได้' : e.message }); }
      }
      default: return json({ error: 'unknown op' }, 400);
    }
  } catch (e) { return json({ error: e.message }, 400); }
};
