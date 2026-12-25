import {S, D, save, $, $$, esc, hm, when, span, ago, unit, conv, spd, signed, point, deg, arrow, km, color, station, isStale, principal, areaName, now, delta, nearestArea} from './core.js';
import {chart, legend, compass} from './charts.js';

export const shown = () => D.state.stations.filter(s => !S.hidden.includes(s.id));
const trends = s => s && !isStale(s) ? s.dynamics : [];
const brief = x => x < 5400 ? `${Math.round(x / 60)} min` : x < 172800 ? `${(x / 3600).toFixed(1)} h` : `${Math.round(x / 86400)} d`;
const change = (c, k) => !c?.ok || c[k] == null ? '–' : signed(k === 'shift' ? c[k] : conv(c[k]), x => S.unit === 'ms' && k !== 'shift' ? x.toFixed(1) : Math.round(x));

function hero() {
  const s = station(principal()), o = s?.latest, a = D.state.areas[S.area];
  const c = D.state.clubs[S.club], note = !a || a.station_in_area || !s ? '' : D.state.venue === 'sydney' ? `No station in ${a.name}. Showing the nearest used here.` : `This station is ${km(c, s).toFixed(0)} km from the club, so the wind on your course may differ.`;
  if (!o) return `<h2>${esc(s?.name)}</h2><p class="empty">No reading held. <a href="${esc(D.state.urls.obs)}" rel="noopener">BOM observations</a></p>`;
  const h = trends(s).find(c => c.minutes === 60), t30 = trends(s).find(c => c.minutes === 30), pts = (D.series?.stations[s.id] || []).filter(p => p.t > o.t - 3600 && p.dir != null);
  let arc = null;
  if (h?.ok && h.range && pts.length > 1) { const base = o.dir ?? pts.at(-1).dir, off = pts.map(p => delta(base, p.dir)); arc = {from: base + Math.min(...off), width: Math.max(...off) - Math.min(...off)}; }
  return `<h2>${esc(s.name)} <small>${s.height_m >= 40 ? s.height_m + ' m high site' : 'measured'}</small></h2>
    <div class="dial">${compass(o.dir, spd(o.wind), unit(), arc)}
    <dl class="key"><div><dt>Gust</dt><dd>${spd(o.gust)}<small>${unit()}</small></dd></div>
      <div><dt>From, true</dt><dd>${o.dir == null ? (o.wind === 0 ? 'Calm' : 'Variable') : `${point(o.dir)}<small>${deg(o.dir)}</small>`}</dd></div>
      <div><dt>Last ${t30?.ok ? t30.elapsed_min : 30} min</dt><dd class="sm">${t30?.ok ? `${t30.speed_trend}${t30.turn && t30.turn !== 'steady' ? `, ${t30.turn} ${Math.abs(t30.shift)}°` : ''}` : 'not enough data'}</dd></div></dl></div>
    <p class="age" data-stale="${o.t}"><b class="badge">Stale</b> Observed ${when(o.t)}, ${ago(o.t)} <span class="dim">10-min mean</span></p>${note ? `<p class="dim">${note}</p>` : ''}${since(s)}`;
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
  const club = D.state.clubs[S.club], me = principal();
  return `<h2>Stations <small>measured, km from ${esc(D.state.club_short)}</small></h2><div class="scroll"><table class="st"><thead><tr><th>Station</th><th>Mean</th><th>Gust</th><th>From</th><th>~30 min</th><th>Age</th></tr></thead><tbody>${shown().map(s => {
    const o = s.latest, t = trends(s).find(c => c.minutes === 30);
    return `<tr data-stale="${o?.t || 0}" class="${s.id === me ? 'on' : ''}"><th><button type="button" data-st="${s.id}" aria-pressed="${s.id === me}"><i style="background:${color(s.id)}"></i>${esc(s.short)}<small>${km(club, s).toFixed(1)} km${s.height_m >= 40 ? `, ${s.height_m} m high` : ''}</small></button></th>
      ${o ? `<td><b>${spd(o.wind)}</b></td><td>${spd(o.gust)}</td><td>${o.dir == null ? '–' : `${arrow(o.dir)} ${point(o.dir)} <small>${deg(o.dir)}</small>`}</td><td>${change(t, 'wind')} <small>${t?.shift == null ? '' : signed(t.shift) + '°'}</small></td><td>${brief(now() - o.t)}</td>` : '<td colspan="5">No reading held</td>'}</tr>`; }).join('')}</tbody></table></div>${D.offline ? '' : D.state.summary.map(x => `<p class="since">${esc(x)}</p>`).join('')}`;
}

function dynamics() {
  const s = station(principal()), d = trends(s);
  if (!d.length) return '<h2>Wind change</h2><p class="empty">Needs a current reading</p>';
  const row = (n, f) => `<tr><th>${n}</th>${d.map(c => `<td>${c.ok ? f(c) : '–'}</td>`).join('')}</tr>`;
  return `<h2>Wind change <small>${esc(s.short)}</small></h2><table class="num"><thead><tr><th></th>${d.map(c => `<th>${c.ok ? c.elapsed_min : c.minutes} min</th>`).join('')}</tr></thead><tbody>
    ${row(`Mean, ${unit()}`, c => change(c, 'wind'))}${row(`Gust, ${unit()}`, c => change(c, 'gust'))}${row('Net shift', c => c.shift == null ? '<small>too light</small>' : `${signed(c.shift)}°`)}${row('Direction range', c => c.range == null ? '–' : c.range + '°')}${row('Samples', c => c.n)}</tbody></table>
    <p class="dim">Gust spread now ${s.spread == null ? '–' : `${spd(s.spread)} ${unit()}`}. Plus is veering, minus is backing.</p>`;
}

function official(hours = 24) {
  const o = D.state.official, want = S.area !== 'pin' && D.state.areas[nearestArea()]?.official === 'coastal' || S.profile === 'offshore' ? 'coastal' : 'enclosed', key = o?.[want] ? want : want === 'coastal' ? 'enclosed' : 'coastal', f = o?.[key], n = now();
  const p = f?.periods.find(q => q.end > n && q.start < n + hours * 3600);
  if (!p) return `<p class="dim">BOM written marine forecast unavailable here. <a href="${esc(D.state.urls.marine)}" rel="noopener">Open at BOM</a></p>`;
  return `<div class="bom"><b>BOM, ${esc(f.area)}</b> <small>issued ${when(f.issued)}, to ${when(p.end)}</small><p>${esc(p.winds)}${key === 'coastal' && p.seas ? ` Seas: ${esc(p.seas)}${p.swell ? ` Swell: ${esc(p.swell)}` : ''}` : ''}</p><p>${esc(p.weather)}</p>${p.caution ? `<p>${esc(p.caution)}</p>` : ''}</div>`;
}

export const spreadPts = (models, x0, x1) => {
  const by = {};
  Object.values(models).forEach(m => m.rows.forEach(r => { if (r.t >= x0 && r.t <= x1) (by[r.t] ||= []).push(r.wind); }));
  return Object.entries(by).filter(([, v]) => v.length > 1).map(([t, v]) => [+t, conv(Math.min(...v)), conv(Math.max(...v))]).sort((a, b) => a[0] - b[0]);
};
export const pickModel = () => D.forecast?.models[S.model] || Object.values(D.forecast?.models || {})[0];

function outlook() {
  const f = D.forecast, m = pickModel();
  if (!m) return `<h2>Next 12 hours</h2>${official()}<p class="empty">Model forecasts unavailable</p>`;
  const c = m.next_change;
  return `<h2>Next 12 hours <small>${esc(m.name)}, ${m.run ? `run ${when(m.run)}, ` : ''}checked ${when(f.checked || m.fetched)}${f.status === 'stale' ? ', <b class="badge show">Stale</b>' : ''}</small></h2>
    ${official()}<p class="next">${c ? `${esc(m.name)}: next change <b>${when(c.t)}</b>: ${spd(c.wind)} ${unit()} ${point(c.dir)} (${[c.dwind ? signed(conv(c.dwind)) + ' ' + unit() : '', c.turn ? `${signed(c.turn)}°` : ''].filter(Boolean).join(', ')})` : `${esc(m.name)} shows no change of 5 kt or 30° in 12 hours`}</p>
    <div id="fc"></div>${legend([['Mean', 'var(--ink)'], ['Gust', 'var(--gust)', 'dash'], [`Range of ${Object.keys(f.models).length} models`, 'var(--range)', 'box']])}`;
}

function tide() {
  const t = D.state.tide;
  if (t.status !== 'ok') return `<h2>Tide</h2><p class="empty">${esc(t.reason)}. <a href="${esc(t.url)}" rel="noopener">Official tables</a></p>`;
  const e = (x, n) => x ? `<div><dt>${n}</dt><dd>${when(x.t)}<small>${x.h.toFixed(2)} m, in ${span(x.t - now())}</small></dd></div>` : '';
  const pair = [e(t.next_high, 'High'), e(t.next_low, 'Low')];
  if (t.next_low && t.next_high && t.next_low.t < t.next_high.t) pair.reverse();
  return `<h2>Tide <small>${esc(t.place)}, ${t.kind === 'modelled' ? 'ocean model' : 'predicted'}</small></h2><dl class="key row">${t.phase ? `<div><dt>Now</dt><dd>${t.phase === 'rising' ? 'Rising' : 'Falling'}</dd></div>` : ''}${pair.join('')}</dl><div id="td"></div><p class="dim">${t.kind === 'modelled' ? `Approximate. Metres above or below mean sea level, so not chart depths. Height, not current. <a href="${esc(t.url)}" rel="noopener">Official BOM tide times</a>` : 'Metres above tide gauge zero. Dots are official; the dashed line only joins them. Height, not current.'}</p>`;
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
  const add = (n, v, s) => out.push(`<div><dt>${n}</dt><dd>${v}<small>${s}</small></dd></div>`);
  if (w.temp) add('Air', `${w.temp.v.toFixed(1)}°`, w.feels ? `feels ${w.feels.v.toFixed(1)}°` : hm(w.temp.t));
  if (w.pres) add('Pressure', w.pres.v.toFixed(1), w.pres.change3h == null ? 'hPa' : `hPa, ${signed(w.pres.change3h, x => x.toFixed(1))} in 3 h`);
  if (w.rain) add('Rain', w.rain.v.toFixed(1), 'mm since 9 am');
  if (sun) add('Sunset', hm(sun.set), now() < sun.rise ? `sunrise ${hm(sun.rise)}` : `in ${span(sun.set - now())}`);
  const uv = Object.values(D.forecast?.models || {}).map(m => m.rows.filter(x => x.t <= now()).at(-1)?.uv).find(v => v != null);
  if (uv != null) add('UV', uv.toFixed(0), 'model');
  if (r?.vis != null) add('Visibility', (r.vis / 1000).toFixed(0), 'km, model');
  const o = D.state.waves?.rows[0];
  if (o && (S.profile === 'offshore' || D.state.areas[nearestArea()]?.waves)) add(D.state.venue === 'sydney' ? 'Offshore sea' : 'Sea', `${o.hs.toFixed(1)} m`, `${o.tp?.toFixed(0) ?? '–'} s from ${point(o.dir)}, model`);
  return `<h2>Weather <small>${esc(D.state.weather.station)} unless marked model</small></h2><dl class="key grid">${out.join('') || '<p class="empty">No current readings</p>'}</dl>`;
}

export function windChart(el, hours) {
  const x1 = now() + 300, x0 = x1 - hours * 3600, me = principal(), list = [me, ...(S.compare ? shown().map(s => s.id).filter(i => i !== me) : [])], ser = D.series?.stations || {};
  const P = (id, k) => (ser[id] || []).map(r => [r.t, k === 'dir' ? r.dir : r[k] == null ? null : conv(r[k])]), n = id => station(id).short;
  const wind = [];
  if (!S.compare) wind.push({name: 'Gust', color: 'var(--gust)', pts: P(me, 'gust'), dash: '5 4', w: 1.75});
  list.forEach(id => wind.push({name: S.compare ? n(id) : 'Mean', color: color(id), pts: P(id, 'wind')}));
  chart(el, {x0, x1, label: `Wind over the last ${hours} hours`, panels: [
    {title: `Wind, ${unit()}`, h: 130, floor: conv(12), series: wind, fmt: v => S.unit === 'ms' ? v.toFixed(1) : Math.round(v), unit: unit()},
    {title: 'Direction, from', h: 86, dir: true, fmt: v => `${point(v)} ${deg(v)}`, series: list.map(id => ({name: S.compare ? n(id) + ' ' : 'From', color: color(id), pts: P(id, 'dir'), kind: 'dots'}))}]});
}

export function render(v) {
  const HRS = [[0.5, '30m'], [1, '1h'], [3, '3h'], [6, '6h'], [12, '12h']];
  v.className = `now p-${S.profile}`;
  v.innerHTML = `<section class="hero">${hero()}</section>
    <section class="trend"><h2>Recent wind <small>${S.compare ? 'mean, all stations' : esc(station(principal())?.short)}</small></h2><div class="bar"><div class="seg" role="group" aria-label="Period">${HRS.map(([h, l]) => `<button type="button" data-h="${h}" aria-pressed="${S.hours === h}">${l}</button>`).join('')}</div><button type="button" class="chip" id="cmp" aria-pressed="${!!S.compare}">Compare stations</button></div><div id="tr"></div>
    ${S.compare ? legend(shown().map(s => [s.short, color(s.id)])) : legend([['Mean', color(principal())], ['Gust', 'var(--gust)', 'dash']])}</section>
    <section class="tide">${tide()}</section><section class="stations">${stations()}</section><section class="outlook">${outlook()}</section><section class="dyn">${dynamics()}</section><section class="extra">${extras()}</section>`;
  windChart($('#tr'), S.hours);
  const n = now(), m = pickModel();
  if (m) {
    const x0 = n - 1800, x1 = n + 12 * 3600, col = k => m.rows.map(r => [r.t, r[k] == null ? null : conv(r[k])]);
    chart($('#fc'), {x0, x1, label: 'Forecast wind, direction and rain chance for 12 hours', panels: [
      {title: `Wind, ${unit()}`, h: 90, floor: conv(12), fmt: v => Math.round(v), unit: unit(), series: [{name: 'Models', color: 'var(--range)', pts: spreadPts(D.forecast.models, x0, x1), kind: 'range', gap: 3700, quiet: true},
        {name: 'Gust', color: 'var(--gust)', pts: col('gust'), dash: '5 4', w: 1.75, gap: 3700}, {name: 'Mean', color: 'var(--ink)', pts: col('wind'), gap: 3700}]},
      {title: 'Direction, from', h: 60, dir: true, fmt: v => `${point(v)} ${deg(v)}`, series: [{name: 'From', color: 'var(--ink)', pts: m.rows.map(r => [r.t, r.dir]), kind: 'dots', gap: 3700}]},
      {title: 'Rain chance, %', h: 34, min: 0, max: 100, step: 50, unit: '%', series: [{name: 'Rain', color: 'var(--rain)', pts: m.rows.map(r => [r.t, r.pop]), kind: 'bar', gap: 3700}]}]});
  }
  if (D.state.tide.status === 'ok') chart($('#td'), {x0: n - 6 * 3600, x1: n + 24 * 3600, label: 'Predicted high and low tides', panels: [tidePanel(D.state.tide)]});
  $$('[data-st]', v).forEach(b => b.onclick = () => { save({principal: b.dataset.st}); render(v); });
  $$('[data-h]', v).forEach(b => b.onclick = () => { save({hours: +b.dataset.h}); render(v); $(`[data-h="${b.dataset.h}"]`, v).focus(); });
  $('#cmp').onclick = () => { save({compare: !S.compare}); render(v); $('#cmp').focus(); };
}
