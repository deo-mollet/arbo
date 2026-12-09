const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { WebSocketServer } = require('../vendor/ws');
const { makeIgnore } = require('./paths');
const { createSync } = require('./sync');
const { newCode, readNonce, channel } = require('./secure');
const { serveBoard } = require('./board-server');

const PALETTE = ['#2a9d8f', '#e63946', '#457b9d', '#d4a017', '#8338ec', '#f4a261', '#ff006e', '#6d4c41'];
const parse = raw => { try { return JSON.parse(raw); } catch { return null; } };

// approve({ name, ip }, cb) decides each join request: cb(true) accepts, cb(false) refuses.
function host(root, { port = 4242, name = 'hôte', maxSize = 10 * 1024 * 1024, approve, log = console.log }) {
  root = path.resolve(root);
  fs.mkdirSync(root, { recursive: true });
  const code = newCode();
  const peers = new Set();   // accepted connections: { ws, ip, ch, name }
  const boards = new Map();  // key -> { name, send }: open sketch boards (host tabs and relayed peers)
  const banned = new Set();
  const strokes = new Map(); // id -> { color, pts }
  const colors = new Map();  // name -> color, in order of arrival so neighbours never look alike
  const colorOf = n => colors.get(n) ?? colors.set(n, PALETTE[colors.size % PALETTE.length]).get(n);

  const seal = (conn, msg) => conn.ws.readyState === 1 && conn.ws.send(conn.ch.seal(msg));
  const toPeers = (msg, except) => { for (const p of peers) if (p !== except) seal(p, msg); };
  const toBoards = (msg, except) => { for (const [key, b] of boards) if (key !== except) b.send(msg); };
  const users = () => [name, ...[...peers].map(p => p.name)];
  const presence = () => {
    const msg = { type: 'presence', users: users().map(n => ({ name: n, color: colorOf(n), host: n === name })) };
    toPeers(msg); toBoards(msg);
  };
  const activity = (user, msg) => toBoards({ type: 'activity', user, color: colorOf(user), op: msg.type, path: msg.path });

  const sync = createSync(root, { ignore: makeIgnore(root), maxSize, log, onChange: msg => { toPeers({ ...msg, by: name }); activity(name, msg); } });
  sync.scan();
  sync.start();

  const wss = new WebSocketServer({ port, maxPayload: Math.ceil(maxSize * 1.4) + 4096 });
  wss.on('connection', (ws, req) => {
    const conn = { ws, ip: req.socket.remoteAddress?.replace(/^::ffff:/, ''), ch: null, name: null };
    const nonce = crypto.randomBytes(16);
    const deadline = setTimeout(() => !conn.name && ws.terminate(), 15000); // no idle sockets from strangers
    ws.on('message', (raw, isBinary) => {
      if (!conn.ch) {
        const theirs = readNonce(raw, isBinary);
        if (!theirs) return ws.close(4000, 'protocole invalide');
        conn.ch = channel(code, nonce, theirs, true);
        return ws.send(JSON.stringify({ type: 'nonce', n: nonce.toString('base64') }));
      }
      let msg;
      try { msg = isBinary && conn.ch.open(raw); } catch {}
      if (!msg) {
        log(`! Connexion refusée depuis ${conn.ip} : mauvais code de session`);
        return ws.close(4001, 'code de session invalide');
      }
      if (peers.has(conn)) onPeerMessage(conn, msg);
      else if (!conn.name) onHello(conn, msg); // anything else before approval is ignored
    });
    ws.on('close', () => {
      clearTimeout(deadline);
      if (!peers.delete(conn)) return;
      closeBoard(conn);
      presence();
      log(`- ${conn.name} est parti`);
    });
  });

  // Only reached by someone who has the session code. Nothing is shared before the host says yes.
  function onHello(conn, msg) {
    const who = msg.type === 'hello' && typeof msg.name === 'string' && msg.name.trim().slice(0, 32);
    const reject = reason => { seal(conn, { type: 'rejected', reason }); conn.ws.close(); };
    if (!who) return reject('nom invalide');
    conn.name = who;
    if (banned.has(who)) return reject('banni par l\'hôte');
    if (users().includes(who)) return reject('nom déjà utilisé');
    seal(conn, { type: 'pending', host: name }); // the code was right: tell them they are waiting for a human
    approve({ name: who, ip: conn.ip }, ok => {
      if (conn.ws.readyState !== 1) return log(`(${who} est parti avant la réponse)`);
      if (!ok) return reject('refusé par l\'hôte');
      if (users().includes(who)) return reject('nom déjà utilisé');
      peers.add(conn);
      seal(conn, { type: 'accepted', color: colorOf(who) });
      seal(conn, { type: 'manifest', files: sync.manifest() });
      presence();
      log(`+ ${who} a rejoint`);
    });
  }

  function onPeerMessage(conn, msg) {
    if (msg.type === 'board') {
      const m = msg.msg;
      if (m?.type === 'open') return openBoard(conn, conn.name, x => seal(conn, { type: 'board', msg: x }));
      if (m?.type === 'close') return closeBoard(conn);
      if (boards.has(conn)) onBoardMessage(conn, conn.name, m);
      return;
    }
    if (msg.type === 'get') { const f = sync.read(msg.path); if (f) seal(conn, f); return; }
    const existed = typeof msg.path === 'string' && sync.has(msg.path);
    const applied = msg.type === 'put' ? sync.applyPut(msg) : msg.type === 'delete' ? sync.applyDelete(msg) : null;
    if (!applied) return;
    toPeers({ ...applied, by: conn.name }, conn);
    activity(conn.name, applied);
    log(`  ${conn.name} ${applied.type === 'delete' ? 'a supprimé' : existed ? 'a modifié' : 'a ajouté'} ${applied.path}`);
  }

  function openBoard(key, who, send) {
    boards.set(key, { name: who, send });
    send({
      type: 'init', me: { name: who, color: colorOf(who) }, folder: path.basename(root), files: Object.keys(sync.manifest()),
      strokes: [...strokes].map(([id, s]) => ({ id, ...s })),
    });
    presence();
  }

  function closeBoard(key) {
    const b = boards.get(key);
    if (!b) return;
    boards.delete(key);
    toBoards({ type: 'cursor', name: b.name, gone: true });
  }

  function onBoardMessage(key, who, msg) {
    if (msg?.type === 'draw' && typeof msg.id === 'string' && Array.isArray(msg.pts)) {
      const pts = msg.pts.filter(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)).slice(0, 500);
      const id = `${who}:${msg.id.slice(0, 32)}`;
      let s = strokes.get(id);
      if (!s) {
        if (strokes.size >= 5000) return;
        const w = Number.isFinite(msg.w) ? Math.min(Math.max(msg.w, 1), 24) : 4;
        strokes.set(id, s = { color: colorOf(who), w, pts: [] });
      }
      if (s.pts.length > 20000) return;
      s.pts.push(...pts);
      toBoards({ type: 'draw', id, name: who, color: s.color, w: s.w, pts }, key);
    } else if (msg?.type === 'erase' && Array.isArray(msg.ids)) {
      const ids = msg.ids.slice(0, 500).filter(id => typeof id === 'string' && strokes.delete(id));
      if (ids.length) toBoards({ type: 'erase', ids }, key);
    } else if (msg?.type === 'clear') {
      strokes.clear();
      toBoards({ type: 'clear', name: who });
    } else if (msg?.type === 'cursor' && Number.isFinite(msg.x) && Number.isFinite(msg.y)) {
      toBoards({ type: 'cursor', name: who, color: colorOf(who), x: msg.x, y: msg.y }, key);
    }
  }

  // The host's own board tabs, served on 127.0.0.1 only.
  function onLocalBoard(ws) {
    openBoard(ws, name, m => ws.readyState === 1 && ws.send(JSON.stringify(m)));
    ws.on('message', raw => onBoardMessage(ws, name, parse(raw)));
    ws.on('close', () => closeBoard(ws));
  }

  function kick(who) {
    for (const p of peers) if (p.name === who) { seal(p, { type: 'rejected', reason: 'expulsé par l\'hôte' }); p.ws.close(); return true; }
    return false;
  }

  const listening = new Promise((resolve, reject) => { wss.once('listening', resolve); wss.once('error', reject); });
  return Promise.all([listening, serveBoard(onLocalBoard)]).then(([, board]) => ({
    port: wss.address().port,
    code,
    boardUrl: board.url,
    users,
    kick,
    ban: who => { banned.add(who); kick(who); },
    close() { sync.stop(); wss.clients.forEach(ws => ws.terminate()); wss.close(); board.close(); },
  }));
}

module.exports = { host };
