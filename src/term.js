const readline = require('node:readline');
const { spawn } = require('node:child_process');

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = code => s => (color ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const style = { bold: paint(1), dim: paint(2), red: paint(31), green: paint(32), yellow: paint(33), cyan: paint(36) };

// Colors a log line from its leading mark, and puts the time in front.
function format(line) {
  const t = style.dim(new Date().toLocaleTimeString('fr-FR'));
  const mark = line.trimStart()[0];
  const paintLine = { '+': style.green, '✓': style.green, '-': style.dim, '!': style.red, '✗': style.red }[mark];
  return `${t}  ${paintLine ? paintLine(line) : line}`;
}

// Terminal with a question that survives log lines: output is printed above it, typed text is kept.
function terminal() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  let asking = false;
  rl.setPrompt('');
  const clear = () => { if (process.stdout.isTTY) { readline.clearLine(process.stdout, 0); readline.cursorTo(process.stdout, 0); } };
  return {
    rl,
    print(text) { if (asking) clear(); console.log(text); if (asking) rl.prompt(true); },
    log(line) { this.print(format(line)); },
    ask(question) { asking = true; process.stdout.write('\x07'); rl.setPrompt(question); rl.prompt(); }, // \x07: bell, so the host notices
    done() { asking = false; rl.setPrompt(''); },
  };
}

function openInBrowser(url) {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]]
    : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
    : ['xdg-open', [url]];
  spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}

module.exports = { style, terminal, openInBrowser };
