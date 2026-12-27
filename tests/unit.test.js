import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyze, dataBase, lookalikeLinks, parseUpi, isValidHandle, textSignals, redact } from '../js/rules.js';
import { claims, BACKUP_MODEL, LAST_MODEL, RETRY } from '../js/gemini.js';
import worker from '../worker/worker.js';

const load = (n) => JSON.parse(readFileSync(new URL(`../data/${n}.json`, import.meta.url)));
const data = Object.fromEntries(['rules', 'registry', 'orders', 'official', 'news'].map((n) => [n, load(n)]));
const ids = (r) => r.signals.map((s) => s.id);

test('UPI links, bare IDs and emails', () => {
  assert.equal(parseUpi('upi://pay?pa=x@ybl&am=1').amount, 1);
  assert.equal(parseUpi('upi://mandate?pa=x@ybl').mandate, true);
  assert.equal(parseUpi('send to abc.brk@validhdfc.').id, 'abc.brk@validhdfc');
  assert.equal(parseUpi('mail me at someone@gmail.com'), null);
});
test('SEBI handle format', () => {
  assert.ok(isValidHandle('abc.brk@validhdfc'));
  assert.ok(isValidHandle('xyz.mf@validicici'));
  assert.ok(!isValidHandle('abc@validhdfc'));
  assert.ok(!isValidHandle('abc@ybl'));
});
test('scam message is high in English and Telugu', () => {
  assert.equal(analyze({ text: 'Guaranteed returns! Double your money. Join today only', data }).level, 'high');
  assert.equal(analyze({ text: 'ఖచ్చితమైన లాభం. డబ్బు రెట్టింపు. ఈ రోజే చేరండి', data }).level, 'high');
});
test('guaranteed plus a non-@valid receiver is high', () => {
  assert.equal(analyze({ text: 'guaranteed returns', upiInput: 'abc@ybl', data }).level, 'high');
});
test('negated warnings are ignored', () => {
  for (const t of ['We never give guaranteed returns', 'There is no assured profit', 'ఖచ్చితమైన లాభం కాదు', 'గ్యారంటీ లేదు'])
    assert.deepEqual(textSignals(t, data.rules), [], t);
});
test('a clean message is only low, never called safe', () => {
  const r = analyze({ text: 'Your electricity bill is ready', data });
  assert.equal(r.level, 'low');
  assert.equal(r.reg.loaded, false);
});
test('mandate with a tiny amount is high', () => {
  const r = analyze({ upiInput: 'upi://mandate?pa=a@ybl&am=1', data });
  assert.equal(r.level, 'high');
  assert.ok(ids(r).includes('mandate') && ids(r).includes('tiny'));
});
test('registry and order records', () => {
  const d = { ...data, registry: { updated: '2026-01-01', entries: [{ name: 'Sample Broking', registration_no: 'INZ000000000' }] },
    orders: { items: [{ entity: 'Sample Trader', date: '2026-01-01', title: 't', url: 'https://example.org' }] } };
  assert.equal(analyze({ text: 'Sample Broking INZ000000000', data: d }).reg.matches.length, 1);
  assert.ok(ids(analyze({ text: 'INA999999999', data: d })).includes('reg_missing'));
  assert.equal(analyze({ text: 'pay Sample Trader', data: d }).level, 'high');
});
test('redaction removes IDs and numbers', () => {
  const out = redact('call 98765 43210, pay abc@ybl, a/c 123456789012, see https://x.in/a');
  for (const s of ['98765', 'abc@ybl', '123456789012', 'x.in']) assert.ok(!out.includes(s), s);
});

const env = { ALLOWED_ORIGIN: 'https://me.github.io', GEMINI_API_KEY: 'test' };
const post = (path, body, origin = env.ALLOWED_ORIGIN) => worker.fetch(new Request(`https://w.dev${path}`,
  { method: 'POST', headers: { Origin: origin }, body: JSON.stringify(body) }), env);
const fake = (text) => { globalThis.fetch = async () => new Response(JSON.stringify({ steps: [{ type: 'model_output', content: [{ type: 'text', text }] }] })); };

test('worker: origin, consent and size checks', async () => {
  assert.equal((await post('/claims', { consent: true, text: 'a' }, 'https://evil.example')).status, 403);
  assert.equal((await post('/claims', { text: 'a' })).status, 400);
  assert.equal((await post('/transcript', { consent: true, mime: 'text/html', data: 'AA' })).status, 400);
  assert.equal((await post('/nope', { consent: true })).status, 404);
});
test('worker: invented quotes and categories are dropped', async () => {
  fake('```json\n{"claims":[{"category":"guaranteed","quote":"sure profit"},{"category":"guaranteed","quote":"not there"},{"category":"buy","quote":"sure"}]}\n```');
  const j = await (await post('/claims', { consent: true, text: 'a sure profit' })).json();
  assert.deepEqual(j.claims, [{ category: 'guaranteed', quote: 'sure profit', reason: '' }]);
});
test('worker: transcript and upstream errors', async () => {
  fake('{"transcript":" hello ","observations":["Lip movement lags","This is a deepfake"]}');
  assert.deepEqual(await (await post('/transcript', { consent: true, mime: 'video/mp4', data: 'AAAA' })).json(), { transcript: 'hello', observations: ['Lip movement lags'] });
  fake('not json');
  assert.equal((await post('/claims', { consent: true, text: 'a' })).status, 502);
  globalThis.fetch = async () => new Response('no', { status: 429 });
  assert.equal((await post('/claims', { consent: true, text: 'a' })).status, 502);
});

test('look-alike official links only', () => {
  assert.deepEqual(lookalikeLinks('see https://sebi-verify.in/x and www.nseindia-tips.com'), ['sebi-verify.in', 'nseindia-tips.com']);
  assert.deepEqual(lookalikeLinks('https://www.sebi.gov.in https://investor.sebi.gov.in www.nseindia.com https://response.example.com'), []);
});
test('GitHub repository link becomes the data folder', () => {
  assert.equal(dataBase('https://github.com/u/r'), 'https://raw.githubusercontent.com/u/r/HEAD/data');
  assert.equal(dataBase('https://github.com/u/r.git/'), 'https://raw.githubusercontent.com/u/r/HEAD/data');
  assert.equal(dataBase('https://github.com/u/r/tree/main/data'), 'https://raw.githubusercontent.com/u/r/main/data');
  assert.equal(dataBase('https://raw.githubusercontent.com/u/r/main/data'), 'https://raw.githubusercontent.com/u/r/main/data');
  assert.equal(dataBase('http://x'), '');
});

test('a busy Gemini is retried, then the backup model is used', async () => {
  RETRY.waitMs = 1;
  const used = [];
  const ok = JSON.stringify({ steps: [{ type: 'model_output', content: [{ type: 'text', text: '{"claims":[]}' }] }] });
  const send = async (body) => { const m = JSON.parse(body).model; used.push(m); return m === BACKUP_MODEL ? { status: 200, body: ok } : { status: 503, body: '' }; };
  assert.deepEqual(await claims(send, null, 'x'), []);
  assert.deepEqual(used, ['gemini-3.8-flash', 'gemini-3.8-flash', BACKUP_MODEL]);
  used.length = 0;
  await assert.rejects(claims(async () => { used.push(1); return { status: 400, body: '' }; }, null, 'x'), /gemini 400/);
  assert.equal(used.length, 1);
  const all = [];
  await assert.rejects(claims(async (body) => { all.push(JSON.parse(body).model); return { status: 503, body: '' }; }, null, 'x'), /gemini 503/);
  assert.deepEqual(all, ['gemini-3.8-flash', 'gemini-3.8-flash', BACKUP_MODEL, LAST_MODEL]);
});
