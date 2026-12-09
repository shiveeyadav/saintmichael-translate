const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let CFG = null, current = null;
const STATUS = { starting: 'Starting', 'calling you': 'Ringing you', answering: 'Answering', menu: 'Caller choosing', ringing: 'Ringing them', intro: 'Introducing', live: 'Live', ended: 'Ended' };

async function api(path, body) {
  const r = await fetch('/api/' + path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== 'login') { show('login'); throw new Error(j.error || 'Sign in'); }
  if (!r.ok) throw new Error(j.error || 'Something went wrong');
  return j;
}
function show(which) { $('#login').classList.toggle('hidden', which !== 'login'); $('#app').classList.toggle('hidden', which !== 'app'); }

$('#loginForm').onsubmit = async e => {
  e.preventDefault(); $('#loginErr').textContent = '';
  try { await api('login', { password: $('#pw').value }); boot(); } catch (err) { $('#loginErr').textContent = err.message; }
};

async function boot() {
  try { CFG = await api('config'); } catch (_) { return show('login'); }
  show('app');
  const opts = CFG.langs.map(l => `<option value="${l.key}">${esc(l.name)}</option>`).join('');
  $('#youLang').innerHTML = opts; $('#themLang').innerHTML = opts;
  $('#youLang').value = localStorage.getItem('smt_youLang') || 'en'; $('#themLang').value = localStorage.getItem('smt_themLang') || 'pt';
  $('#you').value = localStorage.getItem('smt_you') || '';
  $('#opening').value = localStorage.getItem('smt_opening') || "Hello, good morning! I'm Shivee from documents2theworld.com. We send sealed documents to any country, like DHL, and we are looking for shops to be our agents. You earn a commission on every envelope. Do you have one minute?";
  const ok = CFG.ready.telnyx && CFG.ready.minimax;
  $('#ready').textContent = ok ? 'Ready · calls from ' + CFG.from : 'Setup needed: ' + [!CFG.ready.telnyx && 'Telnyx', !CFG.ready.minimax && 'MiniMax'].filter(Boolean).join(' + ');
  $('#ready').classList.toggle('ok', ok);
  const { sessions } = await api('sessions');
  const live = sessions.find(s => s.status !== 'ended'); if (live) render(live);
  history(); listen();
}

$('#callForm').onsubmit = async e => {
  e.preventDefault(); $('#callErr').textContent = ''; $('#callBtn').disabled = true;
  const body = { you: $('#you').value, youLang: $('#youLang').value, them: $('#them').value, themLang: $('#themLang').value, opening: $('#opening').value };
  localStorage.setItem('smt_opening', body.opening);
  localStorage.setItem('smt_you', body.you); localStorage.setItem('smt_youLang', body.youLang); localStorage.setItem('smt_themLang', body.themLang);
  try { const j = await api('call', body); render(j.session); } catch (err) { $('#callErr').textContent = err.message; }
  $('#callBtn').disabled = false;
};

function langName(k) { const l = CFG && CFG.langs.find(x => x.key === k); return l ? l.name : (k || '…'); }
function render(s) {
  current = s;
  $('#liveTitle').textContent = s.status === 'ended' ? 'Last call' : 'Call in progress';
  $('#liveStatus').textContent = STATUS[s.status] || s.status;
  $('#liveStatus').classList.toggle('ok', s.status === 'live');
  $('#hangup').classList.toggle('hidden', s.status === 'ended');
  $('#sayForm').classList.toggle('hidden', s.status !== 'live');
  $('#liveWho').innerHTML = `<div><b>${esc(s.a.number || 'Caller')}</b>${esc(langName(s.a.lang))}${s.source === 'web' ? ' · you' : ''}</div><div><b>${esc(s.b.number || '…')}</b>${esc(langName(s.b.lang))}</div>`;
  const feed = $('#feed'), atBottom = feed.scrollTop + feed.clientHeight >= feed.scrollHeight - 30;
  feed.innerHTML = s.transcript.length ? s.transcript.map(l => `<div class="line ${l.from}"><small>${l.from === 'a' ? 'Your side' : 'Their side'} · ${esc(langName(l.lang))}</small>${esc(l.text)}
      <span class="tr">${l.translated === null ? '<span class="pending">translating…</span>' : l.translated ? '→ ' + esc(l.translated) : '<span class="pending">(nothing to translate)</span>'}</span></div>`).join('')
    : `<p class="muted">${s.status === 'live' ? 'Connected. Start talking: each sentence shows here with its translation.' : 'Waiting for both sides to connect…'}</p>`;
  if (atBottom) feed.scrollTop = feed.scrollHeight;
  if (s.status === 'ended') history();
}
$('#hangup').onclick = async () => { if (current) try { await api(`sessions/${current.id}/hangup`, {}); } catch (e) { alert(e.message); } };
$('#sayForm').onsubmit = async e => {
  e.preventDefault(); const text = $('#sayText').value.trim(); if (!text || !current) return;
  $('#sayText').value = '';
  try { await api(`sessions/${current.id}/say`, { text }); } catch (err) { alert(err.message); }
};

function listen() {
  const es = new EventSource('/api/events');
  es.onmessage = e => { const s = JSON.parse(e.data); if (!current || current.id === s.id || current.status === 'ended') render(s); };
  es.onerror = () => { es.close(); setTimeout(listen, 3000); };
}
async function history() {
  try {
    const { calls } = await api('history');
    $('#history').innerHTML = calls.map(c => `<li><span>${esc(c.b.number || '?')} · ${esc(langName(c.a.lang))} ⇄ ${esc(langName(c.b.lang))}</span><span class="muted">${Math.round(c.seconds / 60)} min · ${new Date(c.startedAt).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span></li>`).join('') || '<li class="muted">No calls yet</li>';
  } catch (_) {}
}
boot();
