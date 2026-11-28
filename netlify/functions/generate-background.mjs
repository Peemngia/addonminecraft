// Background Function: รันได้นานถึง 15 นาที ตอบ 202 ทันที แล้วเก็บผลไว้ให้หน้าเว็บมาดึง (polling)
import { store, sha, getSettings, month, callAI, pickModel } from './_shared.mjs';
import { SYS } from './prompt.mjs';
const clean = (v, d) => String(v || d).replace(/[^\w\u0E00-\u0E7F./ -]/g, '').slice(0, 40);
export default async (req) => {
  const b = await req.json().catch(() => ({}));
  const id = String(b.id || '');
  if (!/^[0-9a-f-]{36}$/.test(id)) return;
  const jobs = store('jobs'), fail = e => jobs.setJSON(id, { error: e });
  const st = await getSettings();
  if (!st.enabled) return fail('ระบบ AI ปิดปรับปรุงชั่วคราว');
  const us = store('users'), uk = sha(String(b.token || '')), u = b.token ? await us.get(uk, { type: 'json' }) : null;
  if (!u) return fail('Token ไม่ถูกต้อง');
  if (u.disabled) return fail('Token นี้ถูกปิดใช้งาน');
  if (u.expires && Date.parse(u.expires) < Date.now()) return fail('Token หมดอายุแล้ว');
  if (u.month !== month()) Object.assign(u, { month: month(), used: 0, tin: 0, tout: 0 });
  const quota = u.quota ?? st.defaultQuota;
  if (u.used >= quota) return fail('โควต้าเดือนนี้หมดแล้ว (' + quota + ' ครั้ง)');

  const o = b.opts || {}, dt = clean(o.dt, 'ละเอียด');
  const sys = SYS + `\nSettings: namespace="${clean(o.ns, 'myaddon')}", @minecraft/server version="${clean(o.ver, '1.16.0')}", focus="${clean(o.kind, 'any')}", power="${clean(o.pw, 'balanced')}", detail="${dt}".` + (st.extraPrompt ? '\nOwner instructions:\n' + st.extraPrompt : '');
  const user = b.action === 'fix'
    ? 'Fix these errors and return the COMPLETE corrected addon JSON.\nErrors:\n' + (b.errors || []).join('\n') + '\n\nCurrent addon:\n' + JSON.stringify(b.addon)
    : (b.addon ? 'Current addon (modify it and return the COMPLETE updated addon):\n' + JSON.stringify(b.addon) + '\n\n' : '') + 'Request: ' + String(b.prompt || '').slice(0, 2000);
  const t0 = Date.now(); let ok = false, tin = 0, tout = 0, err = '';
  try {
    const r = await callAI(st, { system: sys, user, max: st.tokens[dt] || 8000, model: pickModel(st, u.model) });
    tin = r.tin; tout = r.tout;
    const t = r.text.replace(/```json|```/g, '');
    let out; try { out = JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1)); } catch (e) { throw new Error('AI ตอบกลับไม่สมบูรณ์ ลองลดความละเอียดหรือแบ่งคำสั่งเป็นส่วนๆ'); }
    await jobs.setJSON(id, { data: out }); ok = true;
  } catch (e) { err = e.message || 'error'; await fail(err); }
  if (ok) { u.used++; }
  u.tin = (u.tin || 0) + tin; u.tout = (u.tout || 0) + tout; u.last = new Date().toISOString();
  await us.setJSON(uk, u);
  await store('logs').setJSON(String(9e12 - Date.now()).padStart(13, '0') + '-' + id.slice(0, 4), { t: u.last, user: u.name, action: b.action || 'generate', ok, tin, tout, ms: Date.now() - t0, err, model: pickModel(st, u.model) });
};
