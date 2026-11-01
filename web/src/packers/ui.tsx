// Shared Packers pieces: tag names, live-value hooks, and small display parts used on several screens.

import { useState } from 'react';
import { useHmi, useMessage, useSession, useTag } from '../connection';
import { isAnalog } from '../types';
import { TextPad } from '../TextPad';
import { LockIcon } from '../components';
import { fillingIndex, INGREDIENTS, STATE } from './codes';

// Tag names (see server/tools/make-tags.mjs)
export const st = (n: number, member: string) => `Station${n}.${member}`;
export const gl = (member: string) => `Global.${member}`;

export function useValue(tag: string): unknown {
  return useTag(tag).value;
}

// Number from a plain or ST_Analog tag
export function num(v: unknown): number | undefined {
  if (typeof v === 'number') return v;
  if (isAnalog(v)) return v.fValue;
  return undefined;
}

export const fmt = (v: unknown, decimals = 1) => {
  const n = num(v);
  return n === undefined ? '--' : n.toFixed(decimals);
};

// --- Recipes (sent by the server, see server/src/app.ts) --------------------------------------

export type Recipe = { upc: string; name: string; setpoints: number[] };

export function useRecipes(): Recipe[] {
  return useMessage<{ recipes: Recipe[] }>('recipes')?.recipes ?? [];
}

// --- Station status ------------------------------------------------------------------------------

export function useStation(n: number) {
  const { values } = useHmi();
  const state = values[st(n, 'BatchState')];
  const autoFb = INGREDIENTS.map((_, i) => values[st(n, `OutFbAuto${i + 1}`)]);
  return {
    state,
    idle: state === STATE.idle,
    alarmCode: values[st(n, 'AlarmCode')],
    warningCode: values[st(n, 'WarningCode')],
    // Any valve not in Auto (handoff doc section 9: always show this clearly)
    notInAuto: autoFb.some((v) => v === false),
  };
}

// done / filling / pending / unused, per ingredient
export function useIngredientSteps(n: number): ('done' | 'filling' | 'pending' | 'unused')[] {
  const { values } = useHmi();
  const state = values[st(n, 'BatchState')];
  const active = INGREDIENTS.map((_, i) => values[st(n, `IngActive${i + 1}`)] === true);
  const filling = fillingIndex(state);
  return active.map((on, i) => {
    if (!on) return 'unused';
    if (i === filling) return 'filling';
    if (state === STATE.finish || (filling >= 0 && i < filling)) return 'done';
    return 'pending';
  });
}

export function stateClass(state: unknown): string {
  if (state === STATE.alarm) return 'pill alarm';
  if (fillingIndex(state) >= 0 || state === STATE.finish) return 'pill running';
  if (state === STATE.waitForCup) return 'pill waiting';
  return 'pill idle';
}

export function Chip({ on, children, alert = false }: { on: boolean; children: string; alert?: boolean }) {
  return <span className={`chip${on ? (alert ? ' alert' : ' on') : ''}`}>{children}</span>;
}

// --- Manual UPC entry --------------------------------------------------------------------------

// Sends a UPC to the PLC as if it were scanned. The PLC then looks it up through the server.
export function ManualUpcButton({ n, label = 'Enter UPC', upc }: { n: number; label?: string; upc?: string }) {
  const { connected, request } = useHmi();
  const { can, promptLogin } = useSession();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const allowed = can('operator');

  const send = async (text: string) => {
    setOpen(false);
    try { setError(''); await request({ type: 'manualUpc', station: n, upc: text }); }
    catch (err) { setError(err instanceof Error ? err.message : String(err)); }
  };

  return (
    <>
      <button className={allowed ? 'secondary' : 'secondary locked'} disabled={!connected || (upc !== undefined && !upc)}
        onClick={() => (!allowed ? promptLogin() : upc !== undefined ? send(upc) : setOpen(true))}>
        {!allowed && <LockIcon />}{label}
      </button>
      {error && <span className="msg error">{error}</span>}
      {open && <TextPad title={`UPC for Station ${n}`} maxLength={15} onEnter={send} onCancel={() => setOpen(false)} />}
    </>
  );
}
