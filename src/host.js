const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { WebSocketServer } = require('ws');
const { makeIgnore } = require('./paths');
const { createSync } = require('./sync');

const PALETTE = ['#2a9d8f', '#e63946', '#457b9d', '#d4a017', '#8338ec', '#f4a261', '#ff006e', '#6d4c41'];
const BOARD_HTML = path.join(__dirname, '..', 'public', 'board.html');
const parse = raw => { try { return JSON.parse(raw); } catch { return null; } };

// approve({ name, ip }, cb) decides each join request: cb(true) accepts, cb(false) refuses.
function host(root, { port = 4242, name = 'hôte', maxSize = 10 * 1024 * 1024, approve, log = console.log }) {
  root = path.resolve(root);
  fs.mkdirSync(root, { recursive: true });
  const peers = new Map();   // ws -> { name, token }   people syncing files
  const boards = new Map();  // ws -> name              open sketch-board pages
  const banned = new Set();
  const strokes = new Map(); // id -> { color, pts }
  const hostToken = crypto.randomBytes(8).toString('hex');
  const colors = new Map(); // name -> color, in order of arrival so neighbours never look alike
  const colorOf = n => colors.get(n) ?? colors.set(n, PALETTE[colors.size % PALETTE.length]).get(n);

  const send = (ws, msg) => ws.readyState === 1 && ws.send(JSON.stringify(msg));
  const toPeers = (msg, except) => { for (const ws of peers.keys()) if (ws !== except) send(ws, msg); };
  const toBoards = (msg, except) => { for (const ws of boards.keys()) if (ws !== except) send(ws, msg); };
  const users = () => [name, ...[...peers.values()].map(p => p.name)];
  const presence = () => {
    const msg = { type: 'presence', users: users().map(n => ({ name: n, color: colorOf(n) })) };
    toPeers(msg); toBoards(msg);
  };
  const activity = (user, msg) => toBoards({ type: 'activity', user, color: colorOf(user), op: msg.type, path: msg.path });

  const sync = createSync(root, { ignore: makeIgnore(root), maxSize, log, onChange: msg => { toPeers(msg); activity(name, msg); } });
  sync.scan();
  sync.start();

  const server = http.createServer((req, res) => {
    if (req.url !== '/' && !req.url.startsWith('/?')) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    fs.createReadStream(BOARD_HTML).pipe(res);
  });
  const wss = new WebSocketServer({ server, maxPayload: Math.ceil(maxSize * 1.4) + 4096 });

  wss.on('connection', (ws, req) => {
    const ip = req.socket.remoteAddress?.replace(/^::ffff:/, '');
    ws.once('message', raw => {
      const msg = parse(raw);
      if (msg?.type === 'board') return openBoard(ws, msg.token);
      if (msg?.type !== 'hello' || typeof msg.name !== 'string') return ws.close();
      const who = msg.name.trim().slice(0, 32);
      const reject = reason => { send(ws, { type: 'rejected', reason }); ws.close(); };
      if (!who) return reject('nom vide');
      if (banned.has(who)) return reject('banni par l\'hôte');
      if (users().includes(who)) return reject('nom déjà utilisé');
      // Nothing is sent before the host says yes.
      approve({ name: who, ip }, ok => {
        if (ws.readyState !== 1) return log(`(${who} est parti avant la réponse)`);
        if (!ok) return reject('refusé par l\'hôte');
        if (users().includes(who)) return reject('nom déjà utilisé');
        const token = crypto.randomBytes(8).toString('hex');
        peers.set(ws, { name: who, token });
        send(ws, { type: 'accepted', token, color: colorOf(who) });
        send(ws, { type: 'manifest', files: sync.manifest() });
        ws.on('message', raw => onPeerMessage(ws, who, parse(raw)));
        ws.on('close', () => {
          peers.delete(ws);
          for (const [b, n] of boards) if (n === who) b.close(); // board access ends with the session
          presence();
          log(`- ${who} est parti`);
        });
        presence();
        log(`+ ${who} a rejoint`);
      });
    });
  });

  function onPeerMessage(ws, who, msg) {
    if (msg?.type === 'get') { const f = sync.read(msg.path); if (f) send(ws, f); return; }
    const applied = msg?.type === 'put' ? sync.applyPut(msg) : msg?.type === 'delete' ? sync.applyDelete(msg) : null;
    if (!applied) return;
    toPeers(applied, ws);
    activity(who, applied);
  }

  function openBoard(ws, token) {
    const who = token === hostToken ? name : [...peers.values()].find(p => p.token === token)?.name;
    if (!who) return ws.close();
    boards.set(ws, who);
    send(ws, {
      type: 'init', me: { name: who, color: colorOf(who) }, files: Object.keys(sync.manifest()),
      strokes: [...strokes].map(([id, s]) => ({ id, ...s })),
    });
    presence();
    ws.on('message', raw => onBoardMessage(ws, who, parse(raw)));
    ws.on('close', () => { boards.delete(ws); toBoards({ type: 'cursor', name: who, gone: true }); });
  }

  function onBoardMessage(ws, who, msg) {
    if (msg?.type === 'draw' && typeof msg.id === 'string' && Array.isArray(msg.pts)) {
      const pts = msg.pts.filter(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)).slice(0, 500);
      const id = `${who}:${msg.id.slice(0, 32)}`;
      let s = strokes.get(id);
      if (!s) {
        if (strokes.size >= 5000) return;
        strokes.set(id, s = { color: colorOf(who), pts: [] });
      }
      if (s.pts.length > 20000) return;
      s.pts.push(...pts);
      toBoards({ type: 'draw', id, color: s.color, pts }, ws);
    } else if (msg?.type === 'clear') {
      strokes.clear();
      toBoards({ type: 'clear' });
    } else if (msg?.type === 'cursor' && Number.isFinite(msg.x) && Number.isFinite(msg.y)) {
      toBoards({ type: 'cursor', name: who, color: colorOf(who), x: msg.x, y: msg.y }, ws);
    }
  }

  function kick(who) {
    for (const [ws, p] of peers) if (p.name === who) { send(ws, { type: 'rejected', reason: 'expulsé par l\'hôte' }); ws.close(); return true; }
    return false;
  }

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, () => {
      const p = server.address().port;
      resolve({
        port: p,
        boardUrl: `http://localhost:${p}/?t=${hostToken}`,
        users,
        kick,
        ban: who => { banned.add(who); kick(who); },
        close() { sync.stop(); wss.clients.forEach(ws => ws.terminate()); wss.close(); server.close(); },
      });
    });
  });
}

module.exports = { host };
