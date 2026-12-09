const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const WebSocket = require('ws');
const { makeIgnore } = require('./paths');
const { createSync } = require('./sync');
const { readNonce, channel } = require('./secure');
const { serveBoard } = require('./board-server');

// Returns the WebSocket: listen to 'close' to know when the session ends.
function join(addr, root, { name, code, maxSize = 10 * 1024 * 1024, log = console.log }) {
  root = path.resolve(root);
  fs.mkdirSync(root, { recursive: true });
  const ws = new WebSocket(`ws://${addr}`, { maxPayload: Math.ceil(maxSize * 1.4) + 4096 });
  const nonce = crypto.randomBytes(16);
  let ch = null, accepted = false;
  const send = msg => msg && ch && ws.readyState === 1 && ws.send(ch.seal(msg));
  const sync = createSync(root, { ignore: makeIgnore(root), maxSize, log, onChange: send });

  // Local board tabs: served on 127.0.0.1, relayed to the host inside the encrypted link.
  const tabs = new Set();
  const board = serveBoard(tab => {
    tabs.add(tab);
    if (accepted) send({ type: 'board', msg: { type: 'open' } });
    tab.on('message', raw => { try { send({ type: 'board', msg: JSON.parse(raw) }); } catch {} });
    tab.on('close', () => { tabs.delete(tab); if (!tabs.size) send({ type: 'board', msg: { type: 'close' } }); });
  });

  ws.on('open', () => ws.send(JSON.stringify({ type: 'nonce', n: nonce.toString('base64') })));
  ws.on('message', (raw, isBinary) => {
    if (!ch) {
      const theirs = readNonce(raw, isBinary);
      if (!theirs) return ws.close();
      ch = channel(code, nonce, theirs, false);
      send({ type: 'hello', name });
      return log('En attente de l\'acceptation de l\'hôte…');
    }
    let msg;
    try { msg = isBinary && ch.open(raw); } catch {}
    if (!msg) { log('✗ Message illisible : mauvais code ou connexion altérée'); return ws.close(); }
    switch (msg.type) {
      case 'accepted':
        accepted = true;
        if (tabs.size) send({ type: 'board', msg: { type: 'open' } });
        board.then(b => log(`✓ Accepté. Tableau croquis (sur cet ordinateur) : ${b.url}`));
        break;
      case 'rejected':
        log(`✗ ${msg.reason}`);
        break;
      case 'manifest': {
        const remote = msg.files && typeof msg.files === 'object' ? msg.files : {};
        const local = sync.scan();
        for (const [p, hash] of Object.entries(remote)) if (local[p] !== hash) send({ type: 'get', path: p });
        // Files only we have are sent to the host instead of deleted: joining never destroys local work.
        for (const p of Object.keys(local)) if (!Object.hasOwn(remote, p)) send(sync.read(p));
        sync.start();
        log(`✓ Synchro en direct de ${root}`);
        break;
      }
      case 'put': sync.applyPut(msg); break;
      case 'delete': sync.applyDelete(msg); break;
      case 'presence': log(`Connectés : ${msg.users.map(u => u.name).join(', ')}`); break;
      case 'board': for (const t of tabs) if (t.readyState === 1) t.send(JSON.stringify(msg.msg)); break;
    }
  });
  ws.on('close', (closeCode, reason) => {
    if (closeCode === 4001) log(`✗ Refusé : ${reason}`);
    sync.stop();
    board.then(b => b.close());
  });
  return ws;
}

module.exports = { join };
