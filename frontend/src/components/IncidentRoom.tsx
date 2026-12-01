import { useMemo, useState } from 'react'
import { api, fmt, type AgentReply, type City, type DeskState, type Plan, type TraceStep } from '../api'
import RealMap from './RealMap'

interface Props {
  city: City
  plan: Plan
  onPlan: (p: Plan, d?: DeskState) => void
  onClose: () => void
}

const REPORT = 'Strikes hit the Jebel Ali complex at 03:40. We have lost about 80% of desalination output. Engineers estimate 6 days of repairs. It is summer and the aquifer reserve is available.'
// Illustrative tanker depots in Dubai's industrial areas (DEWA does not publish its depots)
const DEPOTS = [
  { name: 'Al Quoz depot', id: '365' },
  { name: 'Al Qusais depot', id: '242' },
  { name: 'Dubai Investment Park depot', id: '598' },
]
const STEPS = ['Incident', 'Assessment', 'Plan', 'Tankers', 'Public notice', 'Day 3', 'Priority household', 'Summary']

const TOOLS: Record<string, string> = {
  run_plan: 'ran the optimiser (linear program over 224 communities)',
  find_community: 'looked up the community in the official list of 224',
  register_need: 'registered the household for operator approval',
  get_community_plan: "read the community's water hours from the live plan",
}
const ms = (t: TraceStep) => (t.ms ? ` in ${fmt(t.ms / 1000, 1)} s` : '')
const LANG: Record<string, string> = { en: 'English', ar: 'Arabic' }

// Turn the agent's real trace into plain sentences, so the audience sees what actually ran.
function traceLines(trace: TraceStep[]): { text: string; ok: boolean }[] {
  return trace.map((t) => {
    const l = (t as TraceStep & { lang?: string }).lang
    const pre = l ? `${LANG[l]}: ` : ''
    if (t.step === 'understand') {
      return (t.by ?? '').includes('fallback')
        ? { text: `Model unavailable (${t.note ?? 'no response'}), so keyword rules read the text`, ok: false }
        : { text: `Read by ${t.by}${ms(t)}`, ok: true }
    }
    if (t.step === 'act') return { text: `Tool: ${TOOLS[t.tool ?? ''] ?? t.tool}${ms(t)}`, ok: true }
    if (t.step === 'answer') {
      return (t.by ?? '').startsWith('template')
        ? { text: `${pre}written from the plan's template (${t.note ?? 'model unavailable'})`, ok: false }
        : { text: `${pre}written by ${t.by}${ms(t)}`, ok: true }
    }
    if (t.step === 'check') {
      return t.ok
        ? { text: `${pre}check passed: every time and litre figure matches the plan`, ok: true }
        : { text: `${pre}check caught ${(t.problems ?? []).join('; ')}, so the plan's template was used instead`, ok: false }
    }
    return { text: String(t.step), ok: true }
  })
}

function Why({ items, trace }: { items: string[]; trace?: TraceStep[] }) {
  return (
    <details className="mt-3 rounded-xl bg-slate-950/50 border border-slate-800 p-3 text-sm" open>
      <summary className="cursor-pointer text-teal-300">How Arif decided</summary>
      {trace && trace.length > 0 && (<>
        <div className="mt-2 text-xs text-slate-400">What actually ran, live:</div>
        <ul className="mt-1 space-y-1">
          {traceLines(trace).map((x, i) => (
            <li key={i} className={`flex gap-2 ${x.ok ? 'text-teal-200' : 'text-amber-300'}`}><span>{x.ok ? '✓' : '!'}</span><span>{x.text}</span></li>
          ))}
        </ul>
        <div className="mt-3 text-xs text-slate-400">Why:</div>
      </>)}
      <ul className="mt-1 space-y-1 text-slate-300 list-disc ps-5">{items.map((x) => <li key={x}>{x}</li>)}</ul>
    </details>
  )
}

export default function IncidentRoom({ city, plan, onPlan, onClose }: Props) {
  const [step, setStep] = useState(0)
  const [alertText, setAlertText] = useState(REPORT)
  const [noticeTrace, setNoticeTrace] = useState<TraceStep[]>([])
  const [busy, setBusy] = useState(false)
  const [report, setReport] = useState<AgentReply | null>(null)
  const [before, setBefore] = useState<Plan | null>(null)
  const [dispatched, setDispatched] = useState(false)
  const [picked, setPicked] = useState<Record<string, boolean>>({})
  const [published, setPublished] = useState(false)
  const [notice, setNotice] = useState<{ en: string; ar: string } | null>(null)
  const [slip, setSlip] = useState<Plan | null>(null)
  const [need, setNeed] = useState<AgentReply | null>(null)
  const [approved, setApproved] = useState<{ before: number; after: number } | null>(null)
  const comms = useMemo(() => Object.fromEntries(city.geojson.features.map((f) => [f.properties.id, f.properties])), [city])
  const ll = (id: string): [number, number] => comms[id].centroid

  const A = plan.policies.arif.summary
  const E = plan.policies.equal_cut.summary
  const N = plan.policies.no_plan.summary
  const d0 = plan.days[0]

  // tanker proposals: the most-populated communities whose first water window today starts latest
  const proposals = useMemo(() => {
    const rows = d0.rows
    const firstOn = (id: string) => { const i = rows[id].findIndex((x) => x === 1); return i < 0 ? 24 : i }
    const cands = Object.keys(rows).filter((id) => comms[id].population > 40000 && !rows[id].every((x) => x === 1))
    const list = cands.sort((a, b) => firstOn(b) - firstOn(a) || comms[b].population - comms[a].population).slice(0, 4)
    return list.map((id) => {
      const depot = DEPOTS.reduce((best, dp) => {
        const [x, y] = ll(dp.id), [tx, ty] = ll(id)
        const dd = Math.hypot(x - tx, y - ty)
        return dd < best.d ? { d: dd, dp } : best
      }, { d: 1e9, dp: DEPOTS[0] }).dp
      return { id, depot, wait: firstOn(id), why: `first water today at ${String(firstOn(id)).padStart(2, '0')}:00; ${fmt(comms[id].population)} people` }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d0, comms])

  const trucks = useMemo(() => {
    const t = dispatched ? proposals.filter((p) => picked[p.id] !== false).map((p) => ({ from: ll(p.depot.id), to: ll(p.id), label: `Drinking-water tanker to ${comms[p.id].name_en}` })) : []
    if (approved && need?.community) t.push({ from: ll('242'), to: ll(need.community), label: `Tanker for priority household in ${comms[need.community].name_en}` })
    return t
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dispatched, picked, proposals, approved, need])

  const run = async (f: () => Promise<void>) => { setBusy(true); try { await f() } finally { setBusy(false) } }

  const sendReport = () => run(async () => {
    setBefore(plan)
    const r = await api.operator(alertText.trim() || REPORT, 0, 6)
    setReport(r)
    if (r.plan) onPlan(r.plan, r.state)
  })

  // Arif (the LLM) drafts the notice from this community's plan; the guardrail checks it on the server.
  const draftNotice = () => run(async () => {
    const id = proposals[0]?.id ?? '318'
    const r = await api.notice(id, 0)
    setNotice({ en: r.en, ar: r.ar })
    setNoticeTrace(r.trace)
    setStep(4)
  })

  const repairsSlip = () => run(async () => {
    const c = plan.crisis
    const r = await api.plan({ loss: c.loss, announced_days: c.announced_days, actual_days: c.announced_days + 4, season: c.season, reserve: c.reserve })
    setSlip(r.plan)
    onPlan(r.plan, r)
  })

  const incoming = () => run(async () => {
    const r = await api.resident('My father is on home dialysis. We live in Al Nahda Second. When do we get water?', 0, '241')
    setNeed(r)
  })
  const approveNeed = () => run(async () => {
    if (!need?.need) return
    const r = await api.need(need.need.id, 'approve')
    setApproved({ before: r.lpcd_before, after: r.lpcd_after })
    onPlan(r.plan, r.state)
  })

  const next = () => setStep((s) => Math.min(s + 1, STEPS.length - 1))
  const S = slip?.policies
  const ann = plan.crisis.announced_days
  const planned = Math.max(Math.ceil(ann * 1.5), ann + 2)

  return (
    <div className="fixed inset-0 z-[3000] bg-[#0d1233]/95 backdrop-blur overflow-y-auto">
      <div className="max-w-[1450px] mx-auto px-5 py-5">
        <div className="flex items-center gap-3">
          <span className="text-2xl text-teal-300 kufi">عريف</span>
          <h1 className="text-2xl text-slate-100">Case study: Jebel Ali, 2 March 2026</h1>
          <span className="text-xs text-amber-300 border border-amber-400/40 rounded px-2 py-0.5">What-if built on the real strike date; plant damage is hypothetical</span>
          <button className="ms-auto btn-ghost" onClick={onClose}>Close case study</button>
        </div>
        <ol className="flex flex-wrap gap-1 mt-4">
          {STEPS.map((s, i) => (
            <li key={s}><button onClick={() => i <= step && setStep(i)}
              className={`px-3 py-1 rounded-full text-xs ${i === step ? 'bg-teal-400 text-[#062523] font-bold' : i < step ? 'bg-slate-800 text-teal-300 cursor-pointer' : 'bg-slate-900 text-slate-500'}`}>
              {i + 1}. {s}</button></li>
          ))}
        </ol>

        <div className="grid grid-cols-12 gap-4 mt-4">
          <section className="col-span-12 lg:col-span-5 panel min-h-[560px]">
            {step === 0 && (<>
              <h2 className="panel-title">03:40, an alert reaches the control room</h2>
              {!report ? (<>
                <textarea className="inp h-32 border-s-4 border-amber-400" value={alertText} onChange={(e) => setAlertText(e.target.value)} />
                <p className="text-sm text-slate-400 mt-2">The operator forwards the report to Arif exactly as written. No forms, no numbers to type. Edit it to try your own crisis: a different loss, number of days or season.</p>
                {alertText !== REPORT && <button className="btn-ghost text-xs mt-2" onClick={() => setAlertText(REPORT)}>Reset to the original alert</button>}
              </>) : (
                <blockquote className="rounded-xl bg-slate-950/60 border-s-4 border-amber-400 p-4 text-slate-100">{alertText}</blockquote>
              )}
              {!report ? (
                <button className="btn-primary w-full mt-4 py-3" disabled={busy} onClick={sendReport}>{busy ? 'Arif is reading the report…' : 'Send the report to Arif'}</button>
              ) : (<>
                <div className="mt-4 text-sm text-slate-300">What Arif understood:</div>
                <pre className="mt-1 text-xs bg-slate-950/70 rounded-lg p-3 text-teal-200 whitespace-pre-wrap">{JSON.stringify(report.trace[0]?.output, null, 1)}</pre>
                <div className="mt-3 rounded-xl bg-slate-900 border border-slate-700 p-3 text-sm text-slate-100">{report.reply}</div>
                <Why trace={report.trace} items={[
                  'The model only extracts the facts: percentage working or lost, duration and season. The subtraction is done in code, not by the model.',
                  `The optimiser plans for the announced ${fmt(report.plan?.crisis.announced_days ?? 6)} days plus a 1.5x safety margin.`,
                  'Every number in the briefing is checked against the plan before it is shown.',
                ]} />
                <button className="btn-primary w-full mt-4" onClick={next}>Confirm Arif's reading</button>
              </>)}
            </>)}

            {step === 1 && (<>
              <h2 className="panel-title">Assessment</h2>
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl bg-red-950/40 border border-red-900/60 p-3"><div className="text-xs text-slate-400">With no plan</div>
                  <div className="text-xl text-red-300 font-bold">{N.dry_day ? `Taps dry on day ${N.dry_day}` : `Lowest day ${fmt(N.min_lpcd)} L`}</div>
                  <div className="text-xs text-slate-400">Hospitals fall to {fmt(N.hospital_min_pct)}%</div></div>
                <div className="rounded-xl bg-teal-950/40 border border-teal-900/60 p-3"><div className="text-xs text-slate-400">With Arif</div>
                  <div className="text-xl text-teal-300 font-bold">{fmt(A.min_lpcd)} L every day</div>
                  <div className="text-xs text-slate-400">Hospitals 100%</div></div>
              </div>
              <Why items={[
                `Production drops to ${fmt(495 * (1 - plan.crisis.loss))} MIGD against ${fmt(plan.demand.total_tap)} MIG/day needed at the tap (DEWA 2025 summer peak).`,
                'Storage of 1,062 MIG covers the gap for only a few days, so rationing must start now, not when the tanks empty.',
                `${city.hospitals.length} major hospitals and ${fmt(city.constants.hospital_beds)} beds are ring-fenced first (WHO 300 L per bed).`,
                'The UAE Water Security Strategy sets 30 L (extreme) and 91 L (emergency) per person; Arif guarantees these before anything else.',
              ]} />
              <button className="btn-primary w-full mt-4" onClick={next}>Accept the assessment</button>
            </>)}

            {step === 2 && (<>
              <h2 className="panel-title">Choose the plan</h2>
              {([['Arif (recommended)', A, 'teal'], ['Equal cut, hospitals protected', E, 'amber'], ['No plan', N, 'red']] as const).map(([name, s, c]) => (
                <div key={name} className={`rounded-xl p-3 mb-2 border ${c === 'teal' ? 'border-teal-400 bg-teal-950/30' : 'border-slate-800 bg-slate-950/40'}`}>
                  <div className={`font-semibold ${c === 'teal' ? 'text-teal-300' : c === 'amber' ? 'text-amber-300' : 'text-red-300'}`}>{name}</div>
                  <div className="text-sm text-slate-300">Lowest day {fmt(s.min_lpcd)} L · hospitals {fmt(s.hospital_min_pct)}% · business & government {fmt(s.business_min_pct)}% on the worst day</div>
                </div>
              ))}
              <Why items={[
                'Arif protects homes and hospitals first and cuts business and government water harder; an equal cut spreads the pain evenly, including to homes.',
                `Arif keeps a reserve for repairs that overrun; the equal cut spends storage to last exactly the announced ${ann} days.`,
                'Water is spread evenly across days so no day is much worse than another (max-min fairness).',
              ]} />
              <button className="btn-primary w-full mt-4" onClick={next}>Adopt Arif's plan</button>
            </>)}

            {step === 3 && (<>
              <h2 className="panel-title">Tankers for the longest waits</h2>
              <p className="text-sm text-slate-400">Arif proposes drinking-water tankers for the large communities whose first piped water today comes latest. Untick any you do not want.</p>
              <div className="mt-3 space-y-2">
                {proposals.map((p) => (
                  <label key={p.id} className="flex items-start gap-3 rounded-xl bg-slate-950/50 border border-slate-800 p-3 text-sm cursor-pointer">
                    <input type="checkbox" className="mt-1 accent-teal-400" checked={picked[p.id] !== false} disabled={dispatched}
                      onChange={(e) => setPicked((x) => ({ ...x, [p.id]: e.target.checked }))} />
                    <div><div className="text-slate-100">{comms[p.id].name_en} <span className="text-slate-500">({comms[p.id].name_ar})</span></div>
                      <div className="text-slate-400">from {p.depot.name} · {p.why}</div></div>
                  </label>
                ))}
              </div>
              <Why items={[
                'Ranked by how late the community’s first water window is today, then by population.',
                'Each tanker leaves from the nearest depot. Depots are illustrative: DEWA does not publish them.',
                'Tankers carry drinking water only; the piped rotation is unchanged.',
              ]} />
              {!dispatched
                ? <button className="btn-primary w-full mt-4" onClick={() => setDispatched(true)}>Approve dispatch</button>
                : <button className="btn-primary w-full mt-4" disabled={busy} onClick={draftNotice}>{busy ? 'Arif is drafting the notice…' : 'Tankers on the way. Next: public notice'}</button>}
            </>)}

            {step === 4 && notice && (<>
              <h2 className="panel-title">Public notice, drafted by Arif</h2>
              <p className="text-sm text-slate-400">Written live by Arif for {comms[proposals[0]?.id ?? '318']?.name_en}, in English and Arabic, from that community's plan. Edit before publishing.</p>
              <textarea className="inp mt-3 h-28" value={notice.en} onChange={(e) => setNotice({ ...notice, en: e.target.value })} />
              <textarea dir="rtl" className="inp mt-2 h-28" value={notice.ar} onChange={(e) => setNotice({ ...notice, ar: e.target.value })} />
              <Why trace={noticeTrace} items={['The model sees only this community\'s facts from the plan: its water hours, the allowance and the cause.', 'If the model changes any time or litre figure, the guardrail swaps in the plan\'s own template.']} />
              {!published
                ? <button className="btn-primary w-full mt-4" onClick={() => setPublished(true)}>Approve and publish to 224 communities</button>
                : <button className="btn-primary w-full mt-4" onClick={next}>Published. Next: day 3</button>}
            </>)}

            {step === 5 && (<>
              <h2 className="panel-title">Day 3: repairs will take 4 more days</h2>
              <p className="text-sm text-slate-400">Engineers now say the outage will last 10 days, not 6.</p>
              {!slip ? (
                <button className="btn-primary w-full mt-4 py-3" disabled={busy} onClick={repairsSlip}>{busy ? 'Re-planning…' : 'Tell Arif and re-plan'}</button>
              ) : (<>
                <div className="grid grid-cols-2 gap-3 mt-3">
                  <div className="rounded-xl bg-teal-950/40 border border-teal-900/60 p-3"><div className="text-xs text-slate-400">Arif</div>
                    <div className="text-xl text-teal-300 font-bold">Lowest day {fmt(S!.arif.summary.min_lpcd)} L</div>
                    <div className="text-xs text-slate-400">Hospitals {fmt(S!.arif.summary.hospital_min_pct)}%</div></div>
                  <div className="rounded-xl bg-red-950/40 border border-red-900/60 p-3"><div className="text-xs text-slate-400">Equal cut</div>
                    <div className="text-xl text-red-300 font-bold">{S!.equal_cut.summary.dry_day ? `Below 30 L on day ${S!.equal_cut.summary.dry_day}` : `Lowest day ${fmt(S!.equal_cut.summary.min_lpcd)} L`}</div>
                    <div className="text-xs text-slate-400">Hospitals {fmt(S!.equal_cut.summary.hospital_min_pct)}%</div></div>
                </div>
                <Why items={[
                  `Arif planned for ${planned} days from the start (1.5x the announcement), so the extra days eat into a reserve it had kept.`,
                  'It re-plans every day with the new estimate and lowers the daily allowance gradually instead of cutting off.',
                  `The equal cut spent storage to last exactly ${ann} days, so it has nothing left for the extra 4.`,
                ]} />
                <button className="btn-primary w-full mt-4" onClick={next}>Approve the new plan</button>
              </>)}
            </>)}

            {step === 6 && (<>
              <h2 className="panel-title">A message arrives through the public portal</h2>
              {!need ? (
                <button className="btn-primary w-full mt-2 py-3" disabled={busy} onClick={incoming}>{busy ? 'Arif is reading…' : 'Show the incoming message'}</button>
              ) : (<>
                <blockquote className="rounded-xl bg-slate-950/60 border-s-4 border-teal-400 p-3 text-slate-100 text-sm">My father is on home dialysis. We live in Al Nahda Second. When do we get water?</blockquote>
                <div className="mt-2 text-sm text-slate-300">Arif's reply to them:</div>
                <div className="rounded-xl bg-slate-900 border border-slate-700 p-3 text-sm text-slate-100">{need.reply}</div>
                <Why trace={need.trace} items={[
                  'The model extracts the place, the need type (home dialysis) and the language; code does the lookups.',
                  'Nothing changes for the household until a person approves it.',
                ]} />
                {!approved
                  ? <button className="btn-primary w-full mt-4" disabled={busy} onClick={approveNeed}>Approve priority household</button>
                  : <>
                    <div className="mt-3 text-sm text-emerald-300">Approved. The plan re-optimised: 150 extra litres a day reserved for this household; everyone else {fmt(approved.before)} L → {fmt(approved.after)} L today. A tanker is on its way.</div>
                    <button className="btn-primary w-full mt-4" onClick={next}>Finish</button></>}
              </>)}
            </>)}

            {step === 7 && (<>
              <h2 className="panel-title">What Arif did, and what people decided</h2>
              <ul className="space-y-2 text-sm text-slate-200">
                <li>Read a free-text incident report and turned it into a plan for 224 communities.</li>
                <li>Kept hospitals at 100% and every person at or above the UAE emergency minimums.</li>
                <li>Proposed tanker runs; the operator chose which to send.</li>
                <li>Drafted bilingual notices; the operator edited and published them.</li>
                <li>Re-planned when repairs slipped, without running the tanks dry.</li>
                <li>Spotted a dialysis patient in a message; the operator approved extra water.</li>
              </ul>
              <p className="text-sm text-slate-400 mt-4">Arif proposes and explains. People decide. Every number shown was checked against the plan.</p>
              <button className="btn-primary w-full mt-4" onClick={onClose}>Back to the control room</button>
            </>)}
          </section>

          <section className="col-span-12 lg:col-span-7 panel">
            <h2 className="panel-title">{trucks.length ? 'Tankers moving across Dubai' : 'Dubai water network'}</h2>
            <RealMap city={city} plan={plan} day={0} hour={6} selected={need?.community ?? null} onSelect={() => {}} trucks={trucks} height="h-[600px]" />
            {before && step >= 1 && <p className="text-xs text-slate-500 mt-2">Map shows 06:00 on day 1 of the plan. Teal communities have piped water at that hour.</p>}
          </section>
        </div>
      </div>
    </div>
  )
}
