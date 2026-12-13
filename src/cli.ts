// Entry point of arbo.js: reads the command line, then runs the host, the client or the guided mode.
// The only module that reads the keyboard, prints the usage or calls process.exit.
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { createInterface } from 'node:readline/promises';
import { host, type JoinRequest } from './host.ts';
import { join } from './client.ts';
import { style as s, terminal, openInBrowser } from './term.ts';

// The one command, the same on Windows, macOS and Linux. `node` is a program, not a script,
// so PowerShell's "running scripts is disabled" never blocks it (unlike npm, npx or .ps1).
const ARBO = 'node arbo.js';

const USAGE = `${s.bold('Arbo')} : partage un dossier en direct avec ton équipe

  ${s.bold('Mode guidé')}   ${ARBO}
  ${s.bold('Héberger')}     ${ARBO} host <dossier> [--name Alice] [--port 4242]
  ${s.bold('Rejoindre')}    ${ARBO} join <ip:port> <dossier> --name Bob --code <code>

Le code est affiché par l'hôte au démarrage. Option : --max-size <Mo> (10 par défaut).`;

if (Number(process.versions.node.split('.')[0]) < 22) {
  console.error(`Arbo a besoin de Node.js 22 ou plus récent (tu as ${process.version}). Installe la version LTS depuis https://nodejs.org`);
  process.exit(1);
}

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
  console.error(`${s.red('✗')} ${(err as Error).message}\n\n${USAGE}`);
  process.exit(1);
}
const { positionals: [cmd, ...args], values: opts } = parsed;
const maxSize = Number(opts['max-size']) * 1024 * 1024; // --max-size is in MB, host() and join() take bytes
/** Prints the error and the usage, then exits: returns never, so it can stand in for a missing value. */
const fail = (text: string): never => { console.error(`${s.red('✗')} ${text}\n\n${USAGE}`); process.exit(1); };

if (!cmd && !opts.help && process.stdin.isTTY) {
  wizard().catch(() => process.exit(0)); // Ctrl+C during a question
} else if (opts.help || !cmd) {
  console.log(USAGE);
} else if (cmd === 'host') {
  runHost(args[0] ?? fail(`Indique le dossier à partager : ${ARBO} host ./mon-projet`));
} else if (cmd === 'join') {
  if (!args[0] || !args[1]) fail(`Indique l'adresse de l'hôte et ton dossier local : ${ARBO} join 192.168.1.20:4242 ./projet …`);
  runJoin(args[0]!, args[1]!,
    opts.name ?? fail('Ajoute ton nom : --name Bob'),
    opts.code ?? fail('Ajoute le code de session donné par l\'hôte : --code …'));
} else {
  fail(`Commande inconnue : ${cmd}`);
}

/**
 * Shares `dir`: starts the host, prints the invitation and the board link, asks the host about each
 * join request (one at a time, in order) and runs the commands typed in the terminal.
 */
function runHost(dir: string, name = opts.name || os.userInfo().username): void {
  const term = terminal();
  const queue: { who: JoinRequest; cb: (ok: boolean) => void }[] = []; // join requests, asked one at a time
  const askNext = () => {
    if (!queue[0]) return term.done();
    const { who } = queue[0];
    term.ask(`${s.yellow('?')} ${s.bold(who.name)} ${s.dim(`(${who.ip})`)} veut rejoindre. Accepter ? ${s.bold('[o/N]')} `);
  };

  host(dir, {
    port: Number(opts.port),
    name,
    maxSize,
    log: line => term.log(line),
    approve: (who, cb) => { queue.push({ who, cb }); if (queue.length === 1) askNext(); },
  }).then(h => {
    const root = path.resolve(dir);
    // Every IPv4 address of this machine: the first goes in the invitation, the others are shown for other networks.
    const ips = Object.values(os.networkInterfaces()).flat().filter(i => i?.family === 'IPv4' && !i.internal).map(i => i!.address);
    const invitation = (ip: string) => `${ARBO} join ${ip}:${h.port} ${path.basename(root)} --name <nom> --code ${h.code}`;
    const showJoin = () => {
      term.print(`  Invitation à envoyer à ton équipe, ${s.bold('en message privé')} :`);
      term.print(`    ${s.cyan(invitation(ips[0] ?? '<ton-ip>'))}`);
      for (const ip of ips.slice(1)) term.print(s.dim(`    (sur un autre réseau : ${ip}:${h.port})`));
      term.print(s.dim(`    Chacun la colle dans un terminal ouvert dans le dossier arbo, ou lance arbo.cmd (Windows) / sh arbo.sh (macOS, Linux), qui installe Node.js s'il manque, et choisit 2.`));
    };
    const help = () => term.print(s.dim('  Commandes : users · kick <nom> · ban <nom> · code · tableau · aide · Ctrl+C pour arrêter'));

    term.print(`\n${s.green('●')} ${s.bold('Arbo')} partage ${s.bold(path.basename(root))} ${s.dim(root)}\n`);
    showJoin();
    term.print(`\n  Tableau croquis : ${s.cyan(h.boardUrl)}  ${s.dim('(tape « tableau » pour l\'ouvrir)')}`);
    help();
    term.print('');

    term.rl.on('line', line => {
      const pending = queue.shift();
      if (pending) {
        const ok = /^(o|oui|y|yes)$/i.test(line.trim());
        term.done(); // answered: the logs that follow must not redraw the question
        if (!ok) term.log(`- ${pending.who.name} refusé`);
        pending.cb(ok);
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
  }).catch((err: NodeJS.ErrnoException) => {
    const why = err.code === 'EADDRINUSE' ? `le port ${opts.port} est déjà utilisé. Essaie --port ${Number(opts.port) + 1}` : err.message;
    console.error(`${s.red('✗')} Impossible de démarrer : ${why}`);
    process.exit(1);
  });
}

/** Joins the session at `addr` in the local folder `dir`; the process ends when the host closes the link. */
function runJoin(addr: string, dir: string, name: string, code: string): void {
  const term = terminal();
  const session = join(addr, dir, { name, code, maxSize, log: line => term.log(line) });
  session.on('error', (err: NodeJS.ErrnoException) => {
    const why = err.code === 'ECONNREFUSED' ? 'personne n\'écoute à cette adresse. Vérifie l\'IP, le port, et que l\'hôte a lancé Arbo'
      : ['ETIMEDOUT', 'EHOSTUNREACH'].includes(err.code ?? '') ? 'hôte injoignable. Êtes-vous sur le même réseau ? (les Wi-Fi publics isolent souvent les appareils)'
      : err.message;
    term.log(`✗ Connexion impossible : ${why}`);
  });
  session.on('close', () => { term.log('- Déconnecté'); process.exit(1); });
  term.rl.on('line', line => {
    const c = line.trim();
    if (c === 'tableau') session.boardUrl.then(openInBrowser);
    else if (c) term.print(s.dim('  Commandes : tableau · Ctrl+C pour quitter'));
  });
  term.rl.on('close', () => { if (process.stdin.isTTY) process.exit(0); });
}

/**
 * Guided mode: `node arbo.js` without arguments. Asks host or join, then the missing answers one by one.
 * For join, the pasted invitation is parsed for the address, the code and the folder name.
 */
async function wizard(): Promise<void> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const clean = (a: string) => {
    a = a.trim().replace(/^&\s*/, '').replace(/^["']|["']$/g, ''); // folders dropped on the window arrive quoted
    return process.platform === 'win32' ? a : a.replace(/\\(.)/g, '$1'); // macOS escapes spaces when dropping
  };
  const ask = async (question: string, fallback = '') =>
    clean(await rl.question(fallback ? `${question} ${s.dim(`[${fallback}]`)} ` : `${question} `)) || fallback;
  const me = os.userInfo().username;

  console.log(`\n${s.green('●')} ${s.bold('Arbo')} : partage un dossier en direct avec ton équipe\n`);
  console.log(`  ${s.bold('1')}  Héberger : je partage un de mes dossiers`);
  console.log(`  ${s.bold('2')}  Rejoindre : on m'a envoyé une invitation\n`);
  let choice = '';
  while (choice !== '1' && choice !== '2') choice = await ask('Ton choix (1 ou 2) :');

  if (choice === '1') {
    let dir = '';
    while (!dir) dir = await ask('Dossier à partager (glisse-le dans cette fenêtre, ou tape son chemin) :');
    const name = await ask('Ton nom :', me);
    rl.close();
    return runHost(dir, name);
  }

  const invite = await ask('Colle l\'invitation reçue (la ligne qui commence par « node arbo.js join ») :');
  let addr = invite.match(/(\S+:\d{2,5})(?=\s|$)/)?.[1] ?? '';
  let code = invite.match(/--code\s+(\S+)/)?.[1] ?? '';
  const folder = invite.match(/join\s+\S+\s+([^\s<-][^\s<]*)/)?.[1];
  while (!addr) addr = await ask('Adresse de l\'hôte (par exemple 192.168.1.20:4242) :');
  while (!code) code = await ask('Code de session :');
  const name = await ask('Ton nom :', me);
  const dir = await ask('Où mettre le dossier partagé ?', path.join(os.homedir(), 'Arbo', folder ?? 'projet'));
  rl.close();
  runJoin(addr, dir, name, code);
}
