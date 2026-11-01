// One station in detail: recipe, per-ingredient results and tuning, weight, and commands.

import { AnalogEntry, CommandButton, Toggle } from '../components';
import { useHmi } from '../connection';
import { alarmText, INGREDIENTS, scanText, stateText, warningText, zeroText } from './codes';
import { Chip, fmt, ManualUpcButton, st, stateClass, useIngredientSteps, useStation, useValue } from './ui';

export function StationScreen({ n }: { n: number }) {
  const { connected, values } = useHmi();
  const s = useStation(n);
  const steps = useIngredientSteps(n);
  const v = (member: string) => values[st(n, member)];

  const name = useValue(st(n, 'ActiveName'));
  const upc = useValue(st(n, 'ActiveUPC'));
  const loadPending = useValue(st(n, 'LoadPending')) === true;
  const scan = scanText(useValue(st(n, 'ScanStatus')));
  const source = useValue(st(n, 'LastSource'));
  const zeroResult = useValue(st(n, 'ZeroResult'));

  return (
    <div className="station">
      <section className="panel">
        <div className="recipe-head">
          <div className="recipe-title">
            <div className="label">Recipe</div>
            <div className="recipe-name big">{typeof name === 'string' && name ? name : 'No recipe loaded'}</div>
            <div className="upc">{typeof upc === 'string' && upc ? `UPC ${upc}` : ' '}</div>
          </div>
          <div className="recipe-actions">
            <ManualUpcButton n={n} />
            {/* Re-sends the running UPC so an edited recipe is picked up at the next cup */}
            <ManualUpcButton n={n} label="Reload recipe" upc={typeof upc === 'string' ? upc : ''} />
          </div>
        </div>
        <div className="notes">
          {loadPending ? <div className="note info">New recipe loads at next cup</div>
            : scan && <div className="note info">{scan}</div>}
          {source === 1 || source === 2 ? <div className="note">Last request: {source === 1 ? 'scanner' : 'manual entry'}</div> : null}
        </div>

        <table className="ing-table">
          <thead>
            <tr>
              <th scope="col">Ingredient</th>
              <th scope="col" className="num">Setpoint</th>
              <th scope="col" className="num">Actual</th>
              <th scope="col" className="num">Over/under</th>
              <th scope="col" className="num">Preact</th>
              <th scope="col" className="num">Tolerance</th>
              <th scope="col">Auto preact</th>
            </tr>
          </thead>
          <tbody>
            {INGREDIENTS.map((ing, idx) => {
              const i = idx + 1;
              return (
                <tr key={ing} className={`ing ${steps[idx]}`}>
                  <th scope="row">{ing}</th>
                  <td className="num">{fmt(v(`IngSetpoint${i}`))}</td>
                  <td className="num strong">{fmt(v(`IngActual${i}`))}</td>
                  <td className="num">{fmt(v(`IngOverrun${i}`))}</td>
                  <td><AnalogEntry label={`${ing} preact`} tag={st(n, `Preact${i}`)} minRole="supervisor" /></td>
                  <td><AnalogEntry label={`${ing} tolerance`} tag={st(n, `Tolerance${i}`)} minRole="supervisor" /></td>
                  <td><Toggle tag={st(n, `AutoCalcEnable${i}`)} minRole="supervisor" ariaLabel={`${ing} auto preact`} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="hint">All weights in grams. Setpoints come from the recipe. Preact and tolerance belong to this station.</p>
      </section>

      <section className="panel side">
        <div className="chips right">
          <Chip on={useValue(st(n, 'Motion')) === true}>Motion</Chip>
          <Chip on={useValue(st(n, 'Fault')) === true} alert>Fault</Chip>
        </div>
        <div className="weight large">
          <span className="value">{connected ? fmt(v('DisplayedWeight')) : '--'}</span>
          <span className="eu">g</span>
        </div>
        <div className="sub-weights">
          <span>Gross {fmt(v('GrossWeight'))}</span>
          <span>Net {fmt(v('NetWeight'))}</span>
          <span>Tare {fmt(v('TareWeight'))}</span>
        </div>

        <div className={stateClass(s.state)}>{connected ? stateText(s.state) : 'Unknown'}</div>
        <div className="notes">
          {s.alarmCode ? <div className="note alarm">{alarmText(s.alarmCode)}</div> : null}
          {s.warningCode ? <div className="note warning">{warningText(s.warningCode)}</div> : null}
          {s.notInAuto && <div className="note warning">Outputs not in Auto</div>}
          {/* ZeroResult isn't cleared between commands, so only failures are worth showing */}
          {typeof zeroResult === 'number' && zeroResult !== 0 && <div className="note warning">{zeroText(zeroResult)}</div>}
        </div>

        <div className="counts">
          <span>Batches <strong>{fmt(v('BatchCount'), 0)}</strong></span>
          <span>Alarms <strong>{fmt(v('AlarmCount'), 0)}</strong></span>
        </div>

        <div className="actions">
          <CommandButton tag={st(n, 'ZeroCmd')} disabled={!s.idle}>Zero</CommandButton>
          <CommandButton tag={st(n, 'AlarmReset')} disabled={!s.alarmCode && !s.warningCode}>Reset alarm</CommandButton>
          <CommandButton tag={st(n, 'StartBatch')} className="start" holdMs={1000} disabled={!s.idle}>Start</CommandButton>
          <CommandButton tag={st(n, 'StopBatch')} className="stop" disabled={s.idle}>Stop</CommandButton>
        </div>
      </section>
    </div>
  );
}
