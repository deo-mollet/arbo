const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { safeRel } = require('./paths');

const sha1 = buf => crypto.createHash('sha1').update(buf).digest('hex');

// Watches one folder and applies remote changes to it. Shared by host and client.
function createSync(root, { ignore, maxSize, onChange, log = console.log }) {
  const realRoot = fs.realpathSync(root);
  const known = new Map(); // rel path -> hash we last saw or wrote (stops our own writes echoing back)
  const timers = new Map();
  let watcher;

  const abs = rel => path.join(root, ...rel.split('/'));
  const forget = rel => [...known.keys()].filter(k => k === rel || k.startsWith(rel + '/')).forEach(k => known.delete(k));

  // Blocks writes through a symlinked folder that points outside the shared root.
  function inside(file) {
    let d = path.dirname(file);
    while (!fs.existsSync(d)) d = path.dirname(d);
    const r = fs.realpathSync(d);
    return r === realRoot || r.startsWith(realRoot + path.sep);
  }

  function walk(dirRel, out = []) {
    let entries;
    try { entries = fs.readdirSync(dirRel ? abs(dirRel) : root, { withFileTypes: true }); } catch { return out; }
    for (const e of entries) {
      const rel = dirRel ? `${dirRel}/${e.name}` : e.name;
      if (ignore(rel)) continue;
      if (e.isDirectory()) walk(rel, out);
      else if (e.isFile()) out.push(rel);
    }
    return out;
  }

  function readFile(rel) {
    try {
      const file = abs(rel);
      const st = fs.lstatSync(file); // lstat: never follow a symlink out of the folder
      if (!st.isFile() || !inside(file)) return null;
      if (st.size > maxSize) { log(`! ${rel} ignoré (plus de ${maxSize} octets)`); return null; }
      const data = fs.readFileSync(file);
      return { type: 'put', path: rel, hash: sha1(data), data: data.toString('base64') };
    } catch { return null; }
  }

  function check(rel) {
    let st;
    try { st = fs.statSync(abs(rel)); } catch {}
    if (!st) {
      if (![...known.keys()].some(k => k === rel || k.startsWith(rel + '/'))) return;
      forget(rel);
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
          if (!['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) throw err;
          fs.writeFileSync(file, data);
        }
      } catch (err) { log(`! écriture de ${rel} impossible : ${err.message}`); known.delete(rel); return null; }
      return { type: 'put', path: rel, hash, data: msg.data };
    },

    applyDelete(msg) {
      const rel = safeRel(msg.path);
      if (!rel || ignore(rel) || !inside(abs(rel))) return null;
      forget(rel);
      fs.rmSync(abs(rel), { recursive: true, force: true });
      return { type: 'delete', path: rel };
    },
  };
}

module.exports = { createSync };
