import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';
import { makeIgnore } from './paths.ts';
import { createSync } from './sync.ts';
import { newCode, readNonce, channel, type Channel } from './secure.ts';
import { serveBoard } from './board-server.ts';
import type { BoardEvent, FileMsg, Msg, Point } from './protocol.ts';

const PALETTE = ['#2a9d8f', '#e63946', '#457b9d', '#d4a017', '#8338ec', '#f4a261', '#ff006e', '#6d4c41'];
const parse = (raw: unknown): Msg | null => { try { return JSON.parse(String(raw)); } catch { return null; } };

export interface JoinRequest { name: string; ip: string }

export interface HostOptions {
  port?: number;
  name?: string;
  maxSize?: number;
  /** Decides each join request: cb(true) accepts, cb(false) refuses. */
  approve: (who: JoinRequest, cb: (ok: boolean) => void) => void;
  log?: (line: string) => void;
}

export interface Host {
  port: number;
  code: string;
  boardUrl: string;
  users(): string[];
  kick(name: string): boolean;
  ban(name: string): void;
  close(): void;
}

interface Conn { ws: WebSocket; ip: string; ch: Channel | null; name: string | null }
interface BoardTarget { name: string; send: (event: BoardEvent) => void }
type BoardKey = Conn | WebSocket; // a relayed peer, or one of the host's own tabs

export function host(dir: string, { port = 4242, name = 'hôte', maxSize = 10 * 1024 * 1024, approve, log = console.log }: HostOptions): Promise<Host> {
  const root = path.resolve(dir);
  fs.mkdirSync(root, { recursive: true });
  const code = newCode();
  const peers = new Set<Conn>();                  // accepted connections
  const boards = new Map<BoardKey, BoardTarget>(); // open sketch boards
  const banned = new Set<string>();
  const strokes = new Map<string, { color: string; w: number; pts: Point[] }>();
  const colors = new Map<string, string>();       // in order of arrival, so neighbours never look alike
  const colorOf = (n: string) => colors.get(n) ?? colors.set(n, PALETTE[colors.size % PALETTE.length]!).get(n)!;

  const seal = (conn: Conn, msg: object) => { if (conn.ch && conn.ws.readyState === 1) conn.ws.send(conn.ch.seal(msg)); };
  const toPeers = (msg: object, except?: Conn) => { for (const p of peers) if (p !== except) seal(p, msg); };
  const toBoards = (event: BoardEvent, except?: BoardKey) => { for (const [key, b] of boards) if (key !== except) b.send(event); };
  const users = () => [name, ...[...peers].map(p => p.name!)];
  const presence = () => {
    const msg = { type: 'presence' as const, users: users().map(n => ({ name: n, color: colorOf(n), host: n === name })) };
    toPeers(msg); toBoards(msg);
  };
  const activity = (user: string, msg: FileMsg) => toBoards({ type: 'activity', user, color: colorOf(user), op: msg.type, path: msg.path });

  const sync = createSync(root, { ignore: makeIgnore(root), maxSize, log, onChange: msg => { toPeers({ ...msg, by: name }); activity(name, msg); } });
  sync.scan();
  sync.start();

  const wss = new WebSocketServer({ port, maxPayload: Math.ceil(maxSize * 1.4) + 4096 });
  wss.on('connection', (ws, req) => {
    const conn: Conn = { ws, ip: req.socket.remoteAddress?.replace(/^::ffff:/, '') ?? '?', ch: null, name: null };
    const nonce = crypto.randomBytes(16);
    const deadline = setTimeout(() => { if (!conn.name) ws.terminate(); }, 15000); // no idle sockets from strangers
    ws.on('message', (raw, isBinary) => {
      if (!conn.ch) {
        const theirs = readNonce(raw as Buffer, isBinary);
        if (!theirs) return ws.close(4000, 'protocole invalide');
        conn.ch = channel(code, nonce, theirs, true);
        return ws.send(JSON.stringify({ type: 'nonce', n: nonce.toString('base64') }));
      }
      let msg: Msg | null = null;
      try { if (isBinary) msg = conn.ch.open(raw as Buffer); } catch {}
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
  function onHello(conn: Conn, msg: Msg): void {
    const who = msg.type === 'hello' && typeof msg.name === 'string' ? msg.name.trim().slice(0, 32) : '';
    const reject = (reason: string) => { seal(conn, { type: 'rejected', reason }); conn.ws.close(); };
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

  function onPeerMessage(conn: Conn, msg: Msg): void {
    const who = conn.name!;
    if (msg.type === 'board') {
      const m: Msg | undefined = msg.msg;
      if (m?.type === 'open') return openBoard(conn, who, event => seal(conn, { type: 'board', msg: event }));
      if (m?.type === 'close') return closeBoard(conn);
      if (m && boards.has(conn)) onBoardMessage(conn, who, m);
      return;
    }
    if (msg.type === 'get') { const f = sync.read(msg.path); if (f) seal(conn, f); return; }
    const existed = typeof msg.path === 'string' && sync.has(msg.path);
    const applied = msg.type === 'put' ? sync.applyPut(msg) : msg.type === 'delete' ? sync.applyDelete(msg) : null;
    if (!applied) return;
    toPeers({ ...applied, by: who }, conn);
    activity(who, applied);
    log(`  ${who} ${applied.type === 'delete' ? 'a supprimé' : existed ? 'a modifié' : 'a ajouté'} ${applied.path}`);
  }

  function openBoard(key: BoardKey, who: string, send: (event: BoardEvent) => void): void {
    boards.set(key, { name: who, send });
    send({
      type: 'init', me: { name: who, color: colorOf(who) }, folder: path.basename(root), files: Object.keys(sync.manifest()),
      strokes: [...strokes].map(([id, s]) => ({ id, ...s })),
    });
    presence();
  }

  function closeBoard(key: BoardKey): void {
    const b = boards.get(key);
    if (!b) return;
    boards.delete(key);
    toBoards({ type: 'cursor', name: b.name, gone: true });
  }

  function onBoardMessage(key: BoardKey, who: string, msg: Msg | null): void {
    if (msg?.type === 'draw' && typeof msg.id === 'string' && Array.isArray(msg.pts)) {
      const pts = (msg.pts as unknown[]).filter((p): p is Point => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)).slice(0, 500);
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
      const ids = (msg.ids as unknown[]).slice(0, 500).filter((id): id is string => typeof id === 'string' && strokes.delete(id));
      if (ids.length) toBoards({ type: 'erase', ids }, key);
    } else if (msg?.type === 'clear') {
      strokes.clear();
      toBoards({ type: 'clear', name: who });
    } else if (msg?.type === 'cursor' && Number.isFinite(msg.x) && Number.isFinite(msg.y)) {
      toBoards({ type: 'cursor', name: who, color: colorOf(who), x: msg.x, y: msg.y }, key);
    }
  }

  // The host's own board tabs, served on 127.0.0.1 only.
  function onLocalBoard(ws: WebSocket): void {
    openBoard(ws, name, event => { if (ws.readyState === 1) ws.send(JSON.stringify(event)); });
    ws.on('message', raw => onBoardMessage(ws, name, parse(raw)));
    ws.on('close', () => closeBoard(ws));
  }

  function kick(who: string): boolean {
    for (const p of peers) if (p.name === who) { seal(p, { type: 'rejected', reason: 'expulsé par l\'hôte' }); p.ws.close(); return true; }
    return false;
  }

  const listening = new Promise<void>((resolve, reject) => { wss.once('listening', resolve); wss.once('error', reject); });
  return Promise.all([listening, serveBoard(onLocalBoard)]).then(([, board]) => ({
    port: (wss.address() as AddressInfo).port,
    code,
    boardUrl: board.url,
    users,
    kick,
    ban(who) { banned.add(who); kick(who); },
    close() { sync.stop(); wss.clients.forEach(ws => ws.terminate()); wss.close(); board.close(); },
  }));
}
