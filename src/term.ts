import readline from 'node:readline';
import { spawn } from 'node:child_process';

// Colors only in a real terminal, and never when NO_COLOR is set.
const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code: number) => (s: unknown) => (color ? `\x1b[${code}m${s}\x1b[0m` : String(s));
export const style = { bold: paint(1), dim: paint(2), red: paint(31), green: paint(32), yellow: paint(33), cyan: paint(36) };

const MARKS: Record<string, (s: unknown) => string> = { '+': style.green, '✓': style.green, '-': style.dim, '!': style.red, '✗': style.red };

/** Colors a log line from its leading mark, and puts the time in front. */
function format(line: string): string {
  const paintLine = MARKS[line.trimStart()[0] ?? ''];
  return `${style.dim(new Date().toLocaleTimeString('fr-FR'))}  ${paintLine ? paintLine(line) : line}`;
}

export interface Terminal {
  /** The readline interface: listen to 'line' for typed commands, 'close' for Ctrl+C. */
  rl: readline.Interface;
  /** Prints text as is, above the pending question. */
  print(text: string): void;
  /** Prints a status line with the time, colored by its first character. */
  log(line: string): void;
  /** Shows a question that stays at the bottom until done(); rings the bell. */
  ask(question: string): void;
  /** The question was answered: stop redrawing it. */
  done(): void;
}

/** Terminal with a question that survives log lines: output is printed above it, typed text is kept. */
export function terminal(): Terminal {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  let asking = false;
  rl.setPrompt('');
  const clear = () => { if (process.stdout.isTTY) { readline.clearLine(process.stdout, 0); readline.cursorTo(process.stdout, 0); } };
  const print = (text: string) => { if (asking) clear(); console.log(text); if (asking) rl.prompt(true); };
  return {
    rl,
    print,
    log: line => print(format(line)),
    ask(question) { asking = true; process.stdout.write('\x07'); rl.setPrompt(question); rl.prompt(); }, // \x07: bell, so the host notices
    done() { asking = false; rl.setPrompt(''); },
  };
}

/** Opens `url` in the default browser; fails silently (the link is printed anyway). */
export function openInBrowser(url: string): void {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]]
    : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
    : ['xdg-open', [url]];
  spawn(cmd as string, args as string[], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
}
