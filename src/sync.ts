import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { safeRel, type Ignore } from './paths.ts';
import type { DeleteMsg, FileMsg, Msg, PutMsg } from './protocol.ts';

const sha1 = (buf: Buffer) => crypto.createHash('sha1').update(buf).digest('hex');

export interface SyncOptions {
  ignore: Ignore;
  maxSize: number;
  onChange: (msg: FileMsg) => void;
  log?: (line: string) => void;
}

export interface Sync {
  /** Reads the whole folder; returns { path: hash }. */
  scan(): Record<string, string>;
  manifest(): Record<string, string>;
  has(rel: string): boolean;
  read(p: unknown): PutMsg | null;
  start(): void;
  stop(): void;
  /** Writes a file received from the network; returns the clean message, or null if refused or unchanged. */
  applyPut(msg: Msg): PutMsg | null;
  applyDelete(msg: Msg): DeleteMsg | null;
}

/** Watches one folder and applies remote changes to it. Shared by host and client. */
export function createSync(root: string, { ignore, maxSize, onChange, log = console.log }: SyncOptions): Sync {
  const realRoot = fs.realpathSync(root);
  const known = new Map<string, string>(); // rel path -> hash we last saw or wrote (stops our own writes echoing back)
  const timers = new Map<string, NodeJS.Timeout>();
  let watcher: fs.FSWatcher | undefined;

  const abs = (rel: string) => path.join(root, ...rel.split('/'));
  const under = (rel: string) => [...known.keys()].filter(k => k === rel || k.startsWith(rel + '/'));

  // Blocks writes through a symlinked folder that points outside the shared root.
  function inside(file: string): boolean {
    let d = path.dirname(file);
    while (!fs.existsSync(d)) d = path.dirname(d);
    const r = fs.realpathSync(d);
    return r === realRoot || r.startsWith(realRoot + path.sep);
  }

  function walk(dirRel: string, out: string[] = []): string[] {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dirRel ? abs(dirRel) : root, { withFileTypes: true }); } catch { return out; }
    for (const e of entries) {
      const rel = dirRel ? `${dirRel}/${e.name}` : e.name;
      if (ignore(rel)) continue;
      if (e.isDirectory()) walk(rel, out);
      else if (e.isFile()) out.push(rel);
    }
    return out;
  }

  function readFile(rel: string): PutMsg | null {
    try {
      const file = abs(rel);
      const st = fs.lstatSync(file); // lstat: never follow a symlink out of the folder
      if (!st.isFile() || !inside(file)) return null;
      if (st.size > maxSize) { log(`! ${rel} ignoré (plus de ${maxSize} octets)`); return null; }
      const data = fs.readFileSync(file);
      return { type: 'put', path: rel, hash: sha1(data), data: data.toString('base64') };
    } catch { return null; }
  }

  function check(rel: string): void {
    let st: fs.Stats | undefined;
    try { st = fs.statSync(abs(rel)); } catch {}
    if (!st) {
      const gone = under(rel);
      if (!gone.length) return;
      gone.forEach(k => known.delete(k));
      return onChange({ type: 'delete', path: rel });
    }
    if (st.isDirectory()) return walk(rel).forEach(check); // a folder moved in: send its files
    const f = readFile(rel);
    if (!f || known.get(rel) === f.hash) return;
    known.set(rel, f.hash);
    onChange(f);
  }

  return {
    scan() {
      known.clear();
      for (const rel of walk('')) { const f = readFile(rel); if (f) known.set(rel, f.hash); }
      return Object.fromEntries(known);
    },
    manifest: () => Object.fromEntries(known),
    has: rel => known.has(rel),
    read(p) { const rel = safeRel(p); return rel && !ignore(rel) ? readFile(rel) : null; },

    start() {
      watcher = fs.watch(root, { recursive: true }, (_ev, filename) => {
        if (!filename) return;
        const rel = filename.toString().split(path.sep).join('/');
        if (ignore(rel)) return;
        // Editors save in several steps (temp file + rename): wait for the dust to settle.
        clearTimeout(timers.get(rel));
        timers.set(rel, setTimeout(() => { timers.delete(rel); check(rel); }, 100));
      });
    },
    stop() { watcher?.close(); timers.forEach(clearTimeout); },

    applyPut(msg) {
      const rel = safeRel(msg.path);
      if (!rel || ignore(rel) || typeof msg.data !== 'string') return null;
      const data = Buffer.from(msg.data, 'base64');
      const hash = sha1(data);
      const file = abs(rel);
      if (data.length > maxSize || known.get(rel) === hash || !inside(file)) return null;
      try {
        known.set(rel, hash); // before writing, so the watcher ignores this write
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const tmp = path.join(path.dirname(file), `.arbo-tmp-${crypto.randomBytes(4).toString('hex')}`);
        fs.writeFileSync(tmp, data);
        try {
          fs.renameSync(tmp, file); // atomic: editors never see a half-written file
        } catch (err) {
          // Windows refuses to replace a file an editor or antivirus holds open for a moment: write in place.
          fs.rmSync(tmp, { force: true });
          if (!['EPERM', 'EBUSY', 'EACCES'].includes((err as NodeJS.ErrnoException).code ?? '')) throw err;
          fs.writeFileSync(file, data);
        }
      } catch (err) {
        log(`! écriture de ${rel} impossible : ${(err as Error).message}`);
        known.delete(rel);
        return null;
      }
      return { type: 'put', path: rel, hash, data: msg.data };
    },

    applyDelete(msg) {
      const rel = safeRel(msg.path);
      if (!rel || ignore(rel) || !inside(abs(rel))) return null;
      under(rel).forEach(k => known.delete(k));
      fs.rmSync(abs(rel), { recursive: true, force: true });
      return { type: 'delete', path: rel };
    },
  };
}
