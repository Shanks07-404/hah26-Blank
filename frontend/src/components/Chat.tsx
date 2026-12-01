import { useEffect, useRef, useState } from 'react'
import type { AgentReply, TraceStep } from '../api'

export interface Msg {
  who: 'user' | 'arif'
  role: 'operator' | 'resident'
  text: string
  reply?: AgentReply
}

const EXAMPLES = {
  operator: [
    'Jebel Ali is down to 20% after the strike. Repairs should take about 6 days. No strategic reserve.',
    'Jebel Ali fully offline for a week, it is July, reserve available.',
    'Community 365 is waiting for water. Check that and get back.',
    'Which areas have water right now?',
  ],
  resident: [
    'I live in Al Nahda Second and my father is on home dialysis. When do we get water?',
    'أنا في الكرامة، متى تصل المياه غداً؟',
    'How much water do we get in Dubai Marina?',
    'When is water coming in Al Barsha?',
  ],
}

const STEP_LABEL: Record<string, string> = { understand: 'Understand', act: 'Act', answer: 'Answer', check: 'Check' }

function Trace({ steps }: { steps: TraceStep[] }) {
  return (
    <ol className="mt-2 space-y-1 text-[11px] text-slate-400 border-l border-slate-700 pl-3">
      {steps.map((s, i) => (
        <li key={i}>
          <span className={`font-semibold ${s.step === 'check' ? (s.ok ? 'text-emerald-400' : 'text-amber-300') : 'text-slate-300'}`}>
            {STEP_LABEL[s.step]}
          </span>{' '}
          {s.tool && <span className="text-teal-300">{s.tool}</span>}
          {s.by && <span> · {s.by}</span>}
          {s.ms != null && <span> · {s.ms} ms</span>}
          {s.step === 'check' && <span> · {s.ok ? s.detail : `${(s.problems || []).join('; ')} → ${s.action}`}</span>}
          {s.note && <span className="text-amber-300/80"> · {s.note}</span>}
          {s.output != null && s.step !== 'answer' && (
            <pre className="whitespace-pre-wrap break-words text-slate-500 mt-0.5">{JSON.stringify(s.output)}</pre>
          )}
        </li>
      ))}
    </ol>
  )
}

export default function Chat({ role, setRole, messages, busy, onSend, examples, lockRole, placeholder }: {
  role: 'operator' | 'resident'
  setRole: (r: 'operator' | 'resident') => void
  messages: Msg[]
  busy: boolean
  onSend: (text: string) => void
  examples?: string[]
  lockRole?: boolean
  placeholder?: string
}) {
  const [text, setText] = useState('')
  const [open, setOpen] = useState<number | null>(null)
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }) }, [messages, busy])
  const shown = messages.filter((m) => m.role === role)
  const send = (t: string) => {
    if (!t.trim() || busy) return
    onSend(t.trim())
    setText('')
  }

  return (
    <div className="flex flex-col">
      {!lockRole && <div className="flex gap-1 mb-3">
        {(['operator', 'resident'] as const).map((r) => (
          <button key={r} onClick={() => setRole(r)}
            className={`flex-1 rounded-lg py-1.5 text-sm cursor-pointer ${role === r ? 'bg-teal-500 text-slate-950 font-semibold' : 'bg-slate-800 text-slate-300'}`}>
            {r === 'operator' ? 'DEWA operator' : 'Resident'}
          </button>
        ))}
      </div>}
      <div className="flex-1 min-h-[300px] max-h-[440px] overflow-y-auto space-y-3 pr-1">
        {shown.length === 0 && (
          <div className="text-sm text-slate-500">
            {role === 'operator' ? 'Describe the crisis in plain words and Arif builds the plan. Then ask about any area or the whole city; answers use the day and hour shown on the map.' : 'Ask in English or Arabic. Arif answers from the live plan.'}
          </div>
        )}
        {shown.map((m, i) => (
          <div key={i} className={m.who === 'user' ? 'text-right' : ''}>
            <div className={`inline-block max-w-[92%] rounded-2xl px-3 py-2 text-sm text-left ${m.who === 'user' ? 'bg-slate-700 text-slate-100' : 'bg-slate-900 border border-slate-700 text-slate-100'}`}>
              {m.who === 'arif' && <div className="text-[11px] text-teal-300 font-semibold mb-0.5">عريف Arif</div>}
              <div dir="auto" className="whitespace-pre-wrap">{m.text}</div>
              {m.reply && (
                <div className="mt-1">
                  <button className="text-[11px] text-slate-400 hover:text-slate-200 cursor-pointer" onClick={() => setOpen(open === i ? null : i)}>
                    {open === i ? '▾' : '▸'} How Arif worked ({m.reply.mode === 'llm' ? 'AI reply, verified' : m.reply.mode === 'clarify' ? 'asked to clarify' : 'plan template'})
                  </button>
                  {open === i && <Trace steps={m.reply.trace} />}
                </div>
              )}
            </div>
          </div>
        ))}
        {busy && <div className="text-sm text-slate-400 animate-pulse">Arif is thinking…</div>}
        <div ref={end} />
      </div>
      <div className="flex flex-wrap gap-1.5 my-2">
        {(examples ?? EXAMPLES[role]).map((e) => (
          <button key={e} dir="auto" onClick={() => send(e)} disabled={busy}
            className="text-[11px] rounded-full border border-slate-700 hover:border-teal-400 px-2 py-1 text-slate-300 cursor-pointer text-left disabled:opacity-50">
            {e.length > 60 ? e.slice(0, 58) + '…' : e}
          </button>
        ))}
      </div>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); send(text) }}>
        <input dir="auto" value={text} onChange={(e) => setText(e.target.value)} disabled={busy}
          placeholder={placeholder ?? (role === 'operator' ? 'e.g. Jebel Ali down to 30% for 5 days · or: why is Al Karama waiting?' : 'e.g. متى تصل المياه في القصيص؟')}
          className="flex-1 rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-slate-100" />
        <button className="rounded-lg bg-teal-500 text-slate-950 font-semibold px-4 cursor-pointer disabled:opacity-50" disabled={busy}>Send</button>
      </form>
    </div>
  )
}
