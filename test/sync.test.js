const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const WebSocket = require('ws');
const { host } = require('../src/host');
const { join } = require('../src/client');
const { safeRel } = require('../src/paths');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'arbo-'));
const quiet = () => {};
const read = f => fs.existsSync(f) && fs.readFileSync(f, 'utf8');
async function until(fn, what, ms = 5000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 50))) if (fn()) return;
  assert.fail(`délai dépassé : ${what}`);
}

test('safeRel refuse les chemins qui sortent du dossier', () => {
  for (const bad of ['../x', '/etc/passwd', 'a/../../x', 'C:\\x', 'a//b', '', 42]) assert.equal(safeRel(bad), null);
  assert.equal(safeRel('src\\app.js'), 'src/app.js');
});

test('hôte + 2 clients : synchro live, refus, tableau', async t => {
  const [a, b, c] = [tmp(), tmp(), tmp()];
  fs.writeFileSync(path.join(a, 'hello.txt'), 'salut');
  fs.writeFileSync(path.join(b, 'local-only.txt'), 'de bob');
  const h = await host(a, { port: 0, name: 'Alice', approve: (who, cb) => cb(who.name !== 'Intrus'), log: quiet });
  const addr = `127.0.0.1:${h.port}`;
  const bob = join(addr, b, { name: 'Bob', log: quiet });
  const chloe = join(addr, c, { name: 'Chloé', log: quiet });
  t.after(() => { bob.close(); chloe.close(); h.close(); });

  await until(() => read(path.join(b, 'hello.txt')) === 'salut', 'synchro initiale');
  await until(() => read(path.join(a, 'local-only.txt')) === 'de bob', 'fichier local envoyé, pas supprimé');
  await until(() => read(path.join(c, 'local-only.txt')) === 'de bob', 'rediffusion');

  fs.mkdirSync(path.join(b, 'src'));
  fs.writeFileSync(path.join(b, 'src', 'app.js'), 'v1');
  await until(() => read(path.join(c, 'src', 'app.js')) === 'v1', 'client -> hôte -> autre client');

  fs.writeFileSync(path.join(a, 'hello.txt'), 'modifié');
  await until(() => read(path.join(b, 'hello.txt')) === 'modifié' && read(path.join(c, 'hello.txt')) === 'modifié', 'modif de l\'hôte');

  fs.rmSync(path.join(c, 'src'), { recursive: true });
  await until(() => !fs.existsSync(path.join(a, 'src', 'app.js')) && !fs.existsSync(path.join(b, 'src', 'app.js')), 'suppression');

  const intrus = join(addr, tmp(), { name: 'Intrus', log: quiet });
  const reason = await new Promise(r => intrus.on('message', raw => { const m = JSON.parse(raw); if (m.type === 'rejected') r(m.reason); }));
  assert.match(reason, /refusé/);

  // Board: a bad token is closed, the host token gets the file list.
  const bad = new WebSocket(`ws://${addr}`);
  bad.on('open', () => bad.send(JSON.stringify({ type: 'board', token: 'faux' })));
  await new Promise(r => bad.on('close', r));
  const board = new WebSocket(`ws://${addr}`);
  board.on('open', () => board.send(JSON.stringify({ type: 'board', token: new URL(h.boardUrl).searchParams.get('t') })));
  const init = await new Promise(r => board.on('message', raw => { const m = JSON.parse(raw); if (m.type === 'init') r(m); }));
  assert.equal(init.me.name, 'Alice');
  assert.deepEqual(init.files.sort(), ['hello.txt', 'local-only.txt']);
  board.close();
});
