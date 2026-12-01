const DEWA = {
  title: 'How to use the DEWA operator portal',
  steps: [
    ['Report the crisis', 'In the chat, type what happened in plain words, e.g. "Jebel Ali is down to 20% for about 6 days, no reserve". Arif builds a plan for all 224 communities in seconds. You can also use the example buttons.'],
    ['Read the three numbers', 'Top row: what happens with no plan, what Arif gives every person per day, and hospital supply. The UAE emergency targets are 91 L (emergency) and 30 L (extreme) per person per day.'],
    ['Watch the rotation', 'Press ▶ Play on the map. Teal points have water this hour, dark points are waiting for their turn. Pick a day at the top of the map. Click a point to see that community\'s hours.'],
    ['Ask Arif about any area', 'Ask "Community 365 is waiting for water, check that", "Why is JLT waiting?" or "Which areas have water right now?". Answers use the day and hour shown on the map.'],
    ['Approve priority households', 'Households that report dialysis patients, babies or bedridden relatives appear under Priority households. Approve to protect them: the plan re-optimises immediately.'],
    ['Test surprises', 'In "What if…", make repairs take longer than announced, switch summer/average demand or the strategic reserve, and compare Arif with an equal cut and no plan.'],
    ['Run the case study', 'Press "Case study" in the header for a guided incident: Arif assesses, proposes, dispatches tankers and drafts the public notice, and you approve each step.'],
    ['Check the AI', 'Every reply has "How Arif worked": what the AI understood, which tools ran, and the check that every time and litre figure matches the plan.'],
  ],
}
const RES = {
  title: 'How to use the resident portal',
  steps: [
    ['Your water today', 'The top card shows when water reaches your community today, whether it is flowing right now, and your allowance in litres per person.'],
    ['Fill up during your window', 'Water comes in turns, like the old falaj shares. Fill your building tank during your hours and use water for drinking, cooking and hygiene first.'],
    ['Ask Arif', 'Ask anything in English or Arabic: "When do we get water tomorrow?", "متى تصل المياه؟". Arif answers from the official plan.'],
    ['Report someone who needs more water', 'Tell Arif about a dialysis patient, a newborn, an elderly or bedridden relative, or a pregnancy. It is sent to DEWA for approval; you can see the status in "My requests".'],
    ['See the city', 'The map shows which communities have water now. Yours is outlined in yellow. Hospitals always stay on.'],
  ],
}
const RES_AR = {
  title: 'كيف تستخدم بوابة السكان',
  steps: [
    ['مياهك اليوم', 'تعرض البطاقة العلوية موعد وصول المياه إلى منطقتك اليوم، وهل هي متوفرة الآن، وحصتك باللتر للشخص.'],
    ['املأ الخزان في موعدك', 'تصل المياه بالدور مثل حصص الأفلاج قديماً. املأ خزان المبنى خلال موعدك واستخدم المياه للشرب والطبخ والنظافة أولاً.'],
    ['اسأل عريف', 'اسأل بالعربية أو الإنجليزية مثل: "متى تصل المياه غداً؟". يجيب عريف من الخطة الرسمية.'],
    ['أبلغ عن من يحتاج مياهاً أكثر', 'أخبر عريف عن مريض غسيل كلوي أو رضيع أو مسن أو حامل. يُرسل الطلب إلى هيئة كهرباء ومياه دبي للموافقة، ويمكنك متابعة حالته في "طلباتي".'],
    ['شاهد المدينة', 'تعرض الخريطة المناطق التي تصلها المياه الآن. منطقتك محاطة باللون الأصفر. المستشفيات تبقى على إمداد مستمر.'],
  ],
}

export default function Help({ kind, lang = 'en', onClose }: { kind: 'dewa' | 'resident'; lang?: 'en' | 'ar'; onClose: () => void }) {
  const h = kind === 'dewa' ? DEWA : lang === 'ar' ? RES_AR : RES
  return (
    <div className="fixed inset-0 z-[2000] bg-black/70 grid place-items-center p-4" onClick={onClose}>
      <div dir={lang === 'ar' && kind === 'resident' ? 'rtl' : 'ltr'} onClick={(e) => e.stopPropagation()}
        className="max-w-2xl w-full max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <h2 className="text-xl font-semibold text-slate-100">{h.title}</h2>
          <button className="text-slate-400 hover:text-slate-100 text-xl cursor-pointer" onClick={onClose}>✕</button>
        </div>
        <ol className="mt-4 space-y-3">
          {h.steps.map(([t, d], i) => (
            <li key={t} className="flex gap-3">
              <span className="shrink-0 w-7 h-7 grid place-items-center rounded-full bg-teal-500/20 text-teal-300 font-bold">{i + 1}</span>
              <div><div className="text-slate-100 font-medium">{t}</div><div className="text-sm text-slate-400">{d}</div></div>
            </li>
          ))}
        </ol>
        <button className="btn-primary w-full mt-5" onClick={onClose}>{lang === 'ar' && kind === 'resident' ? 'فهمت' : 'Got it'}</button>
      </div>
    </div>
  )
}
