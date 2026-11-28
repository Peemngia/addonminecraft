import { timingSafeEqual } from 'node:crypto';
import { store, sha, getSettings, month, newToken, json, callAI, pickModel } from './_shared.mjs';
export default async (req) => {
  const b = await req.json().catch(() => ({}));
  const ap = process.env.ADMIN_PASSWORD;
  if (!ap) return json({ error: 'ยังไม่ได้ตั้ง ADMIN_PASSWORD ใน Netlify' }, 500);
  if (!timingSafeEqual(Buffer.from(sha(String(b.pw || ''))), Buffer.from(sha(ap)))) {
    await new Promise(r => setTimeout(r, 800)); return json({ error: 'รหัสผ่านไม่ถูกต้อง' }, 401);
  }
  const us = store('users'), lg = store('logs'), st = await getSettings();
  const users = async () => { const { blobs } = await us.list(); return Promise.all(blobs.map(async x => { const u = await us.get(x.key, { type: 'json' }); const cur = u.month === month(); return { id: x.key, ...u, used: cur ? u.used : 0, tin: cur ? u.tin : 0, tout: cur ? u.tout : 0, quota: u.quota ?? st.defaultQuota }; })); };
  const logs = async n => { const { blobs } = await lg.list(); return Promise.all(blobs.slice(0, n).map(x => lg.get(x.key, { type: 'json' }))); };
  const get = async id => { const u = await us.get(String(b.id), { type: 'json' }); if (!u) throw new Error('ไม่พบผู้ใช้'); return u; };
  try {
    switch (b.op) {
      case 'ping': return json({ ok: true });
      case 'overview': { const u = await users(); return json({ users: u.length, active: u.filter(x => x.used > 0).length, requests: u.reduce((a, x) => a + x.used, 0), tin: u.reduce((a, x) => a + x.tin, 0), tout: u.reduce((a, x) => a + x.tout, 0), settings: st, logs: await logs(15) }); }
      case 'users': return json({ users: await users() });
      case 'createUser': {
        if (!b.name) throw new Error('ใส่ชื่อผู้ใช้ก่อน');
        const t = newToken();
        await us.setJSON(sha(t), { name: String(b.name).slice(0, 60), note: String(b.note || '').slice(0, 200), quota: Number(b.quota) || st.defaultQuota, expires: b.expires || null, disabled: false, created: new Date().toISOString(), month: month(), used: 0, tin: 0, tout: 0 });
        return json({ token: t });
      }
      case 'updateUser': {
        const u = await get(); const p = b.patch || {};
        for (const k of ['name', 'note', 'expires', 'disabled', 'model']) if (k in p) u[k] = p[k] || (k === 'disabled' ? false : null);
        if ('quota' in p) u.quota = Math.max(0, Number(p.quota) || 0);
        if (p.resetUsage) Object.assign(u, { used: 0, tin: 0, tout: 0, month: month() });
        await us.setJSON(String(b.id), u); return json({ ok: true });
      }
      case 'regen': { const u = await get(), t = newToken(); await us.delete(String(b.id)); await us.setJSON(sha(t), u); return json({ token: t }); }
      case 'deleteUser': await us.delete(String(b.id)); return json({ ok: true });
      case 'saveSettings': {
        const s = b.s || {}, n = (v, a, z, d) => Math.min(z, Math.max(a, Math.round(Number(v)) || d));
        await store('config').setJSON('settings', { enabled: !!s.enabled, provider: s.provider === 'anthropic' ? 'anthropic' : 'gemini', model: String(s.model || st.model).slice(0, 80), defaultQuota: n(s.defaultQuota, 0, 10000, 30), extraPrompt: String(s.extraPrompt || '').slice(0, 4000), announcement: String(s.announcement || '').slice(0, 300), tokens: { 'ละเอียด': n(s.t1, 1000, 32000, 16000), 'ปานกลาง': n(s.t2, 1000, 32000, 8000), 'กระชับ': n(s.t3, 500, 32000, 4000) } });
        return json({ ok: true });
      }
      case 'logs': return json({ logs: await logs(100) });
      case 'clearLogs': { const { blobs } = await lg.list(); await Promise.all(blobs.map(x => lg.delete(x.key))); return json({ ok: true }); }
      case 'test': {
        try { const r = await callAI(st, { system: '', user: 'ตอบว่า ok', max: 50, quick: true }); return json({ ok: true, model: r.model, reply: r.text.slice(0, 80) }); }
        catch (e) { return json({ ok: false, model: pickModel(st), reply: /abort|timeout/i.test(e.name + e.message) ? 'Gemini ตอบช้าเกิน 8 วินาที (น่าจะคนใช้เยอะ) ลองกดใหม่ หรือข้ามไปลองสร้าง addon จริงได้' : e.message }); }
      }
      default: return json({ error: 'unknown op' }, 400);
    }
  } catch (e) { return json({ error: e.message }, 400); }
};
