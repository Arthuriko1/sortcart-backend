// Calls to other companies' systems. LionWheel is READ ONLY: this file has no way to write to it.
const crypto = require('crypto');
const keyOf = (secret) => crypto.createHash('sha256').update('lw:' + secret).digest();
function seal(text, secret) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', keyOf(secret), iv);
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}
function unseal(b64, secret) {
  const b = Buffer.from(b64, 'base64'), d = crypto.createDecipheriv('aes-256-gcm', keyOf(secret), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}
// -> {found:true, barcode, town, order, id} | {found:false} | throws when LionWheel can't be reached
async function lionwheel(base, key, code) {
  const r = await fetch(`${base.replace(/\/$/, '')}/tasks?key=${encodeURIComponent(key)}&code=${encodeURIComponent(code)}`, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('lionwheel ' + r.status);
  const list = (await r.json()).tasks || [];
  // LionWheel may return every task, so only an exact match counts
  const eq = (v) => String(v ?? '').trim().toUpperCase() === code;
  const t = list.find((x) => eq(x.code) || eq(x.id) || eq(x.wp_order_id));
  return t ? { found: true, id: String(t.id), code: String(t.code || code).toUpperCase(), town: t.destination_city || '', order: String(t.wp_order_id || '') } : { found: false };
}
const LABEL = `You read shipping labels in an Israeli warehouse (Hebrew). The photo may be rotated. Return ONLY compact JSON:
{"barcode":"digits under the barcode","scan_code":"letter/number code above the barcode","order_id":"","city":"","region":"","handwritten":"handwritten number if any","numbers":["every other number that could identify the parcel"]}
Use an empty string for anything you cannot read. Never guess a digit.`;
async function readLabel(image, key) {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST', signal: AbortSignal.timeout(30000),
    headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: process.env.AI_MODEL || 'claude-sonnet-4-6', max_tokens: 600, messages: [{ role: 'user', content: [
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: image } }, { type: 'text', text: LABEL }] }] })
  });
  const d = await r.json();
  if (d.error) throw new Error(d.error.message);
  return JSON.parse(d.content.filter((b) => b.type === 'text').map((b) => b.text).join('').replace(/```json|```/g, '').trim());
}
module.exports = { seal, unseal, lionwheel, readLabel };
