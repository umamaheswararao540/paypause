// Cloudflare Worker (optional): keeps the Gemini key off the phone.
import { analyzeVideo, claims, fetchSender } from '../js/gemini.js';

const MAX_TEXT = 6000;
const MAX_B64 = 19_000_000; // about a 14 MB video

const cors = (env) => ({
  'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN,
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
});
const reply = (env, body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...cors(env) } });

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(env) });
    if (pathname === '/health') return reply(env, { ok: true });
    if (request.headers.get('Origin') !== env.ALLOWED_ORIGIN) return reply(env, { error: 'origin_not_allowed' }, 403);
    if (request.method !== 'POST' || !['/claims', '/transcript'].includes(pathname)) return reply(env, { error: 'not_found' }, 404);
    if (Number(request.headers.get('Content-Length') || 0) > MAX_B64 + 1000) return reply(env, { error: 'too_large' }, 413);

    let body;
    try { body = await request.json(); } catch { return reply(env, { error: 'bad_json' }, 400); }
    if (body?.consent !== true) return reply(env, { error: 'consent_required' }, 400);

    try {
      if (pathname === '/transcript') {
        const { data, mime } = body;
        if (typeof data !== 'string' || !/^video\/[\w.+-]+$/.test(mime || '')) return reply(env, { error: 'bad_file' }, 400);
        if (data.length > MAX_B64) return reply(env, { error: 'too_large' }, 413);
        return reply(env, await analyzeVideo(fetchSender(env.GEMINI_API_KEY), env.GEMINI_MODEL, mime, data));
      }
      const text = typeof body.text === 'string' ? body.text.slice(0, MAX_TEXT) : '';
      if (!text.trim()) return reply(env, { error: 'empty' }, 400);
      return reply(env, { claims: await claims(fetchSender(env.GEMINI_API_KEY), env.GEMINI_MODEL, text) });
    } catch {
      return reply(env, { error: 'upstream_failed' }, 502);
    }
  }
};
