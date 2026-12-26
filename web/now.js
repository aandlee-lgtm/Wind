import {S, D, save, $, $$, esc, hm, when, span, ago, unit, conv, spd, signed, point, deg, arrow, km, color, station, isStale, principal, now, delta, nearestArea, strength, tint, liveNow} from './core.js';
import {chart, legend, windDial} from './charts.js';
import {press, sheet, stationPage} from './look.js';

export const shown = () => D.state.stations.filter(s => !S.hidden.includes(s.id));
const trends = s => s && !isStale(s) ? s.dynamics : [];
const brief = x => x < 5400 ? `${Math.round(x / 60)} min` : x < 172800 ? `${(x / 3600).toFixed(1)} h` : `${Math.round(x / 86400)} d`;
const change = (c, k) => !c?.ok || c[k] == null ? '–' : signed(k === 'shift' ? c[k] : conv(c[k]), x => S.unit === 'ms' && k !== 'shift' ? x.toFixed(1) : Math.round(x));

const TURN = '<path d="M-4.6 4A6 6 0 1 1 5.6 1" style="fill:none;stroke:currentColor;stroke-width:2.2"/><path d="M2.2 .6H8.4L5.4 6.4z"/>';
const ICON = {up: '<path d="M0-7 6 1H2V7H-2V1H-6z"/>', down: '<path d="M0 7-6-1H-2V-7H2V-1H6z"/>', level: '<path d="M-6-4H6V-1.4H-6zM-6 1.4H6V4H-6z"/>', veer: TURN, back: `<g transform="scale(-1 1)">${TURN}</g>`};
const icon = (n, size = 22, cls = '') => `<svg class="ic ${cls}" width="${size}" height="${size}" viewBox="-8.5 -8.5 17 17" aria-hidden="true">${ICON[n]}</svg>`;
const swing = c => c?.shift == null ? null : c.turn === 'steady' ? ['level', 'Steady', `${signed(c.shift)}° in ${c.elapsed_min} min`] : [c.shift > 0 ? 'veer' : 'back', `${c.shift > 0 ? 'Veered' : 'Backed'} ${Math.abs(c.shift)}°`, `in ${c.elapsed_min} min`];
const strengthen = c => !c?.ok ? null : c.speed_trend === 'steady' ? ['level', 'Steady', `${change(c, 'wind')} ${unit()} in ${c.elapsed_min} min`] : [c.wind > 0 ? 'up' : 'down', c.wind > 0 ? 'Building' : 'Easing', `${change(c, 'wind')} ${unit()} in ${c.elapsed_min} min`];

// Wind, gust, the last hour's range and the forecast on one strength scale.
function gauge(o, pts, fc, old) {
  const ws = pts.map(p => p.wind).filter(w => w != null), lo = Math.min(o.wind, ...ws), hi = Math.max(o.wind, ...ws), max = Math.max(30, Math.ceil(Math.max(o.gust ?? 0, hi, fc?.model_wind ?? 0) / 5 + 0.4) * 5), at = v => `${Math.min(100, v / max * 100).toFixed(1)}%`;
  const ends = [0, 5, 10, 15, 20, 25, max], side = v => v / max > 0.8 ? 'end' : v / max < 0.12 ? 'start' : '';
  return `<div class="gauge" role="img" aria-label="Wind ${spd(o.wind)}${o.gust == null ? '' : `, gust ${spd(o.gust)}`} ${unit()}${old ? ', stale' : ''}. ${old ? 'Hour before it' : 'Last hour'} ${spd(lo)} to ${spd(hi)}${fc ? `. Forecast for now ${spd(fc.model_wind)}` : ''}.">
    <div class="gl">${o.gust == null ? '' : `<span class="${side(o.gust)}" style="left:${at(o.gust)}">gust <b>${spd(o.gust)}</b></span>`}</div>
    <div class="gt">${ends.slice(0, -1).map((v, i) => `<i style="left:${at(v)};width:${(ends[i + 1] - v) / max * 100}%;background:${tint(i)}"></i>`).join('')}${o.gust == null ? '' : `<u style="left:${at(o.gust)}"></u>`}${fc ? `<s style="left:${at(fc.model_wind)}"></s>` : ''}<b style="left:${at(o.wind)}">${spd(o.wind)}</b></div>
    <div class="gh"><i style="left:${at(lo)};width:max(4px,${((hi - lo) / max * 100).toFixed(1)}%)"></i></div>
    <div class="gx">${ends.slice(0, -1).filter(v => v % 10 === 0).map(v => `<span class="${v ? '' : 'start'}" style="left:${at(v)}">${spd(v)}</span>`).join('')}<span class="end" style="left:100%">${spd(max)} ${unit()}</span></div>
    <div class="legend"><span><i style="--c:var(--accent)"></i>${old ? 'hour before that reading' : 'last hour'} ${spd(lo)}–${spd(hi)}</span>${fc ? `<span><i class="fk"></i>forecast for now ${spd(fc.model_wind)}</span>` : ''}</div></div>`;
}

function hero() {
  const s = station(principal()), o = s?.latest, a = D.state.areas[S.area];
  const c = D.state.clubs[S.club], note = !a || a.station_in_area || !s ? '' : D.state.venue === 'sydney' ? `No station in ${a.name}. Showing the nearest used here.` : `This station is ${km(c, s).toFixed(0)} km from the club, so the wind on your course may differ.`;
  if (!o) return `<h2>${esc(s?.name)}</h2><p class="empty">No reading held. <a href="${esc(D.state.urls.obs)}" rel="noopener">BOM observations</a></p>`;
  const h = trends(s).find(x => x.minutes === 60), t30 = trends(s).find(x => x.minutes === 30), hour = (D.series?.stations[s.id] || []).filter(p => p.t > o.t - 3600), pts = hour.filter(p => p.dir != null), fc = D.forecast?.blend?.length ? liveNow(s, D.forecast) : null;
  let arc = null;
  if (h?.ok && h.range && pts.length > 1) { const base = o.dir ?? pts.at(-1).dir, off = pts.map(p => delta(base, p.dir)); arc = {from: base + Math.min(...off), width: Math.max(...off) - Math.min(...off)}; }
  const trail = pts.filter(p => p.t < o.t).map(p => [p.dir, 0.2 + 0.7 * (1 - (o.t - p.t) / 3600)]), d = fc && o.wind - fc.model_wind;
  const chip = (q, x) => x ? `<div class="chip3">${icon(x[0], 24)}<span><small>${q}</small><b>${x[1]}</b><small>${x[2]}</small></span></div>` : `<div class="chip3 off"><span><small>${q}</small><b>–</b><small>not enough data</small></span></div>`;
  return `<h2>${esc(s.name)} <small>${s.height_m >= 40 ? s.height_m + ' m high site' : 'measured'}</small></h2>
    <div class="dial">${windDial(o.dir, spd(o.wind), unit(), arc, trail, fc?.model_dir)}
    <dl class="key facts"><div><dt>Wind from, true</dt><dd class="xl">${o.dir == null ? (o.wind === 0 ? 'Calm' : 'Variable') : `${point(o.dir)}<small>${deg(o.dir)}</small>`}</dd></div>
      <div><dt>Gust</dt><dd>${spd(o.gust)}<small>${unit()}</small></dd></div>
      <div class="age" data-stale="${o.t}"><dt>Measured</dt><dd class="sm"><i class="fresh"></i>${ago(o.t)}</dd><b class="badge">Stale</b></div></dl></div>
    <p class="dim dk">The arrow points the way the wind is blowing. Fading dots: direction over the ${isStale(s) ? 'hour before that reading' : 'last hour'}.${fc?.model_dir == null ? '' : ' Small outline: forecast.'}</p>
    ${gauge(o, hour, fc, isStale(s))}
    <div class="chips3">${chip('Speed', strengthen(t30))}${chip('Direction', swing(t30))}${chip('Against forecast', fc && [Math.abs(d) < 2 ? 'level' : d > 0 ? 'up' : 'down', Math.abs(d) < 2 ? 'As forecast' : d > 0 ? 'Stronger' : 'Lighter', Math.abs(d) < 2 ? `${signed(conv(d), x => S.unit === 'ms' ? x.toFixed(1) : Math.round(x))} ${unit()}` : `by ${spd(Math.abs(d))} ${unit()}`])}</div>
    <p class="dim">10-minute mean at ${when(o.t)}. ${note}</p>${since(s)}`;
}

function since(s) {
  let p; try { p = JSON.parse(localStorage.hrwSeen || 'null'); } catch { p = null; }
  if (!p || p.id !== s.id || !s.latest || s.latest.t - p.t < 1200 || s.latest.t - p.t > 86400 || isStale(s)) return '';
  const o = s.latest, turn = p.dir != null && o.dir != null && Math.min(p.wind, o.wind) >= 5 ? Math.round(delta(p.dir, o.dir)) : null;
  return `<p class="since">Since you looked at ${when(p.t)}: mean ${signed(conv(o.wind - p.wind))} ${unit()}${o.gust != null && p.gust != null ? `, gust ${signed(conv(o.gust - p.gust))}` : ''}${turn ? `, ${turn > 0 ? 'veered' : 'backed'} ${Math.abs(turn)}°` : ''}</p>`;
}
export function remember() {
  const s = D.state && station(principal());
  if (s?.latest && !D.offline) { const o = s.latest; try { localStorage.hrwSeen = JSON.stringify({id: s.id, t: o.t, wind: o.wind, gust: o.gust, dir: o.dir}); } catch { /* private mode */ } }
}

function stations() {
  const club = D.state.clubs[S.club], me = principal(), list = shown(), max = Math.max(15, ...list.map(s => Math.max(s.latest?.wind ?? 0, s.latest?.gust ?? 0))) * 1.04, at = v => `${(v / max * 100).toFixed(1)}%`;
  return `<h2>Stations <small>km from ${esc(D.state.club_short)}</small></h2><div class="stl"><div class="slh" aria-hidden="true"><span></span><span>Wind and gust, ${unit()}</span><span></span><span>From</span><span>30m</span></div>${list.map(s => {
    const o = s.latest, t = trends(s).find(c => c.minutes === 30), old = isStale(s), g = strengthen(t);
    return `<button type="button" class="sl ${s.id === me ? 'on' : ''} ${old ? 'old' : ''}" data-st="${s.id}" aria-pressed="${s.id === me}"><span class="nm"><i style="background:${color(s.id)}"></i>${esc(s.short)}<small>${km(club, s).toFixed(1)} km${s.height_m >= 40 ? `, ${s.height_m} m high` : ''}${o ? `, ${old ? '<b>stale</b> ' : ''}${brief(now() - o.t)}` : ''}</small></span>
      ${o ? `<span class="trk"><i style="width:${at(o.wind)};background:${tint(strength(o.wind))}"></i>${o.gust == null ? '' : `<u style="left:${at(o.gust)}"></u>`}</span><b class="v">${spd(o.wind)}<span class="sr"> ${unit()}, gust ${spd(o.gust)}</span></b><span class="dr">${o.dir == null ? '–' : `${arrow(o.dir, 18)}<small>${point(o.dir)}</small>`}</span><span class="tn" title="Last 30 minutes">${g ? `${icon(g[0], 16, g[0])}<span class="sr">${g[1]}</span>` : '–'}</span>` : '<span class="none4">No reading held</span>'}</button>`; }).join('')}</div>
    <p class="dim">Bar: 10-minute mean. Orange tick: gust. Last arrow: building or easing over 30 minutes. Tap to make a station your main one, hold for its detail.</p>${D.offline ? '' : D.state.summary.map(x => `<p class="since">${esc(x)}</p>`).join('')}`;
}

// How far speed and direction have moved, as bars left and right of no change.
function shifts() {
  const s = station(principal()), d = trends(s);
  if (!d.length) return '<h2>What has changed</h2><p class="empty">Needs a current reading</p>';
  const ws = Math.max(5, ...d.map(c => Math.abs(c.wind ?? 0))), ds = Math.max(20, ...d.map(c => Math.abs(c.shift ?? 0)));
  const bar = (v, max, txt, cls) => `<span class="dv ${cls}"><span class="dt">${v ? `<i class="${v > 0 ? 'p' : 'n'}" style="width:${Math.abs(v) / max * 50}%"></i>` : ''}</span><b>${txt}</b></span>`;
  return `<h2>What has changed <small>${esc(s.short)}</small></h2><div class="dvs"><div class="dh"><span></span><span><small>lighter</small><small>stronger</small></span><span><small>backed</small><small>veered</small></span></div>${d.map(c => `<div class="dl"><span>${c.ok ? c.elapsed_min : c.minutes} min</span>${c.ok ? bar(c.wind, ws, `${change(c, 'wind')} ${unit()}`, 'sp') + (c.shift == null ? '<span class="dim">too light to say</span>' : bar(c.shift, ds, `${signed(c.shift)}°`, 'di')) : '<span class="dim">not enough data</span><span></span>'}</div>`).join('')}</div>
    <p class="dim">Gusts are ${s.spread == null ? '–' : `${spd(s.spread)} ${unit()}`} above the mean now. <button type="button" class="lk" id="dyx">Exact figures</button></p>`;
}

export function dynamics(id = principal()) {
  const s = station(id), d = trends(s);
  if (!d.length) return '<h2>Wind change</h2><p class="empty">Needs a current reading</p>';
  const row = (n, f) => `<tr><th>${n}</th>${d.map(c => `<td>${c.ok ? f(c) : '–'}</td>`).join('')}</tr>`;
  return `<h2>Wind change <small>${esc(s.short)}</small></h2><table class="num"><thead><tr><th></th>${d.map(c => `<th>${c.ok ? c.elapsed_min : c.minutes} min</th>`).join('')}</tr></thead><tbody>
    ${row(`Mean, ${unit()}`, c => change(c, 'wind'))}${row(`Gust, ${unit()}`, c => change(c, 'gust'))}${row('Net shift', c => c.shift == null ? '<small>too light</small>' : `${signed(c.shift)}°`)}${row('Direction range', c => c.range == null ? '–' : c.range + '°')}${row('Samples', c => c.n)}</tbody></table>
    <p class="dim">Gust spread now ${s.spread == null ? '–' : `${spd(s.spread)} ${unit()}`}. Plus is veering, minus is backing.</p>`;
}

export const spreadPts = (models, x0, x1) => {
  const by = {};
  Object.values(models).forEach(m => m.rows.forEach(r => { if (r.t >= x0 && r.t <= x1) (by[r.t] ||= []).push(r.wind); }));
  return Object.entries(by).filter(([, v]) => v.length > 1).map(([t, v]) => [+t, conv(Math.min(...v)), conv(Math.max(...v))]).sort((a, b) => a[0] - b[0]);
};
// The model chosen in Settings, else the blend, else whatever is held.
export const pickModel = (f = D.forecast) => S.model !== 'blend' && f?.models?.[S.model] || (f?.blend?.length ? {name: 'Weighted blend', rows: f.blend} : Object.values(f?.models || {})[0]);

function tide() {
  const t = D.state.tide;
  if (t.status !== 'ok') return `<h2>Tide</h2><p class="empty">${esc(t.reason)}. <a href="${esc(t.url)}" rel="noopener">Official tables</a></p>`;
  const n = now(), prev = t.events.filter(x => x.t <= n).at(-1), next = t.events.find(x => x.t > n), then = t.events.find(x => next && x.t > next.t), nm = x => x.type === 'high' ? 'High' : 'Low';
  const stop = (x, w) => `<span class="${w}"><b>${nm(x)} ${when(x.t)}</b><small>${x.h.toFixed(2)} m</small></span>`;
  const bar = prev && next ? `<div class="tnow">${icon(next.type === 'high' ? 'up' : 'down', 30)}<span><b>${next.type === 'high' ? 'Rising' : 'Falling'}</b><small>${span(next.t - n)} to ${next.type} tide</small></span></div><div class="tb" role="img" aria-label="${Math.round((n - prev.t) / (next.t - prev.t) * 100)} per cent of the way from ${prev.type} to ${next.type} tide"><i style="width:${(n - prev.t) / (next.t - prev.t) * 100}%"></i></div><div class="te">${stop(prev, '')}${stop(next, 'r')}</div>${then ? `<p class="dim">Then ${then.type} ${when(then.t)}, ${then.h.toFixed(2)} m</p>` : ''}` : next ? `<p>Next: <b>${nm(next)} ${when(next.t)}</b>, ${next.h.toFixed(2)} m</p>` : '';
  return `<h2>Tide <small>${esc(t.place)}, ${t.kind === 'modelled' ? 'ocean model' : 'predicted'}</small></h2>${bar}<details class="fold"><summary>Tide curve, next 24 hours</summary><div id="td"></div><p class="dim">${t.kind === 'modelled' ? `Approximate. Metres above or below mean sea level, so not chart depths. Height, not current. <a href="${esc(t.url)}" rel="noopener">Official BOM tide times</a>` : 'Metres above tide gauge zero. Dots are official; the dashed line only joins them. Height, not current.'}</p></details>`;
}
export function tidePanel(tide, h = 70) {
  const {events, curve} = tide;
  if (curve) {
    const top = Math.max(1, Math.ceil(Math.max(...curve.map(p => Math.abs(p[1])))));
    return {title: 'Tide, m from mean sea level (ocean model)', h, min: -top, max: top, step: 1, fmt: v => v.toFixed(1), unit: 'm', series: [{name: 'Model', color: 'var(--accent)', pts: curve, gap: 3700}]};
  }
  const guide = [];
  events.forEach((a, i) => { const b = events[i + 1]; if (b) for (let k = 0; k <= 48; k++) guide.push([a.t + (b.t - a.t) * k / 48, a.h + (b.h - a.h) * (1 - Math.cos(Math.PI * k / 48)) / 2]); });
  return {title: 'Tide, m (illustrative between highs and lows)', h, min: -0.3, max: 3, step: 1, fmt: v => v.toFixed(2), unit: 'm', series: [
    {name: 'Guide', color: 'var(--muted)', pts: guide, dash: '3 4', w: 1.5, gap: 9e4, quiet: true},
    {name: 'Predicted', color: 'var(--accent)', pts: events.map(e => [e.t, e.h, e.type]), kind: 'dots', r: 4, marks: true, gap: 60}]};
}

function extras() {
  const w = D.state.weather.readings, sun = D.state.sun.find(s => s.set > now()), r = pickModel()?.rows.filter(x => x.t <= now()).at(-1), out = [];
  const add = (n, v, s, pic = '') => out.push(`<div class="wx"><small>${n}</small><b>${v}</b><small>${s}</small>${pic}</div>`), meter = f => `<span class="mt"><i style="left:${Math.max(0, Math.min(1, f)) * 100}%"></i></span>`;
  if (w.temp) add('Air', `${w.temp.v.toFixed(0)}°`, w.feels ? `feels ${w.feels.v.toFixed(0)}°` : hm(w.temp.t), meter(w.temp.v / 45));
  if (w.pres) { const c = w.pres.change3h; add('Pressure', `${w.pres.v.toFixed(0)}${c == null ? '' : icon(c > 0.5 ? 'up' : c < -0.5 ? 'down' : 'level', 18)}`, c == null ? 'hPa' : `hPa, ${signed(c, x => x.toFixed(1))} in 3 h`); }
  const uv = Object.values(D.forecast?.models || {}).map(m => m.rows.filter(x => x.t <= now()).at(-1)?.uv).find(v => v != null);
  if (uv != null) add('UV, model', uv.toFixed(0), ['Low', 'Moderate', 'High', 'Very high', 'Extreme'][[3, 6, 8, 11].filter(x => Math.round(uv) >= x).length], meter(uv / 12));
  if (sun) { const up = now() >= sun.rise; add(up ? 'Sunset' : 'Sunrise', hm(up ? sun.set : sun.rise), `in ${span((up ? sun.set : sun.rise) - now())}`, up ? meter((now() - sun.rise) / (sun.set - sun.rise)) : ''); }
  if (w.rain) add('Rain', w.rain.v.toFixed(1), 'mm since 9 am');
  if (r?.vis != null) add('Visibility, model', (r.vis / 1000).toFixed(0), 'km');
  const o = D.state.waves?.rows[0];
  if (o && (S.profile === 'offshore' || D.state.areas[nearestArea()]?.waves)) add(`${D.state.venue === 'sydney' ? 'Offshore sea' : 'Sea'}, model`, `${o.hs.toFixed(1)} m${arrow(o.dir, 18)}`, `${o.tp?.toFixed(0) ?? '–'} s from ${point(o.dir)}`);
  return `<h2>Weather <small>${esc(D.state.weather.station)} unless marked model</small></h2><div class="wxs">${out.join('') || '<p class="empty">No current readings</p>'}</div>`;
}

export function windChart(el, hours, me = principal(), compare = S.compare) {
  const x1 = now() + 300, x0 = x1 - hours * 3600, list = [me, ...(compare ? shown().map(s => s.id).filter(i => i !== me) : [])], ser = D.series?.stations || {};
  const P = (id, k) => (ser[id] || []).map(r => [r.t, k === 'dir' ? r.dir : r[k] == null ? null : conv(r[k])]), n = id => station(id).short;
  const wind = [];
  if (!compare) wind.push({name: 'Gust', color: 'var(--gust)', pts: P(me, 'gust'), dash: '5 4', w: 1.75});
  const fr = !compare && D.forecast?.blend || [], fcast = fr.length > 0;
  if (fcast) wind.push({name: 'Forecast', color: 'var(--muted)', pts: fr.map(r => [r.t, conv(r.wind)]), dash: '2 4', w: 1.75, gap: 3700});
  list.forEach(id => wind.push({name: compare ? n(id) : 'Mean', color: color(id), pts: P(id, 'wind')}));
  chart(el, {x0, x1, label: `Wind over the last ${hours} hours`, panels: [
    {title: `Wind, ${unit()}`, h: 130, floor: conv(12), series: wind, fmt: v => S.unit === 'ms' ? v.toFixed(1) : Math.round(v), unit: unit()},
    {title: 'Direction, from', h: 86, dir: true, fmt: v => `${point(v)} ${deg(v)}`, series: list.map(id => ({name: compare ? n(id) + ' ' : 'From', color: color(id), pts: P(id, 'dir'), kind: 'dots'}))}]});
}

let tideOpen = innerWidth >= 1100;  // kept through the minute-by-minute redraw
export function render(v) {
  const HRS = [[0.5, '30m'], [1, '1h'], [3, '3h'], [6, '6h'], [12, '12h']];
  v.className = `now p-${S.profile}`;
  v.innerHTML = `<section class="hero">${hero()}</section>
    <section class="trend"><h2>Recent wind <small>${S.compare ? 'mean, all stations' : esc(station(principal())?.short)}</small></h2><div class="bar"><div class="seg" role="group" aria-label="Period">${HRS.map(([h, l]) => `<button type="button" data-h="${h}" aria-pressed="${S.hours === h}">${l}</button>`).join('')}</div><button type="button" class="chip" id="cmp" aria-pressed="${!!S.compare}">Compare</button></div><div id="tr"></div>
    ${S.compare ? legend(shown().map(s => [s.short, color(s.id)])) : legend([['Mean', color(principal())], ['Gust', 'var(--gust)', 'dash'], ...(D.forecast?.blend?.length ? [['Forecast', 'var(--muted)', 'dash']] : [])])}</section>
    <section class="stations">${stations()}</section><section class="tide">${tide()}</section><section class="dyn">${shifts()}</section><section class="extra">${extras()}</section>`;
  windChart($('#tr'), S.hours);
  const n = now();
  if (D.state.tide.status === 'ok') chart($('#td'), {x0: n - 6 * 3600, x1: n + 24 * 3600, label: 'Predicted high and low tides', panels: [tidePanel(D.state.tide)]});
  $$('[data-st]', v).forEach(b => b.onclick = () => { save({principal: b.dataset.st}); render(v); });
  press($('.stations', v), '[data-st]', b => sheet(stationPage(b.dataset.st, id => { save({principal: id}); render(v); })));
  if ($('.tide .fold')) { $('.tide .fold').open = tideOpen; $('.tide .fold').ontoggle = e => { tideOpen = e.target.open; }; }
  if ($('#dyx')) $('#dyx').onclick = () => sheet(stationPage(principal()));
  $$('[data-h]', v).forEach(b => b.onclick = () => { save({hours: +b.dataset.h}); render(v); $(`[data-h="${b.dataset.h}"]`, v).focus(); });
  $('#cmp').onclick = () => { save({compare: !S.compare}); render(v); $('#cmp').focus(); };
}
