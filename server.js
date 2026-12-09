// Saint Michael Live Translate: phone calls translated in real time.
// Telnyx Call Control (phone legs, speech-to-text, text-to-speech) + MiniMax (translation).
// No dependencies: node server.js
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { LANGS, MENU_ORDER, t } = require('./langs');

const ENV = process.env;
const PORT = +ENV.PORT || 3000;
const TELNYX_KEY = ENV.TELNYX_API_KEY || '';
const TELNYX_BASE = (ENV.TELNYX_BASE_URL || 'https://api.telnyx.com/v2').replace(/\/$/, '');
const CONNECTION_ID = ENV.TELNYX_CONNECTION_ID || '';        // Call Control application id
const FROM_NUMBER = ENV.TELNYX_FROM_NUMBER || '';            // caller ID for outgoing legs (+44...)
const TELNYX_PUBLIC_KEY = ENV.TELNYX_PUBLIC_KEY || '';       // optional: verify webhook signatures
const MM_KEY = ENV.MINIMAX_API_KEY || '';
const MM_BASE = (ENV.MINIMAX_BASE_URL || 'https://api.minimax.io/v1').replace(/\/$/, '');
const MM_MODEL = ENV.MINIMAX_MODEL || 'MiniMax-M3.1-Flash';
const ADMIN_PASSWORD = ENV.ADMIN_PASSWORD || '';
// Phone numbers allowed to use the dial-in line (E.164, comma separated). "*" allows anyone.
const ALLOWED = (ENV.ALLOWED_CALLERS || '').split(',').map(s => s.trim()).filter(Boolean);
const MAX_MINUTES = +ENV.MAX_CALL_MINUTES || 30;
const STT_ENGINE = ENV.STT_ENGINE || 'Deepgram';
const EN_VARIANT = ENV.STT_EN_VARIANT || 'en';   // e.g. en-IN for an Indian-English caller
const PUBLIC_URL = (ENV.PUBLIC_URL || '').replace(/\/$/, '');  // e.g. https://translate.shipvolta.com
const DATA_DIR = ENV.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const LOG_FILE = path.join(DATA_DIR, 'calls.jsonl');

const now = () => Date.now();
const id = () => crypto.randomBytes(6).toString('hex');
const log = (...a) => console.log(new Date().toISOString(), ...a);

// ---------------- sessions ----------------
// session: { id, status, a: leg, b: leg, transcript: [], startedAt, answeredAt, endedAt, source }
// leg: { ccid, number, lang, speaking, answered, queue: [] }
const sessions = new Map();
const byCcid = new Map();   // call_control_id -> { sid, leg: 'a'|'b' }
const listeners = new Set(); // SSE clients

function newSession(source) {
  const s = { id: id(), status: 'starting', source, startedAt: now(), a: { lang: null }, b: { lang: null }, transcript: [], cost: { sttSec: 0, ttsChars: 0 } };
  sessions.set(s.id, s);
  return s;
}
function legOf(s, which) { return which === 'a' ? s.a : s.b; }
function other(which) { return which === 'a' ? 'b' : 'a'; }
function attach(s, which, ccid) { legOf(s, which).ccid = ccid; byCcid.set(ccid, { sid: s.id, leg: which }); }
function pub(s) {
  return { id: s.id, status: s.status, source: s.source, startedAt: s.startedAt, answeredAt: s.answeredAt, endedAt: s.endedAt,
    a: { number: s.a.number, lang: s.a.lang, answered: !!s.a.answered }, b: { number: s.b.number, lang: s.b.lang, answered: !!s.b.answered },
    transcript: s.transcript.slice(-200) };
}
function broadcast(s) {
  const msg = `data: ${JSON.stringify(pub(s))}\n\n`;
  for (const res of listeners) res.write(msg);
}
function setStatus(s, st) { s.status = st; log('session', s.id, st); broadcast(s); }
function finish(s, why) {
  if (s.status === 'ended') return;
  s.endedAt = now(); setStatus(s, 'ended');
  for (const w of ['a', 'b']) { const L = legOf(s, w); if (L.ccid && !L.hungUp) telnyx(L.ccid, 'hangup', {}).catch(() => {}); }
  try {
    fs.appendFileSync(LOG_FILE, JSON.stringify({ ...pub(s), why, seconds: s.answeredAt ? Math.round((s.endedAt - s.answeredAt) / 1000) : 0 }) + '\n');
  } catch (e) { log('log write failed', e.message); }
  setTimeout(() => { sessions.delete(s.id); for (const w of ['a', 'b']) byCcid.delete(legOf(s, w).ccid); }, 10 * 60 * 1000);
}

// ---------------- Telnyx ----------------
const enc = o => Buffer.from(JSON.stringify(o)).toString('base64');
const dec = b => { try { return JSON.parse(Buffer.from(b, 'base64').toString()); } catch (_) { return {}; } };

async function telnyxReq(method, url, body) {
  if (!TELNYX_KEY) throw new Error('TELNYX_API_KEY is not set');
  const r = await fetch(TELNYX_BASE + url, {
    method, headers: { Authorization: 'Bearer ' + TELNYX_KEY, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const txt = await r.text();
  let j = {}; try { j = JSON.parse(txt); } catch (_) {}
  if (!r.ok) throw new Error(`Telnyx ${url} ${r.status}: ${txt.slice(0, 300)}`);
  return j;
}
const telnyx = (ccid, action, body) => telnyxReq('POST', `/calls/${encodeURIComponent(ccid)}/actions/${action}`, body);

function speak(s, which, text, state = {}) {
  const L = legOf(s, which), lang = LANGS[L.lang] || LANGS.en;
  if (state.kind !== 'sys') {   // system prompts to our own caller never mute them
    L.speaking = (L.speaking || 0) + 1;
    L.speakUntil = now() + Math.min(20000, 1500 + text.length * 70);   // safety: never mute longer than the text takes
  }
  s.cost.ttsChars += text.length;
  return telnyx(L.ccid, 'speak', {
    payload: text, voice: lang.voice, language: lang.tts,
    client_state: enc({ sid: s.id, leg: which, ...state }),
  }).catch(e => { L.speaking = Math.max(0, L.speaking - 1); log('speak failed', e.message); });
}

function gather(s, which, prompt, opts, state) {
  const L = legOf(s, which), lang = LANGS[L.lang] || LANGS.en;
  return telnyx(L.ccid, 'gather_using_speak', {
    payload: prompt, voice: lang.voice, language: lang.tts,
    minimum_digits: opts.min || 1, maximum_digits: opts.max || 1,
    terminating_digit: opts.term || '#', timeout_millis: opts.timeout || 15000,
    inter_digit_timeout_millis: 6000, maximum_tries: 2,
    valid_digits: opts.valid || '0123456789#',
    invalid_payload: prompt,
    client_state: enc({ sid: s.id, leg: which, ...state }),
  }).catch(e => { log('gather failed', e.message); finish(s, 'gather_failed'); });
}

function sttConfig(langKey, which, s) {
  const lang = LANGS[langKey];
  // Deepgram Nova-3: best for phone audio; languages it lacks (it, hi) fall back to Whisper on Telnyx.
  if (STT_ENGINE === 'Deepgram' && lang.dg) {
    const language = langKey === 'en' && which === 'a' && s.source === 'web' ? EN_VARIANT : lang.dg;
    return { transcription_engine: 'Deepgram', transcription_engine_config: { transcription_engine: 'Deepgram', transcription_model: 'deepgram/nova-3', language, interim_results: false, utterance_end_ms: 1000, smart_format: true, keyterms: ['documents2theworld', 'DHL', 'agent', 'commission'] } };
  }
  if (STT_ENGINE === 'Google') return { transcription_engine: 'Google', transcription_engine_config: { transcription_engine: 'Google', language: lang.stt, interim_results: false } };
  return { transcription_engine: 'Telnyx', transcription_engine_config: { transcription_engine: 'Telnyx', language: lang.code, transcription_model: 'openai/whisper-large-v3-turbo' } };
}

function startTranscription(s, which) {
  const L = legOf(s, which);
  const body = { ...sttConfig(L.lang, which, s), transcription_tracks: 'inbound', client_state: enc({ sid: s.id, leg: which }) };
  return telnyx(L.ccid, 'transcription_start', body)
    .then(r => log('transcription_start ok', which, JSON.stringify(body.transcription_engine_config)))
    .catch(async e => {
      log('transcription_start failed', which, e.message.slice(0, 300));
      // fall back to Whisper if the engine/config was rejected
      const fb = { transcription_engine: 'Telnyx', transcription_engine_config: { transcription_engine: 'Telnyx', language: LANGS[L.lang].code, transcription_model: 'openai/whisper-large-v3-turbo' }, transcription_tracks: 'inbound', client_state: body.client_state };
      try { await telnyx(L.ccid, 'transcription_start', fb); log('transcription_start fallback ok', which); } catch (e2) { log('fallback failed', e2.message.slice(0, 200)); }
    });
}

// Speech arrives in pieces; join pieces until the speaker pauses, then translate the whole sentence.
const PAUSE_MS = +ENV.PAUSE_MS || 900;
function addPiece(s, which, text) {
  const L = legOf(s, which);
  text = String(text || '').trim(); if (!text) return;
  L.buf = (L.buf ? L.buf + ' ' : '') + text;
  clearTimeout(L.bufTimer);
  L.bufTimer = setTimeout(() => { const t = L.buf; L.buf = ''; onSpeech(s, which, t); }, PAUSE_MS);
}

async function dialOut(s, which, to, state = {}) {
  const body = {
    connection_id: CONNECTION_ID, to, from: FROM_NUMBER, timeout_secs: 45, time_limit_secs: MAX_MINUTES * 60,
    client_state: enc({ sid: s.id, leg: which, ...state }),
  };
  if (PUBLIC_URL) body.webhook_url = PUBLIC_URL + '/telnyx/webhook';
  const j = await telnyxReq('POST', '/calls', body);
  attach(s, which, j.data.call_control_id);
  return j.data.call_control_id;
}

// Webhook signature check (ed25519, Telnyx v2). Skipped when TELNYX_PUBLIC_KEY is not set.
function verifyTelnyx(req, raw) {
  if (!TELNYX_PUBLIC_KEY) return true;
  try {
    const sig = Buffer.from(req.headers['telnyx-signature-ed25519'] || '', 'base64');
    const ts = req.headers['telnyx-timestamp'] || '';
    if (Math.abs(now() / 1000 - +ts) > 300) return false;
    const der = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(TELNYX_PUBLIC_KEY, 'base64')]);
    const key = crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
    return crypto.verify(null, Buffer.from(`${ts}|${raw}`), key, sig);
  } catch (e) { return false; }
}

// ---------------- translation (MiniMax) ----------------
const cache = new Map();
async function translate(text, from, to) {
  if (from === to) return text;
  const key = `${from}|${to}|${text}`;
  if (cache.has(key)) return cache.get(key);
  if (!MM_KEY) throw new Error('MINIMAX_API_KEY is not set');
  const r = await fetch(MM_BASE + '/chat/completions', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + MM_KEY },
    body: JSON.stringify({
      model: MM_MODEL, temperature: 0.2, max_tokens: 400,
      messages: [
        { role: 'system', content: `You are a live phone interpreter. Translate what the speaker said from ${LANGS[from].name} into natural spoken ${LANGS[to].name}. Keep the same person and tone ("I" stays "I"). Output only the translation, no notes, no quotes. If the input is only filler (um, uh) output nothing.` },
        { role: 'user', content: text },
      ],
    }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.choices) throw new Error('MiniMax error ' + r.status + ' ' + JSON.stringify(j).slice(0, 200));
  const out = String(j.choices[0].message.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').replace(/^["“]|["”]$/g, '').trim();
  if (cache.size > 500) cache.clear();
  cache.set(key, out);
  return out;
}

async function onSpeech(s, which, text) {
  text = String(text || '').trim();
  if (!text || s.status !== 'live') return;
  const L = legOf(s, which), O = legOf(s, other(which));
  const entry = { at: now(), from: which, lang: L.lang, text, translated: null, toLang: O.lang };
  s.transcript.push(entry); broadcast(s);
  let out;
  try { out = await translate(text, L.lang, O.lang); }
  catch (e) { log('translate failed', e.message); out = null; }
  entry.translated = out || '';
  broadcast(s);
  if (out) speak(s, other(which), out, { kind: 'tr' });
}

// ---------------- call flow ----------------
// Dial-in: caller rings the Telnyx number -> picks their language -> types the number -> picks the other
// person's language -> we ring them, introduce the service, then translate both ways until someone hangs up.
// Click-to-call (web): we ring party A first, then B; same translation once both are on.

function menuText(langKey) {
  const parts = MENU_ORDER.map((k, i) => LANGS[k].menu(i + 1));
  return (langKey ? '' : 'Saint Michael live translation. ') + parts.join(' ');
}

async function handleEvent(ev) {
  const type = ev.data.event_type, p = ev.data.payload || {};
  if (ENV.DEBUG_EVENTS !== '0') log('evt', type, (p.call_control_id || '').slice(-8), type === 'call.transcription' ? JSON.stringify(p.transcription_data || {}).slice(0, 160) : (p.hangup_cause || p.status || ''));
  const ccid = p.call_control_id;
  const cs = p.client_state ? dec(p.client_state) : {};
  let ref = byCcid.get(ccid);
  let s = ref ? sessions.get(ref.sid) : (cs.sid ? sessions.get(cs.sid) : null);
  const which = ref ? ref.leg : cs.leg;

  // New incoming call on the dial-in number
  if (type === 'call.initiated' && p.direction === 'incoming') {
    const caller = p.from;
    if (!(ALLOWED.includes('*') || ALLOWED.includes(caller))) {
      log('rejecting caller', caller);
      return telnyx(ccid, 'reject', { cause: 'CALL_REJECTED' }).catch(() => {});
    }
    s = newSession('dial-in'); s.a.number = caller; attach(s, 'a', ccid);
    setStatus(s, 'answering');
    return telnyx(ccid, 'answer', { client_state: enc({ sid: s.id, leg: 'a', step: 'answered' }) });
  }
  if (!s) return;
  const L = legOf(s, which);

  switch (type) {
    case 'call.answered': {
      L.answered = true;
      if (s.source === 'dial-in' && which === 'a') {
        setStatus(s, 'menu');
        return gather(s, 'a', menuText(null), { max: 1, valid: MENU_ORDER.map((_, i) => i + 1).join('') }, { step: 'lang_a' });
      }
      if (which === 'a' && s.source === 'web') {     // web: A picked up, now ring B
        await speak(s, 'a', t(s.a.lang, 'connecting'), { kind: 'sys' });
        setStatus(s, 'ringing');
        try { await dialOut(s, 'b', s.b.number); } catch (e) { log(e.message); speak(s, 'a', t(s.a.lang, 'failed')); setTimeout(() => finish(s, 'dial_failed'), 6000); }
        return;
      }
      if (which === 'b') {
        s.answeredAt = now();
        setStatus(s, 'intro');
        // Say the caller's opening line straight away, already translated, so the other side hears
        // a real reason for the call instead of silence.
        const tr = s.openingTr ? await s.openingTr : null;
        if (tr) {
          s.transcript.push({ at: now(), from: 'a', lang: s.a.lang, text: s.opening, translated: tr, toLang: s.b.lang }); broadcast(s);
          return speak(s, 'b', tr, { kind: 'intro' });
        }
        return speak(s, 'b', t(s.b.lang, 'intro'), { kind: 'intro' });
      }
      return;
    }
    case 'call.gather.ended': {
      const digits = String(p.digits || '').replace(/#/g, '');
      if (p.status !== 'valid' && !digits) { speak(s, 'a', t(s.a.lang || 'en', 'bye')); return setTimeout(() => finish(s, 'no_input'), 5000); }
      if (cs.step === 'lang_a') {
        s.a.lang = MENU_ORDER[+digits - 1] || 'en';
        broadcast(s);
        return gather(s, 'a', t(s.a.lang, 'askNumber'), { min: 6, max: 16, timeout: 20000 }, { step: 'number' });
      }
      if (cs.step === 'number') {
        s.b.number = '+' + digits.replace(/^00/, '').replace(/^\+/, '');
        broadcast(s);
        return gather(s, 'a', t(s.a.lang, 'askTheirLang') + ' ' + menuText(s.a.lang), { max: 1, valid: MENU_ORDER.map((_, i) => i + 1).join('') }, { step: 'lang_b' });
      }
      if (cs.step === 'lang_b') {
        s.b.lang = MENU_ORDER[+digits - 1] || 'en';
        setStatus(s, 'ringing');
        await speak(s, 'a', t(s.a.lang, 'connecting'), { kind: 'sys' });
        try { await dialOut(s, 'b', s.b.number); }
        catch (e) { log(e.message); speak(s, 'a', t(s.a.lang, 'failed')); setTimeout(() => finish(s, 'dial_failed'), 6000); }
      }
      return;
    }
    case 'call.speak.started': return;
    case 'call.speak.ended': {
      if (cs.kind !== 'sys') L.speaking = Math.max(0, (L.speaking || 0) - 1);
      if (cs.kind === 'intro' && which === 'b' && s.status === 'intro') {
        setStatus(s, 'live');
        startTranscription(s, 'a'); startTranscription(s, 'b');
        speak(s, 'a', s.opening ? t(s.a.lang, 'liveOpened') : t(s.a.lang, 'live'), { kind: 'sys' });
        s.limitTimer = setTimeout(() => { speak(s, 'a', t(s.a.lang, 'timeUp')); speak(s, 'b', t(s.b.lang, 'timeUp')); setTimeout(() => finish(s, 'time_limit'), 5000); }, MAX_MINUTES * 60000);
      }
      return;
    }
    case 'call.transcription': {
      const d = p.transcription_data || {};
      if (d.is_final === false) return;
      if (L.speaking > 0 && now() < (L.speakUntil || 0)) { log('ignored while speaking', which); return; }   // our own translation echoing back
      L.speaking = 0;
      s.cost.sttSec += 1;
      return addPiece(s, which, d.transcript);
    }
    case 'call.hangup': {
      L.hungUp = true;
      clearTimeout(s.limitTimer);
      if (s.status !== 'ended') {
        const O = legOf(s, other(which));
        if (O.ccid && O.answered && !O.hungUp && s.status === 'live') speak(s, other(which), t(O.lang, 'otherLeft'));
        setTimeout(() => finish(s, which + '_hangup'), s.status === 'live' ? 3500 : 0);
      }
      return;
    }
    default: return;
  }
}

// ---------------- HTTP ----------------
const sessionsTok = new Set();
function authed(req) {
  const m = (req.headers.cookie || '').match(/smt=([a-f0-9]+)/);
  return m && sessionsTok.has(m[1]);
}
function send(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); }
function readBody(req) {
  return new Promise((ok, bad) => { let s = ''; req.on('data', d => { s += d; if (s.length > 2e5) req.destroy(); }); req.on('end', () => ok(s)); req.on('error', bad); });
}
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  try {
    if (p === '/telnyx/webhook' && req.method === 'POST') {
      const raw = await readBody(req);
      if (!verifyTelnyx(req, raw)) { log('bad webhook signature'); return send(res, 401, { error: 'bad signature' }); }
      send(res, 200, { ok: true });
      let ev; try { ev = JSON.parse(raw); } catch (_) { return; }
      if (ev && ev.data) handleEvent(ev).catch(e => log('event error', ev.data.event_type, e.message));
      return;
    }
    if (p === '/healthz') return send(res, 200, { ok: true, telnyx: !!TELNYX_KEY, connection: !!CONNECTION_ID, from: !!FROM_NUMBER, minimax: !!MM_KEY, model: MM_MODEL, live: [...sessions.values()].filter(s => s.status !== 'ended').length });
    if (p === '/api/login' && req.method === 'POST') {
      const b = JSON.parse(await readBody(req) || '{}');
      if (!ADMIN_PASSWORD) return send(res, 503, { error: 'Set ADMIN_PASSWORD on the server first.' });
      const a = Buffer.from(String(b.password || '')), e = Buffer.from(ADMIN_PASSWORD);
      if (a.length !== e.length || !crypto.timingSafeEqual(a, e)) return send(res, 401, { error: 'Wrong password' });
      const tok = crypto.randomBytes(20).toString('hex'); sessionsTok.add(tok);
      res.setHeader('Set-Cookie', `smt=${tok}; HttpOnly; Path=/; SameSite=Lax; Max-Age=604800${PUBLIC_URL.startsWith('https') ? '; Secure' : ''}`);
      return send(res, 200, { ok: true });
    }
    if (p.startsWith('/api/')) {
      if (!authed(req)) return send(res, 401, { error: 'Please sign in' });
      if (p === '/api/config') return send(res, 200, { langs: MENU_ORDER.map(k => ({ key: k, name: LANGS[k].name, self: LANGS[k].self })), ready: { telnyx: !!TELNYX_KEY && !!CONNECTION_ID && !!FROM_NUMBER, minimax: !!MM_KEY }, from: FROM_NUMBER, maxMinutes: MAX_MINUTES });
      if (p === '/api/sessions') return send(res, 200, { sessions: [...sessions.values()].map(pub).sort((a, b) => b.startedAt - a.startedAt) });
      if (p === '/api/history') {
        let rows = []; try { rows = fs.readFileSync(LOG_FILE, 'utf8').trim().split('\n').filter(Boolean).slice(-50).map(l => JSON.parse(l)).reverse(); } catch (_) {}
        return send(res, 200, { calls: rows.map(r => ({ ...r, transcript: undefined, lines: (r.transcript || []).length })) });
      }
      if (p === '/api/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
        res.write(': hi\n\n'); listeners.add(res);
        const ping = setInterval(() => res.write(': ping\n\n'), 25000);
        req.on('close', () => { clearInterval(ping); listeners.delete(res); });
        return;
      }
      if (p === '/api/call' && req.method === 'POST') {
        const b = JSON.parse(await readBody(req) || '{}');
        const norm = n => { n = String(n || '').trim(); if (/^sip:/i.test(n)) return n; n = n.replace(/[^\d+]/g, '').replace(/^00/, '+'); return n.startsWith('+') ? n : '+' + n; };
        const A = norm(b.you), B = norm(b.them);
        if (!LANGS[b.youLang] || !LANGS[b.themLang]) return send(res, 400, { error: 'Pick both languages' });
        if (!/^(\+\d{7,15}|sip:.+@.+)$/.test(A) || !/^\+\d{7,15}$/.test(B)) return send(res, 400, { error: 'Enter numbers with country code, e.g. +44 20 7946 0000 (your side can also be a sip: address)' });
        if (!TELNYX_KEY || !CONNECTION_ID || !FROM_NUMBER) return send(res, 503, { error: 'Telnyx is not configured yet (TELNYX_API_KEY, TELNYX_CONNECTION_ID, TELNYX_FROM_NUMBER).' });
        const s = newSession('web');
        Object.assign(s.a, { number: A, lang: b.youLang }); Object.assign(s.b, { number: B, lang: b.themLang });
        const opening = String(b.opening || '').trim().slice(0, 400);
        if (opening) { s.opening = opening; s.openingTr = translate(opening, b.youLang, b.themLang).catch(e => { log('opening translate failed', e.message); return null; }); }
        setStatus(s, 'calling you');
        try { await dialOut(s, 'a', A); } catch (e) { finish(s, 'dial_failed'); return send(res, 502, { error: e.message }); }
        return send(res, 200, { session: pub(s) });
      }
      let m;
      if ((m = p.match(/^\/api\/sessions\/(\w+)\/hangup$/)) && req.method === 'POST') {
        const s = sessions.get(m[1]); if (!s) return send(res, 404, { error: 'No such call' });
        finish(s, 'hung_up_from_web'); return send(res, 200, { ok: true });
      }
      if ((m = p.match(/^\/api\/sessions\/(\w+)\/say$/)) && req.method === 'POST') {   // type a line to be translated and spoken
        const s = sessions.get(m[1]); if (!s || s.status !== 'live') return send(res, 409, { error: 'Call is not live' });
        const b = JSON.parse(await readBody(req) || '{}');
        onSpeech(s, 'a', String(b.text || '').slice(0, 500));
        return send(res, 200, { ok: true });
      }
      return send(res, 404, { error: 'Not found' });
    }
    let f = path.normalize(path.join(__dirname, 'public', p === '/' ? 'index.html' : p));
    if (!f.startsWith(path.join(__dirname, 'public')) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(__dirname, 'public', 'index.html');
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  } catch (e) { log('http error', e.message); if (!res.headersSent) send(res, 500, { error: 'Server error' }); }
});

if (require.main === module) server.listen(PORT, () => log(`Live Translate on :${PORT} telnyx=${!!TELNYX_KEY} minimax=${!!MM_KEY} allowed=${ALLOWED.length ? ALLOWED.join(',') : 'nobody (set ALLOWED_CALLERS)'}`));
module.exports = { server, translate, handleEvent, sessions };
