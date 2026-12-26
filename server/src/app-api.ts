// The interface between the generic HMI server and a project's own server-side logic (src/app.ts).
// Use it for anything that must keep running with no screen open: heartbeats, PLC handshakes,
// data the server stores for the PLC (recipes), and requests that need more than a single tag write.

import { Role } from './roles';

export type AppContext = {
  value(name: string): unknown;                         // latest value of a tag
  write(tagPath: string, value: unknown): Promise<void>; // trusted write: skips the screens' write rule
  // Trusted writes in order, back to back (nothing else on the PLC connection in between). For handshakes.
  writeMany(items: { path: string; value: unknown }[]): Promise<void>;
  plcConnected(): boolean;
  broadcast(msg: object): void;                          // send to every open screen
  dataDir: string;                                       // folder for files that survive deploys
};

export interface App {
  start(ctx: AppContext): void;
  // Called after every complete read of all tags (Modbus). All values are from the same pass.
  onCycle?(): void;
  // A screen connected: send it anything it needs to start (e.g. the recipe list)
  onConnect?(send: (msg: object) => void): void;
  // A request the generic server doesn't know. Return true if handled; throw to reply with an error.
  handle?(msg: { type: string; [key: string]: unknown }, role: Role | null): Promise<boolean> | boolean;
}
