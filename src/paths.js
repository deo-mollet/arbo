const fs = require('node:fs');
const path = require('node:path');

// .git/.idea/.vscode stay local: own editor config, and nobody can plant git hooks or auto-run tasks.
// Secrets (.env, keys) are never shared.
const DEFAULT_IGNORE = ['.git', 'node_modules', '.idea', '.vscode', '.DS_Store', '*.swp', '*~',
  '*___jb_tmp___', '*___jb_old___', '.arbo-tmp-*',
  '.env', '.env.*local', '.env.development', '.env.production', '.env.test', '*.pem', '*.key', '*.p12', 'id_rsa*', 'id_ed25519*'];

// Returns a clean "a/b/c" path, or null if it could point outside the shared root.
function safeRel(p) {
  if (typeof p !== 'string' || !p || p.length > 1024 || p.includes('\0')) return null;
  const n = p.replace(/\\/g, '/');
  if (n.startsWith('/') || /^[a-zA-Z]:/.test(n)) return null;
  if (n.split('/').some(s => s === '' || s === '.' || s === '..')) return null;
  return n;
}

function makeIgnore(root) {
  const pats = [...DEFAULT_IGNORE];
  try {
    pats.push(...fs.readFileSync(path.join(root, '.arboignore'), 'utf8').split(/\r?\n/)
      .map(s => s.trim().replace(/\/$/, '')).filter(s => s && !s.startsWith('#')));
  } catch {}
  const res = pats.map(p => new RegExp('^' + p.split('*').map(s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$'));
  // shortcut: a pattern matches one path segment (dist, *.log), not "src/*.js"; enough for a hackathon.
  return rel => rel.split('/').some(seg => res.some(r => r.test(seg)));
}

module.exports = { safeRel, makeIgnore };
