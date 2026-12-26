// Hand / off / auto for each ingredient valve (handoff doc section 9). Supervisor and up.
// Hand On forces the valve open in any state, so anything not in Auto is flagged everywhere.
// Bulk valves (1-4) belong to each station. The dye valves (5-8) are shared: every station's
// OutCmd/OutFb/OutState 5-8 are the same four valves, so they're listed under every tab and work with
// colors off too (priming, flushing).

import { useState } from 'react';
import { CommandButton } from '../components';
import { useHmi } from '../connection';
import { BULK, INGREDIENTS, STATIONS } from './codes';
import { st, useDyesNotInAuto, useStation } from './ui';

const ROLE = 'supervisor';

export function OutputsScreen() {
  const [n, setN] = useState(1);
  const dyesNotInAuto = useDyesNotInAuto();
  return (
    <div className="outputs">
      <div className="tabs" role="tablist">
        {STATIONS.map((k) => <StationTab key={k} n={k} selected={k === n} onSelect={() => setN(k)} />)}
        {dyesNotInAuto && <span className="tab-note">Dye valves not in Auto</span>}
      </div>
      <section className="panel">
        <table className="hoa-table">
          <thead>
            <tr>
              <th scope="col">Valve</th>
              <th scope="col">Output</th>
              <th scope="col">Mode</th>
              <th scope="col" colSpan={3}>Set mode</th>
            </tr>
          </thead>
          <tbody>
            {INGREDIENTS.slice(0, BULK).map((ing, idx) => <ValveRow key={ing} n={n} i={idx + 1} name={ing} />)}
            <tr className="group"><th scope="rowgroup" colSpan={6}>Dye valves, shared by all stations</th></tr>
            {INGREDIENTS.slice(BULK).map((ing, idx) => <ValveRow key={ing} n={n} i={BULK + idx + 1} name={ing} />)}
          </tbody>
        </table>
        <p className="hint">Hand On opens the valve in any state, including during a batch. Return every valve to Auto when you're done.</p>
      </section>
    </div>
  );
}

function StationTab({ n, selected, onSelect }: { n: number; selected: boolean; onSelect: () => void }) {
  const { notInAuto } = useStation(n);
  return (
    <button role="tab" aria-selected={selected} className={selected ? 'tab selected' : 'tab'} onClick={onSelect}>
      Station {n}{notInAuto && <span className="tab-flag"> · not in Auto</span>}
    </button>
  );
}

function ValveRow({ n, i, name }: { n: number; i: number; name: string }) {
  const { values } = useHmi();
  const on = values[st(n, `OutState${i}`)] === true;
  const mode = values[st(n, `OutFbAuto${i}`)] === true ? 'Auto'
    : values[st(n, `OutFbHandOn${i}`)] === true ? 'Hand On'
    : values[st(n, `OutFbHandOff${i}`)] === true ? 'Hand Off' : '--';

  return (
    <tr className={mode !== 'Auto' && mode !== '--' ? 'not-auto' : ''}>
      <th scope="row">{name}</th>
      <td><span className={on ? 'lamp on' : 'lamp'} aria-hidden="true" /> {on ? 'Open' : 'Closed'}</td>
      <td className={mode === 'Auto' ? '' : 'strong'}>{mode}</td>
      <td><CommandButton tag={st(n, `OutCmdAuto${i}`)} className={mode === 'Auto' ? 'mode current' : 'mode'} minRole={ROLE}>Auto</CommandButton></td>
      <td><CommandButton tag={st(n, `OutCmdHandOff${i}`)} className={mode === 'Hand Off' ? 'mode current' : 'mode'} minRole={ROLE}>Hand Off</CommandButton></td>
      <td><CommandButton tag={st(n, `OutCmdHandOn${i}`)} className={mode === 'Hand On' ? 'mode current force' : 'mode'} minRole={ROLE} holdMs={1000}>Hand On</CommandButton></td>
    </tr>
  );
}
