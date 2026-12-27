// Pure scoring logic. No network and no DOM, so it can be tested with node.
export function parseUpi(raw) {
  const s = (raw || '').trim();
  if (!s) return null;
  const link = s.match(/upi:\/\/(pay|mandate)\?[^\s"'<>]+/i);
  if (link) {
    const u = new URL(link[0].replace(/^upi:\/\//i, 'https://x/'));
    const q = {};
    for (const [k, v] of u.searchParams) q[k.toLowerCase()] = v;
    return {
      id: (q.pa || '').toLowerCase(), payee: q.pn || '',
      amount: q.am ? Number(q.am) : null,
      mandate: /mandate/i.test(link[0].split('?')[0]) || 'recur' in q || 'amrule' in q
    };
  }
  // A bare UPI ID. Email addresses have a dot after @, UPI handles do not.
  const id = s.match(/(?<![\w.-])[a-z0-9._-]{2,}@[a-z][a-z0-9]{1,}(?![a-z0-9]|\.[a-z])/i);
  return id ? { id: id[0].toLowerCase(), payee: '', amount: null, mandate: false } : null;
}

// SEBI validated handle: name.category@validbank, e.g. abc.brk@validhdfc
export const isValidHandle = (id) => /^[a-z0-9._-]+\.[a-z]+@valid[a-z]+$/i.test(id || '');

const NEGATION = /(\bno|\bnot|\bnever|\bwithout|\bcannot|n't)\s+(\w+\s+){0,2}$/i;

export function textSignals(text, rules) {
  const out = [];
  for (const r of rules.text) {
    for (const p of r.patterns) {
      const re = new RegExp(p, 'giu');
      let m, hit = null;
      while ((m = re.exec(text || ''))) {
        const before = text.slice(Math.max(0, m.index - 30), m.index);
        const after = text.slice(m.index + m[0].length);
        if (!NEGATION.test(before) && !/^\s*(కాదు|లేదు|नहीं)/.test(after)) { hit = m[0]; break; }
      }
      if (hit) { out.push({ id: r.id, points: r.points, label: r.label, why: r.why, source: r.source, quote: hit }); break; }
    }
  }
  return out;
}

const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const hasWords = (text, phrase) => norm(phrase).length >= 3 && ` ${norm(text)} `.includes(` ${norm(phrase)} `);

export function registryCheck(registry, { text = '', upiId = '' }) {
  const regNos = [...new Set((text.toUpperCase().match(/\bIN[AHZ]\d{9}\b/g) || []))];
  if (!registry.entries.length) return { loaded: false, regNos, matches: [] };
  const matches = registry.entries.filter((e) =>
    regNos.includes((e.registration_no || '').toUpperCase()) ||
    (upiId && (e.upi_id || '').toLowerCase() === upiId) ||
    hasWords(text, e.name));
  return { loaded: true, updated: registry.updated, regNos, matches };
}

export function paymentSignals({ upi, text, registry }) {
  const out = [];
  const add = (id, points, label, why) => out.push({ id, points, label, why, quote: '' });
  if (upi?.id && !isValidHandle(upi.id))
    add('no_valid', 3, 'Not a @valid UPI ID', 'SEBI-registered firms collect investment money through @valid IDs. If this payment is an investment, do not pay.');
  if (upi?.amount != null && upi.amount <= 2)
    add('tiny', 2, '₹1–2 test payment', 'A tiny payment can be used to make you enter your PIN and approve AutoPay.');
  if (upi?.mandate)
    add('mandate', 4, 'This is an AutoPay mandate link', 'If you approve it, money can be taken again and again. Check AutoPay in your UPI app.');
  const reg = registryCheck(registry, { text, upiId: upi?.id });
  const unknown = reg.regNos.filter((n) => !reg.matches.some((e) => e.registration_no.toUpperCase() === n));
  if (reg.loaded && unknown.length)
    add('reg_missing', 3, `Registration number not in our list: ${unknown.join(', ')}`, 'Check it again on the SEBI website.');
  return { signals: out, reg };
}

export function orderMatches(orders, text) {
  return orders.items.filter((o) => hasWords(text, o.entity));
}

export function score(signals, rules) {
  const points = signals.reduce((n, s) => n + s.points, 0);
  const level = points >= rules.levels.high ? 'high' : points >= rules.levels.medium ? 'medium' : 'low';
  return { points, level, count: signals.length };
}

export function analyze({ text = '', upiInput = '', data }) {
  const upi = parseUpi(upiInput) || parseUpi(text);
  const both = `${text} ${upi?.payee || ''}`;
  const pay = paymentSignals({ upi, text: both, registry: data.registry });
  const signals = [...textSignals(text, data.rules), ...pay.signals];
  const fake = lookalikeLinks(`${text} ${upiInput}`);
  if (fake.length) signals.push({ id: 'lookalike', points: 4, label: 'Look-alike official link', why: 'The link uses a regulator or exchange name but is not its official website. Do not open it.', quote: fake[0] });
  const orders = orderMatches(data.orders, both);
  if (orders.length) signals.push({ id: 'order', points: 6, label: 'A SEBI order exists under this name', why: 'Open the source and confirm it is the same person or firm.', quote: '' });
  return { upi, signals, reg: pay.reg, orders, ...score(signals, data.rules) };
}

export function redact(text) {
  return (text || '')
    .replace(/upi:\/\/\S+/gi, '[UPI link]')
    .replace(/https?:\/\/\S+/gi, '[link]')
    .replace(/[\w.+-]+@[\w.-]+/g, '[id]')
    .replace(/(?:\+?91[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b/g, '[phone]')
    .replace(/\b\d{9,}\b/g, '[number]');
}

// Links that borrow a regulator's or exchange's name but are not on an official domain.
const OFFICIAL = ['sebi.gov.in', 'nseindia.com', 'bseindia.com', 'rbi.org.in', 'nism.ac.in', 'gov.in', 'nic.in'];
export function lookalikeLinks(text) {
  const hosts = [...(text || '').matchAll(/(?:https?:\/\/|www\.)([a-z0-9.-]+)/gi)].map((m) => m[1].toLowerCase().replace(/\.+$/, ''));
  return [...new Set(hosts)].filter((h) => !OFFICIAL.some((d) => h === d || h.endsWith(`.${d}`)) &&
    h.split(/[.-]/).some((p) => /^(sebi|nse|bse|rbi|nism)$|^(sebi|nseindia|bseindia)/.test(p)));
}

// A normal GitHub repository link is turned into the address of its data folder.
export function dataBase(input) {
  const s = (input || '').trim().replace(/\/+$/, '');
  const m = s.match(/^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/tree\/([^/]+)(?:\/(.*))?)?$/i);
  if (m) return `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3] || 'HEAD'}/${m[4] || 'data'}`;
  return /^https:\/\//i.test(s) ? s : '';
}
