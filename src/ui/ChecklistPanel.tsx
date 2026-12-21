import { useEffect, useMemo, useState } from 'react';
import { bookingKey, defaultChecklist, planSuggestions, withSuggestions, type CheckItem, type Checklist } from '../engine/checklist';
import { dayExtras } from '../engine/extras';
import { niceDate } from '../engine/format';
import type { Plan } from '../engine/planner';
import type { Trip } from '../engine/types';

interface Props {
  trip: Trip;
  plan: Plan;
  onChange: (fn: (t: Trip) => Trip) => void;
}

export default function ChecklistPanel({ trip, plan, onChange }: Props) {
  const extras = useMemo(() => dayExtras(trip, plan), [trip, plan]);
  const suggestions = useMemo(() => planSuggestions(trip, plan, extras), [trip, plan, extras]);
  const list = trip.checklist;

  // Create the list the first time, and add any new suggestions the plan brings up.
  useEffect(() => {
    onChange((t) => {
      const base = t.checklist ?? defaultChecklist();
      const next = withSuggestions(base, suggestions);
      return next === t.checklist ? t : { ...t, checklist: next };
    });
  }, [suggestions]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!list) return null;
  const setList = (fn: (c: Checklist) => Checklist) => onChange((t) => (t.checklist ? { ...t, checklist: fn(t.checklist) } : t));
  const setItem = (id: string, patch: Partial<CheckItem>) => setList((c) => ({ ...c, items: c.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) }));
  const nights = plan.days.slice(0, -1);
  const booked = nights.filter((d) => list.booked?.[bookingKey(d.date, d.endName)]).length;

  return (
    <div className="checklists">
      <Riders list={list} setList={setList} />

      <section>
        <h3>Nights to book <small>{booked} of {nights.length} booked</small></h3>
        <table className="check-table">
          <thead>
            <tr><th>Night</th><th>Date</th><th>Where</th><th>Place to stay</th><th className="c">Booked</th></tr>
          </thead>
          <tbody>
            {nights.map((d, i) => {
              const k = bookingKey(d.date, d.endName);
              return (
                <tr key={k}>
                  <td>{d.index}</td>
                  <td className="nowrap">{niceDate(d.date)}{d.restAfter ? ' + rest day' : ''}</td>
                  <td>{d.endName}{d.endServices.hotel ? '' : d.endServices.camp ? ' ⛺' : ''}</td>
                  <td>
                    <input
                      className="wide"
                      placeholder="Hotel or campsite name"
                      value={trip.days[i]?.lodging ?? ''}
                      onChange={(e) =>
                        onChange((t) => {
                          const days = [...t.days];
                          while (days.length <= i) days.push({});
                          days[i] = { ...days[i], lodging: e.target.value };
                          return { ...t, days };
                        })
                      }
                    />
                  </td>
                  <td className="c">
                    <input type="checkbox" checked={!!list.booked?.[k]} onChange={(e) => setList((c) => ({ ...c, booked: { ...c.booked, [k]: e.target.checked } }))} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <ItemSection title="To do" section="todo" list={list} setList={setList} setItem={setItem} />
      <ItemSection title="Packing list" section="packing" list={list} setList={setList} setItem={setItem} />
    </div>
  );
}

function Riders({ list, setList }: { list: Checklist; setList: (fn: (c: Checklist) => Checklist) => void }) {
  const [name, setName] = useState('');
  const add = () => {
    const n = name.trim();
    if (!n || list.riders.includes(n)) return;
    setList((c) => ({ ...c, riders: [...c.riders, n] }));
    setName('');
  };
  return (
    <section>
      <h3>Riders</h3>
      <div className="chips">
        {list.riders.map((r) => (
          <span key={r} className="chip on">
            {r}
            {list.riders.length > 1 && (
              <button className="link" title={`Remove ${r}`} onClick={() => setList((c) => ({ ...c, riders: c.riders.filter((x) => x !== r) }))}>×</button>
            )}
          </span>
        ))}
        <input placeholder="Add a rider (name or initials)" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
        <button onClick={add}>Add</button>
      </div>
      <small className="hint">Each rider gets a tick box for personal items. Shared items have one box for the group.</small>
    </section>
  );
}

function ItemSection({
  title,
  section,
  list,
  setList,
  setItem,
}: {
  title: string;
  section: CheckItem['section'];
  list: Checklist;
  setList: (fn: (c: Checklist) => Checklist) => void;
  setItem: (id: string, patch: Partial<CheckItem>) => void;
}) {
  const items = list.items.filter((i) => i.section === section);
  const cats = [...new Set(items.map((i) => i.category))];
  const [cat, setCat] = useState(cats[0] ?? 'General');
  const [name, setName] = useState('');
  const [shared, setShared] = useState(false);
  const isDone = (i: CheckItem) => (i.shared ? !!i.done.group : list.riders.every((r) => i.done[r]));
  const doneCount = items.filter(isDone).length;
  const add = () => {
    const n = name.trim();
    if (!n) return;
    setList((c) => ({
      ...c,
      items: [...c.items, { id: `u${Date.now().toString(36)}`, section, category: cat.trim() || 'General', name: n, qty: section === 'packing' ? '1' : undefined, shared, done: {} }],
    }));
    setName('');
  };
  return (
    <section>
      <h3>{title} <small>{doneCount} of {items.length} done</small></h3>
      <table className="check-table">
        <thead>
          <tr>
            <th>Item</th>
            {section === 'packing' && <th className="n">Qty</th>}
            <th>Notes</th>
            {list.riders.map((r) => <th key={r} className="c">{r}</th>)}
            <th></th>
          </tr>
        </thead>
        {cats.map((c) => (
          <tbody key={c}>
            <tr className="cat"><td colSpan={4 + list.riders.length}>{c}</td></tr>
            {items.filter((i) => i.category === c).map((i) => (
              <tr key={i.id} className={isDone(i) ? 'done' : ''}>
                <td>
                  {i.name}
                  {i.shared && <span className="tag">shared</span>}
                  {i.why && <div className="small muted">Suggested: {i.why}</div>}
                </td>
                {section === 'packing' && (
                  <td className="n"><input className="tiny" value={i.qty ?? ''} onChange={(e) => setItem(i.id, { qty: e.target.value })} /></td>
                )}
                <td><input className="wide" value={i.notes ?? ''} onChange={(e) => setItem(i.id, { notes: e.target.value })} /></td>
                {i.shared ? (
                  <td className="c" colSpan={list.riders.length}>
                    <input type="checkbox" checked={!!i.done.group} onChange={(e) => setItem(i.id, { done: { ...i.done, group: e.target.checked } })} />
                  </td>
                ) : (
                  list.riders.map((r) => (
                    <td key={r} className="c">
                      <input type="checkbox" checked={!!i.done[r]} onChange={(e) => setItem(i.id, { done: { ...i.done, [r]: e.target.checked } })} />
                    </td>
                  ))
                )}
                <td><button className="link" title="Remove" onClick={() => setList((cl) => ({ ...cl, items: cl.items.filter((x) => x.id !== i.id) }))}>×</button></td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
      <div className="add-row">
        <input list={`cats-${section}`} placeholder="Category" value={cat} onChange={(e) => setCat(e.target.value)} />
        <datalist id={`cats-${section}`}>{cats.map((c) => <option key={c} value={c} />)}</datalist>
        <input placeholder={section === 'packing' ? 'Add an item' : 'Add a task'} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
        <label className="check"><input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />Shared</label>
        <button onClick={add}>Add</button>
      </div>
    </section>
  );
}
