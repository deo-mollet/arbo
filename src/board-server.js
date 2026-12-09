const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { WebSocketServer } = require('../vendor/ws');

const BOARD_HTML = path.join(__dirname, '..', 'public', 'board.html');

// Serves the sketch board on 127.0.0.1 only: board traffic never crosses the network in clear.
// The `arbo join` process relays it to the host through its encrypted link.
// onSocket(ws) receives each board tab that showed the right token.
function serveBoard(onSocket) {
  const token = crypto.randomBytes(16).toString('hex');
  const server = http.createServer((req, res) => {
    if (req.url !== '/' && !req.url.startsWith('/?')) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY' });
    fs.createReadStream(BOARD_HTML).pipe(res);
  });
  const wss = new WebSocketServer({ server, maxPayload: 1 << 20 });
  wss.on('connection', (ws, req) => {
    const { port } = server.address();
    // Any website you visit could open ws://127.0.0.1:…; only our own page, with the token, gets in.
    if (![`http://127.0.0.1:${port}`, `http://localhost:${port}`].includes(req.headers.origin)) return ws.close();
    ws.once('message', raw => {
      let m;
      try { m = JSON.parse(raw); } catch {}
      if (m?.type !== 'board' || m.token !== token) return ws.close();
      onSocket(ws);
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({
      url: `http://127.0.0.1:${server.address().port}/?t=${token}`,
      close() { wss.clients.forEach(c => c.terminate()); wss.close(); server.close(); },
    }));
  });
}

module.exports = { serveBoard };
