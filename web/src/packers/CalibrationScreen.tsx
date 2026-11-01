// Scale calibration through the SCT-4X (handoff doc section 7). Maintenance and up.
// Only starts with every station Idle. Unit, division and capacity are set on the indicator.

import { CommandButton, SetpointEntry } from '../components';
import { useHmi } from '../connection';
import { calErrorText, calPrompt, STATE, STATIONS } from './codes';
import { gl, st } from './ui';

const ROLE = 'maint';

export function CalibrationScreen() {
  const { values, connected } = useHmi();
  const step = values[gl('CalStep')];
  const status = values[gl('CalStatus')];
  const waiting = values[gl('CalWaitDevice')] === true;
  const active = values[gl('CalActive')] === true;
  const prompt = calPrompt(step, status, waiting);
  const error = status === 3 ? calErrorText(values[gl('CalError')]) : '';
  const allIdle = STATIONS.every((n) => values[st(n, 'BatchState')] === STATE.idle);
  const atOperatorStep = step === 40 || step === 50;

  return (
    <div className="calibration">
      <section className="panel">
        <h2>Setup</h2>
        <SetpointEntry label="Scale (indicator channel)" tag={gl('CalScaleIdx')} decimals={0} minRole={ROLE} />
        <SetpointEntry label="Test weight" tag={gl('CalSpanWeight')} decimals={0} minRole={ROLE} />
        <p className="hint">Test weight in whole grams. Calibration needs every station Idle, and scales read Fault while it runs.</p>
        {!allIdle && !active && <p className="msg warning">Stop every station before calibrating.</p>}
      </section>

      <section className="panel cal-run">
        <h2>Calibration</h2>
        <div className={`cal-prompt${status === 3 ? ' failed' : status === 2 && step === 0 ? ' done' : ''}`} aria-live="polite">
          {waiting && <span className="spinner" aria-hidden="true" />}
          {connected ? prompt || (active ? 'Running…' : 'Ready') : '--'}
        </div>
        {error && <p className="msg error">{error}</p>}
        <div className="actions">
          <CommandButton tag={gl('CalStart')} className="start" minRole={ROLE} disabled={active || !allIdle}>Start</CommandButton>
          <CommandButton tag={gl('CalNext')} className="primary" minRole={ROLE} disabled={!atOperatorStep || waiting}>Next</CommandButton>
          <CommandButton tag={gl('CalCancel')} className="stop" minRole={ROLE} disabled={!active}>Cancel</CommandButton>
        </div>
        <p className="hint">Step {typeof step === 'number' ? step : '--'} · indicator state {typeof values[gl('CalState')] === 'number' ? String(values[gl('CalState')]) : '--'}</p>
      </section>
    </div>
  );
}
