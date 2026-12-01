export type Policy = 'arif' | 'equal_cut' | 'no_plan'
export const POLICY_LABEL: Record<Policy, string> = {
  arif: 'Arif',
  equal_cut: 'Equal cut (hospitals protected)',
  no_plan: 'No plan',
}
export const POLICY_COLOR: Record<Policy, string> = { arif: '#3cc8bd', equal_cut: '#e9a23b', no_plan: '#e07a5f' }

export interface Community {
  id: string
  name_en: string
  name_ar: string
  sector: number
  population: number
  centroid: [number, number]
  hospitals: string[]
  aliases: string[]
}

export interface City {
  geojson: { type: 'FeatureCollection'; features: { type: 'Feature'; properties: Community; geometry: { type: 'Polygon'; coordinates: number[][][] } }[]; meta: Record<string, string> }
  hospitals: { name: string; community: string; lon: number; lat: number }[]
  sources: { what: string; source: string }[]
  constants: { capacity_migd: number; storage_mig: number; emergency_lpcd: number; extreme_lpcd: number; population: number; hospital_beds: number }
}

export interface Summary {
  dry_day: number | null
  min_lpcd: number
  mean_lpcd: number
  days_below_30: number
  days_below_91: number
  hospital_min_pct: number
  needs_min_pct: number
  storage_min_mig: number
  business_min_pct: number
}

export interface Plan {
  crisis: { loss: number; announced_days: number; actual_days: number; season: string; reserve: boolean; needs: { community: string; type: string; persons: number }[] }
  normal_lpcd: number
  bands: { extreme: number; emergency: number }
  hospital_mld: number
  demand: { home_lpcd: number; home: number; business: number; hospital: number; total_tap: number }
  policies: Record<Policy, { summary: Summary; resident_lpcd: number[]; business_pct: number[]; storage_mig: number[]; hospital_pct: number[] }>
  days: { day: number; in_outage: boolean; lpcd: number; split_mig: { homes: number; business_gov: number; hospitals: number; priority_households: number }; windows: Record<string, string[]>; rows: Record<string, number[]> }[]
}

export interface Need {
  id: string
  community: string
  community_name: string
  type: string
  type_label: string
  persons: number
  status: 'pending' | 'approved' | 'rejected'
  message: string
}

export interface DeskState {
  crisis: Plan['crisis']
  needs: Need[]
  llm: { label: string; ok: boolean; detail: string }
}

export interface TraceStep {
  step: 'understand' | 'act' | 'answer' | 'check'
  by?: string
  tool?: string
  ms?: number
  note?: string
  input?: unknown
  output?: unknown
  ok?: boolean
  problems?: string[]
  action?: string
  detail?: string
}

export interface AgentReply {
  reply: string
  trace: TraceStep[]
  mode: 'llm' | 'template' | 'clarify'
  community?: string | null
  day?: number
  lang?: 'ar' | 'en'
  need?: Need | null
  state: DeskState
  plan?: Plan | null
}

async function j<T>(r: Response): Promise<T> {
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`)
  return r.json()
}
const post = (url: string, body: unknown) =>
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

export const api = {
  city: () => fetch('/api/city').then((r) => j<City>(r)),
  state: () => fetch('/api/state').then((r) => j<DeskState & { plan: Plan }>(r)),
  plan: (b: { loss: number; announced_days: number; actual_days?: number | null; season: string; reserve: boolean }) =>
    post('/api/plan', b).then((r) => j<DeskState & { plan: Plan }>(r)),
  operator: (text: string, day: number, hour: number) => post('/api/operator', { text, day, hour }).then((r) => j<AgentReply>(r)),
  resident: (text: string, day: number, community?: string) => post('/api/resident', { text, day, community }).then((r) => j<AgentReply>(r)),
  need: (id: string, decision: 'approve' | 'reject') =>
    post(`/api/needs/${id}/${decision}`, {}).then((r) => j<{ need: Need; lpcd_before: number; lpcd_after: number; state: DeskState; plan: Plan }>(r)),
  llm: (provider: string) => post('/api/llm', { provider }).then((r) => j<DeskState>(r)),
  notice: (community: string, day: number) =>
    post('/api/notice', { community, day }).then((r) => j<{ en: string; ar: string; mode_en: string; mode_ar: string; trace: TraceStep[] }>(r)),
}

export const fmt = (n: number, d = 0) => n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d })
