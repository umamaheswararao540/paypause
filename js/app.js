import { analyze, dataBase, parseUpi, redact, score } from './rules.js';
import { API_BASE } from './config.js';
import { analyzeVideo, claims as geminiClaims, DEFAULT_MODEL } from './gemini.js';


const store = {
  get: (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* not available */ } }
};
const native = window.Android;
const hasKey = () => Boolean(native?.hasKey());
const aiReady = () => hasKey() || Boolean(API_BASE);

// In the APK the request is made by Android code, which adds the decrypted key.
const waiting = new Map();
let nextId = 0;
window.nativeReply = (id, status, body) => { waiting.get(id)?.({ status, body }); waiting.delete(id); };
const nativeSend = (body) => new Promise((done) => { const id = ++nextId; waiting.set(id, done); native.gemini(id, body); });

const $ = (id) => document.getElementById(id);
const data = {};
const SHAPE = { rules: 'text', registry: 'entries', orders: 'items', official: 'channels', news: 'items' };
const online = new Set();
async function getJson(url) {
  const r = await fetch(url, { cache: 'no-cache', signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(url);
  return r.json();
}
// Newer lists from your GitHub repo if set; otherwise the copy shipped with the app.
async function load(name) {
  const base = dataBase(store.get('dataUrl'));
  online.delete(name);
  if (base) {
    try {
      const d = await getJson(`${base}/${name}.json`);
      if (Array.isArray(d[SHAPE[name]])) { online.add(name); return d; }
    } catch { /* fall back */ }
  }
  return getJson(`data/${name}.json`);
}
let ready;
function reload() {
  ready = Promise.all(Object.keys(SHAPE).map(async (n) => { data[n] = await load(n); })).then(dataState);
  return ready;
}
function dataState() {
  const from = online.size === Object.keys(SHAPE).length ? 'Lists from your GitHub.'
    : online.size ? `From your GitHub: ${[...online].join(', ')}. The rest are built in.`
      : store.get('dataUrl') ? 'GitHub lists could not be read. Using the built-in copy.' : 'Using the built-in copy.';
  $('dataState').textContent = `${from} Rules ${data.rules.updated} · SEBI names ${data.registry.entries.length} · orders ${data.orders.items.length} · news ${data.news.items.length}`;
}
reload();
ready.catch(() => show([el('div', 'Lists could not be loaded. Check your internet and reopen the app.', 'verdict medium')]));

// All user text goes through textContent, never innerHTML.
function el(tag, text, cls) {
  const e = document.createElement(tag);
  if (text) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}
function link(url, text) {
  const a = el('a', text);
  if (/^https:\/\//i.test(url)) { a.href = url; a.target = '_blank'; a.rel = 'noopener'; }
  return a;
}
function card(title, ...parts) {
  const c = el('div', '', 'card');
  c.append(el('strong', title), ...parts.filter(Boolean));
  return c;
}
function show(nodes) {
  $('result').replaceChildren(...nodes);
  if (nodes.length) $('result').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

const HEAD = {
  high: ['High risk', 'Do not pay. Verify first.'],
  medium: ['Check this', 'There are some warning signs.'],
  low: ['Not verified', 'No major signs found. This does not mean it is safe.']
};

// Latest result of each of the three checks, shown together (kept only until the app closes).
const latest = {};
function together(kind, level) {
  latest[kind] = { level, time: new Date().toLocaleTimeString('en-IN') };
  if (Object.keys(latest).length < 2) return null;
  const rows = ['Payment', 'Video', 'Claim'].map((k) => {
    const row = el('div', '', 'pill');
    row.append(el('span', k), el('b', latest[k] ? `${HEAD[latest[k].level][0]} · ${latest[k].time}` : 'Not checked'));
    return row;
  });
  return card('All three checks', ...rows);
}

// Sentences that promise or ask for something, quoted as written.
function claimed(text) {
  const parts = text.split(/(?<=[.!?।])\s+|\n+/).filter((s) => /%|₹|rs\.|return|profit|income|double|invest|join|pay|send|buy|sell|లాభం|డబ్బు|मुनाफ/i.test(s));
  return parts.length ? card('What it claims or asks', ...parts.slice(0, 5).map((s) => el('div', `“${s.trim()}”`))) : null;
}

function render(kind, r, extra = [], query = '') {
  const top = el('div', '', `verdict ${r.level}`);
  top.append(el('strong', HEAD[r.level][0]), el('span', `${HEAD[r.level][1]} ${r.count} warning sign${r.count === 1 ? '' : 's'}.`));
  const nodes = [top];
  const all = together(kind, r.level);
  if (all) nodes.push(all);
  for (const s of r.signals) nodes.push(card(s.label, s.quote ? el('q', s.quote) : null, el('div', s.why), s.ai ? el('div', `AI reasoning (can be wrong): ${s.ai}`) : null, s.source ? link(s.source, 'Official website') : null));
  if (r.upi?.id) nodes.push(card(`Receiver: ${r.upi.id}`, el('div', /@valid/.test(r.upi.id)
    ? 'It has the @valid format. Confirm on SEBI Check that it belongs to that firm.' : 'This is not a @valid ID.')));
  const reg = r.reg;
  nodes.push(card('SEBI registration', el('div', !reg.loaded
    ? 'The list is not loaded yet, so this could not be checked.'
    : reg.matches.length
      ? `Name or number matched: ${reg.matches.map((e) => `${e.name} (${e.registration_no})`).join(', ')}. A matching name is not proof. List date: ${reg.updated}`
      : `No match in our list (${reg.updated}).`)));
  for (const o of r.orders) nodes.push(card(`Record: ${o.entity} (${o.date})`, el('div', o.title), link(o.url, 'Open source')));
  const unsure = ['Who really sent this.', 'Whether any promised return is real.'];
  if (!r.reg.matches.length) unsure.push('Whether the sender is registered with SEBI.');
  nodes.push(card('What could not be verified', ...unsure.map((t) => el('div', t))));
  const hay = ` ${query.toLowerCase()} `;
  const news = data.news.items.filter((n) => (n.keywords || []).some((k) => hay.includes(k.toLowerCase()))).slice(0, 3);
  if (news.length) nodes.push(card('Related news (not necessarily about this sender)', ...news.map((n) => link(n.url, n.title))));
  const verify = el('button', 'UPI verification (SEBI Check)', 'main');
  verify.onclick = () => openSebi(r.upi?.id || '');
  nodes.push(verify);
  nodes.push(el('p', `Checked ${new Date().toLocaleString('en-IN')} · rules dated ${data.rules.updated}`, 'note'));
  const entry = remember(kind, r);
  const wrong = el('button', 'This alert looks wrong', 'alt');
  wrong.onclick = () => {
    dispute(entry);
    wrong.disabled = true;
    wrong.textContent = 'Noted on this phone. Check the receiver before you carry on.';
  };
  const help = el('button', 'Already paid? Report it', 'alt');
  help.onclick = () => go('report');
  if (r.signals.length) nodes.push(wrong);
  nodes.push(help);
  show([...extra, ...nodes]);
}

const past = () => { try { return JSON.parse(store.get('history') || '[]'); } catch { return []; } };
function remember(kind, r) {
  const e = { time: Date.now(), kind, level: r.level, upi: r.upi?.id || '', amount: r.upi?.amount ?? null, reasons: r.signals.map((s) => s.label) };
  store.set('history', JSON.stringify([e, ...past()].slice(0, 50)));
  return e.time;
}
const dispute = (time) => store.set('history', JSON.stringify(past().map((e) => e.time === time ? { ...e, disputed: true } : e)));
const when = (t) => new Date(t).toLocaleString('en-IN');

function historyView() {
  const all = past();
  $('histList').replaceChildren(...(all.length ? all.map((e) => card(`${e.kind}: ${HEAD[e.level][0]}`,
    el('div', when(e.time)), e.upi ? el('div', e.upi) : null, el('div', e.reasons.join(' · ') || 'No warning signs'),
    e.disputed ? el('div', 'You marked this alert as wrong.') : null)) : [el('p', 'Nothing checked yet.', 'note')]));
  $('clearHist').hidden = !all.length;
}
$('clearHist').onclick = () => { store.set('history', '[]'); store.set('seen', '[]'); historyView(); };

function reportView() {
  const e = past()[0];
  $('complaint').value = [
    'Investment fraud complaint', 'My name: ____', 'Date and time of payment: ____', 'Amount lost: ____',
    'UPI transaction ID: ____', `Paid to (UPI ID): ${e?.upi || '____'}`, 'My bank: ____', 'How they contacted me: ____',
    'What happened: ____', e?.reasons.length ? `Warning signs seen (${when(e.time)}): ${e.reasons.join('; ')}` : ''
  ].join('\n').trim();
  $('copied').textContent = '';
}
const copy = async (text) => { if (native) native.copy(text); else await navigator.clipboard.writeText(text); };
$('copyComplaint').onclick = async () => {
  try { await copy($('complaint').value); $('copied').textContent = 'Copied. Paste it into your complaint.'; }
  catch { $('copied').textContent = 'Could not copy. Select the text and copy it.'; }
};

function summaryView() {
  const recent = past().slice(0, 3);
  const list = el('div', '', 'list');
  list.append(...recent.map((e) => {
    const item = el('div', '', 'item');
    item.append(el('span', `${e.kind}: ${HEAD[e.level][0]}`), el('span', new Date(e.time).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })));
    return item;
  }));
  $('summary').replaceChildren(...(recent.length ? [el('h3', 'Recent checks'), list] : []));
}

// Uses your own key on this phone (APK), or else your Worker.
async function viaWorker(path, body) {
  const r = await fetch(API_BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, consent: true }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.status);
  return j;
}
const getVideoReview = (mime, b64) => hasKey()
  ? analyzeVideo(nativeSend, DEFAULT_MODEL, mime, b64)
  : viaWorker('/transcript', { mime, data: b64 });
let noticed = null;
const getClaims = async (text) => hasKey()
  ? geminiClaims(nativeSend, DEFAULT_MODEL, text)
  : (await viaWorker('/claims', { text })).claims;

const keyStatus = () => { $('keyState').textContent = !native ? '' : hasKey() ? 'Key saved (AES-256 encrypted).' : 'No key saved.'; };
$('keyBox').hidden = !native;
keyStatus();
$('dataUrl').value = store.get('dataUrl');
$('save').onclick = async () => {
  const key = $('key').value.trim();
  if (key && native && !native.saveKey(key)) { $('saved').textContent = 'The key could not be saved.'; return; }
  $('key').value = '';
  keyStatus();
  store.set('dataUrl', $('dataUrl').value.trim());
  try { await reload(); $('saved').textContent = 'Saved.'; }
  catch { $('saved').textContent = 'Saved, but the lists could not be loaded.'; }
};
$('forget').onclick = () => { native.deleteKey(); keyStatus(); };

// Notification warnings exist only in the Android app.
function watchView() {
  if (!native?.watchState) return;
  const state = native.watchState();
  $('watchBox').hidden = state === 'unsupported';
  $('watchState').textContent = state === 'on' ? 'Warnings are on.'
    : state === 'needs-access' ? 'One more step: allow notification access for PayPause.' : 'Warnings are off.';
  $('watchToggle').textContent = state === 'off' ? 'Turn on warnings' : 'Turn off warnings';
  $('watchAccess').hidden = state !== 'needs-access';
  $('watchInfo').hidden = state !== 'needs-access';
}
$('watchToggle').onclick = () => {
  const turnOn = native.watchState() === 'off';
  native.setWatch(turnOn);
  watchView();
};
$('watchAccess').onclick = () => native.openNotificationAccess();
$('watchInfo').onclick = () => native.openAppInfo();
document.addEventListener('visibilitychange', () => { if (!document.hidden) watchView(); });

const TITLES = { home: 'PayPause', fraud: 'Scan message or payment', media: 'Check a video', helper: 'Explain a tip', history: 'History', report: 'Report a fraud', settings: 'Settings' };
let view = 'home';
// The address hash holds the screen, so the phone's Back button works.
function route() {
  const next = TITLES[location.hash.slice(1)] ? location.hash.slice(1) : 'home';
  if (next !== view) show([]);
  view = next;
  for (const s of document.querySelectorAll('main section')) s.hidden = s.id !== view;
  for (const b of document.querySelectorAll('nav button')) b.classList.toggle('on', b.dataset.go === view);
  $('title').textContent = TITLES[view];
  $('back').hidden = view === 'home';
  $('logo').hidden = view !== 'home';
  if (view === 'history') historyView();
  if (view === 'report') reportView();
  if (view === 'home') summaryView();
  if (view === 'settings') watchView();
  scrollTo(0, 0);
}
function go(to) {
  if (location.hash.slice(1) !== to) location.hash = to;
  route();
}
addEventListener('hashchange', route);
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-go]');
  if (b) go(b.dataset.go);
});
$('back').onclick = () => go('home');
route();

const need = (value) => { if (!value.trim()) show([el('p', 'Enter some text or a UPI ID first.', 'note')]); return value.trim(); };

// Opens SEBI's UPI check page; on Android it shows inside the app with the steps above it.
function openSebi(id) {
  if (native) {
    if (id) native.copy(id);
    native.openSebi(id);
  } else window.open('https://www.sebi.gov.in/upi-verification.html', '_blank', 'noopener');
}
$('verifyBtn').onclick = () => openSebi(parseUpi($('upi').value)?.id || parseUpi($('msg').value)?.id || '');

$('scan').onclick = async () => {
  await ready;
  const text = $('msg').value, upiInput = $('upi').value;
  if (!need(text + upiInput)) return;
  const r = analyze({ text, upiInput, data });
  const extra = upiInput.trim() && !r.upi ? [el('p', 'That UPI link or ID could not be read. Check that you pasted all of it.', 'note')] : [];
  const id = r.upi?.id;
  if (id) {
    let seen = [];
    try { seen = JSON.parse(store.get('seen') || '[]'); } catch { /* ignore */ }
    if (!seen.includes(id)) {
      r.signals.push({ id: 'new_receiver', points: 1, label: 'New receiver', why: 'You have not checked this UPI ID in this app before.' });
      Object.assign(r, score(r.signals, data.rules));
      store.set('seen', JSON.stringify([...seen, id].slice(-200)));
    }
  }
  render('Payment', r, extra, text);
};

const noticedCard = () => card('What the AI noticed (can be wrong, not proof)',
  ...(noticed.length ? noticed.map((t) => el('div', t)) : [el('div', 'Nothing was noted. This does not mean the video is genuine.')]));

const fileChanged = () => {
  $('fileName').textContent = $('file').files[0]?.name || 'Choose a video';
  for (const id of ['c2paOut', 'tStatus']) $(id).textContent = '';
  $('script').value = '';
  $('speaker').value = '';
  noticed = null;
  $('okVideo').checked = false;
  show([]);
};
$('file').onchange = fileChanged;
const video = (out) => {
  const f = $('file').files[0];
  if (f?.type.startsWith('video/')) return f;
  out.textContent = 'Choose a video first.';
  return null;
};

$('c2pa').onclick = async () => {
  const out = $('c2paOut'), f = video(out);
  if (!f) return;
  out.textContent = 'Checking…';
  try {
    const { checkC2pa } = await import('./c2pa.js');
    out.textContent = await checkC2pa(f);
  } catch {
    out.textContent = 'This file could not be read, so it could not be verified.';
  }
};

$('transcribe').onclick = async () => {
  const out = $('tStatus');
  if (!aiReady()) { out.textContent = 'Add your Gemini key in Settings, or type the words yourself.'; return; }
  const f = video(out);
  if (!f) return;
  if (!$('okVideo').checked) { out.textContent = 'Tick the consent box first.'; return; }
  if (f.size > 14e6) { out.textContent = 'This video is larger than 14 MB.'; return; }
  $('transcribe').disabled = true;
  out.textContent = 'Analysing the video. This can take a minute…';
  noticed = null;
  try {
    const url = await new Promise((ok, no) => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.onerror = no; fr.readAsDataURL(f); });
    const review = await getVideoReview(f.type, url.slice(url.indexOf(',') + 1));
    if ($('file').files[0] !== f) return; // another video was chosen meanwhile
    $('script').value = review.transcript;
    noticed = review.observations;
    show([noticedCard()]);
    out.textContent = 'Done. Read the words once, then check the video.';
  } catch (e) {
    out.textContent = /429|50\d/.test(e.message)
      ? `Google's AI is busy (${e.message}). Wait a minute and tap Analyse again, or type the words yourself.`
      : `No analysis (${e.message}). Type the words yourself.`;
  } finally { $('transcribe').disabled = false; }
};

$('checkClip').onclick = async () => {
  await ready;
  const text = $('script').value, who = $('speaker').value.trim();
  if (!need(text)) return;
  const r = analyze({ text: `${text}\n${who}`, data });
  const known = data.official.channels.find((c) => who && [c.name, ...c.aliases].some((a) => a.toLowerCase() === who.toLowerCase()));
  const official = card('Official channel',
    el('div', `The app has not confirmed that ${who || 'this person'} really said this. Not verified.`),
    known ? link(known.url, `Check the official ${known.name} site`) : el('div', 'Look on their official website or verified account.'));
  const promised = claimed(text);
  render('Video', r, [noticed && noticedCard(), promised, official].filter(Boolean), `${text} ${who}`);
};

$('explain').onclick = async () => {
  await ready;
  const text = $('tip').value;
  if (!need(text)) return;
  const r = analyze({ text, data });
  const extra = [];
  if ($('okAi').checked && aiReady()) {
    $('explain').disabled = true;
    try {
      const claims = await getClaims(redact(text).slice(0, 6000));
      for (const c of claims) {
        const rule = data.rules.text.find((x) => x.id === c.category);
        if (rule && !r.signals.some((s) => s.id === c.category))
          r.signals.push({ id: rule.id, points: rule.points, label: `${rule.label} (found by AI)`, why: rule.why, source: rule.source, quote: c.quote });
        const signal = r.signals.find((s) => s.id === c.category);
        if (signal && c.reason) signal.ai = c.reason;
      }
      Object.assign(r, score(r.signals, data.rules));
      extra.push(el('p', 'AI was used and can make mistakes. The explanations come from our rules file.', 'note'));
    } catch (e) {
      extra.push(el('p', `AI is not available (${e.message}). Checked with rules only.`, 'note'));
    } finally { $('explain').disabled = false; }
  } else {
    extra.push(el('p', 'AI was not used. Checked with rules only.', 'note'));
  }
  const said = claimed(text);
  render('Claim', r, said ? [said, ...extra] : extra, text);
};

// Content shared from other apps. The Android app calls window.receiveShare().
function receive(text, file) {
  if (text) { go('fraud'); $('msg').value = text; }
  if (file?.type.startsWith('video/')) {
    go('media');
    const dt = new DataTransfer();
    dt.items.add(file);
    $('file').files = dt.files;
    fileChanged();
  }
}
window.receiveShare = async (text, hasFile) => {
  let file = null;
  if (hasFile) {
    const blob = await (await fetch('shared-file')).blob();
    file = new File([blob], 'shared', { type: blob.type });
  }
  receive(text, file);
};

const inApk = Boolean(window.Android);
async function takeShare() {
  if (!new URLSearchParams(location.search).has('shared')) return;
  const cache = await caches.open('share');
  const t = await cache.match('shared-text');
  const f = await cache.match('shared-file');
  const blob = f && await f.blob();
  receive(t ? await t.text() : '', blob && new File([blob], 'shared', { type: blob.type }));
  await caches.delete('share');
  history.replaceState(null, '', location.pathname);
}
if (inApk) window.Android?.ready();
else {
  takeShare();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
}
