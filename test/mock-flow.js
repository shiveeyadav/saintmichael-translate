// Mock Telnyx + MiniMax, then drive both flows through the real webhook handler.
const http = require('http');
const cmds = [];
let n = 0;
const mock = http.createServer((req, res) => {
  let b = ''; req.on('data', d => b += d); req.on('end', () => {
    const body = b ? JSON.parse(b) : {};
    if (req.url === '/v1/chat/completions') {
      const txt = body.messages[1].content;
      res.end(JSON.stringify({ choices: [{ message: { content: '<think>x</think>[' + body.messages[0].content.match(/into natural spoken (\w+)/)[1] + '] ' + txt } }] }));
      return;
    }
    cmds.push({ url: req.url, body });
    if (req.url === '/v2/calls') return res.end(JSON.stringify({ data: { call_control_id: 'cc' + (++n) } }));
    res.end(JSON.stringify({ data: { result: 'ok' } }));
  });
}).listen(4021);

process.env.TELNYX_API_KEY = 'k'; process.env.TELNYX_BASE_URL = 'http://127.0.0.1:4021/v2';
process.env.TELNYX_CONNECTION_ID = 'conn'; process.env.TELNYX_FROM_NUMBER = '+442000000000';
process.env.MINIMAX_API_KEY = 'm'; process.env.MINIMAX_BASE_URL = 'http://127.0.0.1:4021/v1';
process.env.ADMIN_PASSWORD = 'pw123'; process.env.PAUSE_MS = '20'; process.env.ALLOWED_CALLERS = '+447700900123'; process.env.DATA_DIR = '/tmp/smt-test-data';
const { server, handleEvent, sessions } = require('../server.js');
const wait = ms => new Promise(r => setTimeout(r, ms));
const ev = (type, payload) => handleEvent({ data: { event_type: type, payload } });
const last = (action) => [...cmds].reverse().find(c => c.url.endsWith(action));
const cs = c => c.body.client_state;
const show = () => { for (const c of cmds.splice(0)) console.log('  ', c.url.replace('/v2', ''), JSON.stringify(c.body).slice(0, 150)); };

server.listen(4022, async () => {
  const base = 'http://127.0.0.1:4022';
  let r = await fetch(base + '/api/login', { method: 'POST', body: JSON.stringify({ password: 'pw123' }) });
  const cookie = r.headers.get('set-cookie').split(';')[0];
  console.log('== WEB FLOW');
  r = await fetch(base + '/api/call', { method: 'POST', headers: { cookie }, body: JSON.stringify({ you: '+91 98765 43210', youLang: 'en', them: '+351 21 123 4567', themLang: 'pt', opening: 'Hello, I am Shivee from documents2theworld.' }) });
  console.log('call api', r.status); await wait(50);
  const dialA = last('/calls'); show();
  await ev('call.answered', { call_control_id: 'cc1', client_state: cs(dialA) }); await wait(50);
  const dialB = last('/calls'); show();
  await ev('call.answered', { call_control_id: 'cc2', client_state: cs(dialB) }); await wait(50);
  const intro = last('speak'); show();
  await ev('call.speak.ended', { call_control_id: 'cc2', client_state: cs(intro) }); await wait(50); show();
  // A's sys speak ended
  await ev('call.speak.ended', { call_control_id: 'cc1', client_state: '' });
  await ev('call.speak.ended', { call_control_id: 'cc1', client_state: '' });
  await ev('call.transcription', { call_control_id: 'cc2', transcription_data: { transcript: 'Olá, sim, temos interesse.', is_final: true } }); await wait(80); show();
  await ev('call.transcription', { call_control_id: 'cc1', transcription_data: { transcript: 'this is our echo', is_final: true } }); await wait(50);
  console.log('   (echo while speaking ignored?)', cmds.length === 0);
  await ev('call.speak.ended', { call_control_id: 'cc1', client_state: '' });
  await ev('call.transcription', { call_control_id: 'cc1', transcription_data: { transcript: 'Great, what is your email?', is_final: true } }); await wait(80); show();
  const s = [...sessions.values()][0]; console.log('   transcript', JSON.stringify(s.transcript.map(x => [x.from, x.text, x.translated])));
  await ev('call.hangup', { call_control_id: 'cc2' }); await wait(3700); show();
  console.log('   status', s.status);

  console.log('== DIAL-IN FLOW');
  await ev('call.initiated', { call_control_id: 'in9', direction: 'incoming', from: '+449999' }); show();
  await ev('call.initiated', { call_control_id: 'in1', direction: 'incoming', from: '+447700900123' }); const ans = last('answer'); show();
  await ev('call.answered', { call_control_id: 'in1', client_state: cs(ans) }); let g = last('gather_using_speak'); show();
  await ev('call.gather.ended', { call_control_id: 'in1', client_state: cs(g), digits: '1', status: 'valid' }); g = last('gather_using_speak'); show();
  await ev('call.gather.ended', { call_control_id: 'in1', client_state: cs(g), digits: '00351211234567#', status: 'valid' }); g = last('gather_using_speak'); show();
  await ev('call.gather.ended', { call_control_id: 'in1', client_state: cs(g), digits: '2', status: 'valid' }); await wait(50); show();
  const s2 = [...sessions.values()].find(x => x.source === 'dial-in'); console.log('   session', s2.status, s2.a.lang, s2.b.number, s2.b.lang);
  process.exit(0);
});
