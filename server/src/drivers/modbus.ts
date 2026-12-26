// Modbus TCP driver, for PLCs without a symbol table (AutomationDirect CLICK, Productivity, etc.).
//
// The tag list comes from a JSON map (MODBUS_TAGS, default modbus-tags.json). Each entry names a tag
// the screens use and gives its Modbus address and data type. Values are read by polling:
// tags next to each other are read in one request, and only changed values are sent to the screens.
//
// Addresses use the 6-digit (or 5-digit) Modbus notation shown in most PLC software:
//   0xxxxx  coil              BOOL, writable
//   1xxxxx  discrete input    BOOL, read-only
//   3xxxxx  input register    numbers or STRING, read-only
//   4xxxxx  holding register  numbers or STRING, writable
// The remaining digits are 1-based: 400001 is the first holding register.
//
// STRING tags need "length" (max characters). Two characters per register, first character in the
// high byte (AutomationDirect's packing; MODBUS_STRING_BYTE_ORDER=low-first for PLCs that swap them).
// Plain ASCII only, which is what the PLC side can store.

import ModbusRTU from 'modbus-serial';
import { readFileSync } from 'fs';
import { Driver, DriverEvents } from './driver';

export type ModbusOptions = {
  host: string;
  port: number;
  unitId: number;
  pollMs: number;          // time between polls
  timeoutMs: number;       // per request
  lowWordFirst: boolean;   // 32-bit word order. AutomationDirect PLCs put the low word first.
  highByteFirst: boolean;  // STRING byte order. AutomationDirect puts the first character in the high byte.
  maxGap: number;          // read through unused gaps up to this size instead of sending another request
  tagsFile: string;
};

type Table = 'coil' | 'input' | 'inputRegister' | 'holding';
type DataType = 'BOOL' | 'INT' | 'UINT' | 'DINT' | 'UDINT' | 'REAL' | 'STRING';

type ModbusTag = {
  name: string;
  address: string;     // as written in the map, for error messages
  table: Table;
  offset: number;      // 0-based protocol address
  type: DataType;
  words: number;       // registers (or bits) used
  length?: number;     // STRING only: max characters
  writable: boolean;
  analog?: { min: number; max: number; eu: string };   // presented to screens as ST_Analog
};

type Block = { table: Table; start: number; count: number; tags: ModbusTag[] };

const TABLES: Record<string, Table> = { '0': 'coil', '1': 'input', '3': 'inputRegister', '4': 'holding' };
const WORDS: Record<Exclude<DataType, 'STRING'>, number> = { BOOL: 1, INT: 1, UINT: 1, DINT: 2, UDINT: 2, REAL: 2 };
const TYPES: DataType[] = ['BOOL', 'INT', 'UINT', 'DINT', 'UDINT', 'REAL', 'STRING'];
const MAX_STRING = 200;      // characters (100 registers, fits in one read request)
const RANGES: Partial<Record<DataType, [number, number]>> = {
  INT: [-32768, 32767], UINT: [0, 65535], DINT: [-2147483648, 2147483647], UDINT: [0, 4294967295],
};

const MAX_REGISTERS = 120;   // per read request (protocol limit is 125)
const MAX_BITS = 2000;       // per read request
const RECONNECT_MS = 2000;

export class ModbusDriver implements Driver {
  private client = new ModbusRTU();
  private events!: DriverEvents;
  private tags = new Map<string, ModbusTag>();   // keyed by lowercase name
  private blocks: Block[] = [];
  private lastSent = new Map<string, string>();  // last value sent per tag, to send changes only
  private connected = false;
  private queue: Promise<unknown> = Promise.resolve();
  private reportedBlocks = new Set<string>();    // read errors already logged, so the log isn't flooded

  constructor(private opts: ModbusOptions) {}

  async start(events: DriverEvents) {
    this.events = events;

    const list = loadTags(this.opts.tagsFile);   // throws on a bad map, so mistakes show at startup
    for (const tag of list) this.tags.set(tag.name.toLowerCase(), tag);
    this.blocks = buildBlocks(list, this.opts.maxGap);

    console.log(`Modbus: ${list.length} tags in ${this.blocks.length} read requests, ` +
      `${this.opts.host}:${this.opts.port} unit ${this.opts.unitId}`);
    events.onTags(list.map((t) => ({ name: t.name, writable: t.writable, isStruct: !!t.analog })));

    this.pollLoop();   // keeps trying until the PLC answers, so the server starts even if it's off
  }

  async write(path: string, value: unknown) {
    await this.writeMany([{ path, value }]);
  }

  // Writes in the order given, as one turn on the connection: no poll runs in between, so a
  // handshake goes out in a few milliseconds instead of one poll cycle per value. Registers that
  // follow each other in both the list and the PLC's address space go out as a single request
  // (e.g. 8 setpoints = 1 request). Values are all checked before anything is sent.
  async writeMany(items: { path: string; value: unknown }[]) {
    if (!this.connected) throw new Error('PLC not connected');

    const ops: { table: Table; offset: number; data: number[] | boolean }[] = [];
    for (const { path, value } of items) {
      // A plain tag, or <analog tag>.fValue (the server has already checked which member)
      const p = path.toLowerCase();
      const tag = this.tags.get(p) ?? this.tags.get(p.slice(0, p.lastIndexOf('.')));
      if (!tag) throw new Error(`Unknown tag: ${path}`);

      if (tag.table === 'coil') {
        if (typeof value !== 'boolean') throw new Error(`${tag.name} needs TRUE or FALSE`);
        ops.push({ table: 'coil', offset: tag.offset, data: value });
        continue;
      }
      const registers = encode(tag, value, this.opts);
      const last = ops[ops.length - 1];
      if (last && last.table === tag.table && Array.isArray(last.data)
          && last.offset + last.data.length === tag.offset && last.data.length + registers.length <= MAX_REGISTERS) {
        last.data.push(...registers);
      } else {
        ops.push({ table: tag.table, offset: tag.offset, data: registers });
      }
    }

    await this.exclusive(async () => {
      for (const op of ops) {
        if (typeof op.data === 'boolean') await this.client.writeCoil(op.offset, op.data);
        else if (op.data.length === 1) await this.client.writeRegister(op.offset, op.data[0]);
        else await this.client.writeRegisters(op.offset, op.data);
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Polling
  // ---------------------------------------------------------------------------

  private async pollLoop() {
    const started = Date.now();
    try {
      await this.exclusive(() => this.poll());
      this.setConnected(true);
      this.events.onCycle?.();
    } catch (err) {
      this.setConnected(false, err);
    }
    const wait = this.connected ? Math.max(0, this.opts.pollMs - (Date.now() - started)) : RECONNECT_MS;
    setTimeout(() => this.pollLoop(), wait);
  }

  private async poll() {
    if (!this.client.isOpen) {
      await this.client.connectTCP(this.opts.host, { port: this.opts.port });
      this.client.setID(this.opts.unitId);
      this.client.setTimeout(this.opts.timeoutMs);
    }

    for (const block of this.blocks) {
      let data: (number | boolean)[];
      try {
        data = await this.read(block);
      } catch (err: any) {
        // No modbusCode means a timeout or socket error: a connection problem, so give up this poll
        if (err?.modbusCode === undefined) throw err;
        // A Modbus exception (e.g. illegal address) is a mapping problem in this block; read the rest
        this.reportBlockError(block, err);
        continue;
      }
      for (const tag of block.tags) {
        this.publish(tag, decode(tag, data, tag.offset - block.start, this.opts));
      }
    }
  }

  private async read(block: Block): Promise<(number | boolean)[]> {
    switch (block.table) {
      case 'coil': return (await this.client.readCoils(block.start, block.count)).data;
      case 'input': return (await this.client.readDiscreteInputs(block.start, block.count)).data;
      case 'inputRegister': return (await this.client.readInputRegisters(block.start, block.count)).data;
      case 'holding': return (await this.client.readHoldingRegisters(block.start, block.count)).data;
    }
  }

  private publish(tag: ModbusTag, value: unknown) {
    const text = JSON.stringify(value);
    if (this.lastSent.get(tag.name) === text) return;
    this.lastSent.set(tag.name, text);
    this.events.onValue(tag.name, value);
  }

  private setConnected(connected: boolean, err?: unknown) {
    if (!connected) this.client.close(() => {});   // drop a stale socket; the next poll reconnects
    if (connected === this.connected) return;
    this.connected = connected;
    if (connected) console.log('Modbus: connected');
    else console.warn(`Modbus: connection lost (${err instanceof Error ? err.message : err}). Retrying...`);
    this.events.onStatus(connected);
  }

  private reportBlockError(block: Block, err: Error) {
    const key = `${block.table}:${block.start}`;
    if (this.reportedBlocks.has(key)) return;
    this.reportedBlocks.add(key);
    const names = block.tags.map((t) => `${t.name} (${t.address})`).join(', ');
    console.error(`Modbus: the PLC rejected a read of ${names}: ${err.message}. Check these addresses.`);
  }

  // One request at a time on the socket: writes wait for the current poll and vice versa
  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => {});
    return run;
  }
}

// ---------------------------------------------------------------------------
// Tag map
// ---------------------------------------------------------------------------

type TagEntry = {
  address?: unknown; type?: unknown; length?: unknown; writable?: unknown;
  min?: unknown; max?: unknown; eu?: unknown;
};

function loadTags(file: string): ModbusTag[] {
  const map: Record<string, TagEntry> = JSON.parse(readFileSync(file, 'utf8'));
  return Object.entries(map)
    .filter(([name]) => !name.startsWith('//'))   // keys starting with // are comments
    .map(([name, entry]) => parseTag(name, entry));
}

function parseTag(name: string, e: TagEntry): ModbusTag {
  const fail = (msg: string): never => { throw new Error(`modbus-tags: ${name}: ${msg}`); };

  // Address: "400001" style. Strings, because coil addresses start with 0.
  if (typeof e.address !== 'string' || !/^[0134]\d{4,5}$/.test(e.address)) {
    fail('address must be a 5- or 6-digit string starting with 0, 1, 3 or 4, e.g. "400001"');
  }
  const address = e.address as string;
  const table = TABLES[address[0]];
  const offset = Number(address.slice(1)) - 1;
  if (offset < 0 || offset > 65535) fail(`address ${address} is out of range`);

  const bitTable = table === 'coil' || table === 'input';
  const type = (e.type ?? (bitTable ? 'BOOL' : 'INT')) as DataType;
  if (!TYPES.includes(type)) fail(`type must be one of ${TYPES.join(', ')}`);
  if (bitTable && type !== 'BOOL') fail('coils and discrete inputs are BOOL');
  if (!bitTable && type === 'BOOL') fail('BOOL needs a coil (0xxxxx) or discrete input (1xxxxx) address');

  let length: number | undefined;
  if (type === 'STRING') {
    if (!Number.isInteger(e.length) || (e.length as number) < 1 || (e.length as number) > MAX_STRING) {
      fail(`STRING needs "length": the max number of characters, 1 to ${MAX_STRING}`);
    }
    length = e.length as number;
  } else if (e.length !== undefined) {
    fail('"length" is only for STRING');
  }
  const words = type === 'STRING' ? Math.ceil(length! / 2) : WORDS[type];
  if (offset + words > 65536) fail(`address ${address} plus ${words} registers runs past the end of the table`);

  const writable = e.writable === true;
  if (writable && (table === 'input' || table === 'inputRegister')) fail('inputs are read-only');

  // min, max or eu makes it an analog value, shown to the screens as an ST_Analog
  let analog: ModbusTag['analog'];
  if (e.min !== undefined || e.max !== undefined || e.eu !== undefined) {
    if (type === 'BOOL' || type === 'STRING') fail('min, max and eu are for numbers');
    if (typeof e.min !== 'number' || typeof e.max !== 'number' || e.min > e.max) {
      fail('analog values need numeric min and max, with min <= max');
    }
    analog = { min: e.min as number, max: e.max as number, eu: typeof e.eu === 'string' ? e.eu : '' };
  }

  return { name, address, table, offset, type, words, length, writable, analog };
}

// Group tags into as few read requests as possible
function buildBlocks(tags: ModbusTag[], maxGap: number): Block[] {
  const blocks: Block[] = [];
  const sorted = [...tags].sort((a, b) => a.table.localeCompare(b.table) || a.offset - b.offset);

  for (const tag of sorted) {
    const limit = tag.table === 'coil' || tag.table === 'input' ? MAX_BITS : MAX_REGISTERS;
    const block = blocks[blocks.length - 1];
    const end = tag.offset + tag.words;
    if (block && block.table === tag.table
      && tag.offset - (block.start + block.count) <= maxGap
      && end - block.start <= limit) {
      block.count = Math.max(block.count, end - block.start);
      block.tags.push(tag);
    } else {
      blocks.push({ table: tag.table, start: tag.offset, count: tag.words, tags: [tag] });
    }
  }
  return blocks;
}

// ---------------------------------------------------------------------------
// Value conversion
// ---------------------------------------------------------------------------

type Order = Pick<ModbusOptions, 'lowWordFirst' | 'highByteFirst'>;

function decode(tag: ModbusTag, data: (number | boolean)[], i: number, order: Order): unknown {
  const { lowWordFirst } = order;
  let value: number | boolean;

  if (tag.type === 'STRING') {
    return decodeString(data.slice(i, i + tag.words) as number[], order.highByteFirst);
  } else if (tag.type === 'BOOL') {
    value = data[i] === true;
  } else if (tag.words === 1) {
    const word = data[i] as number;
    value = tag.type === 'INT' ? (word << 16) >> 16 : word;   // INT is signed
  } else {
    const [hi, lo] = lowWordFirst ? [data[i + 1], data[i]] : [data[i], data[i + 1]];
    const buf = Buffer.alloc(4);
    buf.writeUInt16BE(hi as number, 0);
    buf.writeUInt16BE(lo as number, 2);
    value = tag.type === 'REAL' ? buf.readFloatBE(0)
      : tag.type === 'DINT' ? buf.readInt32BE(0) : buf.readUInt32BE(0);
  }

  return tag.analog
    ? { fValue: value, fMin: tag.analog.min, fMax: tag.analog.max, sEU: tag.analog.eu }
    : value;
}

function encode(tag: ModbusTag, value: unknown, order: Order): number[] {
  const { lowWordFirst } = order;

  if (tag.type === 'STRING') {
    if (typeof value !== 'string') throw new Error(`${tag.name} needs text`);
    if (value.length > tag.length!) throw new Error(`${tag.name} holds up to ${tag.length} characters`);
    if (!/^[\x20-\x7e]*$/.test(value)) throw new Error(`${tag.name} takes plain letters, numbers and symbols only`);
    return encodeString(value, tag.length!, order.highByteFirst);
  }

  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${tag.name} needs a number`);

  const range = RANGES[tag.type];
  if (range && (!Number.isInteger(value) || value < range[0] || value > range[1])) {
    throw new Error(`${tag.name} needs a whole number from ${range[0]} to ${range[1]}`);
  }
  if (tag.words === 1) return [value & 0xffff];

  const buf = Buffer.alloc(4);
  if (tag.type === 'REAL') buf.writeFloatBE(value, 0);
  else if (tag.type === 'DINT') buf.writeInt32BE(value, 0);
  else buf.writeUInt32BE(value, 0);
  const hi = buf.readUInt16BE(0);
  const lo = buf.readUInt16BE(2);
  return lowWordFirst ? [lo, hi] : [hi, lo];
}

// Two ASCII characters per register. Reading stops at the first 0 byte (unused space is 0-filled).
function decodeString(regs: number[], highByteFirst: boolean): string {
  let s = '';
  for (const r of regs) {
    const [first, second] = highByteFirst ? [(r >> 8) & 0xff, r & 0xff] : [r & 0xff, (r >> 8) & 0xff];
    if (first === 0) break;
    s += String.fromCharCode(first);
    if (second === 0) break;
    s += String.fromCharCode(second);
  }
  return s;
}

// Fills every register the tag owns, so a shorter new value clears the old text behind it
function encodeString(str: string, maxChars: number, highByteFirst: boolean): number[] {
  const regs: number[] = [];
  for (let i = 0; i < Math.ceil(maxChars / 2); i++) {
    const a = i * 2 < maxChars ? str.charCodeAt(i * 2) || 0 : 0;
    const b = i * 2 + 1 < maxChars ? str.charCodeAt(i * 2 + 1) || 0 : 0;
    regs.push(highByteFirst ? (a << 8) | b : (b << 8) | a);
  }
  return regs;
}
