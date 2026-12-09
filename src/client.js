const fs = require('node:fs');
const path = require('node:path');
const WebSocket = require('ws');
const { makeIgnore } = require('./paths');
const { createSync } = require('./sync');

// Returns the WebSocket: listen to 'close' to know when the session ends.
function join(addr, root, { name, maxSize = 10 * 1024 * 1024, log = console.log }) {
  root = path.resolve(root);
  fs.mkdirSync(root, { recursive: true });
  const ws = new WebSocket(`ws://${addr}`, { maxPayload: Math.ceil(maxSize * 1.4) + 4096 });
  const send = msg => msg && ws.readyState === 1 && ws.send(JSON.stringify(msg));
  const sync = createSync(root, { ignore: makeIgnore(root), maxSize, log, onChange: send });

  ws.on('open', () => { send({ type: 'hello', name }); log('En attente de l\'acceptation de l\'hôte…'); });
  ws.on('message', raw => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    switch (msg.type) {
      case 'accepted':
        log(`✓ Accepté. Tableau croquis : http://${addr}/?t=${msg.token}`);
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
    }
  });
  ws.on('close', () => sync.stop());
  return ws;
}

module.exports = { join };
