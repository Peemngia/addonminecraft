import { getStore } from '@netlify/blobs';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
export const store = n => getStore({ name: n, consistency: 'strong' });
export const sha = s => createHash('sha256').update(s).digest('hex');
export const month = () => new Date().toISOString().slice(0, 7);
export const newToken = () => 'ak_' + randomBytes(24).toString('base64url');
export const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

// ---------- ผู้ให้บริการ AI ----------
// gemini / anthropic ใช้รูปแบบของตัวเอง ส่วนที่เหลือใช้รูปแบบ OpenAI-compatible
export const PROVIDERS = {
  gemini: { label: 'Google Gemini', key: 'GEMINI_API_KEY', model: 'gemini-3.8-flash' },
  openai: { label: 'OpenAI GPT', key: 'OPENAI_API_KEY', base: 'https://api.openai.com/v1', tok: 'max_completion_tokens', jsonMode: true, model: 'gpt-6.2-sol' },
  deepseek: { label: 'DeepSeek', key: 'DEEPSEEK_API_KEY', base: 'https://api.deepseek.com', tok: 'max_tokens', jsonMode: true, model: 'deepseek-flash' },
  openrouter: { label: 'OpenRouter', key: 'OPENROUTER_API_KEY', base: 'https://openrouter.ai/api/v1', tok: 'max_tokens', jsonMode: false, model: 'deepseek/deepseek-v4-flash-0731:free' },
  anthropic: { label: 'Anthropic Claude', key: 'ANTHROPIC_API_KEY', model: 'claude-sonnet-5-5' }
};
export const hasKey = p => !!(PROVIDERS[p] && process.env[PROVIDERS[p].key]);
export const keyStatus = () => Object.fromEntries(Object.keys(PROVIDERS).map(p => [p, hasKey(p)]));

// ---------- การตั้งค่า ----------
// roles: planner (วางแผน/ออกแบบ) → builder (เขียน addon) → reviewer (ตรวจและแก้)
export const DEF = {
  enabled: true, signupOpen: true, defaultQuota: 30, announcement: '', extraPrompt: '',
  tokens: { 'ละเอียด': 16000, 'ปานกลาง': 8000, 'กระชับ': 4000 },
  roles: {
    planner: { on: false, provider: 'openai', model: PROVIDERS.openai.model },
    builder: { provider: 'gemini', model: PROVIDERS.gemini.model },
    reviewer: { on: false, provider: 'deepseek', model: PROVIDERS.deepseek.model }
  }
};
export const getSettings = async () => {
  const saved = (await store('config').get('settings', { type: 'json' })) || {};
  const roles = {};
  for (const k of Object.keys(DEF.roles)) roles[k] = { ...DEF.roles[k], ...((saved.roles || {})[k] || {}) };
  return { ...DEF, ...saved, tokens: { ...DEF.tokens, ...(saved.tokens || {}) }, roles };
};

// ---------- เรียก AI ----------
const wait = ms => new Promise(z => setTimeout(z, ms));
const busy = (status, msg) => status === 429 || status === 503 || status === 529 || /high demand|overloaded|unavailable|rate/i.test(msg || '');
const FALLBACK = { gemini: 'gemini-3.5-flash-lite' };

export async function callAI({ provider, model, system, user, max, json: wantJson, quick }) {
  const P = PROVIDERS[provider];
  if (!P) throw new Error('ไม่รู้จักผู้ให้บริการ ' + provider);
  const key = process.env[P.key];
  if (!key) throw new Error('ยังไม่ได้ตั้ง ' + P.key + ' ใน Netlify (ต้องใส่ค่า Value และ Deploy ใหม่)');
  const mdl = model || P.model;
  const signal = quick ? { signal: AbortSignal.timeout(8000) } : {};
  const one = async m => {
    if (provider === 'anthropic') {
      const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', ...signal, headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' }, body: JSON.stringify({ model: m, max_tokens: max, ...(system ? { system } : {}), messages: [{ role: 'user', content: user }] }) });
      const d = await r.json().catch(() => ({}));
      return { r, d, err: d.error?.message, text: r.ok ? (d.content || []).map(c => c.text || '').join('') : '', tin: d.usage?.input_tokens || 0, tout: d.usage?.output_tokens || 0, cut: d.stop_reason === 'max_tokens' };
    }
    if (provider === 'gemini') {
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(m) + ':generateContent', {
        method: 'POST', ...signal, headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
          contents: [{ role: 'user', parts: [{ text: user }] }],
          // เผื่อโทเค็นส่วนคิด (thinking) ของ Gemini จึงคูณ 2 (เพดาน 65000)
          generationConfig: { maxOutputTokens: Math.min(65000, max * 2), responseMimeType: wantJson ? 'application/json' : 'text/plain', temperature: 0.7 }
        })
      });
      const d = await r.json().catch(() => ({}));
      const c = d.candidates?.[0], u = d.usageMetadata || {};
      let err = d.error?.message;
      if (r.ok && !c) err = 'Gemini ไม่ตอบกลับ' + (d.promptFeedback?.blockReason ? ' (ถูกบล็อก: ' + d.promptFeedback.blockReason + ')' : '');
      return { r, d, err, text: (c?.content?.parts || []).filter(x => !x.thought).map(x => x.text || '').join(''), tin: u.promptTokenCount || 0, tout: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0), cut: c?.finishReason === 'MAX_TOKENS' };
    }
    // OpenAI-compatible (openai / deepseek / openrouter)
    const msgs = [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: user }];
    const r = await fetch(P.base + '/chat/completions', {
      method: 'POST', ...signal, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
      body: JSON.stringify({ model: m, messages: msgs, [P.tok]: max, ...(wantJson && P.jsonMode ? { response_format: { type: 'json_object' } } : {}) })
    });
    const d = await r.json().catch(() => ({}));
    const c = d.choices?.[0];
    return { r, d, err: d.error?.message || (typeof d.error === 'string' ? d.error : ''), text: c?.message?.content || '', tin: d.usage?.prompt_tokens || 0, tout: d.usage?.completion_tokens || 0, cut: c?.finish_reason === 'length' };
  };
  // ลองใหม่เมื่อคนใช้เยอะ แล้วสลับไปรุ่นสำรอง (ถ้ามี) — โหมด quick ลองครั้งเดียว
  let res, used = mdl;
  for (const m of quick ? [mdl] : [mdl, ...(FALLBACK[provider] && FALLBACK[provider] !== mdl ? [FALLBACK[provider]] : [])]) {
    used = m;
    for (let i = 0; i < (quick ? 1 : 3); i++) {
      res = await one(m);
      if (res.r.ok || !busy(res.r.status, res.err)) break;
      await wait(4000 * (i + 1));
    }
    if (res.r.ok || !(busy(res.r.status, res.err) || res.r.status === 404 || /no longer available|not found/i.test(res.err || ''))) break;
  }
  if (!res.r.ok) {
    if (res.r.status === 429) throw new Error(P.label + ' ติดลิมิตการใช้งานหรือโควต้าหมด รอสักครู่แล้วลองใหม่ (' + (res.err || '429') + ')');
    throw new Error(P.label + ': ' + (res.err || 'เรียกไม่สำเร็จ (' + res.r.status + ')'));
  }
  if (res.err && !res.text) throw new Error(P.label + ': ' + res.err);
  if (res.cut && wantJson && !res.text.trim().endsWith('}')) throw new Error('AI เขียนยาวเกินจนถูกตัด ลองลดความละเอียดหรือแบ่งคำสั่งเป็นส่วนๆ');
  return { text: res.text, tin: res.tin, tout: res.tout, model: used, provider };
}

// ---------- บัญชีผู้ใช้ ----------
export const accounts = () => store('accounts');
export const sessions = () => store('sessions');
export const cleanName = s => String(s || '').trim().toLowerCase();
export const validName = s => /^[a-z0-9_]{3,20}$/.test(s);
export const hashPw = pw => { const salt = randomBytes(16).toString('hex'); return salt + ':' + scryptSync(pw, salt, 32).toString('hex'); };
export const checkPw = (pw, stored) => {
  const [salt, h] = String(stored || '').split(':'); if (!salt || !h) return false;
  const a = Buffer.from(scryptSync(String(pw), salt, 32).toString('hex')), b = Buffer.from(h);
  return a.length === b.length && timingSafeEqual(a, b);
};
export const SESSION_DAYS = 30;
export async function startSession(username) {
  const t = 'sess_' + randomBytes(24).toString('base64url');
  await sessions().setJSON(sha(t), { u: username, exp: Date.now() + SESSION_DAYS * 864e5 });
  return t;
}
// คืน { name, acc } หรือ null ถ้าไม่ได้ล็อกอิน/บัญชีถูกลบ
export async function userFromToken(t) {
  if (!t) return null;
  const s = await sessions().get(sha(String(t)), { type: 'json' });
  if (!s || s.exp < Date.now()) return null;
  const acc = await accounts().get(s.u, { type: 'json' });
  return acc ? { name: s.u, acc } : null;
}
export const monthly = acc => { if (acc.month !== month()) Object.assign(acc, { month: month(), used: 0, tin: 0, tout: 0 }); return acc; };
