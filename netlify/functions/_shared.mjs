import { getStore } from '@netlify/blobs';
import { createHash, randomBytes } from 'node:crypto';
export const store = n => getStore({ name: n, consistency: 'strong' });
export const sha = s => createHash('sha256').update(s).digest('hex');
export const month = () => new Date().toISOString().slice(0, 7);
export const newToken = () => 'ak_' + randomBytes(24).toString('base64url');
export const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
export const DEF = { enabled: true, provider: 'gemini', model: 'gemini-3.8-flash', tokens: { 'ละเอียด': 16000, 'ปานกลาง': 8000, 'กระชับ': 4000 }, extraPrompt: '', defaultQuota: 30, announcement: '' };
export const getSettings = async () => ({ ...DEF, ...((await store('config').get('settings', { type: 'json' })) || {}) });

// เรียก AI ได้ 2 เจ้า: gemini (มี free tier) หรือ anthropic (จ่ายตามใช้)
export const keyName = p => (p === 'anthropic' ? 'ANTHROPIC_API_KEY' : 'GEMINI_API_KEY');
export const pickModel = (st, userModel) => {
  const m = userModel || st.model || '';
  if (st.provider === 'anthropic') return m.startsWith('claude') ? m : 'claude-sonnet-5-5';
  return m.startsWith('gemini') ? m : 'gemini-3.8-flash';
};
export async function callAI(st, { system, user, max, model, quick }) {
  const provider = st.provider === 'anthropic' ? 'anthropic' : 'gemini';
  const key = process.env[keyName(provider)];
  if (!key) throw new Error('เซิร์ฟเวอร์ยังไม่ได้ตั้ง ' + keyName(provider) + ' (หรือยังไม่ได้ใส่ค่า/ยังไม่ได้ Deploy ใหม่)');
  const mdl = model || pickModel(st);
  if (provider === 'anthropic') {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: mdl, max_tokens: max, ...(system ? { system } : {}), messages: [{ role: 'user', content: user }] })
    });
    const d = await r.json();
    if (!r.ok) throw new Error((d.error && d.error.message) || 'เรียก AI ไม่สำเร็จ');
    return { text: d.content.map(c => c.text || '').join(''), tin: d.usage?.input_tokens || 0, tout: d.usage?.output_tokens || 0, model: mdl };
  }
  // Gemini: ลองใหม่อัตโนมัติเมื่อติดลิมิต/คนใช้เยอะ แล้วสลับไปรุ่นสำรอง
  const FALLBACK = ['gemini-3.5-flash-lite'];
  const gem = async m => {
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(m) + ':generateContent', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, ...(quick ? { signal: AbortSignal.timeout(8000) } : {}),
      body: JSON.stringify({
        ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
        contents: [{ role: 'user', parts: [{ text: user }] }],
        // เผื่อโทเค็นส่วนคิด (thinking) ของ Gemini ไว้ด้วย จึงคูณ 2 (เพดาน 65000)
        generationConfig: { maxOutputTokens: Math.min(65000, max * 2), responseMimeType: system ? 'application/json' : 'text/plain', temperature: 0.7 }
      })
    });
    const d = await r.json().catch(() => ({}));
    return { r, d, m };
  };
  const busy = ({ r, d }) => r.status === 429 || r.status === 503 || /high demand|overloaded|unavailable/i.test(d.error?.message || '');
  const gone = ({ r, d }) => r.status === 404 || /no longer available|not found/i.test(d.error?.message || '');
  let res;
  for (const m of quick ? [mdl] : [mdl, ...FALLBACK.filter(x => x !== mdl)]) {
    for (let i = 0; i < (quick ? 1 : 3); i++) {
      res = await gem(m);
      if (res.r.ok || !busy(res)) break;
      await new Promise(z => setTimeout(z, 4000 * (i + 1)));
    }
    if (res.r.ok || !(busy(res) || gone(res))) break;
  }
  const { r, d } = res;
  if (!r.ok) {
    if (r.status === 429) throw new Error('Gemini ฟรีติดลิมิตการใช้งาน รอสักครู่แล้วลองใหม่ (หรือวันนี้โควต้าฟรีหมด)');
    throw new Error((d.error && d.error.message) || 'เรียก Gemini ไม่สำเร็จ (' + r.status + ')');
  }
  const c = d.candidates?.[0];
  if (!c) throw new Error('Gemini ไม่ตอบกลับ' + (d.promptFeedback?.blockReason ? ' (ถูกบล็อก: ' + d.promptFeedback.blockReason + ')' : ''));
  const text = (c.content?.parts || []).filter(x => !x.thought).map(x => x.text || '').join('');
  if (c.finishReason === 'MAX_TOKENS' && !text.trim().endsWith('}')) throw new Error('AI เขียนยาวเกินจนถูกตัด ลองลดความละเอียดหรือแบ่งคำสั่งเป็นส่วนๆ');
  const u = d.usageMetadata || {};
  return { text, tin: u.promptTokenCount || 0, tout: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0), model: res.m };
}
