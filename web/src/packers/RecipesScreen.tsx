// Recipe library: search, view, and (Supervisor and up) add, edit, duplicate and delete.
// Recipes live on the HMI server; the PLC gets one when a UPC is scanned or entered.

import { useMemo, useState } from 'react';
import { useHmi, useSession } from '../connection';
import { LockIcon } from '../components';
import { Modal } from '../Modal';
import { Numpad } from '../Numpad';
import { TextPad } from '../TextPad';
import { BULK, INGREDIENTS } from './codes';
import { Recipe, useRecipes } from './ui';

const EDIT_ROLE = 'supervisor';
const zeros = () => INGREDIENTS.map(() => 0);
const GROUPS = [
  { title: 'Bulk', from: 0, to: BULK },
  { title: 'Dyes (color station only)', from: BULK, to: INGREDIENTS.length },
];
const blank = (): Recipe => ({ upc: '', name: '', setpoints: zeros() });

export function RecipesScreen() {
  const recipes = useRecipes();
  const { request, serverConnected } = useHmi();
  const { can, promptLogin } = useSession();
  const canEdit = can(EDIT_ROLE);

  const [search, setSearch] = useState('');
  const [selectedUpc, setSelectedUpc] = useState<string | null>(null);   // null = new recipe
  const [draft, setDraft] = useState<Recipe | null>(null);
  const [pad, setPad] = useState<'search' | 'name' | 'upc' | number | null>(null);
  const [confirm, setConfirm] = useState<null | { text: string; action: () => void }>(null);
  const [error, setError] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? recipes.filter((r) => r.name.toLowerCase().includes(q) || r.upc.toLowerCase().includes(q)) : recipes;
  }, [recipes, search]);

  const saved = selectedUpc === null ? null : recipes.find((r) => r.upc === selectedUpc) ?? null;
  const shown = draft ?? saved;
  const dirty = draft !== null;

  // Leaving unsaved changes asks first
  const guard = (action: () => void) => {
    if (dirty) setConfirm({ text: 'Discard your unsaved changes?', action });
    else action();
  };
  const select = (upc: string) => guard(() => { setDraft(null); setSelectedUpc(upc); setError(''); });
  const startNew = () => guard(() => { setSelectedUpc(null); setDraft(blank()); setError(''); });
  const duplicate = () => saved && guard(() => {
    setSelectedUpc(null);
    setDraft({ ...saved, upc: '', name: `${saved.name} copy`.slice(0, 30), setpoints: [...saved.setpoints] });
    setError('');
  });

  const edit = (change: Partial<Recipe>) => {
    if (!canEdit) return promptLogin();
    setDraft({ ...(shown ?? blank()), ...change, setpoints: [...(change.setpoints ?? shown?.setpoints ?? zeros())] });
  };

  const save = async () => {
    if (!draft) return;
    try {
      setError('');
      await request({ type: 'recipes.save', recipe: draft, originalUpc: selectedUpc ?? undefined });
      setSelectedUpc(draft.upc.trim());
      setDraft(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const remove = () => saved && setConfirm({
    text: `Delete ${saved.name}?`,
    action: async () => {
      try { await request({ type: 'recipes.delete', upc: saved.upc }); setSelectedUpc(null); setDraft(null); }
      catch (err) { setError(err instanceof Error ? err.message : String(err)); }
    },
  });

  const field = (open: typeof pad) => () => (canEdit ? setPad(open) : promptLogin());

  return (
    <div className="recipes">
      <section className="panel list-panel">
        <div className="list-tools">
          <button className="search" onClick={() => setPad('search')}>
            <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M12 12l4 4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
            {search || 'Search name or UPC'}
          </button>
          {search && <button className="secondary" onClick={() => setSearch('')}>Clear</button>}
        </div>
        <div className="count">{filtered.length} of {recipes.length} recipes</div>
        <div className="list" role="listbox" aria-label="Recipes">
          {filtered.map((r) => (
            <button key={r.upc} role="option" aria-selected={r.upc === selectedUpc}
              className={r.upc === selectedUpc ? 'item selected' : 'item'} onClick={() => select(r.upc)}>
              <span className="item-name">{r.name}</span>
              <span className="item-upc">{r.upc}</span>
            </button>
          ))}
          {filtered.length === 0 && <p className="hint">No recipes match.</p>}
        </div>
        <button className={canEdit ? 'secondary wide' : 'secondary wide locked'} disabled={!serverConnected}
          onClick={() => (canEdit ? startNew() : promptLogin())}>
          {!canEdit && <LockIcon />}New recipe
        </button>
      </section>

      <section className="panel editor">
        {!shown ? (
          <p className="hint">Choose a recipe, or add a new one.</p>
        ) : (
          <>
            <h2>{selectedUpc === null ? 'New recipe' : dirty ? 'Editing recipe' : 'Recipe'}</h2>
            <div className="form">
              <label>Name</label>
              <button className={canEdit ? 'entry text' : 'entry text locked'} onClick={field('name')}>
                {!canEdit && <LockIcon />}{shown.name || 'Tap to enter'}
              </button>
              <label>UPC</label>
              <button className={canEdit ? 'entry text' : 'entry text locked'} onClick={field('upc')}>
                {!canEdit && <LockIcon />}{shown.upc || 'Tap to enter'}
              </button>
            </div>
            {GROUPS.map(({ title, from, to }) => (
              <div key={title} className="amount-group">
                <div className="label">{title}</div>
                <div className="amounts">
                  {INGREDIENTS.slice(from, to).map((ing, k) => {
                    const i = from + k;
                    return (
                      <div key={ing} className="amount">
                        <label>{ing}</label>
                        <button className={canEdit ? 'entry' : 'entry locked'} onClick={field(i)}>
                          {!canEdit && <LockIcon />}{(shown.setpoints[i] ?? 0).toFixed(1)} <span className="eu">g</span>
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
            <p className="hint">Enter 0 for anything this recipe doesn't use. A station skips an ingredient whose setpoint isn't above its preact. Dyes run only on the color station.</p>
            {error && <p className="msg error">{error}</p>}

            <div className="editor-actions">
              {dirty ? (
                <>
                  <button className="secondary" onClick={() => { setDraft(null); setError(''); }}>Cancel</button>
                  <button className="primary" onClick={save} disabled={!serverConnected}>Save</button>
                </>
              ) : canEdit && saved ? (
                <>
                  <button className="secondary" onClick={duplicate}>Duplicate</button>
                  <button className="danger-outline" onClick={remove}>Delete</button>
                </>
              ) : null}
            </div>
          </>
        )}
      </section>

      {pad === 'search' && (
        <TextPad title="Search" initial={search} maxLength={30} allowEmpty
          onEnter={(t) => { setSearch(t); setPad(null); }} onCancel={() => setPad(null)} />
      )}
      {pad === 'name' && shown && (
        <TextPad title="Recipe name" initial={shown.name} maxLength={30}
          onEnter={(t) => { edit({ name: t }); setPad(null); }} onCancel={() => setPad(null)} />
      )}
      {pad === 'upc' && shown && (
        <TextPad title="UPC" initial={shown.upc} maxLength={15}
          onEnter={(t) => { edit({ upc: t }); setPad(null); }} onCancel={() => setPad(null)} />
      )}
      {typeof pad === 'number' && shown && (
        <Numpad label={INGREDIENTS[pad]} unit="g" value={shown.setpoints[pad]} min={0} max={100000} decimals={1}
          onEnter={(val) => {
            const setpoints = [...shown.setpoints]; setpoints[pad] = val;
            edit({ setpoints }); setPad(null);
          }}
          onCancel={() => setPad(null)} />
      )}
      {confirm && (
        <Modal label="Confirm" onClose={() => setConfirm(null)}>
          <div className="np-head"><span>{confirm.text}</span></div>
          <div className="np-actions">
            <button className="np-fn" onClick={() => setConfirm(null)}>Keep</button>
            <button className="danger" onClick={() => { const a = confirm.action; setConfirm(null); setDraft(null); a(); }}>Yes</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
