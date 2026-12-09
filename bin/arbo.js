#!/usr/bin/env node
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const { parseArgs } = require('node:util');
const { host } = require('../src/host');
const { join } = require('../src/client');

const { positionals: [cmd, ...args], values: opts } = parseArgs({
  allowPositionals: true,
  options: {
    port: { type: 'string', default: '4242' },
    name: { type: 'string' },
    code: { type: 'string' },
    'max-size': { type: 'string', default: '10' },
  },
});
const maxSize = Number(opts['max-size']) * 1024 * 1024;
const HELP = 'Commandes : users | kick <nom> | ban <nom>';

if (cmd === 'host' && args[0]) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const queue = []; // join requests, asked one at a time
  const askNext = () => queue.length &&
    process.stdout.write(`? ${queue[0].who.name} (${queue[0].who.ip}) veut rejoindre. Accepter ? [o/N] `);

  host(args[0], {
    port: Number(opts.port),
    name: opts.name || 'hôte',
    maxSize,
    approve: (who, cb) => { queue.push({ who, cb }); if (queue.length === 1) askNext(); },
  }).then(h => {
    const ips = Object.values(os.networkInterfaces()).flat().filter(i => i.family === 'IPv4' && !i.internal).map(i => i.address);
    console.log(`Partage de ${path.resolve(args[0])}`);
    for (const ip of ips) console.log(`  Rejoindre : arbo join ${ip}:${h.port} <dossier> --name <nom> --code ${h.code}`);
    console.log('  Le code est secret : envoie-le en message privé, pas sur un écran ou un canal public.');
    console.log(`  Tableau croquis (sur cet ordinateur) : ${h.boardUrl}`);
    console.log(HELP);
    rl.on('line', line => {
      if (queue.length) {
        const { cb } = queue.shift();
        cb(/^(o|oui|y|yes)$/i.test(line.trim()));
        return askNext();
      }
      const [c, ...rest] = line.trim().split(/\s+/);
      const who = rest.join(' ');
      if (c === 'users') console.log(h.users().join(', '));
      else if (c === 'kick') console.log(h.kick(who) ? `${who} expulsé` : `${who} introuvable`);
      else if (c === 'ban') { h.ban(who); console.log(`${who} banni`); }
      else if (c) console.log(HELP);
    });
  }).catch(err => { console.error(`Impossible de démarrer : ${err.message}`); process.exit(1); });
} else if (cmd === 'join' && args[1] && opts.name && opts.code) {
  join(args[0], args[1], { name: opts.name, code: opts.code, maxSize })
    .on('error', err => console.error(`Connexion impossible : ${err.message}`))
    .on('close', () => { console.log('Déconnecté.'); process.exit(1); });
} else {
  console.log('Usage :\n  arbo host <dossier> [--port 4242] [--name Alice] [--max-size 10]\n  arbo join <ip:port> <dossier> --name Bob --code <code donné par l\'hôte>');
  process.exit(1);
}
