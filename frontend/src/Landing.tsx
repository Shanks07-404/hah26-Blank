import '@fontsource/manrope/400.css'
import '@fontsource/manrope/500.css'
import '@fontsource/manrope/700.css'
import '@fontsource/reem-kufi/400.css'
import '@fontsource/reem-kufi/500.css'
import '@fontsource/reem-kufi/600.css'
import { useEffect, useState } from 'react'
import './landing.css'

type Go = (p: 'login-dewa' | 'login-resident') => void

// Six real Dubai communities taking their turn, like plots on a falaj.
const PLOTS = [
  { en: 'Al Karama', ar: 'الكرامة', x: 520, y: 70 },
  { en: 'Mirdif', ar: 'مردف', x: 560, y: 150 },
  { en: 'Al Qusais', ar: 'القصيص', x: 575, y: 232 },
  { en: 'Al Barsha', ar: 'البرشاء', x: 560, y: 314 },
  { en: 'Dubai Marina', ar: 'دبي مارينا', x: 520, y: 396 },
  { en: 'The Springs', ar: 'الينابيع', x: 455, y: 466 },
]
const HOURS = [6, 10, 14, 18, 22, 2]

function Falaj() {
  const [turn, setTurn] = useState(0)
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const t = setInterval(() => setTurn((x) => (x + 1) % PLOTS.length), 1600)
    return () => clearInterval(t)
  }, [])
  const h = HOURS[turn]
  const day = h >= 6 && h < 18
  // mother channel from the sea (left) to the distribution point
  const trunk = 'M 20 270 C 120 270, 170 240, 260 250 S 360 262, 400 262'
  return (
    <div>
      <svg className="lp-falaj" viewBox="0 0 700 520" role="img"
        aria-label="A falaj channel shares water between six Dubai communities, one turn at a time">
        <text x="20" y="300" className="label">Jebel Ali</text>
        <text x="20" y="318" className="ar">جبل علي</text>
        <circle cx="20" cy="270" r="9" className="well" />
        <path d={trunk} className="channel" />
        <path d={trunk} className="water" />
        {PLOTS.map((p, i) => {
          const d = `M 400 262 C 440 262, ${p.x - 90} ${p.y + 12}, ${p.x - 18} ${p.y + 12}`
          return (
            <g key={p.en} className={`branch ${i === turn ? 'on' : ''}`}>
              <path d={d} className="channel" style={{ strokeWidth: 9 }} />
              <path d={d} className="water" style={{ strokeWidth: 3.5 }} />
              <rect x={p.x - 18} y={p.y - 4} width="34" height="32" rx="6" className="plot" />
              <text x={p.x + 24} y={p.y + 10} className="label">{p.en}</text>
              <text x={p.x + 24} y={p.y + 26} className="ar">{p.ar}</text>
            </g>
          )
        })}
        <circle cx="400" cy="262" r="7" className="well" />
        {/* the share clock: sun by day, star by night */}
        <g transform="translate(250 120)">
          <circle r="44" fill="none" stroke="#39407a" strokeWidth="1.5" />
          {Array.from({ length: 24 }, (_, k) => (
            <line key={k} x1="0" y1="-44" x2="0" y2={k % 6 === 0 ? -36 : -40} stroke="#4a5191" strokeWidth="1.5"
              transform={`rotate(${k * 15})`} />
          ))}
          <g transform={`rotate(${h * 15})`} style={{ transition: 'transform 600ms ease' }}>
            <line x1="0" y1="0" x2="0" y2="-30" stroke={day ? '#e9a23b' : '#cfd3ff'} strokeWidth="3" strokeLinecap="round" />
            {day
              ? <circle cx="0" cy="-34" r="6" fill="#e9a23b" />
              : <path d="M0 -41 L2 -36 L7 -36 L3 -33 L4.5 -28 L0 -31 L-4.5 -28 L-3 -33 L-7 -36 L-2 -36 Z" fill="#cfd3ff" />}
          </g>
          <text y="62" textAnchor="middle" className="label">{String(h).padStart(2, '0')}:00</text>
        </g>
      </svg>
      <div className="lp-dial" aria-live="polite">
        Now flowing to <b>{PLOTS[turn].en}</b>. Every community gets its turn, then the order rotates.
      </div>
    </div>
  )
}

function Pattern() {
  // eight-pointed star lattice, as in mashrabiya screens and old Gulf doors
  return (
    <svg className="lp-pattern" width="100%" height="100%" aria-hidden="true">
      <defs>
        <pattern id="khatam" width="64" height="64" patternUnits="userSpaceOnUse">
          <g fill="none" stroke="#ead7ae" strokeWidth="1.2">
            <rect x="18" y="18" width="28" height="28" />
            <rect x="18" y="18" width="28" height="28" transform="rotate(45 32 32)" />
            <circle cx="32" cy="32" r="5" />
            <path d="M0 32 H12 M52 32 H64 M32 0 V12 M32 52 V64" />
          </g>
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#khatam)" />
    </svg>
  )
}

function Skyline() {
  // dunes, a wind-tower house of old Dubai, and a generic modern skyline behind
  return (
    <svg className="lp-skyline" viewBox="0 0 1440 150" preserveAspectRatio="none" aria-hidden="true">
      <path fill="#0b0f2c" d="M0 150 V110 H60 V70 H82 V110 H120 V50 H150 V110 H210 V82 H236 V40 H246 V20 H252 V40 H262 V110
        H330 V64 H360 V110 H420 V92 H470 V30 L478 4 L486 30 V110 H540 V76 H580 V110 H640 V58 H668 V110 H760 V86 H800 V48 H830 V110
        H900 V70 H935 V110 H1010 V90 H1060 V44 H1090 V110 H1180 V80 H1210 V110 H1290 V62 H1320 V110 H1440 V150 Z" />
      <path fill="#0b0f2c" d="M640 150 V118 H700 V96 H716 V88 H736 V96 H752 V118 H790 V150 Z" />
      <path fill="#2f2747" d="M0 150 Q 240 112 480 132 T 960 126 T 1440 120 V150 Z" />
      <path fill="#3a2f4c" d="M0 150 Q 360 128 720 142 T 1440 136 V150 Z" />
    </svg>
  )
}

const TIMELINE = [
  { when: 'c. 1000 BC', text: 'Falaj channels begin carrying groundwater to the date gardens of Al Ain, one of the oldest irrigation systems in the world.' },
  { when: 'By day and night', text: 'Each family owns a share of time. A sundial’s shadow measures it by day, the rising of named stars by night. The arif keeps the record.' },
  { when: '2006 and 2011', text: 'UNESCO lists the aflaj of Oman and the cultural sites of Al Ain, falaj included, as World Heritage.' },
  { when: '2025', text: 'Dubai, now 4.58 million people, needs up to 487 million gallons of desalinated water on its hottest day.' },
  { when: '2026', text: 'Strikes land twelve miles from Jebel Ali. Arif brings the falaj rules to the modern city.' },
]

function Icon({ kind }: { kind: 'share' | 'turn' | 'record' }) {
  const s = { fill: 'none', stroke: '#8a5638', strokeWidth: 2.2, strokeLinecap: 'round' as const }
  if (kind === 'share') return <svg viewBox="0 0 42 42"><path d="M4 21 H16 M16 21 C24 21 24 9 38 9 M16 21 H38 M16 21 C24 21 24 33 38 33" {...s} /><path d="M4 21 H16" stroke="#3cc8bd" strokeWidth="3" /></svg>
  if (kind === 'turn') return <svg viewBox="0 0 42 42"><circle cx="21" cy="21" r="15" {...s} /><path d="M21 21 L21 10 M21 21 L29 25" {...s} /><circle cx="21" cy="21" r="2.5" fill="#e9a23b" /></svg>
  return <svg viewBox="0 0 42 42"><rect x="8" y="6" width="26" height="31" rx="3" {...s} /><path d="M14 15 H28 M14 21 H28 M14 27 H22" {...s} /></svg>
}

export default function Landing({ go }: { go: Go }) {
  return (
    <div className="lp">
      <section className="lp-hero">
        <Pattern />
        <nav className="lp-nav" aria-label="Main">
          <span className="mark kufi">عريف</span>
          <span className="word kufi">Arif</span>
          <div className="links">
            <button className="lp-link" onClick={() => go('login-resident')}>Resident login</button>
            <button className="lp-link" onClick={() => go('login-dewa')}>DEWA login</button>
          </div>
        </nav>
        <div className="lp-hero-grid">
          <div>
            <h1 className="lp-ar kufi" lang="ar">عريف</h1>
            <p className="lp-h1 kufi">If Dubai's desalination plants stop, who gets water, and when?</p>
            <p className="lp-lead">
              Arif is an AI water keeper. It turns one sentence from a DEWA operator into a fair schedule for all 224 Dubai
              communities, then tells every household its turn in Arabic or English, with hospitals and vulnerable people protected first.
            </p>
            <div className="lp-cta">
              <button className="lp-btn lp-btn-water" onClick={() => go('login-dewa')}>Open the DEWA portal</button>
              <button className="lp-btn lp-btn-sand" onClick={() => go('login-resident')}>I live in Dubai · أنا من سكان دبي</button>
            </div>
          </div>
          <Falaj />
        </div>
        <Skyline />
      </section>

      <section className="lp-dusk">
        <div className="lp-dusk-in">
          <div>
            <h2 className="lp-h2 kufi">A city of 4.58 million, two and a half days from dry taps</h2>
            <p>
              Almost all of Dubai's drinking water is desalinated seawater from the Jebel Ali complex. On the hottest day of 2025 the
              city needed 487 million gallons against 495 of capacity, and the reservoirs hold 1,062 million gallons. If the plants go
              down, nobody today has a plan that says which neighbourhood gets water, when, and how much.
            </p>
          </div>
          <div className="lp-tank" aria-label="DEWA figures for 2025">
            <div className="lp-tank-row"><span>Peak daily demand</span><div className="lp-bar"><i style={{ width: '98.4%', background: '#e9a23b' }} /></div><span>487 MIG</span></div>
            <div className="lp-tank-row"><span>Desalination capacity</span><div className="lp-bar"><i style={{ width: '100%', background: '#3cc8bd' }} /></div><span>495 MIGD</span></div>
            <div className="lp-tank-row"><span>Water in storage</span><div className="lp-bar"><i style={{ width: '24%', background: '#ead7ae' }} /></div><span>1,062 MIG</span></div>
            <div className="lp-days"><b className="kufi">2.4</b><span>days of normal use in the reservoirs</span></div>
            <div style={{ fontSize: 12, color: '#bfb196', marginTop: 8 }}>Source: DEWA Annual Statistics 2025 and FY2025 results</div>
          </div>
        </div>
      </section>

      <section className="lp-day">
        <div className="lp-day-in">
          <h2 className="lp-h2 kufi">Three thousand years ago, the arif already solved this</h2>
          <p className="lp-intro">
            In the oases of Al Ain, water was too scarce to give everyone as much as they wanted, so it was shared by time. The arif,
            the falaj keeper, decided the shares, kept the record and answered the villagers. Arif is named after him.
          </p>
          <div className="lp-timeline">
            {TIMELINE.map((t) => (
              <div key={t.when} className="lp-t"><div className="when">{t.when}</div><p>{t.text}</p></div>
            ))}
          </div>
          <div className="lp-rules">
            <div className="lp-rule"><Icon kind="share" /><h3>Everyone gets a share</h3><p className="then">In the falaj: every family owned a turn.</p>
              <p className="now">In Arif: hospitals stay on, then every resident is guaranteed the UAE emergency minimums of 30 and 91 litres a day before anyone gets more.</p></div>
            <div className="lp-rule"><Icon kind="turn" /><h3>Turns rotate fairly</h3><p className="then">In the falaj: nobody kept the night shift forever.</p>
              <p className="now">In Arif: each community gets its hours, spread across the day so pressure holds, and the order changes every day.</p></div>
            <div className="lp-rule"><Icon kind="record" /><h3>The record is public</h3><p className="then">In the falaj: the arif's ledger settled disputes.</p>
              <p className="now">In Arif: every household can see its turn and ask why, and each answer is checked against the plan before it is sent.</p></div>
          </div>
        </div>
      </section>

      <section className="lp-portals">
        <div className="lp-portal night">
          <h3 className="kufi">For DEWA operators</h3>
          <p>Describe the outage in your own words. Arif plans the water for the whole city and explains every decision.</p>
          <ul>
            <li>Report the crisis in one sentence</li>
            <li>Watch the turns move across a satellite map of Dubai</li>
            <li>Ask about any area: "why is JLT waiting?"</li>
            <li>Approve households with dialysis patients or newborns</li>
          </ul>
          <button className="lp-btn lp-btn-water" onClick={() => go('login-dewa')}>Log in as an operator</button>
        </div>
        <div className="lp-portal day">
          <h3 className="kufi">For residents · للسكان</h3>
          <p>Know when water reaches your building and how much your household gets, in Arabic or English.</p>
          <ul>
            <li>Your water hours today and tomorrow</li>
            <li>Ask Arif anything: "متى تصل المياه غداً؟"</li>
            <li>Tell DEWA about someone who needs more water</li>
            <li>Follow your request until it is approved</li>
          </ul>
          <button className="lp-btn lp-btn-ink" onClick={() => go('login-resident')}>Log in as a resident</button>
        </div>
      </section>

      <footer className="lp-foot">
        <div className="lp-foot-in">
          <div><div className="mark">عريف</div><div style={{ marginTop: 8 }}>Team blank, Hack After Hours 2026, Smart Cities track.</div></div>
          <div>
            Data: DEWA Annual Statistics 2025 and FY2025 results; Dubai Statistics Center population by community; Dubai Municipality
            community layer via Dubai Data; UAE Water Security Strategy 2036; Dubai Health Authority; UNESCO World Heritage List.
            The communities, capacities and targets are real. The outage is a simulation.
          </div>
        </div>
      </footer>
    </div>
  )
}
