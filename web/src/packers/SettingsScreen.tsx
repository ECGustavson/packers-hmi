// Process settings (handoff doc section 5, global) plus per-station alarm options and counters.

import { SetpointEntry, Toggle, CommandButton } from '../components';
import { STATIONS } from './codes';
import { gl, st } from './ui';

const ROLE = 'maint';

const WEIGHTS: [string, string][] = [
  ['ZeroLimit', 'Zero limit (max empty pan)'],
  ['MinCupWeight', 'Minimum cup weight'],
  ['MaxCupWeight', 'Maximum cup weight'],
  ['OverfillLimit', 'Overfill limit (over setpoint)'],
  ['MinFlowDelta', 'Minimum flow per window'],
  ['PosPreLimit', 'Largest overrun to learn from'],
  ['NegPreLimit', 'Largest underrun to learn from'],
];

const TIMES: [string, string][] = [
  ['FlowWindowTime', 'Flow window'],
  ['DwellTime', 'Settle time after fill'],
  ['FillTimeout', 'Fill timeout per ingredient'],
  ['StepTimeout', 'Step timeout per ingredient'],
  ['HmiResponseTimeout', 'Recipe lookup timeout'],
  ['HmiCommTimeout', 'HMI heartbeat timeout'],
];

export function SettingsScreen() {
  return (
    <div className="settings">
      <section className="panel">
        <h2>Weights</h2>
        {WEIGHTS.map(([m, label]) => <SetpointEntry key={m} label={label} tag={gl(m)} minRole={ROLE} />)}
      </section>
      <section className="panel">
        <h2>Times</h2>
        {TIMES.map(([m, label]) => <SetpointEntry key={m} label={label} tag={gl(m)} decimals={0} minRole={ROLE} />)}
        <SetpointEntry label="Indicator response timeout" tag={gl('CalStepTimeout')} decimals={0} minRole={ROLE} />
      </section>
      <section className="panel">
        <h2>Stations</h2>
        <table className="station-settings">
          <thead>
            <tr><th scope="col">Station</th><th scope="col">Time alarms</th><th scope="col">Counters</th></tr>
          </thead>
          <tbody>
            {STATIONS.map((n) => (
              <tr key={n}>
                <th scope="row">Station {n}</th>
                <td><Toggle tag={st(n, 'EnableTimeAlarms')} minRole="supervisor" ariaLabel={`Station ${n} time alarms`} /></td>
                <td><CommandButton tag={st(n, 'CycleReset')} className="secondary" minRole="supervisor" holdMs={1000}>Reset counts</CommandButton></td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="hint">Reset counts zeros the batch and alarm counters. Hold to confirm.</p>
      </section>
    </div>
  );
}
