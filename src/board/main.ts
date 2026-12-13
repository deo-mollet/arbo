// Sketch board page. Compiled to public/board.js by `npm run build`.
// It talks only to the local Arbo (127.0.0.1), which relays to the host. The host is the source of
// truth for strokes; the page draws its own strokes at once and receives everyone else's.
import type { BoardAction, BoardEvent, Point, Stroke, User } from '../protocol.ts';

// ---------- Helpers ----------
/** The one element matching `s` (the page is static: it is always there). */
const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!;
type Kid = Node | string | null | undefined | false;
// Builds DOM nodes; strings become text nodes, so names and paths from others can never inject HTML.
function h(tag: string, props: Record<string, any> = {}, ...kids: Kid[]): HTMLElement {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k === 'style') for (const [p, val] of Object.entries(v as Record<string, string>)) e.style.setProperty(p, val);
    else if (k.startsWith('on')) (e as any)[k] = v;
    else e.setAttribute(k, v);
  }
  e.append(...kids.filter((x): x is Node | string => x != null && x !== false));
  return e;
}
/** First letter of a name for avatars, emoji-safe. */
const initial = (name: string) => ([...name][0] || '?').toUpperCase();
/** File name without its folders. */
const base = (p: string) => p.slice(p.lastIndexOf('/') + 1);
const byName = (a: string, b: string) => a.localeCompare(b, 'fr', { sensitivity: 'base', numeric: true });
/** "il y a 3 min" from a Date.now() timestamp. */
function ago(at: number): string {
  const s = Math.round((Date.now() - at) / 1000);
  if (s < 10) return 'à l\'instant';
  if (s < 60) return `il y a ${s} s`;
  if (s < 3600) return `il y a ${Math.floor(s / 60)} min`;
  return `il y a ${Math.floor(s / 3600)} h`;
}
// SVG must be parsed as SVG: document.createElement('svg') would never render.
function svg(markup: string): Node { const t = document.createElement('template'); t.innerHTML = markup.trim(); return t.content.firstChild!; }
const avatar = (name: string, color: string, cls = 'avatar') => h('span', { class: cls, style: { background: color }, 'aria-hidden': 'true' }, initial(name));

// ---------- State ----------
/** The last change to a file, shown in the tree. */
interface Edit { user: string; color: string; verb: string; at: number }
/** Everything the page knows; the render functions read it, `handle` writes it. */
const S = {
  me: null as { name: string; color: string } | null,
  folder: '', users: [] as User[], usersKnown: false,
  strokes: new Map<string, Stroke>(),
  files: new Set<string>(),
  edits: new Map<string, Edit>(),                                         // path -> last change
  lastAction: new Map<string, { verb: string; path: string; at: number }>(), // name -> last change
  drawing: new Map<string, number>(),                                     // name -> last time they drew
  collapsed: new Set<string>(),
  mine: [] as string[],                                                   // my stroke ids, newest last (for undo)
  tool: 'pen' as 'pen' | 'eraser', size: 4,
};

// ---------- Connection ----------
const ws = new WebSocket(`ws://${location.host}`);
const send = (m: BoardAction | { type: 'board'; token: string | null }) => { if (ws.readyState === 1) ws.send(JSON.stringify(m)); };
// The token from the link proves this page was opened from the terminal, not by another site.
ws.onopen = () => send({ type: 'board', token: new URLSearchParams(location.search).get('t') });
ws.onclose = () => {
  setState('off', 'Hors ligne');
  showOverlay(S.me
    ? ['Connexion perdue', 'Arbo ne tourne plus dans ton terminal, ou l\'hôte a fermé la session. Relance Arbo, puis recharge cette page.']
    : ['Ce lien ne fonctionne plus', 'Le lien du tableau change à chaque lancement d\'Arbo. Ouvre celui affiché dans ton terminal.']);
};
ws.onmessage = e => handle(JSON.parse(e.data) as BoardEvent);

/** Applies one event from the host to the state and the screen. */
function handle(m: BoardEvent): void {
  switch (m.type) {
    case 'init':
      S.me = m.me; S.folder = m.folder;
      S.strokes = new Map(m.strokes.map(s => [s.id, s]));
      m.files.forEach(f => S.files.add(f));
      document.documentElement.style.setProperty('--me', m.me.color);
      $('#folder').textContent = m.folder;
      document.title = `${m.folder} — Arbo`;
      setState('live', `En direct, tu es ${m.me.name}`);
      resize(); renderTree(); renderTeam();
      break;
    case 'draw':
      addPts(m.id, m.color, m.w, m.pts);
      S.drawing.set(m.name, Date.now());
      scheduleTeam();
      break;
    case 'erase':
      m.ids.forEach(id => S.strokes.delete(id)); redraw();
      break;
    case 'clear':
      S.strokes.clear(); S.mine = []; redraw();
      toast(m.name === S.me?.name ? 'Tableau effacé' : `${m.name} a effacé le tableau`);
      break;
    case 'cursor':
      moveCursor(m);
      break;
    case 'presence': {
      const before = new Set(S.users.map(u => u.name));
      if (S.usersKnown) {
        for (const u of m.users) if (!before.has(u.name)) toast(`${u.name} a rejoint la session`);
        for (const n of before) if (!m.users.some(u => u.name === n)) toast(`${n} a quitté la session`);
      }
      S.usersKnown = true;
      S.users = m.users;
      for (const n of cursors.keys()) if (!m.users.some(u => u.name === n)) moveCursor({ name: n, gone: true });
      renderTeam();
      break;
    }
    case 'activity': {
      const existed = S.files.has(m.path);
      let verb: string;
      if (m.op === 'put') {
        verb = existed ? 'a modifié' : 'a ajouté';
        S.files.add(m.path);
        S.edits.set(m.path, { user: m.user, color: m.color, verb: existed ? 'modifié' : 'ajouté', at: Date.now() });
      } else {
        verb = 'a supprimé';
        for (const f of [...S.files]) if (f === m.path || f.startsWith(m.path + '/')) { S.files.delete(f); S.edits.delete(f); }
      }
      S.lastAction.set(m.user, { verb, path: m.path, at: Date.now() });
      renderTree(); renderTeam();
      logActivity(m.user, m.color, verb, m.path);
      break;
    }
  }
}

/** Connection badge in the header. */
function setState(cls: string, text: string) { const el = $('#state'); el.className = `state ${cls}`; el.textContent = text; }
/** Full-page message when the link is dead or the session ended. */
function showOverlay([title, text]: [string, string]) {
  $('#ov-title').textContent = title; $('#ov-text').textContent = text; $('#overlay').hidden = false; $('#ov-reload').focus();
}
$('#ov-reload').onclick = () => location.reload();
/** Short notice in the corner, gone after 3 s. */
function toast(text: string) { const t = h('div', { class: 'toast' }, text); $('#toasts').append(t); setTimeout(() => t.remove(), 3200); }

// ---------- Drawing ----------
const canvas = $<HTMLCanvasElement>('#canvas'), ctx = canvas.getContext('2d')!;
/** Sizes the canvas to its CSS box × devicePixelRatio so lines stay sharp, then redraws. */
function resize() {
  const r = canvas.getBoundingClientRect(), dpr = devicePixelRatio || 1;
  canvas.width = r.width * dpr; canvas.height = r.height * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  redraw();
}
addEventListener('resize', resize);
/** Draws stroke `s` from point `from` on: new points are added without redrawing the board. A single point is a dot. */
function paint(s: Stroke, from = 1) {
  const p = s.pts;
  ctx.strokeStyle = ctx.fillStyle = s.color; ctx.lineWidth = s.w; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath();
  if (p.length === 1) { ctx.arc(p[0]![0], p[0]![1], s.w / 2, 0, Math.PI * 2); ctx.fill(); return; }
  ctx.moveTo(...p[from - 1]!);
  for (let i = from; i < p.length; i++) ctx.lineTo(...p[i]!);
  ctx.stroke();
}
/** Clears and draws every stroke again (after an erase, a clear or a resize). */
function redraw() { ctx.clearRect(0, 0, canvas.width, canvas.height); for (const s of S.strokes.values()) paint(s); }
/** Adds points to a stroke (created if new) and draws only the new part. */
function addPts(id: string, color: string, w: number, pts: Point[]) {
  let s = S.strokes.get(id);
  if (!s) S.strokes.set(id, s = { id, color, w, pts: [] });
  const from = Math.max(s.pts.length, 1);
  s.pts.push(...pts);
  paint(s, from);
}
/** Distance from (px, py) to the segment [a, b]. */
function distToSegment(px: number, py: number, [ax, ay]: Point, [bx, by]: Point) {
  const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}
/** Whether a circle of radius r at (x, y) touches stroke s (its width included): the eraser's hit test. */
const touches = (s: Stroke, x: number, y: number, r: number) =>
  s.pts.some((p, i) => distToSegment(x, y, p, s.pts[i + 1] ?? p) <= r + s.w / 2);

// current: id of the stroke being drawn; pending/toErase: waiting for the next send; frame: pending rAF.
let current: string | null = null, pending: Point[] = [], toErase: string[] = [], erasing = false, lastCursor = 0, frame = 0;
const pos = (e: PointerEvent): Point => { const r = canvas.getBoundingClientRect(); return [Math.round(e.clientX - r.left), Math.round(e.clientY - r.top)]; };
/** Sends the points and erasures gathered since the last frame. */
function flush() {
  frame = 0;
  if (current && pending.length) send({ type: 'draw', id: current, w: S.size, pts: pending });
  if (toErase.length) send({ type: 'erase', ids: toErase });
  pending = []; toErase = [];
}
const later = () => { frame ||= requestAnimationFrame(flush); }; // one message per frame, not per mouse event
/** Draws a point of my current stroke right away, and queues it for the host. */
function addPoint(e: PointerEvent) {
  const p = pos(e);
  addPts(`${S.me!.name}:${current}`, S.me!.color, S.size, [p]);
  pending.push(p); later();
}
/** Removes every stroke under the eraser (any author) and queues the erasure. */
function eraseAt(e: PointerEvent) {
  const [x, y] = pos(e);
  let hit = false;
  for (const s of S.strokes.values()) if (touches(s, x, y, 8)) { S.strokes.delete(s.id); toErase.push(s.id); hit = true; }
  if (hit) { redraw(); later(); }
}
canvas.onpointerdown = e => {
  if (!S.me || e.button > 0) return;
  canvas.setPointerCapture(e.pointerId);
  if (S.tool === 'eraser') { erasing = true; return eraseAt(e); }
  current = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  S.mine.push(`${S.me.name}:${current}`);
  addPoint(e);
};
canvas.onpointermove = e => {
  if (!S.me) return;
  if (current) addPoint(e); else if (erasing) eraseAt(e);
  if (Date.now() - lastCursor > 40) { lastCursor = Date.now(); const [x, y] = pos(e); send({ type: 'cursor', x, y }); }
};
canvas.onpointerup = canvas.onpointercancel = () => { flush(); current = null; erasing = false; };

/** Removes my most recent stroke still on the board (someone may have erased some already). */
function undo() {
  while (S.mine.length) {
    const id = S.mine.pop()!;
    if (S.strokes.delete(id)) { redraw(); send({ type: 'erase', ids: [id] }); return; }
  }
  toast('Aucun trait à annuler');
}
/** Downloads the board as a PNG on the paper color (the canvas itself is transparent). */
function exportPng() {
  const out = document.createElement('canvas');
  out.width = canvas.width; out.height = canvas.height;
  const o = out.getContext('2d')!;
  o.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--paper').trim();
  o.fillRect(0, 0, out.width, out.height);
  o.drawImage(canvas, 0, 0);
  out.toBlob(blob => {
    if (!blob) return;
    const stamp = new Date().toLocaleString('sv').slice(0, 16).replace(/\D/g, '');
    const a = h('a', { href: URL.createObjectURL(blob), download: `${S.folder || 'arbo'}-tableau-${stamp}.png` }) as HTMLAnchorElement;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast('Image enregistrée dans tes téléchargements');
  });
}

// ---------- Tray ----------
/** Pen or eraser; updates the buttons' pressed state for screen readers. */
function setTool(tool: typeof S.tool) {
  S.tool = tool;
  canvas.classList.toggle('eraser', tool === 'eraser');
  document.querySelectorAll<HTMLElement>('[data-tool]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.tool === tool)));
}
/** Line width in pixels; picking a size switches back to the pen. */
function setSize(size: number) {
  S.size = size; setTool('pen');
  document.querySelectorAll<HTMLElement>('[data-size]').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.size) === size)));
}
document.querySelectorAll<HTMLElement>('[data-tool]').forEach(b => { b.onclick = () => setTool(b.dataset.tool as typeof S.tool); });
document.querySelectorAll<HTMLElement>('[data-size]').forEach(b => { b.onclick = () => setSize(Number(b.dataset.size)); });
$('#undo').onclick = undo;
$('#export').onclick = exportPng;

let confirmTimer: number | undefined;
// "Tout effacer" asks for confirmation, which cancels itself after 6 s.
function askClear() { $('#clear').hidden = true; $('#confirm').hidden = false; $('#confirm-no').focus(); confirmTimer = setTimeout(cancelClear, 6000); }
function cancelClear() { clearTimeout(confirmTimer); if ($('#confirm').hidden) return; $('#confirm').hidden = true; $('#clear').hidden = false; $('#clear').focus(); }
$('#clear').onclick = askClear;
$('#confirm-no').onclick = cancelClear;
$('#confirm-yes').onclick = () => { send({ type: 'clear' }); cancelClear(); };

addEventListener('keydown', e => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); return undo(); }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === 'p') setTool('pen');
  else if (k === 'e') setTool('eraser');
  else if (k === '1' || k === '2' || k === '3') setSize([2, 4, 9][Number(k) - 1]!);
  else if (k === 'escape') { cancelClear(); togglePanel(false); }
});

// ---------- Cursors ----------
/** Other people's cursors by name; `idle` is the timer that fades one after 4 s without moving. */
const cursors = new Map<string, HTMLElement & { idle?: number }>();
/** Moves, creates or (gone) removes someone's cursor. */
function moveCursor({ name, color = '#777', x = 0, y = 0, gone }: { name: string; color?: string; x?: number; y?: number; gone?: boolean }) {
  let c = cursors.get(name);
  if (gone) { c?.remove(); cursors.delete(name); return; }
  if (!c) {
    const fill = /^#[0-9a-f]{6}$/i.test(color) ? color : '#777'; // only a plain hex color reaches the markup
    c = h('div', { class: 'cursor', 'aria-hidden': 'true' },
      svg(`<svg width="16" height="16" viewBox="0 0 16 16"><path d="M1 1l5.5 13 2-5.5 5.5-2z" fill="${fill}" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/></svg>`),
      h('span', { style: { background: color } }, name));
    $('main').append(c); cursors.set(name, c);
  }
  const el = c;
  el.style.left = x + 'px'; el.style.top = y + 'px';
  el.classList.remove('idle');
  clearTimeout(el.idle); el.idle = setTimeout(() => el.classList.add('idle'), 4000);
}

// ---------- Team ----------
let teamTimer = 0;
/** Re-renders the team list at most every 250 ms (drawing sends many events). */
const scheduleTeam = () => { teamTimer ||= setTimeout(() => { teamTimer = 0; renderTeam(); }, 250); };
/** Who is online and what they are doing; schedules itself again when a "dessine…" status expires. */
function renderTeam() {
  const now = Date.now();
  let nextExpiry = Infinity;
  $('#team').replaceChildren(...S.users.map(u => {
    const drewAt = S.drawing.get(u.name) ?? 0, drawing = now - drewAt < 2000;
    if (drawing) nextExpiry = Math.min(nextExpiry, drewAt + 2000 - now);
    const last = S.lastAction.get(u.name);
    const status = drawing ? 'dessine…' : last ? `${last.verb} ${base(last.path)}, ${ago(last.at)}` : 'connecté';
    return h('li', { class: 'person' },
      avatar(u.name, u.color),
      h('div', {},
        h('div', { class: 'who' }, u.name, u.name === S.me?.name && h('span', { class: 'tag' }, 'toi'), u.host && h('span', { class: 'tag' }, 'hôte')),
        h('div', { class: `status${drawing ? ' live' : ''}` }, status)));
  }));
  $('#team-count').textContent = S.users.length ? `${S.users.length} en ligne` : '';
  if (nextExpiry < Infinity) setTimeout(scheduleTeam, nextExpiry + 50);
}

// ---------- File tree ----------
/** A folder of the tree: subfolders by name, and the full paths of its files. */
interface Dir { dirs: Map<string, Dir>; files: string[] }
/** Turns the flat list of paths into folders. */
function buildTree(): Dir {
  const root: Dir = { dirs: new Map(), files: [] };
  for (const p of S.files) {
    let node = root;
    for (const seg of p.split('/').slice(0, -1)) {
      if (!node.dirs.has(seg)) node.dirs.set(seg, { dirs: new Map(), files: [] });
      node = node.dirs.get(seg)!;
    }
    node.files.push(p);
  }
  return root;
}
const chevron = () => svg('<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round"/></svg>');
/** One folder as a list: subfolders first (collapsible), then files, both sorted by name. */
function branch(node: Dir, prefix: string): HTMLElement {
  const ul = h('ul');
  for (const [name, child] of [...node.dirs].sort((a, b) => byName(a[0], b[0]))) {
    const path = prefix + name, open = !S.collapsed.has(path);
    const btn = h('button', { class: 'dir', type: 'button', 'aria-expanded': String(open), 'data-path': path }, chevron(), `${name}/`);
    btn.onclick = () => {
      if (open) S.collapsed.add(path); else S.collapsed.delete(path);
      renderTree();
      document.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`)?.focus();
    };
    ul.append(h('li', {}, btn, open && branch(child, path + '/')));
  }
  for (const p of node.files.sort((a, b) => byName(base(a), base(b)))) ul.append(h('li', {}, fileRow(p)));
  return ul;
}
/** A file row, with the initial of its last editor; glows in their color for 6 s after a change. */
function fileRow(p: string): HTMLElement {
  const ed = S.edits.get(p);
  const row = h('div', { class: 'file', title: ed ? `${p}\n${ed.verb} par ${ed.user}, ${ago(ed.at)}` : p }, h('span', { class: 'fname' }, base(p)));
  if (!ed) return row;
  row.append(h('span', { class: 'by', style: { background: ed.color }, 'aria-label': `${ed.verb} par ${ed.user}` }, initial(ed.user)));
  const age = Date.now() - ed.at;
  if (age < 6000) {
    row.classList.add('fresh');
    row.style.setProperty('--c', ed.color);
    row.style.animationDelay = `-${age}ms`; // re-renders continue the glow instead of restarting it
  }
  return row;
}
/** Redraws the whole tree, or the empty-folder message. */
function renderTree() {
  $('#file-count').textContent = S.files.size ? `${S.files.size} dans ${S.folder}` : '';
  $('#tree').replaceChildren(S.files.size
    ? h('div', { class: 'tree' }, branch(buildTree(), ''))
    : h('p', { class: 'empty' }, 'Le dossier est vide. Crée un fichier dans ton dossier local : il apparaîtra ici pour tout le monde.'));
}

// ---------- Activity ----------
/** Adds a line at the top of the activity feed; keeps the last 60. */
function logActivity(user: string, color: string, verb: string, path: string) {
  const log = $('#log');
  log.querySelector('.empty')?.remove();
  const at = Date.now();
  log.prepend(h('li', {},
    avatar(user, color, 'avatar small'),
    h('span', { class: 'what' }, h('strong', {}, user), ` ${verb} `, h('code', {}, path)),
    h('time', { 'data-at': String(at), datetime: new Date(at).toISOString() }, ago(at))));
  while (log.children.length > 60) log.lastChild!.remove();
}
// Keeps "il y a …" times fresh.
setInterval(() => {
  document.querySelectorAll<HTMLElement>('#log time').forEach(t => { t.textContent = ago(Number(t.dataset.at)); });
  renderTeam();
}, 15000);

// ---------- Small screens ----------
/** Opens or closes the side panel, which is a drawer on small screens. */
function togglePanel(open = !$('#panel').classList.contains('open')) {
  $('#panel').classList.toggle('open', open);
  $('#panel-toggle').setAttribute('aria-expanded', String(open));
}
$('#panel-toggle').onclick = () => togglePanel();
$('#close-panel').onclick = () => togglePanel(false);
