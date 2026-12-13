import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';
import type { Msg } from './protocol.ts';

// The only two files served: URL -> [file in public/, content type].
const FILES: Record<string, [string, string]> = {
  '/': ['board.html', 'text/html; charset=utf-8'],
  '/board.js': ['board.js', 'text/javascript; charset=utf-8'],
};

/** `url` already holds the token (`?t=…`): it is the link to open. */
export interface BoardServer { url: string; close(): void }

/**
 * Serves the sketch board on 127.0.0.1 only: board traffic never crosses the network in clear.
 * The `arbo join` process relays it to the host through its encrypted link.
 * onSocket receives each board tab that showed the right token.
 */
export function serveBoard(onSocket: (ws: WebSocket) => void): Promise<BoardServer> {
  const token = crypto.randomBytes(16).toString('hex');
  // public/ sits next to the bundled arbo.js, or one level up from src/ when running the sources.
  const PUBLIC = [path.join(import.meta.dirname, 'public'), path.join(import.meta.dirname, '..', 'public')].find(dir => fs.existsSync(path.join(dir, 'board.html')));
  const server = http.createServer((req, res) => {
    const file = FILES[(req.url ?? '').split('?')[0]!];
    if (!file || !PUBLIC) return res.writeHead(404).end(PUBLIC ? '' : 'Dossier public/ introuvable à côté de arbo.js');
    res.writeHead(200, { 'content-type': file[1], 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY' });
    fs.createReadStream(path.join(PUBLIC, file[0])).pipe(res);
  });
  const wss = new WebSocketServer({ server, maxPayload: 1 << 20 });
  wss.on('connection', (ws, req) => {
    const { port } = server.address() as AddressInfo;
    // Any website you visit could open ws://127.0.0.1:…; only our own page, with the token, gets in.
    if (![`http://127.0.0.1:${port}`, `http://localhost:${port}`].includes(req.headers.origin ?? '')) return ws.close();
    ws.once('message', raw => {
      let m: Msg | undefined;
      try { m = JSON.parse(raw.toString()); } catch {}
      if (m?.type !== 'board' || m.token !== token) return ws.close();
      onSocket(ws);
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({
      url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/?t=${token}`,
      close() { wss.clients.forEach(c => c.terminate()); wss.close(); server.close(); },
    }));
  });
}
