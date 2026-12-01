import { useCallback, useEffect, useState } from 'react'
import Chat, { type Msg } from './components/Chat'
import Help from './components/Help'
import RealMap from './components/RealMap'
import { api, fmt, type City, type DeskState, type Plan } from './api'
import type { Session } from './Login'

const T = {
  en: {
    portal: 'Resident portal', help: '? How to use', logout: 'Log out', today: 'Your water today', day: 'Day',
    flowing: 'Water is flowing now', waiting: 'Waiting for your turn', next: 'Next water', normal: 'Normal supply all day',
    allowance: 'Your allowance', perPerson: 'litres per person per day', tip: 'Fill your building tank during your window. Use water for drinking, cooking and hygiene first.',
    hospitals: 'Hospitals in your area stay on continuous supply', schedule: '24-hour schedule', ask: 'Ask Arif',
    requests: 'My requests', none: 'No requests yet. Tell Arif if someone at home needs more water (dialysis, a baby, an elderly relative).',
    city: 'Dubai right now', crisis: 'Water emergency', lost: 'of desalination capacity lost', noCrisis: 'No emergency: normal supply.',
    status: { pending: 'Waiting for DEWA approval', approved: 'Approved: extra water reserved', rejected: 'Not approved' },
    examples: ['When do we get water tomorrow?', 'How much water do we get today?', 'My father is on home dialysis. Can we get more water?'],
    ph: 'Ask in English or Arabic…', tomorrow: 'tomorrow', time: 'Time now',
  },
  ar: {
    portal: 'بوابة السكان', help: '؟ طريقة الاستخدام', logout: 'خروج', today: 'مياهك اليوم', day: 'اليوم',
    flowing: 'المياه متوفرة الآن', waiting: 'بانتظار دورك', next: 'موعد المياه التالي', normal: 'إمداد طبيعي طوال اليوم',
    allowance: 'حصتك', perPerson: 'لتر للشخص في اليوم', tip: 'املأ خزان المبنى خلال موعدك، واستخدم المياه للشرب والطبخ والنظافة أولاً.',
    hospitals: 'المستشفيات في منطقتك على إمداد مستمر', schedule: 'جدول ٢٤ ساعة', ask: 'اسأل عريف',
    requests: 'طلباتي', none: 'لا توجد طلبات. أخبر عريف إذا كان في منزلك من يحتاج مياهاً أكثر (غسيل كلوي، رضيع، مسن).',
    city: 'دبي الآن', crisis: 'حالة طوارئ مائية', lost: 'من قدرة التحلية متوقفة', noCrisis: 'لا توجد طوارئ: إمداد طبيعي.',
    status: { pending: 'بانتظار موافقة الهيئة', approved: 'تمت الموافقة: تم حجز مياه إضافية', rejected: 'لم تتم الموافقة' },
    examples: ['متى تصل المياه غداً؟', 'كم لتر نحصل عليه اليوم؟', 'والدي على غسيل كلوي في المنزل، هل يمكن الحصول على مياه أكثر؟'],
    ph: 'اسأل بالعربية أو الإنجليزية…', tomorrow: 'غداً', time: 'الوقت الآن',
  },
}

export default function ResidentPortal({ session, onLogout }: { session: Session; onLogout: () => void }) {
  const [lang, setLang] = useState<'en' | 'ar'>(session.lang ?? 'en')
  const t = T[lang]
  const home = session.community!
  const [city, setCity] = useState<City | null>(null)
  const [plan, setPlan] = useState<Plan | null>(null)
  const [desk, setDesk] = useState<DeskState | null>(null)
  const [day, setDay] = useState(0)
  const [hour, setHour] = useState(() => new Date().getHours())
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [busy, setBusy] = useState(false)
  const [myNeeds, setMyNeeds] = useState<string[]>([])
  const [help, setHelp] = useState(() => { try { return !localStorage.getItem('arif_help_res') } catch { return true } })

  const refresh = useCallback(() => api.state().then((s) => { setPlan(s.plan); setDesk(s) }), [])
  useEffect(() => {
    api.city().then(setCity)
    refresh()
    const iv = setInterval(refresh, 8000)   // follow the operator's latest plan
    return () => clearInterval(iv)
  }, [refresh])

  const send = useCallback(async (text: string) => {
    setMsgs((m) => [...m, { who: 'user', role: 'resident', text }])
    setBusy(true)
    try {
      const r = await api.resident(text, day, home)
      setMsgs((m) => [...m, { who: 'arif', role: 'resident', text: r.reply, reply: r }])
      setDesk(r.state)
      if (r.need) setMyNeeds((n) => (n.includes(r.need!.id) ? n : [...n, r.need!.id]))
    } catch (e: any) {
      setMsgs((m) => [...m, { who: 'arif', role: 'resident', text: `Error: ${e.message}` }])
    } finally { setBusy(false) }
  }, [day, home])

  if (!city || !plan || !desk) return <div className="p-10 text-slate-400">Loading…</div>
  const c = city.geojson.features.find((f) => f.properties.id === home)!.properties
  const d = plan.days[day]
  const row = d.rows[home]
  const wins = d.windows[home]
  const allDay = row.every((x) => x === 1)
  const flowing = row[hour] === 1
  const later = row.findIndex((x, h) => h > hour && x === 1)
  const tomorrow = plan.days[day + 1]?.rows[home]
  const nextStart = flowing ? null : later >= 0 ? `${String(later).padStart(2, '0')}:00` :
    tomorrow ? `${String(tomorrow.findIndex((x) => x === 1)).padStart(2, '0')}:00 ${t.tomorrow}` : null
  const mine = desk.needs.filter((n) => myNeeds.includes(n.id) || n.community === home)
  const crisisOn = plan.days.some((x) => x.in_outage)

  return (
    <div className="min-h-screen" dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <header className="border-b border-slate-800 bg-slate-950/80 backdrop-blur sticky top-0 z-[1000]">
        <div className="max-w-[1300px] mx-auto px-5 py-3 flex flex-wrap items-center gap-3">
          <span className="text-2xl font-bold text-teal-300">عريف</span>
          <span className="text-xl font-semibold text-slate-100">Arif</span>
          <span className="text-xs px-2 py-1 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30">{t.portal}</span>
          <span className="text-slate-300 text-sm">{lang === 'ar' ? c.name_ar : c.name_en}</span>
          <div className="ms-auto flex items-center gap-2 text-xs">
            <button className={`pill ${lang === 'en' ? 'pill-on' : ''}`} onClick={() => setLang('en')}>EN</button>
            <button className={`pill ${lang === 'ar' ? 'pill-on' : ''}`} onClick={() => setLang('ar')}>عربي</button>
            <button className="px-2 py-1 rounded border border-slate-600 text-slate-200 cursor-pointer" onClick={() => setHelp(true)}>{t.help}</button>
            <span className="text-slate-400">{session.name}</span>
            <button className="px-2 py-1 rounded bg-slate-800 text-slate-200 cursor-pointer" onClick={onLogout}>{t.logout}</button>
          </div>
        </div>
      </header>

      <main className="max-w-[1300px] mx-auto px-5 py-4 space-y-4">
        <div className={`rounded-xl px-4 py-2 text-sm ${crisisOn ? 'bg-red-950/40 border border-red-900/60 text-red-200' : 'bg-emerald-950/30 border border-emerald-900/50 text-emerald-200'}`}>
          {crisisOn ? `${t.crisis}: ${Math.round(plan.crisis.loss * 100)}% ${t.lost}.` : t.noCrisis}
        </div>

        <section className="grid grid-cols-12 gap-4">
          <div className="col-span-12 lg:col-span-5 space-y-4">
            <div className="panel">
              <div className="flex items-center justify-between">
                <h2 className="panel-title !mb-0">{t.today}</h2>
                <div className="flex gap-1">
                  {plan.days.map((x, i) => (
                    <button key={i} onClick={() => setDay(i)}
                      className={`w-7 h-7 rounded text-xs cursor-pointer ${day === i ? 'bg-teal-500 text-slate-950 font-bold' : x.in_outage ? 'bg-red-950 text-red-200' : 'bg-slate-800 text-slate-300'}`}>{i + 1}</button>
                  ))}
                </div>
              </div>
              <div className={`mt-3 rounded-xl p-4 ${allDay || flowing ? 'bg-teal-500/15 border border-teal-500/40' : 'bg-slate-800/60 border border-slate-700'}`}>
                <div className="text-xs text-slate-400">{t.time} {String(hour).padStart(2, '0')}:00 · {t.day} {day + 1}</div>
                <div className={`text-2xl font-bold mt-1 ${allDay || flowing ? 'text-teal-300' : 'text-slate-200'}`}>
                  {allDay ? t.normal : flowing ? t.flowing : t.waiting}
                </div>
                {!allDay && (
                  <div className="mt-2 text-lg text-slate-100" dir="ltr">{wins.join(', ')}</div>
                )}
                {!allDay && !flowing && nextStart && <div className="text-sm text-slate-400 mt-1">{t.next}: <span dir="ltr">{nextStart}</span></div>}
              </div>
              <div className="mt-3 flex items-end gap-2">
                <div className="text-4xl font-bold text-slate-100">{fmt(d.lpcd)}</div>
                <div className="text-sm text-slate-400 pb-1">{t.perPerson}</div>
              </div>
              <p className="text-sm text-slate-300 mt-2">{t.tip}</p>
              {c.hospitals.length > 0 && <p className="text-sm text-emerald-300 mt-2">✚ {t.hospitals}: {c.hospitals.join(', ')}</p>}
              <div className="mt-4">
                <div className="text-xs text-slate-400 mb-1">{t.schedule}</div>
                <div className="grid gap-[2px]" style={{ gridTemplateColumns: 'repeat(24, minmax(0, 1fr))' }} dir="ltr">
                  {row.map((v, h) => (
                    <div key={h} onClick={() => setHour(h)} title={`${String(h).padStart(2, '0')}:00`}
                      className={`h-7 rounded-sm cursor-pointer ${v ? 'bg-teal-400' : 'bg-slate-800'} ${h === hour ? 'ring-2 ring-amber-300' : ''}`} />
                  ))}
                </div>
                <div className="flex justify-between text-[10px] text-slate-500 mt-0.5" dir="ltr"><span>00</span><span>06</span><span>12</span><span>18</span><span>24</span></div>
              </div>
            </div>
            <div className="panel">
              <h2 className="panel-title">{t.requests}</h2>
              {mine.length === 0 ? <div className="text-sm text-slate-500">{t.none}</div> : (
                <div className="space-y-2">
                  {mine.map((n) => (
                    <div key={n.id} className="rounded-lg bg-slate-950/60 border border-slate-800 px-3 py-2 text-sm">
                      <div className="text-slate-100">{n.type_label} · {n.persons} · {n.id}</div>
                      <div className={n.status === 'approved' ? 'text-emerald-300' : n.status === 'rejected' ? 'text-slate-500' : 'text-amber-300'}>{t.status[n.status]}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
          <div className="col-span-12 lg:col-span-7 panel">
            <h2 className="panel-title">{t.ask}</h2>
            <Chat role="resident" setRole={() => {}} lockRole messages={msgs} busy={busy} onSend={send} examples={t.examples} placeholder={t.ph} />
          </div>
        </section>

        <section className="panel">
          <h2 className="panel-title">{t.city}</h2>
          <div className="flex items-center gap-3 mb-2" dir="ltr">
            <input type="range" min={0} max={23} value={hour} onChange={(e) => setHour(+e.target.value)} className="flex-1 accent-teal-400" />
            <span className="text-slate-200 w-14 text-right">{String(hour).padStart(2, '0')}:00</span>
          </div>
          <div dir="ltr"><RealMap city={city} plan={plan} day={day} hour={hour} selected={home} onSelect={() => {}} focus={home} height="h-[420px]" /></div>
        </section>
      </main>
      {help && <Help kind="resident" lang={lang} onClose={() => { setHelp(false); try { localStorage.setItem('arif_help_res', '1') } catch { /* ignore */ } }} />}
    </div>
  )
}
