// Packers HMI: screen layout and navigation. Built for the 1280x800 TN101 panel.

import { useEffect, useState } from 'react';
import { useHmi, useSession } from './connection';
import { LoginDialog, SessionButton } from './session';
import { UsersScreen } from './UsersScreen';
import { HomeScreen } from './packers/HomeScreen';
import { StationScreen } from './packers/StationScreen';
import { RecipesScreen } from './packers/RecipesScreen';
import { OutputsScreen } from './packers/OutputsScreen';
import { SettingsScreen } from './packers/SettingsScreen';
import { CalibrationScreen } from './packers/CalibrationScreen';
import { gl, useDyesNotInAuto } from './packers/ui';
import './packers/packers.css';

type Screen = { id: 'home' } | { id: 'station'; n: number } | { id: 'recipes' } | { id: 'outputs' }
  | { id: 'settings' } | { id: 'calibration' } | { id: 'users' };

const NAV: { id: Screen['id']; label: string }[] = [
  { id: 'home', label: 'Home' },
  { id: 'recipes', label: 'Recipes' },
  { id: 'outputs', label: 'Outputs' },
  { id: 'settings', label: 'Settings' },
  { id: 'calibration', label: 'Calibration' },
];

export default function App() {
  const { loginOpen } = useHmi();
  const { can } = useSession();
  const [screen, setScreen] = useState<Screen>({ id: 'home' });

  // The users screen closes itself if the Admin logs out or times out
  const current: Screen = screen.id === 'users' && !can('admin') ? { id: 'home' } : screen;
  const title = current.id === 'station' ? `Station ${current.n}`
    : current.id === 'users' ? 'Users' : NAV.find((x) => x.id === current.id)!.label;

  return (
    <div className="app">
      {current.id === 'users' ? (
        <UsersScreen onBack={() => setScreen({ id: 'home' })} />
      ) : (
        <>
          <Header title={title} onBack={current.id === 'station' ? () => setScreen({ id: 'home' }) : undefined}
            onManageUsers={() => setScreen({ id: 'users' })} />
          <main className="app-main">
            {current.id === 'home' && <HomeScreen onOpen={(n) => setScreen({ id: 'station', n })} />}
            {current.id === 'station' && <StationScreen n={current.n} />}
            {current.id === 'recipes' && <RecipesScreen />}
            {current.id === 'outputs' && <OutputsScreen />}
            {current.id === 'settings' && <SettingsScreen />}
            {current.id === 'calibration' && <CalibrationScreen />}
          </main>
          <nav className="app-nav" aria-label="Screens">
            {NAV.map((item) => {
              const on = current.id === item.id || (item.id === 'home' && current.id === 'station');
              return (
                <button key={item.id} aria-current={on ? 'page' : undefined} className={on ? 'nav selected' : 'nav'}
                  onClick={() => setScreen({ id: item.id } as Screen)}>
                  {item.label}
                </button>
              );
            })}
          </nav>
        </>
      )}
      {loginOpen && <LoginDialog />}
    </div>
  );
}

function Header({ title, onBack, onManageUsers }: { title: string; onBack?: () => void; onManageUsers: () => void }) {
  const { serverConnected, connected, values } = useHmi();
  const ok = (member: string) => connected && values[gl(member)] === true;
  const dyesNotInAuto = useDyesNotInAuto();   // shared by all stations, so flagged up here

  return (
    <header className="app-header">
      {onBack && <button className="back" onClick={onBack}>‹ All stations</button>}
      <h1>{title}</h1>
      <div className="status">
        <span className={connected ? 'status-chip ok' : 'status-chip bad'}>
          {connected ? 'PLC connected' : serverConnected ? 'PLC disconnected' : 'HMI server offline'}
        </span>
        <span className={ok('ControlPowerOK') ? 'status-chip ok' : 'status-chip bad'}>Control power</span>
        <span className={ok('SolenoidsOK') ? 'status-chip ok' : 'status-chip bad'}>Solenoids</span>
        <span className={ok('CommsOK') ? 'status-chip ok' : 'status-chip bad'}>PLC sees HMI</span>
        {values[gl('CalActive')] === true && <span className="status-chip warn">Calibrating</span>}
        {connected && dyesNotInAuto && <span className="status-chip warn">Dyes not in Auto</span>}
      </div>
      <Clock />
      <SessionButton onManageUsers={onManageUsers} />
    </header>
  );
}

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 10_000); return () => clearInterval(t); }, []);
  return <span className="clock">{now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>;
}
