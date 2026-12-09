import crypto from 'node:crypto';
import type { Msg } from './protocol.ts';

/** 128 random bits: far too many to guess, even offline from captured traffic. */
export const newCode = (): string => crypto.randomBytes(16).toString('base64url');

/** Handshake frame: { type: 'nonce', n: base64 of 16 random bytes }, sent in clear by each side. */
export function readNonce(raw: Buffer, isBinary: boolean): Buffer | null {
  if (isBinary) return null;
  try {
    const n = Buffer.from(JSON.parse(raw.toString()).n, 'base64');
    return n.length === 16 ? n : null;
  } catch { return null; }
}

export interface Channel {
  seal(msg: object): Buffer;
  /** Throws if the frame was not sealed with the same code, in this order. */
  open(buf: Buffer): Msg;
}

// Encrypted link for one connection. The keys come from the session code and both nonces, so they
// are new for every connection; each direction has its own key and a counter as IV. Without the code
// nobody can read or forge a message, and a replayed, reordered or altered frame fails to open.
export function channel(code: string, myNonce: Buffer, theirNonce: Buffer, isHost: boolean): Channel {
  const salt = isHost ? Buffer.concat([theirNonce, myNonce]) : Buffer.concat([myNonce, theirNonce]);
  const keys = Buffer.from(crypto.hkdfSync('sha256', code, salt, 'arbo v1', 64));
  const toHost = keys.subarray(0, 32), toClient = keys.subarray(32);
  const [sendKey, recvKey] = isHost ? [toClient, toHost] : [toHost, toClient];
  let sent = 0n, received = 0n;
  const iv = (n: bigint) => { const b = Buffer.alloc(12); b.writeBigUInt64BE(n, 4); return b; };
  return {
    seal(msg) {
      const c = crypto.createCipheriv('aes-256-gcm', sendKey, iv(sent++));
      return Buffer.concat([c.update(JSON.stringify(msg)), c.final(), c.getAuthTag()]);
    },
    open(buf) {
      const d = crypto.createDecipheriv('aes-256-gcm', recvKey, iv(received++));
      d.setAuthTag(buf.subarray(-16));
      return JSON.parse(Buffer.concat([d.update(buf.subarray(0, -16)), d.final()]).toString());
    },
  };
}
