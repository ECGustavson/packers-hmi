// Text for every code the PLC sends (handoff doc sections 4, 6, 7 and 8).
// The PLC sends numbers only; the wording lives here.

export const STATIONS = [1, 2, 3];
// Handoff doc ingredient table. 1-4 are bulk; 5-8 are dyes, which only run on the color station.
export const INGREDIENTS = ['Regular', 'Cozy', 'Neutral', 'Iso', 'Red', 'Blue', 'Yellow', 'Black'];
export const BULK = 4;
export const isDye = (idx: number) => idx >= BULK;   // idx is 0-based

// BatchState
export const STATE = { idle: 0, waitForCup: 10, finish: 100, alarm: 200 } as const;

export function stateText(state: unknown): string {
  switch (state) {
    case 0: return 'Idle';
    case 10: return 'Waiting for cup';
    case 20: return 'Filling Regular';
    case 30: return 'Filling Cozy';
    case 40: return 'Filling Neutral';
    case 50: return 'Filling Iso';
    case 60: return 'Filling Red';
    case 70: return 'Filling Blue';
    case 80: return 'Filling Yellow';
    case 90: return 'Filling Black';
    case 100: return 'Finishing';
    case 200: return 'Alarm';
    default: return typeof state === 'number' ? `State ${state}` : '--';
  }
}

// Which ingredient (0-7) is filling, or -1. States 20-90 fill ingredients 1-8.
export function fillingIndex(state: unknown): number {
  return typeof state === 'number' && state >= 20 && state <= 90 && state % 10 === 0 ? state / 10 - 2 : -1;
}

const ALARMS: Record<number, string> = {
  1: 'Invalid state',
  2: 'Scale fault (SCT error or comms lost)',
  3: 'Control power off / E-stop',
  4: 'Solenoid power lost',
  301: 'No bulk ingredient active (Regular, Cozy, Neutral or Iso)',
  311: 'Fill timeout: Regular',
  312: 'Fill timeout: Cozy',
  313: 'Fill timeout: Neutral',
  314: 'Fill timeout: Iso',
  315: 'Fill timeout: Red',
  316: 'Fill timeout: Blue',
  317: 'Fill timeout: Yellow',
  318: 'Fill timeout: Black',
  319: 'No flow',
  320: 'Step timeout (settle or tare hung)',
  330: 'Cup removed during fill',
  340: 'Overfill',
};

const WARNINGS: Record<number, string> = {
  350: 'Preact not adjusted: overrun outside limits',
  360: 'Ingredient outside tolerance',
};

export const alarmText = (code: unknown) => codeText(ALARMS, code, 'Alarm');
export const warningText = (code: unknown) => codeText(WARNINGS, code, 'Warning');

function codeText(table: Record<number, string>, code: unknown, kind: string): string {
  if (typeof code !== 'number' || code === 0) return '';
  return table[code] ?? `${kind} ${code}`;
}

// ScanStatus. Never stops a batch.
export function scanText(code: unknown): string {
  switch (code) {
    case 410: return 'Bad scan, try again';
    case 420: return 'Recipe lookup timed out';
    case 430: return 'UPC not found';
    case 440: return 'New recipe loads at next cup';
    default: return '';
  }
}

// ZeroResult
export function zeroText(code: unknown): string {
  switch (code) {
    case 0: return 'Zero OK';
    case 1: return 'Zero rejected: incorrect command';
    case 2: return 'Zero rejected: bad data';
    case 3: return 'Zero rejected: not allowed';
    case 4: return 'Zero rejected: does not exist';
    case 98: return 'Zero not allowed (station must be Idle, no calibration running)';
    case 99: return 'Scale did not respond to zero';
    default: return '';
  }
}

// Calibration prompt (section 7), checked top to bottom
export function calPrompt(step: unknown, status: unknown, waitDevice: unknown): string {
  if (typeof step === 'number' && step >= 90) return 'Cancelling…';
  if (waitDevice === true) return 'Please wait…';
  if (step === 40) return 'Empty the scale, then press Next';
  if (step === 50) return 'Load the test weight, then press Next';
  if (step === 0 && status === 2) return 'Calibration complete';
  if (step === 0 && status === 3) return 'Calibration failed';
  return '';
}

export function calErrorText(code: unknown): string {
  switch (code) {
    case 0: return '';
    case 1: return 'Cancelled by operator';
    case 2: return 'Scale indicator did not respond';
    case 3: return 'Start not allowed: every station must be Idle, comms up, no zero running, and a valid scale and weight';
    case 11: return 'Indicator rejected a command: incorrect';
    case 12: return 'Indicator rejected a command: bad data';
    case 13: return 'Indicator rejected a command: not allowed';
    case 14: return 'Indicator rejected a command: does not exist';
    case 41: return 'Zero acquisition error';
    case 51: return 'Span acquisition / calibration error';
    default: return typeof code === 'number' ? `Error ${code}` : '';
  }
}
