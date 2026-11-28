// Background Function: รันได้นานถึง 15 นาที ตอบ 202 ทันที แล้วเก็บผลไว้ให้หน้าเว็บมาดึง (polling)
// ระบบ AI ทำงานร่วมกัน: planner (วางแผน) → builder (เขียน addon) → reviewer (ตรวจ/แก้) แต่ละบทบาทเลือกเจ้า/รุ่นได้ในหน้าแอดมิน
import { store, getSettings, month, callAI, hasKey, PROVIDERS, accounts, userFromToken, monthly } from './_shared.mjs';
import { SYS } from './prompt.mjs';
const clean = (v, d) => String(v || d).replace(/[^\w฀-๿./ -]/g, '').slice(0, 40);
const parseJSON = t => { t = String(t).replace(/```json|```/g, ''); return JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1)); };
const PLANNER_SYS = `You are the lead game designer on a Minecraft Bedrock addon team. Another engineer will turn your brief into JSON files, so write a concise DESIGN BRIEF in English (max 500 words, no JSON, no code): the kit of pieces (items/blocks/entities/effects/recipes/scripts) with exact stats, signature abilities, cooldowns, particle/sound feedback, crafting and drop chain, model/colour ideas for each custom entity or block (silhouette, palette, glowing parts), and balance notes. Keep it implementable with stable Bedrock APIs.`;

export default async (req) => {
  const b = await req.json().catch(() => ({}));
  const id = String(b.id || '');
  if (!/^[0-9a-f-]{36}$/.test(id)) return;
  const jobs = store('jobs');
  const u0 = await userFromToken(String(b.token || ''));
  const owner = u0 ? u0.name : '';
  const fail = e => jobs.setJSON(id, { error: e, owner });
  const stage = s => jobs.setJSON(id, { stage: s, owner });
  if (!u0) return fail('กรุณาเข้าสู่ระบบก่อนใช้งาน');
  const st = await getSettings();
  if (!st.enabled) return fail('ระบบ AI ปิดปรับปรุงชั่วคราว');
  const acc = monthly(u0.acc), name = u0.name;
  if (acc.disabled) return fail('บัญชีนี้ถูกระงับ');
  if (acc.expires && Date.parse(acc.expires) < Date.now()) return fail('บัญชีหมดอายุแล้ว');
  const quota = acc.quota ?? st.defaultQuota;
  let viaCredit = false;
  if ((acc.used || 0) >= quota) { if ((acc.credits || 0) > 0) viaCredit = true; else return fail('โควต้าเดือนนี้หมดแล้ว (' + quota + ' ครั้ง) ขอเพิ่มโทเค็นจากแอดมินได้'); }

  const R = st.roles, bd = R.builder;
  if (!hasKey(bd.provider)) return fail('แอดมินยังไม่ได้ตั้งค่า API key ของ ' + PROVIDERS[bd.provider]?.label + ' (' + PROVIDERS[bd.provider]?.key + ')');
  const o = b.opts || {}, dt = clean(o.dt, 'ละเอียด'), max = st.tokens[dt] || 8000;
  const sys = SYS + `\nSettings: namespace="${clean(o.ns, 'myaddon')}", @minecraft/server version="${clean(o.ver, '1.16.0')}", focus="${clean(o.kind, 'any')}", power="${clean(o.pw, 'balanced')}", detail="${dt}".` + (st.extraPrompt ? '\nOwner instructions:\n' + st.extraPrompt : '');
  const req0 = String(b.prompt || '').slice(0, 2000);
  const base = b.action === 'fix'
    ? 'Fix these errors and return the COMPLETE corrected addon JSON.\nErrors:\n' + (b.errors || []).join('\n') + '\n\nCurrent addon:\n' + JSON.stringify(b.addon)
    : (b.addon ? 'Current addon (modify it and return the COMPLETE updated addon):\n' + JSON.stringify(b.addon) + '\n\n' : '') + 'Request: ' + req0;
  const t0 = Date.now(); let ok = false, tin = 0, tout = 0, err = '';
  const steps = [];
  const run = async (role, args) => { const r = await callAI({ provider: R[role].provider, model: R[role].model, ...args }); tin += r.tin; tout += r.tout; steps.push(role + ':' + PROVIDERS[r.provider].label + '/' + r.model); return r; };
  const lbl = role => PROVIDERS[R[role].provider].label;
  try {
    // 1) planner — เฉพาะการสร้างใหม่/แก้ไข ไม่ใช่โหมดแก้ error อัตโนมัติ
    let brief = '';
    if (R.planner.on && b.action !== 'fix' && hasKey(R.planner.provider)) {
      await stage(lbl('planner') + ' กำลังวางแผนออกแบบ…');
      try { brief = (await run('planner', { system: PLANNER_SYS, user: (b.addon ? 'Existing addon pieces: ' + (b.addon.pieces || []).map(p => p.name).join(', ') + '\n' : '') + 'Settings: focus=' + clean(o.kind, 'any') + ', power=' + clean(o.pw, 'balanced') + ', detail=' + dt + '\nRequest: ' + req0, max: 2500 })).text.trim(); }
      catch (e) { steps.push('planner:ข้าม(' + e.message.slice(0, 60) + ')'); }
    }
    // 2) builder
    await stage(lbl('builder') + ' กำลังสร้าง addon…');
    const rb = await run('builder', { system: sys, user: (brief ? 'DESIGN BRIEF from the lead designer (follow it closely, but obey every HARD RULE):\n' + brief + '\n\n' : '') + base, max, json: true });
    let out; try { out = parseJSON(rb.text); } catch (e) { throw new Error('AI ตอบกลับไม่สมบูรณ์ ลองลดความละเอียดหรือแบ่งคำสั่งเป็นส่วนๆ'); }
    // 3) reviewer — ถ้าล้มเหลวให้ใช้ผลของ builder ต่อ
    if (R.reviewer.on && b.action !== 'fix' && hasKey(R.reviewer.provider)) {
      await stage(lbl('reviewer') + ' กำลังตรวจและแก้ไข…');
      try {
        const rr = await run('reviewer', { system: SYS + '\nREVIEW MODE: you are the code reviewer. Check every file for invalid JSON, wrong identifiers/namespace, missing pieces, unstable APIs and weak balance. Return the COMPLETE improved addon JSON (same schema, keep identifiers stable). If it is already good, return it unchanged.', user: 'Original request: ' + req0 + '\n\nAddon to review:\n' + JSON.stringify(out), max, json: true });
        const fixed = parseJSON(rr.text);
        if (Array.isArray(fixed.files) && fixed.files.length) out = fixed;
      } catch (e) { steps.push('reviewer:ข้าม(' + e.message.slice(0, 60) + ')'); }
    }
    await jobs.setJSON(id, { data: out, owner }); ok = true;
  } catch (e) { err = e.message || 'error'; await fail(err); }
  if (ok) { if (viaCredit) acc.credits = Math.max(0, (acc.credits || 0) - 1); else acc.used = (acc.used || 0) + 1; }
  acc.tin = (acc.tin || 0) + tin; acc.tout = (acc.tout || 0) + tout; acc.last = new Date().toISOString();
  await accounts().setJSON(name, acc);
  await store('logs').setJSON(String(9e12 - Date.now()).padStart(13, '0') + '-' + id.slice(0, 4), { t: acc.last, user: name, action: b.action || 'generate', ok, tin, tout, ms: Date.now() - t0, err, model: steps.join(' → ') });
};
