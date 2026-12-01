import { useEffect, useMemo, useState } from 'react'
import { api, type City } from './api'

export interface Session {
  kind: 'dewa' | 'resident'
  name: string
  community?: string
  lang?: 'en' | 'ar'
}

export default function Login({ kind, onLogin, onBack }: { kind: 'dewa' | 'resident'; onLogin: (s: Session) => void; onBack: () => void }) {
  const [city, setCity] = useState<City | null>(null)
  const [name, setName] = useState('')
  const [code, setCode] = useState('')
  const [q, setQ] = useState('')
  const [community, setCommunity] = useState('')
  const [lang, setLang] = useState<'en' | 'ar'>('en')
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { if (kind === 'resident') api.city().then(setCity).catch(() => setErr('Cannot reach the Arif server.')) }, [kind])

  const options = useMemo(() => {
    if (!city) return []
    const t = q.trim().toLowerCase()
    return city.geojson.features.map((f) => f.properties)
      .filter((c) => c.population >= 300)
      .filter((c) => !t || c.name_en.toLowerCase().includes(t) || c.name_ar.includes(q.trim()) || c.id === t ||
        c.aliases.some((a) => a.toLowerCase().includes(t)))
      .sort((a, b) => a.name_en.localeCompare(b.name_en))
      .slice(0, 60)
  }, [city, q])

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (kind === 'dewa') {
      if (!name.trim() || !code.trim()) return setErr('Enter your name and staff ID.')
      onLogin({ kind, name: name.trim() })
    } else {
      if (!community) return setErr(lang === 'ar' ? 'اختر منطقتك.' : 'Choose your community.')
      onLogin({ kind, name: name.trim() || (lang === 'ar' ? 'مقيم' : 'Resident'), community, lang })
    }
  }

  const ar = kind === 'resident' && lang === 'ar'
  return (
    <div className="min-h-screen grid place-items-center p-4">
      <form onSubmit={submit} dir={ar ? 'rtl' : 'ltr'} className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/70 p-7 space-y-4">
        <button type="button" className="text-sm text-slate-400 hover:text-slate-200 cursor-pointer" onClick={onBack}>{ar ? '→ رجوع' : '← Back'}</button>
        <div className="flex items-baseline gap-2">
          <span className="text-2xl font-bold text-teal-300">عريف</span>
          <span className="text-xl font-semibold text-slate-100">Arif</span>
        </div>
        <h1 className="text-2xl font-semibold text-slate-100">
          {kind === 'dewa' ? 'DEWA operator login' : ar ? 'دخول السكان' : 'Resident login'}
        </h1>
        {kind === 'dewa' ? (
          <>
            <div><label className="lbl">Name</label><input className="inp" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Shanks" /></div>
            <div><label className="lbl">Staff ID</label><input className="inp" value={code} onChange={(e) => setCode(e.target.value)} placeholder="any ID works in this prototype" /></div>
            <p className="text-xs text-slate-500">Prototype: no password is stored or checked. A real deployment would use DEWA's single sign-on.</p>
          </>
        ) : (
          <>
            <div className="flex gap-2">
              <button type="button" className={`pill ${lang === 'en' ? 'pill-on' : ''}`} onClick={() => setLang('en')}>English</button>
              <button type="button" className={`pill ${lang === 'ar' ? 'pill-on' : ''}`} onClick={() => setLang('ar')}>العربية</button>
            </div>
            <div><label className="lbl">{ar ? 'الاسم (اختياري)' : 'Name (optional)'}</label>
              <input className="inp" value={name} onChange={(e) => setName(e.target.value)} /></div>
            <div><label className="lbl">{ar ? 'ابحث عن منطقتك' : 'Find your community'}</label>
              <input className="inp" value={q} onChange={(e) => setQ(e.target.value)} placeholder={ar ? 'مثال: الكرامة' : 'e.g. Al Karama, JLT, The Springs, 318'} /></div>
            <div className="max-h-52 overflow-y-auto rounded-lg border border-slate-800 divide-y divide-slate-800">
              {!city && <div className="p-3 text-sm text-slate-500">Loading communities…</div>}
              {options.map((c) => (
                <button type="button" key={c.id} onClick={() => setCommunity(c.id)}
                  className={`w-full text-start px-3 py-2 text-sm cursor-pointer ${community === c.id ? 'bg-teal-500/20 text-teal-200' : 'text-slate-300 hover:bg-slate-800'}`}>
                  {ar ? c.name_ar : c.name_en} <span className="text-slate-500">· {ar ? c.name_en : c.name_ar} · {c.id}</span>
                  {c.aliases.length > 0 && <span className="text-slate-500"> · {c.aliases.slice(0, 2).join(', ')}</span>}
                </button>
              ))}
            </div>
            <p className="text-xs text-slate-500">{ar ? 'نموذج أولي: لا يتم حفظ أي كلمة مرور.' : 'Prototype: no password needed. A real deployment would use UAE Pass.'}</p>
          </>
        )}
        {err && <div className="text-sm text-red-400">{err}</div>}
        <button className="btn-primary w-full py-2.5">{ar ? 'دخول' : 'Log in'}</button>
      </form>
    </div>
  )
}
