#!/usr/bin/env node
const os = require('node:os');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { host } = require('../src/host');
const { join } = require('../src/client');
const { style: s, terminal, openInBrowser } = require('../src/term');

const USAGE = `${s.bold('arbo')} : partage un dossier en direct avec ton équipe

${s.bold('Héberger')}   arbo host <dossier> [--name Alice] [--port 4242] [--max-size 10]
${s.bold('Rejoindre')}  arbo join <ip:port> <dossier> --name Bob --code <code>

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

if (opts.help || !cmd) {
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
      term.print(`  Envoie cette commande à ton équipe, ${s.bold('en message privé')} :`);
      term.print(`    ${s.cyan(joinCmd(ips[0] || '<ton-ip>'))}`);
      for (const ip of ips.slice(1)) term.print(s.dim(`    (sur un autre réseau : ${ip}:${h.port})`));
      term.print(s.dim('    Sans npm link : « arbo » devient .\\arbo.cmd sur Windows, node bin/arbo.js sur macOS/Linux'));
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
