// Shared Packers pieces: tag names, live-value hooks, and small display parts used on several screens.

import { useState } from 'react';
import { useHmi, useMessage, useSession, useTag } from '../connection';
import { isAnalog } from '../types';
import { TextPad } from '../TextPad';
import { Modal } from '../Modal';
import { LockIcon } from '../components';
import { BULK, fillingIndex, INGREDIENTS, STATE, STATIONS } from './codes';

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
  const colors = values[st(n, 'EnableColors')] === true;
  return {
    state,
    idle: state === STATE.idle,
    alarmCode: values[st(n, 'AlarmCode')],
    warningCode: values[st(n, 'WarningCode')],
    colors,
    // Ingredients this station runs: bulk only, or bulk and dyes on the color station (indexes 0-7)
    ingredients: INGREDIENTS.map((_, i) => i).filter((i) => colors || i < BULK),
    // This station's bulk valves not in Auto (handoff doc section 9: always show this clearly).
    // The dye valves are shared, so they're flagged once, by useDyesNotInAuto.
    notInAuto: notInAuto(values, n, 0, BULK),
  };
}

// The dye valves (5-8) are shared by every station, so any station's feedback will do
export function useDyesNotInAuto(): boolean {
  const { values } = useHmi();
  return notInAuto(values, STATIONS[0], BULK, INGREDIENTS.length);
}

function notInAuto(values: Record<string, unknown>, n: number, from: number, to: number): boolean {
  for (let i = from; i < to; i++) if (values[st(n, `OutFbAuto${i + 1}`)] === false) return true;
  return false;
}

// Station with colors (EnableColors), or 0 for none
export function useColorStation(): number {
  const { values } = useHmi();
  return STATIONS.find((n) => values[st(n, 'EnableColors')] === true) ?? 0;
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

// --- Manual recipe selection ------------------------------------------------------------------

// Pick a recipe from the library and send its UPC to the PLC, the same as scanning it.
// With `upc`, it re-sends that UPC instead (Reload recipe).
export function ManualUpcButton({ n, label = 'Choose recipe', upc }: { n: number; label?: string; upc?: string }) {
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
      {open && <RecipePicker title={`Choose recipe for Station ${n}`} onPick={(r) => send(r.upc)} onCancel={() => setOpen(false)} />}
    </>
  );
}

// Searchable recipe list in a dialog
function RecipePicker({ title, onPick, onCancel }: { title: string; onPick: (r: Recipe) => void; onCancel: () => void }) {
  const recipes = useRecipes();
  const [search, setSearch] = useState('');
  const [typing, setTyping] = useState(false);
  const q = search.trim().toLowerCase();
  const shown = q ? recipes.filter((r) => r.name.toLowerCase().includes(q) || r.upc.toLowerCase().includes(q)) : recipes;

  return (
    <Modal label={title} onClose={onCancel} wide>
      <div className="np-head"><span>{title}</span><span className="np-small">{shown.length} of {recipes.length}</span></div>
      <div className="list-tools picker-tools">
        <button className="search" onClick={() => setTyping(true)}>
          <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M12 12l4 4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
          {search || 'Search name or UPC'}
        </button>
        {search && <button className="secondary" onClick={() => setSearch('')}>Clear</button>}
      </div>
      <div className="list picker-list" role="listbox" aria-label="Recipes">
        {shown.map((r) => (
          <button key={r.upc} role="option" aria-selected={false} className="item" onClick={() => onPick(r)}>
            <span className="item-name">{r.name}</span>
            <span className="item-upc">{r.upc}</span>
          </button>
        ))}
        {shown.length === 0 && <p className="hint">No recipes match.</p>}
      </div>
      <div className="np-actions single"><button className="np-fn" onClick={onCancel}>Cancel</button></div>
      {typing && (
        <TextPad title="Search" initial={search} maxLength={30} allowEmpty
          onEnter={(t) => { setSearch(t); setTyping(false); }} onCancel={() => setTyping(false)} />
      )}
    </Modal>
  );
}
