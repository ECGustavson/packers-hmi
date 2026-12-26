// Builds server/modbus-tags.json from the PLC's tag export (handoff doc section 2).
//
// Productivity Suite assigns HmiStation addresses itself, and reassigns all of them when a member is
// added, so the addresses come from the export, never from this file. After any PLC tag change:
//   1. Productivity Suite: export tags, Basic, CSV  ->  save over plc/ExportTags_basic.csv
//   2. node tools/make-tags.mjs                         (from the server folder)
//   3. Commit both files, restart the server.
// Another export file:  node tools/make-tags.mjs path/to/ExportTags_basic.csv
//
// Tag names:
//   Global.<Member>                    HmiGlobal.<Member>
//   Station<n>.<Member>                HmiStation(n).<Member>
//   Station<n>.<Member><i>             HmiStation(n).<Member>(i), i = 1..8 (handoff doc ingredient table)
//
// What lives here is only what the export can't say: which members the HMI uses, which the SCREENS may
// write, and the range and units of numbers shown as ST_Analog. The script stops with an error if a member
// listed here is missing from the export or has no address (what you get when HmiStation addresses were
// cleared for a struct change and not reassigned). Members in the export that aren't listed here are
// left out, with a warning.
//
// "writable" means the screens may write it. Members only the HMI server writes (heartbeat, recipe-lookup
// replies, manual UPC) stay read-only here; the server writes them directly.
//
// The setting ranges are wide placeholders: tighten them to sensible operator limits. The PLC should still
// check everything it receives.

import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';

const STATIONS = 3;          // stations in use (the PLC has 6 slots)
const INGREDIENTS = 8;       // 1-4 bulk, 5-8 dyes

const here = path.dirname(fileURLToPath(import.meta.url));
const csvFile = path.resolve(process.argv[2] ?? path.join(here, '..', '..', 'plc', 'ExportTags_basic.csv'));
const outFile = path.join(here, '..', 'modbus-tags.json');

const g = (min, max) => ({ min, max, eu: 'g' });
const s = (min, max) => ({ min, max, eu: 's' });
const ms = (min, max) => ({ min, max, eu: 'ms' });

// --- What the HMI uses ------------------------------------------------------------------------
// member: { w: screens may write, a: analog range and units }

const GLOBAL = {
  CommsOK: {}, ControlPowerOK: {}, SolenoidsOK: {},
  CalStart: { w: true }, CalNext: { w: true }, CalCancel: { w: true },
  CalWaitDevice: {}, CalActive: {},

  WatchdogWord: {},                                      // written by the HMI server
  ZeroLimit: { w: true, a: g(0, 10000) },
  MinCupWeight: { w: true, a: g(0, 10000) },
  MaxCupWeight: { w: true, a: g(0, 10000) },
  PosPreLimit: { w: true, a: g(0, 1000) },
  NegPreLimit: { w: true, a: g(-1000, 0) },
  OverfillLimit: { w: true, a: g(0, 10000) },
  MinFlowDelta: { w: true, a: g(0, 1000) },
  FlowWindowTime: { w: true, a: s(0, 3600) },
  DwellTime: { w: true, a: s(0, 3600) },
  FillTimeout: { w: true, a: s(0, 3600) },
  StepTimeout: { w: true, a: s(0, 3600) },
  HmiResponseTimeout: { w: true, a: s(0, 3600) },
  HmiCommTimeout: { w: true, a: s(0, 3600) },
  CalStepTimeout: { w: true, a: ms(0, 600000) },
  CalScaleIdx: { w: true, a: { min: 1, max: 4, eu: '' } },
  CalSpanWeight: { w: true, a: g(1, 100000) },
  CalStep: {}, CalStatus: {}, CalError: {}, CalState: {},
};

// arr: member has an ingredient index (1..INGREDIENTS)
const STATION = {
  // coils
  StartBatch: { w: true }, StopBatch: { w: true }, AlarmReset: { w: true }, CycleReset: { w: true },
  ZeroCmd: { w: true },
  TareCmd: { w: true },                                  // reserved: the PLC doesn't act on it yet
  Motion: {}, Fault: {},
  IngActive: { arr: true }, IngCall: { arr: true },
  AutoCalcEnable: { arr: true, w: true },
  EnableTimeAlarms: { w: true },
  ManualSubmit: {},                                      // written by the HMI server
  LoadPending: {},
  OutCmdAuto: { arr: true, w: true }, OutCmdHandOn: { arr: true, w: true }, OutCmdHandOff: { arr: true, w: true },
  OutFbAuto: { arr: true }, OutFbHandOn: { arr: true }, OutFbHandOff: { arr: true },
  OutState: { arr: true },
  EnableColors: {},
  EnableColorsCmd: { w: true },

  // holding registers
  BatchState: {}, AlarmCode: {}, WarningCode: {}, BatchCount: {}, AlarmCount: {},
  DisplayedWeight: { a: g(0, 10000) }, GrossWeight: { a: g(0, 10000) },
  NetWeight: { a: g(0, 10000) }, TareWeight: { a: g(0, 10000) },
  ZeroResult: {},
  IngSetpoint: { arr: true, a: g(0, 10000) },
  IngActual: { arr: true, a: g(0, 10000) },
  IngOverrun: { arr: true, a: g(-10000, 10000) },
  IngVariance: { arr: true, a: g(0, 10000) },
  Preact: { arr: true, w: true, a: g(0, 1000) },         // minimum 0 (handoff doc section 5)
  Tolerance: { arr: true, w: true, a: g(0, 1000) },
  RequestSeq: {},
  PendingSetpoint: { arr: true },                        // written by the HMI server
  ResponseFound: {}, ResponseSeq: {},                    // written by the HMI server
  ScanStatus: {}, LastSource: {},
  ActiveUPC: {}, ManualUPC: {}, RequestUPC: {},          // ManualUPC: written by the HMI server
  ActiveName: {}, PendingName: {},                       // PendingName: written by the HMI server
};

// --- Read the export ---------------------------------------------------------------------------

// Productivity System ID prefix -> tag map type. "AR1"/"AR2" in front means a 1-D/2-D array.
const TYPES = { C: 'BOOL', US16: 'UINT', S32: 'DINT', F32: 'REAL', STR: 'STRING' };
const SKIP = /^(HmiCoilDummyFiller|HmiWordDummyFiller)\b/;

function parseCsv(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const errors = [];
const warnings = [];
const rows = parseCsv(readFileSync(csvFile, 'utf8').replace(/^\uFEFF/, ''));
const header = rows[0]?.[0]?.startsWith('##') ? rows[0].map((h) => h.replace(/^##\s*/, '').trim()) : null;
if (!header) throw new Error(`${csvFile}: not a Productivity Suite tag export (no "##" header line)`);
const col = (name) => {
  const k = header.indexOf(name);
  if (k < 0) throw new Error(`${csvFile}: no "${name}" column. Export the Basic tag list as CSV.`);
  return k;
};
const C = {
  id: col('System ID'), name: col('Tag Name'), start: col('MODBUS Start Address'),
  end: col('MODBUS End Address'), chars: col('Number of Characters'),
};

// name -> { type, start, end, chars }
const exported = new Map();
for (const r of rows) {
  if (!r[0] || r[0].startsWith('##')) continue;
  const name = r[C.name];
  if (!name.startsWith('HmiGlobal.') && !name.startsWith('HmiStation(')) continue;
  if (SKIP.test(name)) continue;
  const prefix = r[C.id].replace(/^AR\d/, '').split('-')[0];
  const type = TYPES[prefix];
  if (!type) { errors.push(`${name}: unknown data type "${r[C.id]}"`); continue; }
  exported.set(name, { type, start: r[C.start].trim(), end: r[C.end].trim(), chars: Number(r[C.chars]) || 0 });
}

// --- Build ---------------------------------------------------------------------------------------

const out = {
  '// Generated': 'by tools/make-tags.mjs from plc/ExportTags_basic.csv. Re-export and re-run; don\'t edit this file.',
};
const used = new Set();

// Registers each address takes, to catch a wrong type or a missed station/element
const words = { BOOL: 1, UINT: 1, DINT: 2, REAL: 2 };

function add(tagName, plcName, spec) {
  const t = exported.get(plcName);
  used.add(plcName);
  if (!t) return errors.push(`${plcName}: missing from the export`);
  if (!/^\d{6}$/.test(t.start)) return errors.push(`${plcName}: no Modbus address (reassign HmiStation addresses and re-export)`);

  const isCoil = t.start[0] === '0';
  if (isCoil !== (t.type === 'BOOL')) return errors.push(`${plcName}: ${t.type} at ${t.start} is in the wrong address space`);
  if (!isCoil && t.start[0] !== '4') return errors.push(`${plcName}: ${t.start} isn't a coil or holding register`);

  const span = Number(t.end || t.start) - Number(t.start) + 1;
  const expected = t.type === 'STRING' ? Math.ceil(t.chars / 2) : words[t.type];
  if (span !== expected) errors.push(`${plcName}: takes ${span} address(es) ${t.start}-${t.end}, expected ${expected} for ${t.type}`);
  if (t.type === 'STRING' && !t.chars) errors.push(`${plcName}: string with no character count`);

  const e = { address: t.start };
  if (!isCoil) e.type = t.type;
  if (t.type === 'STRING') e.length = t.chars;
  if (spec.w) e.writable = true;
  if (spec.a) {
    if (t.type === 'BOOL' || t.type === 'STRING') errors.push(`${plcName}: has a range here but is ${t.type}`);
    else Object.assign(e, spec.a);
  }
  out[tagName] = e;
}

for (const [m, spec] of Object.entries(GLOBAL)) add(`Global.${m}`, `HmiGlobal.${m}`, spec);

for (let n = 1; n <= STATIONS; n++) {
  for (const [m, spec] of Object.entries(STATION)) {
    if (!spec.arr) add(`Station${n}.${m}`, `HmiStation(${n}).${m}`, spec);
    else for (let i = 1; i <= INGREDIENTS; i++) add(`Station${n}.${m}${i}`, `HmiStation(${n}).${m}(${i})`, spec);
  }
}

// Members in the export the HMI doesn't know about (new PLC members: add them above if the HMI needs them)
const unknown = new Set();
for (const name of exported.keys()) {
  if (used.has(name)) continue;
  const m = name.match(/^HmiGlobal\.(\w+)$/) ?? name.match(/^HmiStation\((\d+)\)\.(\w+)/);
  if (!m) continue;
  const member = m.length === 2 ? `HmiGlobal.${m[1]}` : `HmiStation.${m[2]}`;
  if (m.length === 3 && Number(m[1]) > STATIONS && STATION[m[2]]) continue;   // unused station slots
  unknown.add(member);
}
for (const u of unknown) warnings.push(`${u}: in the export but not used by the HMI (left out)`);

// Pattern check (handoff doc section 2): addr = base + (n-1)*stationStride + (i-1)*elementStep.
// Productivity has always laid things out this way; a break means something odd in the export.
const addrOf = (name) => Number(exported.get(name)?.start || NaN);
for (const [m, spec] of Object.entries(STATION)) {
  const name = (n, i) => `HmiStation(${n}).${m}${spec.arr ? `(${i})` : ''}`;
  const base = addrOf(name(1, 1));
  const stride = addrOf(name(2, 1)) - base;
  const step = spec.arr ? addrOf(name(1, 2)) - base : 0;
  if (!Number.isFinite(base) || !Number.isFinite(stride) || !Number.isFinite(step)) continue;
  for (let n = 1; n <= STATIONS; n++) {
    for (let i = 1; i <= (spec.arr ? INGREDIENTS : 1); i++) {
      const a = addrOf(name(n, i));
      const want = base + (n - 1) * stride + (i - 1) * step;
      if (Number.isFinite(a) && a !== want) warnings.push(`${name(n, i)}: at ${a}, pattern says ${want}`);
    }
  }
}

// Two tags on one address means the export is broken
const taken = new Map();
for (const [tag, e] of Object.entries(out)) {
  if (!e.address) continue;
  const span = e.type === 'STRING' ? Math.ceil(e.length / 2) : words[e.type ?? 'BOOL'];
  for (let k = 0; k < span; k++) {
    const key = `${e.address[0] === '0' ? 'c' : 'r'}${Number(e.address) + k}`;
    if (taken.has(key)) errors.push(`${tag} overlaps ${taken.get(key)}`);
    else taken.set(key, tag);
  }
}

for (const w of warnings) console.warn(`warning: ${w}`);
if (errors.length) {
  for (const e of errors) console.error(`error: ${e}`);
  console.error(`\n${errors.length} error(s). modbus-tags.json was NOT written.`);
  process.exit(1);
}

writeFileSync(outFile, JSON.stringify(out, null, 2) + '\n');
console.log(`Wrote ${Object.keys(out).length - 1} tags (${STATIONS} stations, ${INGREDIENTS} ingredients) from ${path.basename(csvFile)} to ${outFile}`);
