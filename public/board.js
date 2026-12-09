// Généré par `npm run build` depuis src/board/main.ts : ne pas modifier à la main.

// src/board/main.ts
var $ = (s) => document.querySelector(s);
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") e.className = v;
    else if (k === "style") for (const [p, val] of Object.entries(v)) e.style.setProperty(p, val);
    else if (k.startsWith("on")) e[k] = v;
    else e.setAttribute(k, v);
  }
  e.append(...kids.filter((x) => x != null && x !== false));
  return e;
}
var initial = (name) => ([...name][0] || "?").toUpperCase();
var base = (p) => p.slice(p.lastIndexOf("/") + 1);
var byName = (a, b) => a.localeCompare(b, "fr", { sensitivity: "base", numeric: true });
function ago(at) {
  const s = Math.round((Date.now() - at) / 1e3);
  if (s < 10) return "\xE0 l'instant";
  if (s < 60) return `il y a ${s} s`;
  if (s < 3600) return `il y a ${Math.floor(s / 60)} min`;
  return `il y a ${Math.floor(s / 3600)} h`;
}
function svg(markup) {
  const t = document.createElement("template");
  t.innerHTML = markup.trim();
  return t.content.firstChild;
}
var avatar = (name, color, cls = "avatar") => h("span", { class: cls, style: { background: color }, "aria-hidden": "true" }, initial(name));
var S = {
  me: null,
  folder: "",
  users: [],
  usersKnown: false,
  strokes: /* @__PURE__ */ new Map(),
  files: /* @__PURE__ */ new Set(),
  edits: /* @__PURE__ */ new Map(),
  // path -> last change
  lastAction: /* @__PURE__ */ new Map(),
  // name -> last change
  drawing: /* @__PURE__ */ new Map(),
  // name -> last time they drew
  collapsed: /* @__PURE__ */ new Set(),
  mine: [],
  // my stroke ids, newest last (for undo)
  tool: "pen",
  size: 4
};
var ws = new WebSocket(`ws://${location.host}`);
var send = (m) => {
  if (ws.readyState === 1) ws.send(JSON.stringify(m));
};
ws.onopen = () => send({ type: "board", token: new URLSearchParams(location.search).get("t") });
ws.onclose = () => {
  setState("off", "Hors ligne");
  showOverlay(S.me ? ["Connexion perdue", "Arbo ne tourne plus dans ton terminal, ou l'h\xF4te a ferm\xE9 la session. Relance Arbo, puis recharge cette page."] : ["Ce lien ne fonctionne plus", "Le lien du tableau change \xE0 chaque lancement d'Arbo. Ouvre celui affich\xE9 dans ton terminal."]);
};
ws.onmessage = (e) => handle(JSON.parse(e.data));
function handle(m) {
  switch (m.type) {
    case "init":
      S.me = m.me;
      S.folder = m.folder;
      S.strokes = new Map(m.strokes.map((s) => [s.id, s]));
      m.files.forEach((f) => S.files.add(f));
      document.documentElement.style.setProperty("--me", m.me.color);
      $("#folder").textContent = m.folder;
      document.title = `${m.folder} \u2014 Arbo`;
      setState("live", `En direct, tu es ${m.me.name}`);
      resize();
      renderTree();
      renderTeam();
      break;
    case "draw":
      addPts(m.id, m.color, m.w, m.pts);
      S.drawing.set(m.name, Date.now());
      scheduleTeam();
      break;
    case "erase":
      m.ids.forEach((id) => S.strokes.delete(id));
      redraw();
      break;
    case "clear":
      S.strokes.clear();
      S.mine = [];
      redraw();
      toast(m.name === S.me?.name ? "Tableau effac\xE9" : `${m.name} a effac\xE9 le tableau`);
      break;
    case "cursor":
      moveCursor(m);
      break;
    case "presence": {
      const before = new Set(S.users.map((u) => u.name));
      if (S.usersKnown) {
        for (const u of m.users) if (!before.has(u.name)) toast(`${u.name} a rejoint la session`);
        for (const n of before) if (!m.users.some((u) => u.name === n)) toast(`${n} a quitt\xE9 la session`);
      }
      S.usersKnown = true;
      S.users = m.users;
      for (const n of cursors.keys()) if (!m.users.some((u) => u.name === n)) moveCursor({ name: n, gone: true });
      renderTeam();
      break;
    }
    case "activity": {
      const existed = S.files.has(m.path);
      let verb;
      if (m.op === "put") {
        verb = existed ? "a modifi\xE9" : "a ajout\xE9";
        S.files.add(m.path);
        S.edits.set(m.path, { user: m.user, color: m.color, verb: existed ? "modifi\xE9" : "ajout\xE9", at: Date.now() });
      } else {
        verb = "a supprim\xE9";
        for (const f of [...S.files]) if (f === m.path || f.startsWith(m.path + "/")) {
          S.files.delete(f);
          S.edits.delete(f);
        }
      }
      S.lastAction.set(m.user, { verb, path: m.path, at: Date.now() });
      renderTree();
      renderTeam();
      logActivity(m.user, m.color, verb, m.path);
      break;
    }
  }
}
function setState(cls, text) {
  const el = $("#state");
  el.className = `state ${cls}`;
  el.textContent = text;
}
function showOverlay([title, text]) {
  $("#ov-title").textContent = title;
  $("#ov-text").textContent = text;
  $("#overlay").hidden = false;
  $("#ov-reload").focus();
}
$("#ov-reload").onclick = () => location.reload();
function toast(text) {
  const t = h("div", { class: "toast" }, text);
  $("#toasts").append(t);
  setTimeout(() => t.remove(), 3200);
}
var canvas = $("#canvas");
var ctx = canvas.getContext("2d");
function resize() {
  const r = canvas.getBoundingClientRect(), dpr = devicePixelRatio || 1;
  canvas.width = r.width * dpr;
  canvas.height = r.height * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  redraw();
}
addEventListener("resize", resize);
function paint(s, from = 1) {
  const p = s.pts;
  ctx.strokeStyle = ctx.fillStyle = s.color;
  ctx.lineWidth = s.w;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  if (p.length === 1) {
    ctx.arc(p[0][0], p[0][1], s.w / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  ctx.moveTo(...p[from - 1]);
  for (let i = from; i < p.length; i++) ctx.lineTo(...p[i]);
  ctx.stroke();
}
function redraw() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  for (const s of S.strokes.values()) paint(s);
}
function addPts(id, color, w, pts) {
  let s = S.strokes.get(id);
  if (!s) S.strokes.set(id, s = { id, color, w, pts: [] });
  const from = Math.max(s.pts.length, 1);
  s.pts.push(...pts);
  paint(s, from);
}
function distToSegment(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}
var touches = (s, x, y, r) => s.pts.some((p, i) => distToSegment(x, y, p, s.pts[i + 1] ?? p) <= r + s.w / 2);
var current = null;
var pending = [];
var toErase = [];
var erasing = false;
var lastCursor = 0;
var frame = 0;
var pos = (e) => {
  const r = canvas.getBoundingClientRect();
  return [Math.round(e.clientX - r.left), Math.round(e.clientY - r.top)];
};
function flush() {
  frame = 0;
  if (current && pending.length) send({ type: "draw", id: current, w: S.size, pts: pending });
  if (toErase.length) send({ type: "erase", ids: toErase });
  pending = [];
  toErase = [];
}
var later = () => {
  frame ||= requestAnimationFrame(flush);
};
function addPoint(e) {
  const p = pos(e);
  addPts(`${S.me.name}:${current}`, S.me.color, S.size, [p]);
  pending.push(p);
  later();
}
function eraseAt(e) {
  const [x, y] = pos(e);
  let hit = false;
  for (const s of S.strokes.values()) if (touches(s, x, y, 8)) {
    S.strokes.delete(s.id);
    toErase.push(s.id);
    hit = true;
  }
  if (hit) {
    redraw();
    later();
  }
}
canvas.onpointerdown = (e) => {
  if (!S.me || e.button > 0) return;
  canvas.setPointerCapture(e.pointerId);
  if (S.tool === "eraser") {
    erasing = true;
    return eraseAt(e);
  }
  current = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  S.mine.push(`${S.me.name}:${current}`);
  addPoint(e);
};
canvas.onpointermove = (e) => {
  if (!S.me) return;
  if (current) addPoint(e);
  else if (erasing) eraseAt(e);
  if (Date.now() - lastCursor > 40) {
    lastCursor = Date.now();
    const [x, y] = pos(e);
    send({ type: "cursor", x, y });
  }
};
canvas.onpointerup = canvas.onpointercancel = () => {
  flush();
  current = null;
  erasing = false;
};
function undo() {
  while (S.mine.length) {
    const id = S.mine.pop();
    if (S.strokes.delete(id)) {
      redraw();
      send({ type: "erase", ids: [id] });
      return;
    }
  }
  toast("Aucun trait \xE0 annuler");
}
function exportPng() {
  const out = document.createElement("canvas");
  out.width = canvas.width;
  out.height = canvas.height;
  const o = out.getContext("2d");
  o.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--paper").trim();
  o.fillRect(0, 0, out.width, out.height);
  o.drawImage(canvas, 0, 0);
  out.toBlob((blob) => {
    if (!blob) return;
    const stamp = (/* @__PURE__ */ new Date()).toLocaleString("sv").slice(0, 16).replace(/\D/g, "");
    const a = h("a", { href: URL.createObjectURL(blob), download: `${S.folder || "arbo"}-tableau-${stamp}.png` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1e3);
    toast("Image enregistr\xE9e dans tes t\xE9l\xE9chargements");
  });
}
function setTool(tool) {
  S.tool = tool;
  canvas.classList.toggle("eraser", tool === "eraser");
  document.querySelectorAll("[data-tool]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.tool === tool)));
}
function setSize(size) {
  S.size = size;
  setTool("pen");
  document.querySelectorAll("[data-size]").forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.size) === size)));
}
document.querySelectorAll("[data-tool]").forEach((b) => {
  b.onclick = () => setTool(b.dataset.tool);
});
document.querySelectorAll("[data-size]").forEach((b) => {
  b.onclick = () => setSize(Number(b.dataset.size));
});
$("#undo").onclick = undo;
$("#export").onclick = exportPng;
var confirmTimer;
function askClear() {
  $("#clear").hidden = true;
  $("#confirm").hidden = false;
  $("#confirm-no").focus();
  confirmTimer = setTimeout(cancelClear, 6e3);
}
function cancelClear() {
  clearTimeout(confirmTimer);
  if ($("#confirm").hidden) return;
  $("#confirm").hidden = true;
  $("#clear").hidden = false;
  $("#clear").focus();
}
$("#clear").onclick = askClear;
$("#confirm-no").onclick = cancelClear;
$("#confirm-yes").onclick = () => {
  send({ type: "clear" });
  cancelClear();
};
addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
    e.preventDefault();
    return undo();
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === "p") setTool("pen");
  else if (k === "e") setTool("eraser");
  else if (k === "1" || k === "2" || k === "3") setSize([2, 4, 9][Number(k) - 1]);
  else if (k === "escape") {
    cancelClear();
    togglePanel(false);
  }
});
var cursors = /* @__PURE__ */ new Map();
function moveCursor({ name, color = "#777", x = 0, y = 0, gone }) {
  let c = cursors.get(name);
  if (gone) {
    c?.remove();
    cursors.delete(name);
    return;
  }
  if (!c) {
    const fill = /^#[0-9a-f]{6}$/i.test(color) ? color : "#777";
    c = h(
      "div",
      { class: "cursor", "aria-hidden": "true" },
      svg(`<svg width="16" height="16" viewBox="0 0 16 16"><path d="M1 1l5.5 13 2-5.5 5.5-2z" fill="${fill}" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/></svg>`),
      h("span", { style: { background: color } }, name)
    );
    $("main").append(c);
    cursors.set(name, c);
  }
  const el = c;
  el.style.left = x + "px";
  el.style.top = y + "px";
  el.classList.remove("idle");
  clearTimeout(el.idle);
  el.idle = setTimeout(() => el.classList.add("idle"), 4e3);
}
var teamTimer = 0;
var scheduleTeam = () => {
  teamTimer ||= setTimeout(() => {
    teamTimer = 0;
    renderTeam();
  }, 250);
};
function renderTeam() {
  const now = Date.now();
  let nextExpiry = Infinity;
  $("#team").replaceChildren(...S.users.map((u) => {
    const drewAt = S.drawing.get(u.name) ?? 0, drawing = now - drewAt < 2e3;
    if (drawing) nextExpiry = Math.min(nextExpiry, drewAt + 2e3 - now);
    const last = S.lastAction.get(u.name);
    const status = drawing ? "dessine\u2026" : last ? `${last.verb} ${base(last.path)}, ${ago(last.at)}` : "connect\xE9";
    return h(
      "li",
      { class: "person" },
      avatar(u.name, u.color),
      h(
        "div",
        {},
        h("div", { class: "who" }, u.name, u.name === S.me?.name && h("span", { class: "tag" }, "toi"), u.host && h("span", { class: "tag" }, "h\xF4te")),
        h("div", { class: `status${drawing ? " live" : ""}` }, status)
      )
    );
  }));
  $("#team-count").textContent = S.users.length ? `${S.users.length} en ligne` : "";
  if (nextExpiry < Infinity) setTimeout(scheduleTeam, nextExpiry + 50);
}
function buildTree() {
  const root = { dirs: /* @__PURE__ */ new Map(), files: [] };
  for (const p of S.files) {
    let node = root;
    for (const seg of p.split("/").slice(0, -1)) {
      if (!node.dirs.has(seg)) node.dirs.set(seg, { dirs: /* @__PURE__ */ new Map(), files: [] });
      node = node.dirs.get(seg);
    }
    node.files.push(p);
  }
  return root;
}
var chevron = () => svg('<svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round"/></svg>');
function branch(node, prefix) {
  const ul = h("ul");
  for (const [name, child] of [...node.dirs].sort((a, b) => byName(a[0], b[0]))) {
    const path = prefix + name, open = !S.collapsed.has(path);
    const btn = h("button", { class: "dir", type: "button", "aria-expanded": String(open), "data-path": path }, chevron(), `${name}/`);
    btn.onclick = () => {
      if (open) S.collapsed.add(path);
      else S.collapsed.delete(path);
      renderTree();
      document.querySelector(`[data-path="${CSS.escape(path)}"]`)?.focus();
    };
    ul.append(h("li", {}, btn, open && branch(child, path + "/")));
  }
  for (const p of node.files.sort((a, b) => byName(base(a), base(b)))) ul.append(h("li", {}, fileRow(p)));
  return ul;
}
function fileRow(p) {
  const ed = S.edits.get(p);
  const row = h("div", { class: "file", title: ed ? `${p}
${ed.verb} par ${ed.user}, ${ago(ed.at)}` : p }, h("span", { class: "fname" }, base(p)));
  if (!ed) return row;
  row.append(h("span", { class: "by", style: { background: ed.color }, "aria-label": `${ed.verb} par ${ed.user}` }, initial(ed.user)));
  const age = Date.now() - ed.at;
  if (age < 6e3) {
    row.classList.add("fresh");
    row.style.setProperty("--c", ed.color);
    row.style.animationDelay = `-${age}ms`;
  }
  return row;
}
function renderTree() {
  $("#file-count").textContent = S.files.size ? `${S.files.size} dans ${S.folder}` : "";
  $("#tree").replaceChildren(S.files.size ? h("div", { class: "tree" }, branch(buildTree(), "")) : h("p", { class: "empty" }, "Le dossier est vide. Cr\xE9e un fichier dans ton dossier local : il appara\xEEtra ici pour tout le monde."));
}
function logActivity(user, color, verb, path) {
  const log = $("#log");
  log.querySelector(".empty")?.remove();
  const at = Date.now();
  log.prepend(h(
    "li",
    {},
    avatar(user, color, "avatar small"),
    h("span", { class: "what" }, h("strong", {}, user), ` ${verb} `, h("code", {}, path)),
    h("time", { "data-at": String(at), datetime: new Date(at).toISOString() }, ago(at))
  ));
  while (log.children.length > 60) log.lastChild.remove();
}
setInterval(() => {
  document.querySelectorAll("#log time").forEach((t) => {
    t.textContent = ago(Number(t.dataset.at));
  });
  renderTeam();
}, 15e3);
function togglePanel(open = !$("#panel").classList.contains("open")) {
  $("#panel").classList.toggle("open", open);
  $("#panel-toggle").setAttribute("aria-expanded", String(open));
}
$("#panel-toggle").onclick = () => togglePanel();
$("#close-panel").onclick = () => togglePanel(false);
