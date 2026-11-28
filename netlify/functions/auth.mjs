// สมัคร / ล็อกอิน / ดูข้อมูลตัวเอง / ออกจากระบบ / เปลี่ยนรหัสผ่าน
import { accounts, sessions, sha, month, json, getSettings, cleanName, validName, hashPw, checkPw, startSession, userFromToken, monthly } from './_shared.mjs';
const wait = ms => new Promise(z => setTimeout(z, ms));
const view = async (name, acc) => {
  const st = await getSettings(); monthly(acc);
  return { name, used: acc.used || 0, quota: acc.quota ?? st.defaultQuota, credits: acc.credits || 0, expires: acc.expires || null, disabled: !!acc.disabled };
};
export default async (req) => {
  const b = await req.json().catch(() => ({}));
  const tok = req.headers.get('x-token') || '';
  try {
    switch (b.op) {
      case 'config': { const s = await getSettings(); return json({ enabled: s.enabled, signupOpen: s.signupOpen, announcement: s.announcement }); }
      case 'signup': {
        const st = await getSettings();
        if (!st.signupOpen) return json({ error: 'ตอนนี้ปิดรับสมัครสมาชิกใหม่' }, 403);
        const name = cleanName(b.username), pw = String(b.password || '');
        if (!validName(name)) return json({ error: 'ชื่อผู้ใช้ต้องเป็น a-z 0-9 _ ยาว 3-20 ตัว' }, 400);
        if (pw.length < 6 || pw.length > 100) return json({ error: 'รหัสผ่านต้องยาว 6 ตัวขึ้นไป' }, 400);
        if (await accounts().get(name, { type: 'json' })) return json({ error: 'ชื่อนี้มีคนใช้แล้ว' }, 409);
        const acc = { pass: hashPw(pw), created: new Date().toISOString(), quota: null, credits: 0, expires: null, disabled: false, note: '', month: month(), used: 0, tin: 0, tout: 0 };
        await accounts().setJSON(name, acc);
        return json({ token: await startSession(name), me: await view(name, acc) });
      }
      case 'login': {
        const name = cleanName(b.username), acc = validName(name) ? await accounts().get(name, { type: 'json' }) : null;
        if (!acc || !checkPw(b.password, acc.pass)) { await wait(800); return json({ error: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' }, 401); }
        if (acc.disabled) return json({ error: 'บัญชีนี้ถูกระงับ ติดต่อแอดมิน' }, 403);
        return json({ token: await startSession(name), me: await view(name, acc) });
      }
      case 'me': {
        const u = await userFromToken(tok);
        if (!u) return json({ error: 'กรุณาเข้าสู่ระบบ' }, 401);
        return json({ me: await view(u.name, u.acc) });
      }
      case 'logout': { if (tok) await sessions().delete(sha(tok)); return json({ ok: true }); }
      case 'password': {
        const u = await userFromToken(tok);
        if (!u) return json({ error: 'กรุณาเข้าสู่ระบบ' }, 401);
        if (!checkPw(b.old, u.acc.pass)) { await wait(800); return json({ error: 'รหัสผ่านเดิมไม่ถูกต้อง' }, 401); }
        const pw = String(b.password || '');
        if (pw.length < 6 || pw.length > 100) return json({ error: 'รหัสผ่านใหม่ต้องยาว 6 ตัวขึ้นไป' }, 400);
        u.acc.pass = hashPw(pw); await accounts().setJSON(u.name, u.acc);
        return json({ ok: true });
      }
      default: return json({ error: 'unknown op' }, 400);
    }
  } catch (e) { return json({ error: e.message }, 500); }
};
