'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useCompany } from '@/components/company-context';
import { Alert, Loading } from '@/components/ui';
import type { BoardSetup } from '@/lib/board';
import { newRequestId } from '@/lib/catalogue';
import { api, asApiError, useLoad } from '@/lib/client';

interface Team { id: string | null; key: string; name: string; memberIds: string[] }
interface Stage { id: string | null; key: string; name: string; teamKey: string | null; orders: number }

export default function BoardSetupPage() {
  const { company, refresh } = useCompany();
  const router = useRouter();
  const { data, error, reload } = useLoad<BoardSetup>(`/companies/${company.id}/board/setup`);
  const [on, setOn] = useState(true);
  const [defaultOn, setDefaultOn] = useState(true);
  const [teams, setTeams] = useState<Team[]>([]);
  const [stages, setStages] = useState<Stage[]>([]);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [openTeam, setOpenTeam] = useState<string | null>(null);

  useEffect(() => {
    if (!data) return;
    setOn(data.firstTime ? true : data.on);
    setDefaultOn(data.defaultOn);
    setTeams(data.teams.map((t) => ({ ...t, key: t.id })));
    setStages(data.stages.map((s) => ({ id: s.id, key: s.id ?? newRequestId(), name: s.name, teamKey: s.teamId, orders: s.orders })));
  }, [data]);

  if (!data) return <Loading error={error} retry={reload} />;

  const changeStage = (key: string, change: Partial<Stage>) => setStages((list) => list.map((s) => (s.key === key ? { ...s, ...change } : s)));
  const shift = (i: number, by: number) => setStages((list) => {
    const copy = [...list];
    const j = i + by;
    if (j < 0 || j >= copy.length) return list;
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
    return copy;
  });
  const changeTeam = (key: string, change: Partial<Team>) => setTeams((list) => list.map((t) => (t.key === key ? { ...t, ...change } : t)));
  const removeTeam = (key: string) => {
    setTeams((list) => list.filter((t) => t.key !== key));
    setStages((list) => list.map((s) => (s.teamKey === key ? { ...s, teamKey: null } : s)));
  };
  const staffName = (id: string) => data.staff.find((p) => p.id === id)?.name ?? '';

  async function save() {
    setBusy(true);
    setProblem('');
    setFields({});
    try {
      await api(`/companies/${company.id}/board/setup`, 'PUT', {
        on, defaultOn,
        teams: teams.map((t) => ({ id: t.id, key: t.key, name: t.name, memberIds: t.memberIds })),
        stages: stages.map((s) => ({ id: s.id, name: s.name, teamKey: s.teamKey })),
      });
      await refresh();
      router.push(`/c/${company.id}/board`);
    } catch (e) {
      const err = asApiError(e);
      setProblem(err.message);
      setFields(err.fields);
      setBusy(false);
    }
  }

  return (
    <>
      <div className="page-top">
        <div>
          <Link href={`/c/${company.id}/board`}>← Order board</Link>
          <h1>{data.firstTime ? 'Set up the order board' : 'Order board settings'}</h1>
          <p className="lead">For companies whose orders go through steps, like payment, production and dispatch.</p>
        </div>
      </div>
      <form className="board-setup" onSubmit={(e) => { e.preventDefault(); if (!busy) void save(); }}>
        <div className="stack">
          <section className="card switch-row">
            <div><h2>Use the order board</h2><p className="hint">Off? Nobody sees it, and orders work as before. Orders keep their place for when you turn it back on.</p></div>
            <button type="button" role="switch" aria-checked={on} aria-label="Use the order board" className={on ? 'switch on' : 'switch'} onClick={() => setOn(!on)}><span /></button>
          </section>

          <fieldset className="card stack">
            <legend><h2>Which orders go on the board?</h2></legend>
            <label className="radio-line"><input type="radio" name="which" checked={defaultOn} onChange={() => setDefaultOn(true)} />
              <span><b>Every new order</b><small>Staff can switch it off for one order, like goods already in stock that the customer just collects.</small></span></label>
            <label className="radio-line"><input type="radio" name="which" checked={!defaultOn} onChange={() => setDefaultOn(false)} />
              <span><b>Only when staff choose</b><small>The switch starts off when taking an order, and staff turn it on for orders that need it.</small></span></label>
          </fieldset>

          <section className="card stack">
            <div className="row"><h2>Your stages</h2><small className="muted">In the order your work goes</small></div>
            <ol className="stage-rows">
              {stages.map((s, i) => (
                <li key={s.key}>
                  <span className="num" aria-hidden="true">{i + 1}</span>
                  <div className="field">
                    <label className="visually-hidden" htmlFor={`stage-${s.key}`}>Name of stage {i + 1}</label>
                    <input id={`stage-${s.key}`} value={s.name} maxLength={40} aria-invalid={fields[`stages.${i}.name`] ? true : undefined}
                      onChange={(e) => changeStage(s.key, { name: e.target.value })} />
                    {fields[`stages.${i}.name`] && <span className="field-error">{fields[`stages.${i}.name`]}</span>}
                  </div>
                  <div className="field">
                    <label className="visually-hidden" htmlFor={`team-${s.key}`}>Which team handles {s.name || `stage ${i + 1}`}</label>
                    <select id={`team-${s.key}`} value={s.teamKey ?? ''} onChange={(e) => changeStage(s.key, { teamKey: e.target.value || null })}>
                      <option value="">Everyone</option>
                      {teams.map((t) => <option key={t.key} value={t.key}>{t.name || 'New team'}</option>)}
                    </select>
                  </div>
                  <div className="row-buttons">
                    <button type="button" aria-label={`Move ${s.name} up`} disabled={i === 0} onClick={() => shift(i, -1)}>↑</button>
                    <button type="button" aria-label={`Move ${s.name} down`} disabled={i === stages.length - 1} onClick={() => shift(i, 1)}>↓</button>
                    <button type="button" className="remove" aria-label={`Remove ${s.name}`} disabled={stages.length <= 2}
                      title={s.orders ? `${s.orders} order${s.orders === 1 ? '' : 's'} in it: move them first` : undefined}
                      onClick={() => {
                        if (s.orders) { setProblem(`${s.name} still has ${s.orders} order${s.orders === 1 ? '' : 's'} in it. Move ${s.orders === 1 ? 'it' : 'them'} to another stage first.`); return; }
                        setStages((list) => list.filter((x) => x.key !== s.key));
                      }}>✕</button>
                  </div>
                  {s.orders > 0 && <small className="muted in-it">{s.orders} order{s.orders === 1 ? '' : 's'} here now</small>}
                </li>
              ))}
            </ol>
            <button type="button" className="button soft" disabled={stages.length >= 12}
              onClick={() => setStages((list) => [...list, { id: null, key: newRequestId(), name: '', teamKey: null, orders: 0 }])}>+ Add a stage</button>
          </section>
        </div>

        <div className="stack">
          <section className="card stack">
            <div><h2>Your teams</h2><p className="hint">Name them your way, then choose who is in each. One person can be in more than one team. A stage given to a team can be moved on by that team, the owner and managers.</p></div>
            {teams.length === 0 && <p className="hint">No teams yet, so everyone can move every order.</p>}
            {teams.map((t, i) => (
              <div key={t.key} className="team-row">
                <div className="row">
                  <div className="field grow">
                    <label className="visually-hidden" htmlFor={`tname-${t.key}`}>Team name</label>
                    <input id={`tname-${t.key}`} value={t.name} maxLength={40} placeholder="For example: Factory"
                      aria-invalid={fields[`teams.${i}.name`] ? true : undefined} onChange={(e) => changeTeam(t.key, { name: e.target.value })} />
                    {fields[`teams.${i}.name`] && <span className="field-error">{fields[`teams.${i}.name`]}</span>}
                  </div>
                  <button type="button" className="button second small" aria-expanded={openTeam === t.key}
                    onClick={() => setOpenTeam(openTeam === t.key ? null : t.key)}>{openTeam === t.key ? 'Done' : 'Who is in it'}</button>
                  <button type="button" className="text-button red" onClick={() => removeTeam(t.key)} aria-label={`Remove team ${t.name}`}>Remove</button>
                </div>
                <div className="people">
                  {t.memberIds.length ? t.memberIds.map((m) => <span key={m} className="person">{staffName(m)}</span>)
                    : <small className="muted">No one yet</small>}
                </div>
                {openTeam === t.key && (
                  <fieldset className="pick-people">
                    <legend className="visually-hidden">Who is in {t.name}</legend>
                    {data.staff.map((p) => (
                      <label key={p.id} className="tick-inline">
                        <input type="checkbox" checked={t.memberIds.includes(p.id)}
                          onChange={(e) => changeTeam(t.key, { memberIds: e.target.checked ? [...t.memberIds, p.id] : t.memberIds.filter((m) => m !== p.id) })} />
                        {p.name}
                      </label>
                    ))}
                  </fieldset>
                )}
              </div>
            ))}
            <button type="button" className="button soft" disabled={teams.length >= 20} onClick={() => {
              const key = newRequestId();
              setTeams((list) => [...list, { id: null, key, name: '', memberIds: [] }]);
              setOpenTeam(key);
            }}>+ Add a team</button>
          </section>

          <section className="card stack">
            <h2>Good to know</h2>
            <ul className="plain-list">
              <li>Staff move orders by hand, forward or back, and can skip a stage an order doesn’t need.</li>
              <li>Anyone can leave a note on an order. An urgent note turns the card red and puts it at the top of its stage.</li>
              <li>A mistake in an order is fixed with Edit order. Every change and move is saved in its history.</li>
              <li>Orders in the last stage leave the board after 7 days. They stay in Orders.</li>
            </ul>
          </section>
        </div>
        <div className="save-bar">
          <Alert>{problem}</Alert>
          <button className="button" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </>
  );
}
