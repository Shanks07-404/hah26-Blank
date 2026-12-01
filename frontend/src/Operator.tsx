import { useCallback, useEffect, useMemo, useState } from 'react'
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import Chat, { type Msg } from './components/Chat'
import Help from './components/Help'
import IncidentRoom from './components/IncidentRoom'
import RealMap from './components/RealMap'
import { api, fmt, POLICY_COLOR, POLICY_LABEL, type City, type DeskState, type Plan, type Policy } from './api'

export default function Operator({ user, onLogout }: { user: string; onLogout: () => void }) {
  const [city, setCity] = useState<City | null>(null)
  const [plan, setPlan] = useState<Plan | null>(null)
  const [desk, setDesk] = useState<DeskState | null>(null)
  const [day, setDay] = useState(0)
  const [hour, setHour] = useState(18)
  const [playing, setPlaying] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const [role, setRole] = useState<'operator' | 'resident'>('operator')
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [busy, setBusy] = useState(false)
  const [bootError, setBootError] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [caseOpen, setCaseOpen] = useState(false)
  const [help, setHelp] = useState(() => { try { return !localStorage.getItem('arif_help_dewa') } catch { return true } })

  useEffect(() => {
    Promise.all([api.city(), api.state()])
      .then(([c, s]) => { setCity(c); setPlan(s.plan); setDesk(s) })
      .catch(() => setBootError('Cannot reach the Arif server. Start it with: uvicorn backend.app.main:app --port 8000'))
  }, [])
  useEffect(() => {
    if (!playing) return
    const t = setInterval(() => setHour((h) => (h + 1) % 24), 700)
    return () => clearInterval(t)
  }, [playing])

  const send = useCallback(async (text: string) => {
    setMsgs((m) => [...m, { who: 'user', role, text }])
    setBusy(true)
    try {
      const r = role === 'operator' ? await api.operator(text, day, hour) : await api.resident(text, day)
      setMsgs((m) => [...m, { who: 'arif', role, text: r.reply, reply: r }])
      setDesk(r.state)
      if (r.plan) { setPlan(r.plan); setDay(0) }
      if (r.community) { setSelected(r.community); if (r.day != null) setDay(r.day) }
    } catch (e: any) {
      setMsgs((m) => [...m, { who: 'arif', role, text: `Error: ${e.message}` }])
    } finally { setBusy(false) }
  }, [role, day, hour])

  const decide = async (id: string, d: 'approve' | 'reject') => {
    const r = await api.need(id, d)
    setPlan(r.plan); setDesk(r.state)
    setToast(d === 'approve'
      ? `Approved: ${r.need.type_label} in ${r.need.community_name}. Plan re-optimised (everyone else: ${fmt(r.lpcd_before)} → ${fmt(r.lpcd_after)} L today).`
      : `Rejected ${r.need.id}.`)
    setTimeout(() => setToast(null), 6000)
  }

  const whatIf = async (patch: Partial<{ actual_days: number | null; season: string; reserve: boolean }>) => {
    if (!plan) return
    const c = plan.crisis
    const r = await api.plan({ loss: c.loss, announced_days: c.announced_days, actual_days: c.actual_days, season: c.season, reserve: c.reserve, ...patch })
    setPlan(r.plan); setDesk(r)
    setDay((d) => Math.min(d, r.plan.days.length - 1))
  }

  const chart = useMemo(() => {
    if (!plan) return []
    return plan.days.map((_, t) => ({
      day: `D${t + 1}`,
      ...Object.fromEntries((Object.keys(POLICY_LABEL) as Policy[]).map((p) => [p, Math.round(plan.policies[p].resident_lpcd[t])])),
    }))
  }, [plan])

  if (bootError) return <div className="p-10 text-red-300">{bootError}</div>
  if (!city || !plan || !desk) return <div className="p-10 text-slate-400">Loading Arif…</div>

  const c = plan.crisis
  const A = plan.policies.arif.summary
  const N = plan.policies.no_plan.summary
  const E = plan.policies.equal_cut.summary
  const sel = selected ? city.geojson.features.find((f) => f.properties.id === selected)?.properties : null
  const pending = desk.needs.filter((n) => n.status === 'pending')
  const approved = desk.needs.filter((n) => n.status === 'approved')

  return (
    <div className="min-h-screen">
      <header className="border-b border-slate-800 bg-slate-950/80 backdrop-blur sticky top-0 z-10">
        <div className="max-w-[1500px] mx-auto px-5 py-3 flex flex-wrap items-center gap-3">
          <span className="text-2xl font-bold text-teal-300">عريف</span>
          <span className="text-xl font-semibold text-slate-100">Arif</span>
          <span className="text-xs px-2 py-1 rounded bg-teal-500/15 text-teal-300 border border-teal-500/30">DEWA operator portal</span>
          <div className="ml-auto flex items-center gap-2 text-xs">
            <select className="bg-slate-900 border border-slate-700 rounded px-2 py-1 text-slate-200"
              value={desk.llm.label.startsWith('Gemini') ? 'gemini' : desk.llm.label.startsWith('Ollama') ? 'ollama' : 'none'}
              onChange={async (e) => setDesk(await api.llm(e.target.value))}>
              <option value="ollama">Ollama (local)</option>
              <option value="gemini">Gemini (API)</option>
              <option value="none">Rules only</option>
            </select>
            <span title={desk.llm.detail} className={`px-2 py-1 rounded border ${desk.llm.ok ? 'border-emerald-500/40 text-emerald-300' : 'border-amber-500/40 text-amber-300'}`}>
              {desk.llm.ok ? '● ' : '○ '}{desk.llm.label}{desk.llm.ok || desk.llm.label.startsWith('No LLM') ? '' : ` · ${desk.llm.detail} · using rules`}
            </span>
            {!desk.llm.ok && <button className="px-2 py-1 rounded border border-slate-600 text-slate-300 cursor-pointer" onClick={async () => setDesk((await api.state()))}>Re-check</button>}
            <span className="px-2 py-1 rounded border border-sky-500/40 text-sky-300">Real data · crisis simulated</span>
            <button className="px-3 py-1 rounded bg-amber-400 text-[#0d1233] font-bold cursor-pointer" onClick={() => setCaseOpen(true)}>Case study</button>
            <button className="px-2 py-1 rounded border border-slate-600 text-slate-200 cursor-pointer" onClick={() => setHelp(true)}>? How to use</button>
            <span className="text-slate-400">{user}</span>
            <button className="px-2 py-1 rounded bg-slate-800 text-slate-200 cursor-pointer" onClick={onLogout}>Log out</button>
          </div>
        </div>
      </header>

      <main className="max-w-[1500px] mx-auto px-5 py-4 space-y-4">
        {/* ------------------------------------------------ the three numbers */}
        <section className="grid md:grid-cols-3 gap-4">
          <Big label="Without a plan" tone="bad"
            value={N.dry_day ? `Taps run dry on day ${N.dry_day}` : `Hospitals fall to ${fmt(N.hospital_min_pct)}%`}
            sub={N.dry_day ? `Hospitals fall to ${fmt(N.hospital_min_pct)}%` : `Lowest day: ${fmt(N.min_lpcd)} L per person`} />
          <Big label="With Arif" tone="good"
            value={A.min_lpcd >= plan.normal_lpcd * 0.97 ? 'No rationing needed' : `${fmt(plan.days[0].lpcd)} L per person today`}
            sub={A.min_lpcd >= plan.normal_lpcd * 0.97 ? 'Storage and the reserve cover this outage, so every community keeps normal supply. Try a bigger loss.' : `Lowest day in this scenario: ${fmt(A.min_lpcd)} L · UAE emergency level ${plan.bands.emergency} L · minimum ${plan.bands.extreme} L`} />
          <Big label="Hospitals" tone="good" value={`${fmt(A.hospital_min_pct)}% supplied`}
            sub={`${fmt(city.constants.hospital_beds)} beds on continuous supply · ${approved.length} priority households approved · business & government at ${fmt(A.business_min_pct)}% on the worst day`} />
        </section>
        <div className="text-xs text-slate-400 -mt-2">
          Crisis: <b className="text-slate-200">{Math.round(c.loss * 100)}% of desalination lost</b> · announced {c.announced_days} days
          {c.actual_days !== c.announced_days && <b className="text-amber-300"> · actually lasts {c.actual_days} days</b>} ·
          {c.season === 'summer' ? ' summer peak demand' : ' average demand'} · reserve {c.reserve ? 'available' : 'not available'}
        </div>

        <section className="grid grid-cols-12 gap-4">
          {/* ------------------------------------------------ map */}
          <div className="col-span-12 lg:col-span-7 panel">
            <div className="flex flex-wrap items-center gap-3 mb-2">
              <h2 className="panel-title !mb-0">Who has water right now</h2>
              <div className="flex items-center gap-1 ml-auto text-sm">
                <span className="text-slate-400 text-xs">Day</span>
                {plan.days.map((d, i) => (
                  <button key={i} onClick={() => setDay(i)}
                    className={`w-7 h-7 rounded text-xs cursor-pointer ${day === i ? 'bg-teal-500 text-slate-950 font-bold' : d.in_outage ? 'bg-red-950 text-red-200' : 'bg-slate-800 text-slate-300'}`}>
                    {i + 1}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-3 mb-2">
              <button className="btn-ghost w-20" onClick={() => setPlaying(!playing)}>{playing ? '❚❚' : '▶ Play'}</button>
              <input type="range" min={0} max={23} value={hour} onChange={(e) => setHour(+e.target.value)} className="flex-1 accent-teal-400" />
              <span className="text-slate-200 w-14 text-right">{String(hour).padStart(2, '0')}:00</span>
            </div>
            <RealMap city={city} plan={plan} day={day} hour={hour} selected={selected} onSelect={setSelected} />
            <div className="flex flex-wrap gap-4 mt-2 text-xs text-slate-400">
              <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-full bg-teal-400" />Water flowing this hour</span>
              <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-full bg-slate-500" />Waiting for its turn</span>
              <span>Point size = population (Dubai Statistics Center)</span>
              <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-sm bg-white border border-red-600" />Hospital (always on)</span>
              <span>Like falaj shares: every community gets its hours, and the order rotates daily.</span>
            </div>
            {sel && (
              <div className="mt-3 rounded-xl bg-slate-950/70 border border-slate-800 p-3 grid sm:grid-cols-3 gap-2 text-sm">
                <div><div className="text-slate-100 font-semibold">{sel.name_en}</div><div className="text-slate-400" dir="rtl">{sel.name_ar}</div>
                  <div className="text-xs text-slate-500">{fmt(sel.population)} people · community {sel.id}</div></div>
                <div><div className="text-xs text-slate-400">Water today (day {day + 1})</div>
                  <div className="text-teal-300 font-semibold">{plan.days[day].windows[sel.id].join(', ')}</div>
                  <div className="text-xs text-slate-400">{fmt(plan.days[day].lpcd)} L per person · {fmt(sel.population * plan.days[day].lpcd / 1e6, 1)} million L for the area</div>
                  <div className="text-xs text-slate-500">{fmt(100 * sel.population / city.constants.population, 2)}% of Dubai's home water (by population)</div></div>
                <div><div className="text-xs text-slate-400">Hospitals here</div>
                  <div className="text-slate-200">{sel.hospitals.length ? sel.hospitals.join(', ') : '-'}</div></div>
              </div>
            )}
          </div>

          {/* ------------------------------------------------ chat + needs */}
          <div className="col-span-12 lg:col-span-5 space-y-4">
            <div className="panel"><Chat role="operator" setRole={setRole} lockRole messages={msgs} busy={busy} onSend={send} /></div>
            <div className="panel">
              <h2 className="panel-title">Priority households awaiting approval</h2>
              {desk.needs.length === 0 && <div className="text-sm text-slate-500">None yet. When someone reports a dialysis patient, a baby or a bedridden relative through the public portal, Arif flags the household here.</div>}
              <div className="space-y-2">
                {desk.needs.map((n) => (
                  <div key={n.id} className="flex items-center gap-2 text-sm rounded-lg bg-slate-950/60 border border-slate-800 px-3 py-2">
                    <div className="flex-1 min-w-0">
                      <div className="text-slate-100">{n.type_label} · {n.persons} person{n.persons > 1 ? 's' : ''} · {n.community_name}</div>
                      <div className="text-xs text-slate-500 truncate" dir="auto">{n.id} · “{n.message}”</div>
                    </div>
                    {n.status === 'pending' ? (
                      <>
                        <button className="rounded bg-emerald-500 text-slate-950 px-2 py-1 text-xs font-semibold cursor-pointer" onClick={() => decide(n.id, 'approve')}>Approve</button>
                        <button className="rounded bg-slate-700 text-slate-200 px-2 py-1 text-xs cursor-pointer" onClick={() => decide(n.id, 'reject')}>Reject</button>
                      </>
                    ) : <span className={`text-xs ${n.status === 'approved' ? 'text-emerald-300' : 'text-slate-500'}`}>{n.status}</span>}
                  </div>
                ))}
              </div>
              {pending.length > 0 && <div className="text-xs text-amber-300 mt-2">{pending.length} waiting for operator approval</div>}
            </div>
          </div>
        </section>

        {/* ------------------------------------------------ comparison */}
        <section className="grid grid-cols-12 gap-4">
          <div className="col-span-12 lg:col-span-8 panel">
            <h2 className="panel-title">Water per person per day: Arif vs a simple equal cut vs no plan</h2>
            <ResponsiveContainer width="100%" height={240}>
              <LineChart data={chart} margin={{ left: 0, right: 10 }}>
                <CartesianGrid stroke="#252c62" />
                <XAxis dataKey="day" stroke="#8f87a6" fontSize={12} />
                <YAxis stroke="#8f87a6" fontSize={12} unit=" L" />
                <Tooltip contentStyle={{ background: '#141b45', border: '1px solid #363d78' }} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <ReferenceLine y={plan.bands.emergency} stroke="#a78bfa" strokeDasharray="4 4" label={{ value: 'UAE emergency 91 L', fill: '#a78bfa', fontSize: 11, position: 'insideTopLeft' }} />
                <ReferenceLine y={plan.bands.extreme} stroke="#f87171" strokeDasharray="4 4" label={{ value: 'extreme minimum 30 L', fill: '#f87171', fontSize: 11, position: 'insideBottomLeft' }} />
                {(Object.keys(POLICY_LABEL) as Policy[]).map((p) => (
                  <Line key={p} dataKey={p} name={POLICY_LABEL[p]} stroke={POLICY_COLOR[p]} strokeWidth={p === 'arif' ? 3 : 1.5} dot={false} />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
          <div className="col-span-12 lg:col-span-4 panel space-y-3 text-sm">
            <h2 className="panel-title">What if…</h2>
            <p className="text-xs text-slate-400 -mt-2">Test the plan against surprises. Arif plans before knowing how long repairs will really take; move the slider to make them overrun and compare the three policies.</p>
            <label className="block text-slate-300">Repairs actually take <b className="text-amber-300">{c.actual_days} days</b> (announced {c.announced_days})
              <input type="range" min={c.announced_days} max={Math.min(c.announced_days + 7, 30)} value={c.actual_days}
                onChange={(e) => whatIf({ actual_days: +e.target.value })} className="w-full accent-amber-400" />
            </label>
            <div className="flex gap-2">
              <button className={`pill ${c.season === 'summer' ? 'pill-on' : ''}`} onClick={() => whatIf({ season: 'summer' })}>Summer peak</button>
              <button className={`pill ${c.season === 'average' ? 'pill-on' : ''}`} onClick={() => whatIf({ season: 'average' })}>Average day</button>
              <button className={`pill ${c.reserve ? 'pill-on' : ''}`} onClick={() => whatIf({ reserve: !c.reserve })}>Reserve {c.reserve ? 'on' : 'off'}</button>
            </div>
            <table className="w-full text-xs mt-1">
              <thead><tr className="text-slate-500"><th className="text-left font-normal">Policy</th><th className="font-normal">Lowest day</th><th className="font-normal">Dry day</th><th className="font-normal">Hospitals</th></tr></thead>
              <tbody>
                {([['arif', A], ['equal_cut', E], ['no_plan', N]] as [Policy, typeof A][]).map(([p, s]) => (
                  <tr key={p} className="border-t border-slate-800">
                    <td className="py-1.5" style={{ color: POLICY_COLOR[p] }}>{POLICY_LABEL[p]}</td>
                    <td className="text-center">{fmt(s.min_lpcd)} L</td>
                    <td className={`text-center ${s.dry_day ? 'text-red-400' : ''}`}>{s.dry_day ? `day ${s.dry_day}` : 'never'}</td>
                    <td className={`text-center ${s.hospital_min_pct < 99.5 ? 'text-red-400' : ''}`}>{fmt(s.hospital_min_pct)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-xs text-slate-500">Arif keeps a safety margin in case repairs take longer than announced, and re-plans every day.</p>
          </div>
        </section>

        <details className="panel text-xs text-slate-400">
          <summary className="cursor-pointer text-slate-300">Data sources and assumptions</summary>
          <ul className="mt-2 space-y-1">
            {city.sources.map((s) => <li key={s.what}><span className="text-slate-200">{s.what}</span> - {s.source}</li>)}
            <li className="text-amber-300/80">Assumptions: home water split evenly per person (DEWA residential total ÷ population); reservoirs 90% full at the start; pipes carry up to 2x average flow when a community's valves are open; hospital supply is ring-fenced; Arif plans for 1.5x the announced outage. Community shapes are approximated from official centroids. The crisis itself is a simulation.</li>
          </ul>
        </details>
      </main>
      {caseOpen && <IncidentRoom city={city} plan={plan} onPlan={(p, d) => { setPlan(p); if (d) setDesk(d) }} onClose={() => setCaseOpen(false)} />}
      {help && <Help kind="dewa" onClose={() => { setHelp(false); try { localStorage.setItem('arif_help_dewa', '1') } catch { /* ignore */ } }} />}
      {toast && <div className="fixed bottom-5 left-1/2 -translate-x-1/2 bg-emerald-500 text-slate-950 font-medium rounded-xl px-4 py-2 shadow-xl text-sm">{toast}</div>}
    </div>
  )
}

function Big({ label, value, sub, tone }: { label: string; value: string; sub: string; tone: 'good' | 'bad' }) {
  return (
    <div className={`rounded-2xl border p-4 ${tone === 'bad' ? 'border-red-900/60 bg-red-950/30' : 'border-teal-900/60 bg-teal-950/20'}`}>
      <div className="text-xs uppercase tracking-wide text-slate-400">{label}</div>
      <div className={`text-2xl font-bold mt-1 ${tone === 'bad' ? 'text-red-300' : 'text-teal-300'}`}>{value}</div>
      <div className="text-xs text-slate-400 mt-1">{sub}</div>
    </div>
  )
}
