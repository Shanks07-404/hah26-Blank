import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { useEffect, useRef, useState } from 'react'
import type { City, Plan } from '../api'
import { fmt } from '../api'

interface Props {
  city: City
  plan: Plan
  day: number
  hour: number
  selected: string | null
  onSelect: (id: string) => void
  focus?: string | null
  height?: string
  trucks?: { from: [number, number]; to: [number, number]; label: string }[]   // [lon, lat]
}

const L_PER_MIG = 4546090
const ON = '#3cc8bd'
const OFF = '#252c62'

export default function RealMap({ city, plan, day, hour, selected, onSelect, focus, height, trucks }: Props) {
  const el = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map | null>(null)
  const markers = useRef<Record<string, L.CircleMarker>>({})
  const [tilesOk, setTilesOk] = useState(true)
  const total = city.constants.population

  // build the map once
  useEffect(() => {
    if (!el.current || map.current) return
    const m = L.map(el.current, { zoomControl: true, attributionControl: true, preferCanvas: true })
      .setView([25.13, 55.27], 11)
    // Base maps (no API key needed): Esri satellite imagery with English place labels (default) or Esri dark grey.
    // If Esri fails to load, fall back to OpenStreetMap.
    const esri = 'https://server.arcgisonline.com/ArcGIS/rest/services/'
    const esriAttr = 'Tiles &copy; Esri &mdash; Esri, Maxar, Earthstar Geographics, HERE, Garmin, &copy; OpenStreetMap contributors'
    const satellite = L.layerGroup([
      L.tileLayer(esri + 'World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 18, attribution: esriAttr }),
      L.tileLayer(esri + 'Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', { maxZoom: 18, pane: 'shadowPane' }),
    ])
    const dark = L.layerGroup([
      L.tileLayer(esri + 'Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}', { maxZoom: 16, attribution: esriAttr }),
      L.tileLayer(esri + 'Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}', { maxZoom: 16, pane: 'shadowPane' }),
    ])
    satellite.addTo(m)
    L.control.layers({ Satellite: satellite, 'Dark map': dark }, undefined, { position: 'topright' }).addTo(m)
    let errors = 0
    let fellBack = false
    const watch = (g: L.LayerGroup) => g.eachLayer((t) => {
      t.on('tileload', () => setTilesOk(true))
      t.on('tileerror', () => {
        errors += 1
        if (errors > 8 && !fellBack) {
          fellBack = true
          m.removeLayer(satellite); m.removeLayer(dark)
          const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19, className: 'osm-dark',
            attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
          }).addTo(m)
          let osmErrors = 0
          osm.on('tileload', () => setTilesOk(true))
          osm.on('tileerror', () => { osmErrors += 1; if (osmErrors > 6) setTilesOk(false) })
        }
      })
    })
    watch(satellite); watch(dark)

    // Jebel Ali desalination complex
    L.circleMarker([24.985, 55.035], { radius: 9, color: '#e0f2fe', weight: 2, fillColor: '#0ea5e9', fillOpacity: 1 })
      .bindTooltip('Jebel Ali power & desalination complex', { direction: 'right' }).addTo(m)

    // hospitals (always on)
    const icon = L.divIcon({
      className: '',
      html: '<div style="width:14px;height:14px;background:#fff;border:1px solid #0d1233;border-radius:3px;position:relative">' +
        '<div style="position:absolute;left:5px;top:2px;width:3px;height:9px;background:#dc2626"></div>' +
        '<div style="position:absolute;left:2px;top:5px;width:9px;height:3px;background:#dc2626"></div></div>',
      iconSize: [14, 14], iconAnchor: [7, 7],
    })
    city.hospitals.forEach((h, i) => {
      L.marker([h.lat + ((i % 2) * 2 - 1) * 0.004, h.lon + ((i % 3) - 1) * 0.005], { icon, zIndexOffset: 1000 })
        .bindTooltip(`${h.name} · continuous supply`).addTo(m)
    })

    // communities: one point each at the official centroid, size = population
    const pts: L.LatLngExpression[] = []
    city.geojson.features.forEach((f) => {
      const c = f.properties
      if (c.population < 300) return
      const r = 3 + Math.sqrt(c.population) / 32
      const mk = L.circleMarker([c.centroid[1], c.centroid[0]], {
        radius: r, weight: 1.2, color: '#e2e8f0', fillColor: OFF, fillOpacity: 0.85,
      }).addTo(m)
      mk.on('click', () => onSelect(c.id))
      markers.current[c.id] = mk
      if (c.id !== '891') pts.push([c.centroid[1], c.centroid[0]])
    })
    const fc = focus ? city.geojson.features.find((f) => f.properties.id === focus)?.properties : null
    if (fc) m.setView([fc.centroid[1], fc.centroid[0]], 13)
    else m.fitBounds(L.latLngBounds(pts), { padding: [20, 20] })
    map.current = m
    return () => { m.remove(); map.current = null; markers.current = {} }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [city])

  // water tankers: dashed route + a truck moving along it
  useEffect(() => {
    const m = map.current
    if (!m || !trucks || trucks.length === 0) return
    const g = L.layerGroup().addTo(m)
    const icon = L.divIcon({
      className: '',
      html: '<div style="width:26px;height:18px;border-radius:5px;background:#e9a23b;border:2px solid #0d1233;display:grid;place-items:center;font-size:11px;color:#0d1233;font-weight:800;box-shadow:0 0 10px rgba(233,162,59,.8)">W</div>',
      iconSize: [26, 18], iconAnchor: [13, 9],
    })
    const movers = trucks.map((t, i) => {
      const a = L.latLng(t.from[1], t.from[0]), b = L.latLng(t.to[1], t.to[0])
      L.polyline([a, b], { color: '#e9a23b', weight: 2.5, dashArray: '6 8', opacity: 0.9 }).addTo(g)
      L.circleMarker(b, { radius: 7, color: '#e9a23b', weight: 2, fillOpacity: 0 }).bindTooltip(t.label).addTo(g)
      const mk = L.marker(a, { icon, zIndexOffset: 2000 }).bindTooltip(t.label).addTo(g)
      return { a, b, mk, off: i * 0.17 }
    })
    let raf = 0
    const tick = (now: number) => {
      movers.forEach(({ a, b, mk, off }) => {
        const f = ((now / 6000) + off) % 1
        mk.setLatLng([a.lat + (b.lat - a.lat) * f, a.lng + (b.lng - a.lng) * f])
      })
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => { cancelAnimationFrame(raf); g.remove() }
  }, [trucks])

  // restyle on every hour / day / plan change
  useEffect(() => {
    const d = plan.days[day]
    if (!d) return
    city.geojson.features.forEach((f) => {
      const c = f.properties
      const mk = markers.current[c.id]
      if (!mk) return
      const on = d.rows[c.id]?.[hour] === 1
      const sel = selected === c.id
      mk.setStyle({ fillColor: on ? ON : OFF, fillOpacity: on ? 0.95 : 0.75, color: sel ? '#fde68a' : on ? '#ccfbf1' : '#cbd5e1', weight: sel ? 3 : 1.2 })
      const share = (100 * c.population) / total
      const todayMl = (c.population * d.lpcd) / 1e6
      const normalMl = (c.population * plan.normal_lpcd) / 1e6
      mk.bindTooltip(
        `<b>${c.name_en}</b> · <span dir="rtl">${c.name_ar}</span><br/>` +
        `${fmt(c.population)} people · ${share.toFixed(2)}% of Dubai's home water<br/>` +
        `Water today: <b>${(d.windows[c.id] || []).join(', ')}</b><br/>` +
        `${fmt(d.lpcd)} L/person · ${fmt(todayMl, 1)} of ${fmt(normalMl, 1)} million L/day normally`,
        { direction: 'top', sticky: true },
      )
    })
  }, [city, plan, day, hour, selected, total])

  const d = plan.days[day]
  const flowing = city.geojson.features.reduce((s, f) => s + (d?.rows[f.properties.id]?.[hour] ? f.properties.population : 0), 0)
  const allOn = d && Object.values(d.rows).every((r) => r.every((x) => x === 1))
  const split = d?.split_mig
  const normalTotal = plan.demand.home + plan.demand.business + plan.demand.hospital
  const todayTotal = split ? split.homes + split.business_gov + split.hospitals + split.priority_households : 0

  return (
    <div className="relative">
      <div ref={el} className={`${height ?? 'h-[560px]'} w-full rounded-xl overflow-hidden bg-[#0d1233]`} />
      <div className="absolute top-3 left-14 z-[500] text-xs bg-slate-950/90 border border-slate-800 rounded-lg px-3 py-2 pointer-events-none">
        <div className="text-slate-200 font-semibold">{String(hour).padStart(2, '0')}:00 · Day {day + 1}</div>
        <div className="text-teal-300">{allOn ? 'Normal supply everywhere' : `${fmt(flowing / 1e6, 2)}M people have water flowing now`}</div>
      </div>
      {split && (
        <div className="absolute bottom-3 left-3 z-[500] text-xs bg-slate-950/90 border border-slate-800 rounded-lg px-3 py-2 w-64">
          <div className="text-slate-300 font-semibold mb-1">Where Dubai's water goes today</div>
          <Bar label="Homes" v={split.homes} n={plan.demand.home} color="#2dd4bf" />
          <Bar label="Business & government" v={split.business_gov} n={plan.demand.business} color="#f59e0b" />
          <Bar label="Hospitals" v={split.hospitals} n={plan.demand.hospital} color="#f87171" />
          <div className="text-slate-400 mt-1">{fmt(todayTotal)} of {fmt(normalTotal)} MIG/day at the tap · split from DEWA 2025 consumption by category</div>
        </div>
      )}
      {!tilesOk && <div className="absolute top-3 right-3 z-[500] text-[11px] text-amber-300 bg-slate-950/90 rounded px-2 py-1">Map tiles offline - showing points only</div>}
    </div>
  )
}

function Bar({ label, v, n, color }: { label: string; v: number; n: number; color: string }) {
  const pct = n > 0 ? Math.min(100, (100 * v) / n) : 0
  return (
    <div className="mb-1">
      <div className="flex justify-between text-slate-400"><span>{label}</span><span>{fmt(v, v < 1 ? 2 : 0)} MIG · {fmt(pct)}%</span></div>
      <div className="h-1.5 bg-slate-800 rounded"><div className="h-1.5 rounded" style={{ width: `${pct}%`, background: color }} /></div>
    </div>
  )
}

export { L_PER_MIG }
