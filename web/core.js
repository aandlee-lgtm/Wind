// Shared state, formatting and fetching.
const DEFAULTS = {club: 'RSYS', recent: [], venue: 'sydney', tz: 'Australia/Sydney', area: null, profile: 'dinghy', unit: 'kn', theme: 'auto', model: 'blend', focus: null, value: 'wind', hours: 3, principal: null, pin: null,
  hidden: [], poll: 60, limits: {}, courses: {}, boat: 'dinghy', detail: false, vari: null, plan: {start: '13:00', minutes: 180}, hist: {station: null, days: 3, lo: null, hi: null, min_kt: 8, persist: 60}};
export const S = {...DEFAULTS};
try { Object.assign(S, JSON.parse(localStorage.hrw || '{}')); } catch { /* defaults apply */ }
if (S.v !== 4) Object.assign(S, {v: 4, model: 'blend'});  // the weighted blend replaced a single model as the main forecast
export const save = patch => { Object.assign(S, patch); try { localStorage.hrw = JSON.stringify(S); } catch { /* private mode */ } };
export const D = {state: null, series: null, forecast: null, offline: false, skew: 0};

export const now = () => Date.now() / 1000 + D.skew;
export const $ = (q, el = document) => el.querySelector(q);
export const $$ = (q, el = document) => [...el.querySelectorAll(q)];
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

// Times are always the club's own, wherever the phone is.
const fmt = (o, loc = 'en-AU') => { const by = {}; return t => (by[S.tz] ||= new Intl.DateTimeFormat(loc, {timeZone: S.tz, hourCycle: 'h23', ...o})).format(t * 1000); };
export const hm = fmt({hour: '2-digit', minute: '2-digit'});
export const hms = fmt({hour: '2-digit', minute: '2-digit', second: '2-digit'});
export const dayName = fmt({weekday: 'short', day: 'numeric', month: 'short'});
export const dow = fmt({weekday: 'short'});
export const zone = fmt({timeZoneName: 'short', hour: '2-digit'});
export const isoDay = fmt({year: 'numeric', month: '2-digit', day: '2-digit'}, 'en-CA');
export const when = t => isoDay(t) === isoDay(now()) ? hm(t) : `${dow(t)} ${hm(t)}`;
export const span = s => { const m = Math.max(0, Math.round(s / 60)); return m < 60 ? `${m} min` : m < 2880 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${Math.floor(m / 1440)} days`; };
export const ago = t => `<span data-ago="${t}">${span(now() - t)} ago</span>`;

const UNIT = {kn: [1, 'kt'], kmh: [1.852, 'km/h'], ms: [1852 / 3600, 'm/s']};
export const unit = () => UNIT[S.unit][1];
export const conv = kt => kt * UNIT[S.unit][0];
export const spd = kt => kt == null ? '–' : S.unit === 'ms' ? conv(kt).toFixed(1) : String(Math.round(conv(kt)));
export const signed = (v, f = x => Math.round(x)) => v == null ? '–' : `${v > 0 ? '+' : v < 0 ? '−' : '±'}${f(Math.abs(v))}`;
const PTS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export const point = d => d == null ? '–' : PTS[Math.round((((d % 360) + 360) % 360) / 22.5) % 16];
export const deg = d => d == null ? '–' : `${String(Math.round(((d % 360) + 360) % 360) % 360).padStart(3, '0')}°`;
export const delta = (a, b) => ((b - a + 180) % 360 + 360) % 360 - 180;
export const vmean = ds => { const v = ds.filter(d => d != null); let x = 0, y = 0; v.forEach(d => { x += Math.cos(d * Math.PI / 180); y += Math.sin(d * Math.PI / 180); });
  return v.length && Math.hypot(x, y) / v.length > 0.05 ? (Math.atan2(y, x) * 180 / Math.PI + 360) % 360 : null; };
// Arrow drawn blowing away from where the wind comes FROM.
export const arrow = (d, size = 14) => d == null ? '' : `<svg class="arr" width="${size}" height="${size}" viewBox="-8 -8 16 16" aria-hidden="true"><path transform="rotate(${d + 180})" d="M0-7 4.5 6 0 3-4.5 6z"/></svg>`;
export const km = (a, b) => { const r = Math.PI / 180, x = (b.lon - a.lon) * r * Math.cos((a.lat + b.lat) / 2 * r), y = (b.lat - a.lat) * r; return Math.hypot(x, y) * 6371; };

// Wind strength bands, knots, and the colour of each.
export const BINS = [5, 10, 15, 20, 25];
export const strength = w => BINS.filter(b => w >= b).length;
export const tint = i => `var(--q${i})`;
export const color = id => `var(--s${(D.state?.stations.findIndex(s => s.id === id) ?? 0) + 1})`;
export const modelName = k => k === 'blend' ? 'Weighted blend' : D.state?.models[k];
export const station = id => D.state?.stations.find(s => s.id === id);
export const isStale = s => !s.latest || now() - s.latest.t > 1800;
// The latest reading beside the blend for that same moment, whichever day is being planned.
export function liveNow(st, f) {
  const o = st?.latest, i = o && !isStale(st) ? f.blend.findIndex(r => r.t > o.t) : -1;
  if (i < 1 || o.wind == null) return null;
  const a = f.blend[i - 1], b = f.blend[i], q = (o.t - a.t) / (b.t - a.t);
  return b.t - a.t > 3700 ? null : {station: st.id, t: o.t, wind: o.wind, dir: o.dir, model_wind: a.wind + (b.wind - a.wind) * q, model_dir: (q < 0.5 ? a : b).dir};
}
export const nearestArea = () => !S.pin || S.area !== 'pin' ? S.area : Object.entries(D.state?.areas || {}).filter(([, a]) => a.station_in_area)
  .sort((a, b) => km(S.pin, a[1]) - km(S.pin, b[1]))[0]?.[0] || D.state?.defaults.area;
export const areaName = () => S.area === 'pin' ? 'My pin' : D.state?.areas[S.area]?.name;
export const principal = () => S.principal || D.state?.areas[nearestArea()]?.station;
export const where = () => S.area === 'pin' && S.pin ? {area: nearestArea(), lat: S.pin.lat, lon: S.pin.lon} : {area: S.area};

export async function api(path, params = {}) {
  const q = new URLSearchParams(Object.entries({club: S.club, ...params}).filter(([, v]) => v != null && v !== ''));
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 20000);
  try {
    const r = await fetch(`/api/${path}${q.size ? '?' + q : ''}`, {signal: ctl.signal});
    const j = await r.json();
    if (!r.ok) throw Object.assign(new Error(j.error || r.status), {status: r.status});
    const cached = r.headers.get('X-From-Cache') === '1';
    if (!cached && j.now) D.skew = j.now - Date.now() / 1000;
    if (path === 'state') D.offline = cached;
    return j;
  } finally { clearTimeout(timer); }
}
// First load of a venue: adopt its time zone, areas and stations, and drop choices that belong to the last one.
export function adopt(s) {
  const fresh = s.venue !== S.venue || !s.stations.some(x => x.id === S.hist.station);
  if (s.tz !== S.tz) save({tz: s.tz});
  if (!s.areas[S.area] && S.area !== 'pin') save({area: s.defaults.area});
  if (fresh) save({venue: s.venue, area: s.defaults.area, principal: null, pin: s.venue === S.venue ? S.pin : null, hidden: s.defaults.hidden,
    hist: {...S.hist, station: s.defaults.station, lo: s.defaults.sector?.[0] ?? null, hi: s.defaults.sector?.[1] ?? null}});
}
export const say = t => { $('#live').textContent = t; };
