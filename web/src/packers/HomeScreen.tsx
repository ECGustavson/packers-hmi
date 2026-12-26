// Home: every station side by side, with Start/Stop for each.

import { CommandButton } from '../components';
import { useHmi } from '../connection';
import { alarmText, INGREDIENTS, isDye, scanText, STATE, STATIONS, stateText, warningText } from './codes';
import { Chip, fmt, num, st, stateClass, useIngredientSteps, useStation, useValue } from './ui';

export function HomeScreen({ onOpen }: { onOpen: (n: number) => void }) {
  return (
    <div className="home">
      {STATIONS.map((n) => <StationCard key={n} n={n} onOpen={() => onOpen(n)} />)}
    </div>
  );
}

function StationCard({ n, onOpen }: { n: number; onOpen: () => void }) {
  const { connected, values } = useHmi();
  const s = useStation(n);
  const steps = useIngredientSteps(n);
  const name = useValue(st(n, 'ActiveName'));
  const upc = useValue(st(n, 'ActiveUPC'));
  const scan = scanText(useValue(st(n, 'ScanStatus')));
  const loadPending = useValue(st(n, 'LoadPending')) === true;
  const weight = useValue(st(n, 'DisplayedWeight'));
  const motion = useValue(st(n, 'Motion')) === true;
  const fault = useValue(st(n, 'Fault')) === true;
  const batches = useValue(st(n, 'BatchCount'));
  const inAlarm = s.state === STATE.alarm;

  return (
    <section className="card">
      <div className="card-head">
        <h2>Station {n}</h2>
        <div className="chips">
          {s.colors && <Chip on>Colors</Chip>}
          <Chip on={motion}>Motion</Chip>
          <Chip on={fault} alert>Fault</Chip>
        </div>
      </div>

      <div className="recipe-line">
        <div className="recipe-name">{typeof name === 'string' && name ? name : 'No recipe loaded'}</div>
        <div className="upc">{typeof upc === 'string' && upc ? `UPC ${upc}` : ' '}</div>
      </div>

      <div className="weight">
        <span className="value">{connected ? fmt(weight) : '--'}</span>
        <span className="eu">g</span>
      </div>

      <div className="steps">
        {s.ingredients.map((i) => (
          <div key={i} className={`step ${steps[i]}${isDye(i) ? ` dye ${INGREDIENTS[i].toLowerCase()}` : ''}`}>
            <span className="step-name">{INGREDIENTS[i]}</span>
            <span className="step-amount">{steps[i] === 'unused' ? '—' : grams(values[st(n, `IngSetpoint${i + 1}`)])}</span>
          </div>
        ))}
      </div>

      <div className={stateClass(s.state)}>{connected ? stateText(s.state) : 'Unknown'}</div>

      <div className="notes">
        {s.alarmCode ? <div className="note alarm">{alarmText(s.alarmCode)}</div> : null}
        {s.warningCode ? <div className="note warning">{warningText(s.warningCode)}</div> : null}
        {s.notInAuto && <div className="note warning">Outputs not in Auto</div>}
        {loadPending ? <div className="note info">New recipe loads at next cup</div>
          : scan && <div className="note info">{scan}</div>}
      </div>
      <div className="batches">Batches {fmt(batches, 0)}</div>

      <div className="card-actions">
        {inAlarm
          ? <CommandButton tag={st(n, 'AlarmReset')}>Reset alarm</CommandButton>
          : <CommandButton tag={st(n, 'StartBatch')} className="start" holdMs={1000} disabled={!s.idle}>Start</CommandButton>}
        <CommandButton tag={st(n, 'StopBatch')} className="stop" disabled={s.idle}>Stop</CommandButton>
      </div>
      <button className="open" onClick={onOpen}>Open Station {n}</button>
    </section>
  );
}

// Whole grams, or one decimal when the setpoint has one (e.g. 1132.5)
function grams(v: unknown): string {
  const n = num(v);
  if (n === undefined) return '--';
  return Number.isInteger(Math.round(n * 10) / 10) ? n.toFixed(0) : n.toFixed(1);
}
