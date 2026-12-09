import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import WebSocket from 'ws';
import { host } from '../src/host.ts';
import { join } from '../src/client.ts';
import { safeRel, makeIgnore } from '../src/paths.ts';
import { newCode, channel } from '../src/secure.ts';
import type { Msg } from '../src/protocol.ts';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'arbo-'));
const quiet = () => {};
const read = (f: string) => fs.existsSync(f) && fs.readFileSync(f, 'utf8');
async function until(fn: () => boolean, what: string, ms = 5000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise(r => setTimeout(r, 50))) if (fn()) return;
  assert.fail(`délai dépassé : ${what}`);
}
const closed = (ws: WebSocket) => new Promise<number>(r => ws.on('close', code => r(code)));
const next = (ws: WebSocket, type: string) =>
  new Promise<Msg>(r => ws.on('message', raw => { const m = JSON.parse(raw.toString()); if (m.type === type) r(m); }));
// Opens a local board page's socket the way the browser does (same Origin, token from the URL).
function openBoard(url: string, { token = new URL(url).searchParams.get('t'), origin = new URL(url).origin } = {}) {
  const ws = new WebSocket(url.replace('http', 'ws').replace(/\/\?.*/, ''), { origin });
  const init = next(ws, 'init');
  ws.on('open', () => ws.send(JSON.stringify({ type: 'board', token })));
  return Object.assign(ws, { init });
}

test('safeRel refuse les chemins qui sortent du dossier', () => {
  for (const bad of ['../x', '/etc/passwd', 'a/../../x', 'C:\\x', 'a//b', '', 42]) assert.equal(safeRel(bad), null);
  assert.equal(safeRel('src\\app.js'), 'src/app.js');
});

test('les secrets et la config git/éditeur ne sont jamais partagés', () => {
  const ignored = makeIgnore(tmp());
  for (const p of ['.env', '.env.local', 'api/.env.production', 'certs/server.key', 'a.pem', '.git/hooks/pre-commit', '.vscode/tasks.json'])
    assert.ok(ignored(p), p);
  for (const p of ['src/app.js', '.env.example', 'README.md']) assert.ok(!ignored(p), p);
});

test('canal chiffré : illisible sans le code, rejeu et altération détectés', () => {
  const code = newCode(), nc = crypto.randomBytes(16), nh = crypto.randomBytes(16);
  const client = channel(code, nc, nh, false), hostSide = channel(code, nh, nc, true);
  const frame = client.seal({ type: 'put', data: 'secret-du-projet' });
  assert.ok(!frame.includes('secret-du-projet'));
  assert.deepEqual(hostSide.open(frame), { type: 'put', data: 'secret-du-projet' });
  assert.throws(() => hostSide.open(frame), 'rejeu');
  const tampered = Buffer.from(client.seal({ a: 1 })); tampered[0]! ^= 1;
  assert.throws(() => hostSide.open(tampered), 'altération');
  assert.throws(() => channel(newCode(), nh, nc, true).open(client.seal({ a: 1 })), 'mauvais code');
});

test('hôte + 2 clients : synchro live, refus, sécurité, tableau', async t => {
  const [a, b, c] = [tmp(), tmp(), tmp()];
  fs.writeFileSync(path.join(a, 'hello.txt'), 'salut');
  fs.writeFileSync(path.join(a, '.env'), 'API_KEY=secret');
  fs.writeFileSync(path.join(b, 'local-only.txt'), 'de bob');
  const asked: string[] = [];
  const h = await host(a, { port: 0, name: 'Alice', approve: (who, cb) => { asked.push(who.name); cb(who.name !== 'Intrus'); }, log: quiet });
  const addr = `127.0.0.1:${h.port}`;
  const bobLog: string[] = [];
  const bob = join(addr, b, { name: 'Bob', code: h.code, log: l => bobLog.push(l) });
  const chloe = join(addr, c, { name: 'Chloé', code: h.code, log: quiet });
  t.after(() => { bob.close(); chloe.close(); h.close(); });

  await until(() => read(path.join(b, 'hello.txt')) === 'salut', 'synchro initiale');
  assert.ok(!fs.existsSync(path.join(b, '.env')), '.env jamais envoyé');
  await until(() => read(path.join(a, 'local-only.txt')) === 'de bob', 'fichier local envoyé, pas supprimé');
  await until(() => read(path.join(c, 'local-only.txt')) === 'de bob', 'rediffusion');

  fs.mkdirSync(path.join(b, 'src'));
  fs.writeFileSync(path.join(b, 'src', 'app.js'), 'v1');
  await until(() => read(path.join(c, 'src', 'app.js')) === 'v1', 'client -> hôte -> autre client');

  fs.writeFileSync(path.join(a, 'hello.txt'), 'modifié');
  await until(() => read(path.join(b, 'hello.txt')) === 'modifié' && read(path.join(c, 'hello.txt')) === 'modifié', 'modif de l\'hôte');

  fs.rmSync(path.join(c, 'src'), { recursive: true });
  await until(() => !fs.existsSync(path.join(a, 'src', 'app.js')) && !fs.existsSync(path.join(b, 'src', 'app.js')), 'suppression');

  // Refused by the host.
  const intrusLog: string[] = [];
  await closed(join(addr, tmp(), { name: 'Intrus', code: h.code, log: l => intrusLog.push(l) }));
  assert.ok(asked.includes('Intrus'));
  assert.ok(intrusLog.some(l => l.includes('refusé par l\'hôte')), intrusLog.join(' | '));

  // Wrong code: cut off before the host is even asked.
  const pirateDir = tmp();
  const pirate = join(addr, pirateDir, { name: 'Pirate', code: newCode(), log: quiet });
  assert.equal(await closed(pirate), 4001);
  assert.ok(!asked.includes('Pirate'), 'l\'hôte n\'est jamais sollicité');
  assert.deepEqual(fs.readdirSync(pirateDir), [], 'aucun fichier reçu');

  // Plain-text hello without the handshake is refused.
  const raw = new WebSocket(`ws://${addr}`);
  raw.on('open', () => raw.send(JSON.stringify({ type: 'hello', name: 'Curieux' })));
  assert.equal(await closed(raw), 4000);

  // Host board: local only, needs the token and our own Origin.
  assert.match(h.boardUrl, /^http:\/\/127\.0\.0\.1:/);
  await closed(openBoard(h.boardUrl, { token: 'faux' })); // would time out if let in
  await closed(openBoard(h.boardUrl, { origin: 'https://site-malveillant.example' }));
  const board = openBoard(h.boardUrl);
  const init = await board.init;
  assert.equal(init.me.name, 'Alice');
  assert.deepEqual(init.files.sort(), ['hello.txt', 'local-only.txt']);

  // Bob's board is served on his machine and relayed through the encrypted link; drawings reach Alice.
  const bobUrl = bobLog.join('\n').match(/http:\/\/127\.0\.0\.1:\d+\/\?t=\w+/)![0];
  const bobBoard = openBoard(bobUrl);
  assert.equal((await bobBoard.init).me.name, 'Bob');
  const drawn = next(board, 'draw');
  bobBoard.send(JSON.stringify({ type: 'draw', id: 's1', pts: [[1, 2], [3, 4]] }));
  const stroke = await drawn;
  assert.deepEqual(stroke.pts, [[1, 2], [3, 4]]);
  assert.equal(stroke.name, 'Bob');
  const erased = next(board, 'erase');
  bobBoard.send(JSON.stringify({ type: 'erase', ids: [stroke.id, 'inexistant'] }));
  assert.deepEqual((await erased).ids, [stroke.id]);
  board.close(); bobBoard.close();
});
