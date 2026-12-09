#!/usr/bin/env node
if (Number(process.versions.node.split('.')[0]) < 20) {
  console.error(`Arbo a besoin de Node.js 20 ou plus récent (tu as ${process.version}). Installe la version LTS depuis https://nodejs.org`);
  process.exit(1);
}
const os = require('node:os');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { host } = require('../src/host');
const { join } = require('../src/client');
const { style: s, terminal, openInBrowser } = require('../src/term');

const USAGE = `${s.bold('arbo')} : partage un dossier en direct avec ton équipe

${s.bold('Héberger')}   arbo host <dossier> [--name Alice] [--port 4242] [--max-size 10]
${s.bold('Rejoindre')}  arbo join <ip:port> <dossier> --name Bob --code <code>

Sans argument, Arbo pose les questions une à une.
Le code est affiché par l'hôte au démarrage.`;

let parsed;
try {
  parsed = parseArgs({
    allowPositionals: true,
    options: {
      port: { type: 'string', default: '4242' },
      name: { type: 'string' },
      code: { type: 'string' },
      'max-size': { type: 'string', default: '10' },
      help: { type: 'boolean', short: 'h' },
    },
  });
} catch (err) {
  console.error(`${s.red('✗')} ${err.message}\n\n${USAGE}`);
  process.exit(1);
}
const { positionals: [cmd, ...args], values: opts } = parsed;
const maxSize = Number(opts['max-size']) * 1024 * 1024;
const fail = text => { console.error(`${s.red('✗')} ${text}\n\n${USAGE}`); process.exit(1); };

if (!cmd && !opts.help && process.stdin.isTTY) {
  wizard().catch(() => process.exit(0)); // Ctrl+C during a question
} else if (opts.help || !cmd) {
  console.log(USAGE);
} else if (cmd === 'host') {
  if (!args[0]) fail('Indique le dossier à partager : arbo host ./mon-projet');
  runHost(args[0]);
} else if (cmd === 'join') {
  if (!args[0] || !args[1]) fail('Indique l\'adresse de l\'hôte et ton dossier local : arbo join 192.168.1.20:4242 ./projet …');
  if (!opts.name) fail('Ajoute ton nom : --name Bob');
  if (!opts.code) fail('Ajoute le code de session donné par l\'hôte : --code …');
  runJoin(args[0], args[1]);
} else {
  fail(`Commande inconnue : ${cmd}`);
}

function runHost(dir) {
  const term = terminal();
  const queue = []; // join requests, asked one at a time
  const askNext = () => {
    if (!queue.length) return term.done();
    const { who } = queue[0];
    term.ask(`${s.yellow('?')} ${s.bold(who.name)} ${s.dim(`(${who.ip})`)} veut rejoindre. Accepter ? ${s.bold('[o/N]')} `);
  };

  host(dir, {
    port: Number(opts.port),
    name: opts.name || os.userInfo().username,
    maxSize,
    log: line => term.log(line),
    approve: (who, cb) => { queue.push({ who, cb }); if (queue.length === 1) askNext(); },
  }).then(h => {
    const root = path.resolve(dir);
    const ips = Object.values(os.networkInterfaces()).flat().filter(i => i.family === 'IPv4' && !i.internal).map(i => i.address);
    const joinCmd = ip => `arbo join ${ip}:${h.port} ${path.basename(root)} --name <nom> --code ${h.code}`;
    const showJoin = () => {
      term.print(`  Invitation à envoyer à ton équipe, ${s.bold('en message privé')} :`);
      term.print(`    ${s.cyan(joinCmd(ips[0] || '<ton-ip>'))}`);
      for (const ip of ips.slice(1)) term.print(s.dim(`    (sur un autre réseau : ${ip}:${h.port})`));
      term.print(s.dim('    Pour rejoindre : lancer Arbo (double-clic sur arbo.cmd sous Windows), choisir 2 et coller cette ligne.'));
    };
    const help = () => term.print(s.dim('  Commandes : users · kick <nom> · ban <nom> · code · tableau · aide · Ctrl+C pour arrêter'));

    term.print(`\n${s.green('●')} ${s.bold('Arbo')} partage ${s.bold(path.basename(root))} ${s.dim(root)}\n`);
    showJoin();
    term.print(`\n  Tableau croquis : ${s.cyan(h.boardUrl)}  ${s.dim('(tape « tableau » pour l\'ouvrir)')}`);
    help();
    term.print('');

    term.rl.on('line', line => {
      if (queue.length) {
        const { who, cb } = queue.shift();
        const ok = /^(o|oui|y|yes)$/i.test(line.trim());
        term.done(); // answered: the logs that follow must not redraw the question
        if (!ok) term.log(`- ${who.name} refusé`);
        cb(ok);
        return askNext();
      }
      const [c, ...rest] = line.trim().split(/\s+/);
      const who = rest.join(' ');
      if (!c) return;
      if (c === 'users') term.print(`  ${h.users().map((n, i) => (i === 0 ? `${n} ${s.dim('(toi, hôte)')}` : n)).join(', ')}`);
      else if (c === 'kick') term.log(h.kick(who) ? `- ${who} expulsé` : `! Personne ne s'appelle « ${who} »`);
      else if (c === 'ban') { h.ban(who); term.log(`- ${who} banni : ses prochaines demandes seront refusées`); }
      else if (c === 'code') showJoin();
      else if (c === 'tableau') openInBrowser(h.boardUrl);
      else help();
    });
    // Ctrl+C in a terminal stops the session; without a keyboard (background), end of input does not.
    term.rl.on('close', () => { if (process.stdin.isTTY) { h.close(); process.exit(0); } });
  }).catch(err => {
    const why = err.code === 'EADDRINUSE' ? `le port ${opts.port} est déjà utilisé. Essaie --port ${Number(opts.port) + 1}` : err.message;
    console.error(`${s.red('✗')} Impossible de démarrer : ${why}`);
    process.exit(1);
  });
}

function runJoin(addr, dir) {
  const term = terminal();
  const ws = join(addr, dir, { name: opts.name, code: opts.code, maxSize, log: line => term.log(line) });
  ws.on('error', err => {
    const why = err.code === 'ECONNREFUSED' ? 'personne n\'écoute à cette adresse. Vérifie l\'IP, le port, et que l\'hôte a lancé arbo host'
      : ['ETIMEDOUT', 'EHOSTUNREACH'].includes(err.code) ? 'hôte injoignable. Êtes-vous sur le même réseau ? (les Wi-Fi publics isolent souvent les appareils)'
      : err.message;
    term.log(`✗ Connexion impossible : ${why}`);
  });
  ws.on('close', () => { term.log('- Déconnecté'); process.exit(1); });
  term.rl.on('line', line => {
    const c = line.trim();
    if (c === 'tableau') ws.boardUrl.then(openInBrowser);
    else if (c) term.print(s.dim('  Commandes : tableau · Ctrl+C pour quitter'));
  });
  term.rl.on('close', () => { if (process.stdin.isTTY) process.exit(0); });
}

// Guided mode, for a double-click on arbo.cmd or `node bin/arbo.js` without arguments.
async function wizard() {
  const rl = require('node:readline/promises').createInterface({ input: process.stdin, output: process.stdout });
  const clean = a => {
    a = a.trim().replace(/^&\s*/, '').replace(/^["']|["']$/g, ''); // folders dropped on the window arrive quoted
    return process.platform === 'win32' ? a : a.replace(/\\(.)/g, '$1'); // macOS escapes spaces when dropping
  };
  const ask = async (question, fallback) => clean(await rl.question(fallback ? `${question} ${s.dim(`[${fallback}]`)} ` : `${question} `)) || fallback || '';
  const me = os.userInfo().username;

  console.log(`\n${s.green('●')} ${s.bold('Arbo')} : partage un dossier en direct avec ton équipe\n`);
  console.log(`  ${s.bold('1')}  Héberger : je partage un de mes dossiers`);
  console.log(`  ${s.bold('2')}  Rejoindre : on m'a envoyé une invitation\n`);
  let choice;
  while (!['1', '2'].includes(choice = await ask('Ton choix (1 ou 2) :')));

  if (choice === '1') {
    let dir;
    while (!(dir = await ask('Dossier à partager (glisse-le dans cette fenêtre, ou tape son chemin) :')));
    opts.name = await ask('Ton nom :', me);
    rl.close();
    return runHost(dir);
  }

  const invite = await ask('Colle l\'invitation reçue (la ligne qui commence par « arbo join ») :');
  let addr = invite.match(/(\S+:\d{2,5})(?=\s|$)/)?.[1];
  let code = invite.match(/--code\s+(\S+)/)?.[1];
  const folder = invite.match(/join\s+\S+\s+([^\s<-][^\s<]*)/)?.[1];
  while (!addr) addr = await ask('Adresse de l\'hôte (par exemple 192.168.1.20:4242) :');
  while (!code) code = await ask('Code de session :');
  opts.name = await ask('Ton nom :', me);
  opts.code = code;
  const dir = await ask('Où mettre le dossier partagé ?', path.join(os.homedir(), 'Arbo', folder || 'projet'));
  rl.close();
  runJoin(addr, dir);
}
