// Builds server/modbus-tags.json from the PLC handoff doc (claude/hmi-handoff.md, section 2).
// Run after changing anything here:   node tools/make-tags.mjs   (from the server folder)
//
// Tag names:
//   Global.<Member>                    HmiGlobal
//   Station<n>.<Member>                HmiStation(n)
//   Station<n>.<Member><i>             HmiStation(n) member with an ingredient index, i = 1..4
//                                      (1 Regular, 2 Cozy, 3 Neutral, 4 Iso)
//
// Addresses: addr = base + (n - 1) * stationStride + (i - 1) * elementStep
//
// "writable" means the SCREENS may write it. Members only the HMI server writes (heartbeat,
// recipe-lookup replies, manual UPC) are left read-only here; the server writes them directly.
//
// min/max/eu turn a number into an ST_Analog for SetpointEntry/AnalogReadout. The ranges on
// settings are wide placeholders: tighten them to sensible operator limits. The PLC should
// still validate everything it receives.

import { writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';

const STATIONS = 3;          // stations in use (the PLC has 6 slots)
const INGREDIENTS = 4;

const g = (min, max) => ({ min, max, eu: 'g' });
const s = (min, max) => ({ min, max, eu: 's' });
const ms = (min, max) => ({ min, max, eu: 'ms' });

// --- HmiGlobal ------------------------------------------------------------------------------
// [member, address, type, screensWrite, analog?]
const GLOBAL = [
  ['CommsOK',            '000001', 'BOOL'],
  ['ControlPowerOK',     '000002', 'BOOL'],
  ['SolenoidsOK',        '000003', 'BOOL'],
  ['CalStart',           '000004', 'BOOL', true],
  ['CalNext',            '000005', 'BOOL', true],
  ['CalCancel',          '000006', 'BOOL', true],
  ['CalWaitDevice',      '000007', 'BOOL'],
  ['CalActive',          '000008', 'BOOL'],

  ['WatchdogWord',       '400001', 'UINT'],                       // written by the HMI server
  ['ZeroLimit',          '400002', 'REAL', true, g(0, 10000)],
  ['MinCupWeight',       '400004', 'REAL', true, g(0, 10000)],
  ['MaxCupWeight',       '400006', 'REAL', true, g(0, 10000)],
  ['PosPreLimit',        '400008', 'REAL', true, g(0, 1000)],
  ['NegPreLimit',        '400010', 'REAL', true, g(-1000, 0)],
  ['OverfillLimit',      '400012', 'REAL', true, g(0, 10000)],
  ['MinFlowDelta',       '400014', 'REAL', true, g(0, 1000)],
  ['FlowWindowTime',     '400016', 'UINT', true, s(0, 3600)],
  ['DwellTime',          '400017', 'UINT', true, s(0, 3600)],
  ['FillTimeout',        '400018', 'UINT', true, s(0, 3600)],
  ['StepTimeout',        '400019', 'UINT', true, s(0, 3600)],
  ['HmiResponseTimeout', '400020', 'UINT', true, s(0, 3600)],
  ['HmiCommTimeout',     '400021', 'UINT', true, s(0, 3600)],
  ['CalStepTimeout',     '400022', 'DINT', true, ms(0, 600000)],
  ['CalScaleIdx',        '400024', 'DINT', true, { min: 1, max: 4, eu: '' }],
  ['CalSpanWeight',      '400026', 'DINT', true, g(1, 100000)],
  ['CalStep',            '400028', 'DINT'],
  ['CalStatus',          '400030', 'DINT'],
  ['CalError',           '400032', 'DINT'],
  ['CalState',           '400034', 'UINT'],
];

// --- HmiStation(n) --------------------------------------------------------------------------
// [member, station-1 address, type, stationStride, elementStep (0 = no ingredient index),
//  screensWrite, analog?, stringLength?]
const STATION = [
  // coils
  ['StartBatch',       '000100', 'BOOL', 1, 0, true],
  ['StopBatch',        '000106', 'BOOL', 1, 0, true],
  ['AlarmReset',       '000113', 'BOOL', 1, 0, true],
  ['CycleReset',       '000119', 'BOOL', 1, 0, true],
  ['ZeroCmd',          '000125', 'BOOL', 1, 0, true],
  ['TareCmd',          '000131', 'BOOL', 1, 0, true],     // reserved: the PLC doesn't act on it yet
  ['Motion',           '000137', 'BOOL', 1, 0],
  ['Fault',            '000143', 'BOOL', 1, 0],
  ['IngActive',        '000407', 'BOOL', 4, 1],
  ['IngCall',          '000431', 'BOOL', 4, 1],
  ['AutoCalcEnable',   '000455', 'BOOL', 4, 1, true],
  ['EnableTimeAlarms', '000479', 'BOOL', 1, 0, true],
  ['ManualSubmit',     '000485', 'BOOL', 1, 0],           // written by the HMI server
  ['LoadPending',      '000491', 'BOOL', 1, 0],
  ['OutCmdAuto',       '000497', 'BOOL', 4, 1, true],
  ['OutCmdHandOn',     '000521', 'BOOL', 4, 1, true],
  ['OutCmdHandOff',    '000545', 'BOOL', 4, 1, true],
  ['OutFbAuto',        '000569', 'BOOL', 4, 1],
  ['OutFbHandOn',      '000593', 'BOOL', 4, 1],
  ['OutFbHandOff',     '000617', 'BOOL', 4, 1],
  ['OutState',         '000641', 'BOOL', 4, 1],

  // holding registers
  ['BatchState',       '400100', 'UINT', 1, 0],
  ['AlarmCode',        '400116', 'UINT', 1, 0],
  ['WarningCode',      '400123', 'UINT', 1, 0],
  ['BatchCount',       '400129', 'DINT', 2, 0],
  ['AlarmCount',       '400141', 'DINT', 2, 0],
  ['DisplayedWeight',  '400153', 'REAL', 2, 0, false, g(0, 10000)],
  ['GrossWeight',      '400167', 'REAL', 2, 0, false, g(0, 10000)],
  ['NetWeight',        '400179', 'REAL', 2, 0, false, g(0, 10000)],
  ['TareWeight',       '400191', 'REAL', 2, 0, false, g(0, 10000)],
  ['ZeroResult',       '400203', 'DINT', 2, 0],
  ['IngSetpoint',      '400215', 'REAL', 8, 2, false, g(0, 10000)],
  ['IngActual',        '400263', 'REAL', 8, 2, false, g(0, 10000)],
  ['IngOverrun',       '400311', 'REAL', 8, 2, false, g(-10000, 10000)],
  ['IngVariance',      '400359', 'REAL', 8, 2, false, g(0, 10000)],
  ['Preact',           '400455', 'REAL', 8, 2, true,  g(0, 1000)],
  ['Tolerance',        '400503', 'REAL', 8, 2, true,  g(0, 1000)],
  ['RequestSeq',       '400551', 'UINT', 1, 0],
  ['PendingSetpoint',  '400557', 'REAL', 8, 2],                       // written by the HMI server
  ['ResponseFound',    '400605', 'UINT', 1, 0],                       // written by the HMI server
  ['ResponseSeq',      '400611', 'UINT', 1, 0],                       // written by the HMI server
  ['ScanStatus',       '400617', 'UINT', 1, 0],
  ['LastSource',       '400623', 'UINT', 1, 0],
  ['ActiveUPC',        '400629', 'STRING', 8, 0, false, null, 15],
  ['ManualUPC',        '400677', 'STRING', 8, 0, false, null, 15],    // written by the HMI server
  ['RequestUPC',       '400725', 'STRING', 8, 0, false, null, 15],
  ['ActiveName',       '400773', 'STRING', 15, 0, false, null, 30],
  ['PendingName',      '400863', 'STRING', 15, 0, false, null, 30],   // written by the HMI server
];

// --- Build ----------------------------------------------------------------------------------

const out = {
  '// Generated': 'by tools/make-tags.mjs from the PLC handoff doc. Edit that script, not this file.',
};

function entry(addr, type, writable, analog, length) {
  const e = { address: addr };
  if (type !== 'BOOL' || addr[0] !== '0') e.type = type;
  if (length) e.length = length;
  if (writable) e.writable = true;
  if (analog) Object.assign(e, analog);
  return e;
}

function offset(addr, by) {
  const width = addr.length;
  return String(Number(addr) + by).padStart(width, '0');
}

for (const [name, addr, type, writable, analog] of GLOBAL) {
  out[`Global.${name}`] = entry(addr, type, writable, analog);
}

for (let n = 1; n <= STATIONS; n++) {
  for (const [name, base, type, stride, step, writable, analog, length] of STATION) {
    const stationAddr = offset(base, (n - 1) * stride);
    if (step === 0) {
      out[`Station${n}.${name}`] = entry(stationAddr, type, writable, analog, length);
    } else {
      for (let i = 1; i <= INGREDIENTS; i++) {
        out[`Station${n}.${name}${i}`] = entry(offset(stationAddr, (i - 1) * step), type, writable, analog, length);
      }
    }
  }
}

const file = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'modbus-tags.json');
writeFileSync(file, JSON.stringify(out, null, 2) + '\n');
console.log(`Wrote ${Object.keys(out).length - 1} tags for ${STATIONS} stations to ${file}`);
