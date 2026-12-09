// Messages exchanged between host, clients and board pages. See docs/protocole.md.

/** A decoded message from the network: untrusted, every field is checked where it is used. */
export type Msg = { type?: unknown; [key: string]: any };

export interface PutMsg { type: 'put'; path: string; hash: string; data: string; by?: string }
export interface DeleteMsg { type: 'delete'; path: string; by?: string }
export type FileMsg = PutMsg | DeleteMsg;

export type Point = [number, number];
export interface Stroke { id: string; color: string; w: number; pts: Point[] }
export interface User { name: string; color: string; host: boolean }

/** Messages the host sends to a board page. */
export type BoardEvent =
  | { type: 'init'; me: { name: string; color: string }; folder: string; files: string[]; strokes: Stroke[] }
  | { type: 'draw'; id: string; name: string; color: string; w: number; pts: Point[] }
  | { type: 'erase'; ids: string[] }
  | { type: 'clear'; name: string }
  | { type: 'cursor'; name: string; color?: string; x?: number; y?: number; gone?: boolean }
  | { type: 'presence'; users: User[] }
  | { type: 'activity'; user: string; color: string; op: 'put' | 'delete'; path: string };

/** Messages a board page sends. */
export type BoardAction =
  | { type: 'draw'; id: string; w: number; pts: Point[] }
  | { type: 'erase'; ids: string[] }
  | { type: 'clear' }
  | { type: 'cursor'; x: number; y: number };
