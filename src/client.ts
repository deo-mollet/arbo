// The client: connects to the host, mirrors the shared folder locally and relays the board tabs.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import WebSocket from 'ws';
import { makeIgnore } from './paths.ts';
import { createSync } from './sync.ts';
import { readNonce, channel, type Channel } from './secure.ts';
import { serveBoard } from './board-server.ts';
import type { Msg } from './protocol.ts';

export interface JoinOptions {
  /** Name shown to the others; refused by the host if already taken. */
  name: string;
  /** Session code from the invitation. */
  code: string;
  /** Largest file accepted, in bytes. Default 10 MB. */
  maxSize?: number;
  /** Where status lines go. */
  log?: (line: string) => void;
}

/** The connection to the host; listen to 'close' to know when the session ends. */
export type Session = WebSocket & { boardUrl: Promise<string> };

/**
 * Connects to the host at `addr` ("ip:port") and mirrors the shared folder into `dir` (created if missing).
 * Steps: nonce exchange, encrypted hello, wait for approval, manifest (first sync), then live sync.
 */
export function join(addr: string, dir: string, { name, code, maxSize = 10 * 1024 * 1024, log = console.log }: JoinOptions): Session {
  const root = path.resolve(dir);
  fs.mkdirSync(root, { recursive: true });
  const ws = new WebSocket(`ws://${addr}`, { maxPayload: Math.ceil(maxSize * 1.4) + 4096 });
  const nonce = crypto.randomBytes(16);
  let ch: Channel | null = null, accepted = false, hostName = 'l\'hôte', people: string[] | null = null;
  const waiting = new Set<string>(); // files requested during the first sync
  // Encrypts and sends; does nothing before the handshake or after the close (and ignores null).
  const send = (msg: object | null) => { if (msg && ch && ws.readyState === 1) ws.send(ch.seal(msg)); };
  const sync = createSync(root, { ignore: makeIgnore(root), maxSize, log, onChange: send });

  // Local board tabs: served on 127.0.0.1, relayed to the host inside the encrypted link.
  const tabs = new Set<WebSocket>();
  const board = serveBoard(tab => {
    tabs.add(tab);
    if (accepted) send({ type: 'board', msg: { type: 'open' } });
    tab.on('message', raw => { try { send({ type: 'board', msg: JSON.parse(raw.toString()) }); } catch {} });
    tab.on('close', () => { tabs.delete(tab); if (!tabs.size) send({ type: 'board', msg: { type: 'close' } }); });
  });

  ws.on('open', () => { log(`  Connexion à ${addr}…`); ws.send(JSON.stringify({ type: 'nonce', n: nonce.toString('base64') })); });
  // First frame from the host: its nonce. Every later frame is encrypted with the derived keys.
  ws.on('message', (raw, isBinary) => {
    if (!ch) {
      const theirs = readNonce(raw as Buffer, isBinary);
      if (!theirs) return ws.close();
      ch = channel(code, nonce, theirs, false);
      return send({ type: 'hello', name });
    }
    let msg: Msg | null = null;
    try { if (isBinary) msg = ch.open(raw as Buffer); } catch {}
    if (!msg) { log('✗ Message illisible : mauvais code ou connexion altérée'); return ws.close(); }
    switch (msg.type) {
      case 'pending':
        hostName = String(msg.host);
        log(`✓ Code valide. ${hostName} (l'hôte) doit maintenant accepter ta demande…`);
        break;
      case 'accepted':
        accepted = true;
        if (tabs.size) send({ type: 'board', msg: { type: 'open' } });
        log(`✓ ${hostName} t'a accepté`);
        board.then(b => log(`  Tableau croquis : ${b.url}`));
        break;
      case 'rejected':
        log(`✗ ${msg.reason}`);
        break;
      case 'manifest': {
        const remote: Record<string, string> = msg.files && typeof msg.files === 'object' ? msg.files : {};
        const local = sync.scan();
        for (const [p, hash] of Object.entries(remote)) if (local[p] !== hash) { waiting.add(p); send({ type: 'get', path: p }); }
        // Files only we have are sent to the host instead of deleted: joining never destroys local work.
        const mine = Object.keys(local).filter(p => !Object.hasOwn(remote, p));
        mine.forEach(p => send(sync.read(p)));
        sync.start();
        if (mine.length) log(`  ${mine.length} fichier(s) qui n'existaient que chez toi envoyé(s) à l'équipe`);
        log(waiting.size ? `  Téléchargement de ${waiting.size} fichier(s)…` : `✓ Dossier à jour, synchro en direct : ${root}`);
        break;
      }
      case 'put': {
        const existed = typeof msg.path === 'string' && sync.has(msg.path);
        if (sync.applyPut(msg) && msg.by) log(`  ${msg.by} ${existed ? 'a modifié' : 'a ajouté'} ${msg.path}`);
        if (waiting.delete(msg.path) && !waiting.size) log(`✓ Dossier à jour, synchro en direct : ${root}`);
        break;
      }
      case 'delete':
        if (sync.applyDelete(msg) && msg.by) log(`  ${msg.by} a supprimé ${msg.path}`);
        break;
      case 'presence': {
        const now: string[] = Array.isArray(msg.users) ? msg.users.map((u: Msg) => String(u.name)) : [];
        if (!people) log(`  Dans la session : ${now.join(', ')}`);
        else {
          const before = people;
          now.filter(n => !before.includes(n)).forEach(n => log(`+ ${n} a rejoint`));
          before.filter(n => !now.includes(n)).forEach(n => log(`- ${n} est parti`));
        }
        people = now;
        break;
      }
      case 'board':
        for (const t of tabs) if (t.readyState === 1) t.send(JSON.stringify(msg.msg));
        break;
    }
  });
  ws.on('close', (closeCode, reason) => {
    if (closeCode === 4001) log(`✗ Refusé : ${reason}`);
    sync.stop();
    board.then(b => b.close());
  });
  return Object.assign(ws, { boardUrl: board.then(b => b.url) });
}
