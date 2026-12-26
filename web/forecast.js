// The main screen: what to expect on the water, for the window you choose.
import {S, D, save, api, $, $$, esc, hm, when, dayName, dow, isoDay, unit, conv, spd, signed, point, deg, arrow, color, km, station, areaName, where, now, say, modelName, isStale, strength, tint} from './core.js';
import {chart, legend, compass} from './charts.js';
import {spreadPts, tidePanel} from './now.js';
import {ribbon, tideLine} from './ribbon.js';
import {press, sheet, lanes, ranked, rangeOf, hourPage, dayPage} from './look.js';

let seq = 0, last = null, lastKey = '', painted = 0;
const params = () => ({...where(), date: S.plan.date, start: S.plan.start, minutes: S.plan.minutes, model: S.model, ...S.limits});
const LIM = [['max_wind', 'Mean above, kt'], ['max_gust', 'Gust above, kt'], ['min_wind', 'Mean below, kt'], ['max_shift', 'Hourly shift above, °']];
export const DAYS = () => [...Array(7)].map((_, i) => now() + i * 86400);

// One button per day with the afternoon in brief, so the week can be read without opening anything.
export function dayStrip() {
  const by = Object.fromEntries((D.forecast?.afternoons || []).map(a => [a.date, a]));
  return `<div class="days" role="group" aria-label="Day, with the blended wind for noon to 6 pm">${DAYS().map((t, i) => { const d = isoDay(t), a = by[d]; return `<button type="button" data-d="${d}" aria-pressed="${d === S.plan.date}"><span>${i ? dayName(t).replace(',', '') : 'Today'}</span>${a ? `<b>${spd(a.wind_min)}–${spd(a.wind_max)}</b><small>${arrow(a.dir, 12)} ${point(a.dir)}</small><i class="lvl"><i style="width:${Math.min(100, a.wind_max / 30 * 100)}%;background:${tint(Math.max(1, strength(a.wind_max)))}"></i></i>` : `<b>–</b><small>${i || !D.forecast?.afternoons.length ? 'no data' : 'pm over'}</small>`}</button>`; }).join('')}</div>`;
}
export const checkDay = () => { const n = now(); if (!S.plan.date || S.plan.date < isoDay(n) || S.plan.date > isoDay(n + 6 * 86400)) save({plan: {...S.plan, date: isoDay(n)}}); };
export const bindDays = (v, go) => {
  const choose = d => { save({plan: {...S.plan, date: d}}); $$('.days [data-d]', v).forEach(x => x.setAttribute('aria-pressed', x.dataset.d === d)); go(); };
  $$('.days [data-d]', v).forEach(b => b.onclick = () => choose(b.dataset.d));
  press($('.days', v), '[data-d]', b => D.forecast && sheet(dayPage(b.dataset.d, choose)));
};

const DUR = [60, 90, 120, 180, 240, 300, 360, 480];
const durations = () => [...new Set([...DUR, S.plan.minutes])].sort((a, b) => a - b).map(m => `<option value="${m}" ${m === S.plan.minutes ? 'selected' : ''}>${m / 60} h</option>`).join('');
const limitNote = () => { const n = Object.values(S.limits).filter(Boolean).length; return `Exact time and my limits${n ? ` (${n} set)` : ''}`; };

export function render(v) {
  checkDay();
  v.className = 'plan';
  v.innerHTML = `<div class="top">${dayStrip()}</div><div id="po"><p class="empty">Loading forecast…</p></div>
    <details class="set"><summary>${limitNote()}</summary><form class="controls" id="pf"><label>On water<input type="time" name="start" step="900" required value="${esc(S.plan.start)}"></label>
    <label>Duration<select name="minutes">${durations()}</select></label>${LIM.map(([k, l]) => `<label>${l}<input type="number" inputmode="numeric" min="0" max="180" name="${k}" value="${esc(S.limits[k] ?? '')}"></label>`).join('')}</form><p class="dim">Limits are your own planning flags, not official ones.</p></details><div id="pt"></div>`;
  bindDays(v, load);
  $('#pf').onsubmit = e => e.preventDefault();
  $('#pf').onchange = () => {
    const f = new FormData($('#pf'));
    if (!f.get('start')) return;
    save({plan: {...S.plan, start: f.get('start'), minutes: +f.get('minutes')}, limits: Object.fromEntries(LIM.map(([k]) => [k, f.get(k) || null]))});
    $('.set summary').textContent = limitNote();
    load();
  };
  load();
}
const setPlan = (start, minutes) => { save({plan: {...S.plan, start, minutes}}); $('[name=start]').value = start; $('[name=minutes]').innerHTML = durations(); load(); };
// Called by the background poll. Leaves the page alone while it is being used.
export const refresh = v => { if (now() - painted > 280 && !$(':focus-visible', v) && !$('.drag', v) && !$('#sheet').open) load(); };

async function load() {
  const me = ++seq, key = JSON.stringify([S.club, params()]), show = s => paint($('#po'), $('#pt'), s, D.forecast || {models: {}, blend: [], afternoons: []});
  if (last && key === lastKey) show(last); else $('#po').classList.add('busy');
  try {
    const s = await api('session', params());
    if (me !== seq || !$('#po')) return;
    last = s; lastKey = key; painted = now(); show(s);
  } catch (e) { if (me === seq && $('#po')) { $('#po').classList.remove('busy'); $('#pt').innerHTML = ''; $('#po').innerHTML = `<p class="empty">${e.status === 400 ? esc(e.message) : 'Forecast could not be loaded. Check the connection and try Refresh.'}</p>`; } }
}

const turned = d => `${d > 0 ? 'veers (clockwise)' : 'backs (anticlockwise)'} ${Math.abs(Math.round(d))}°`;
const kt = x => `${spd(x)} ${unit()}`;

const dec = v => `${conv(v).toFixed(1)} ${unit()}`;

// How each model has done near here, how much it counts, and what it says now.
function record(s) {
  const k = s.skill;
  if (!k?.ready) return `<p>Not enough readings to score the models here yet, so they all count equally. Scores need 24 hours of readings from a nearby station.</p>`;
  const st = k.stations[0], near = station(st.id), top = k.models[k.best].weight, order = Object.keys(k.models).sort((a, b) => k.models[b].weight - k.models[a].weight);
  const why = {local: 'A station sits on or beside this water, so the record counts strongly.', near: 'The nearest station is some way off, so the record shifts the weights only a little.', far: 'The nearest station is too far away to say much about this water, so the models count almost equally.'}[k.reach];
  return `<div class="scroll"><table class="num rec"><thead><tr><th>Model</th><th>Share</th><th>Off by</th><th>Your window</th></tr></thead><tbody>${order.map(m => { const x = k.models[m], w = s.summaries[m], pc = Math.round(x.weight * 100); return `<tr class="${m === k.best ? 'on' : ''}"><th><button type="button" class="lk" data-m="${m}">${esc(modelName(m))}</button>${m === k.best ? '<small>closest near here</small>' : ''}</th><td><span class="share"><i style="width:${x.weight / top * 100}%"></i></span> ${pc}%</td><td>${x.error == null ? '–' : `<b>${dec(x.error)}</b><small>${Math.abs(x.bias) < 0.75 ? 'no lean' : x.bias > 0 ? 'runs strong' : 'runs light'}</small>`}</td><td>${w ? `${rangeOf(w)} ${point(w.dir_mean)}` : '–'}</td></tr>`; }).join('')}</tbody></table></div>
    <p class="dim">Each model's forecast from a day earlier, checked against up to ${Math.max(...k.stations.map(x => x.hours))} hours of BOM readings from the last ${k.days} days at ${k.stations.slice(0, 3).map(x => `${esc(station(x.id).short)} (${x.km < 1 ? 'here' : Math.round(x.km) + ' km'})`).join(', ')}${k.stations.length > 3 ? ` and ${k.stations.length - 3} more` : ''}. ${why} Tap a model for its own record.</p>`;
}

// Turns the server's facts into short sentences, by subject. Says nothing where there is no fact.
function explain(s) {
  const e = s.expect, m = s.blend, out = {}, add = (k, t) => { out[k] = `<p>${t}</p>`; };
  if (!e || !m) return out;
  const d = e.last - e.first, bump = e.peak - Math.max(e.first, e.last) >= 2;
  add('Wind', bump ? `Peaks near <b>${kt(e.peak)}</b> about ${hm(e.peak_t)}, starting at ${spd(e.first)} and ending at ${spd(e.last)}.` : d >= 2 ? `<b>Builds</b> from ${spd(e.first)} to ${kt(e.last)}.` : d <= -2 ? `<b>Eases</b> from ${spd(e.first)} to ${kt(e.last)}.` : `<b>Steady</b> near ${kt((e.first + e.last) / 2)}.`);
  if (e.bom) { const b = e.bom, more = b.top > b.model_top; add('BOM differs', `BOM's forecaster goes up to <b>${kt(b.top)}</b>; the blend of the models tops out at ${kt(b.model_top)} over the same hours. ${more ? '<b>Plan for the stronger.</b>' : 'The models are stronger.'}`); }
  const sw = e.swing, inside = sw && sw.t1 > s.start && sw.t0 < s.end;
  let dir = m.net_shift == null || m.wind_max < 5 ? 'Too light to call a direction.' : Math.abs(m.net_shift) >= 10 ? `<b>${turned(m.net_shift).replace(/^./, c => c.toUpperCase())}</b>, from ${deg(m.dir_from)} to ${deg(m.dir_to)}.` : `Holds near <b>${deg(m.dir_mean)}</b>.`;
  if (m.net_shift < 0 && Math.abs(m.net_shift) >= 10 && m.wind_max >= 5) dir = dir.replace(/from (\S+) to (\S+)\.$/, 'from $2 to $1.');
  if (sw) dir += ` Day's big change: ${point(sw.from_dir)} to ${point(sw.to_dir)}, ${hm(sw.t0)} to ${hm(sw.t1)}${inside ? ', <b>overlapping your window</b>' : ''}.`;
  add('Direction', dir);
  const odd = e.apart.map(x => `${esc(modelName(x.model))} is ${kt(Math.abs(x.diff))} ${x.diff > 0 ? 'stronger' : 'lighter'} than the rest`);
  add('Agreement', `${e.gap <= 3 ? '<b>Models agree</b>' : e.gap <= 6 ? '<b>Models differ somewhat</b>' : '<b>Models disagree</b>'}: ${spd(e.lo)} to ${kt(e.hi)} across ${e.models}, usually ${kt(e.gap)} apart.${odd.length ? ` ${odd.join('; ')}.` : ''}`);
  if (e.live) { const l = e.live, x = l.wind - l.model_wind, st = station(l.station), c = D.state.areas[S.area] || D.state.clubs[S.club]; add('Right now', `${esc(st.short)}, ${km(c, st) < 1 ? 'close by' : `${km(c, st).toFixed(0)} km away`}, read <b>${kt(l.wind)} ${point(l.dir)}</b> at ${hm(l.t)}. The blend for then was ${kt(l.model_wind)} ${point(l.model_dir)}, so it ${Math.abs(x) < 2 ? 'is <b>on forecast</b>' : `is running <b>${kt(Math.abs(x))} ${x > 0 ? 'stronger' : 'lighter'}</b>`}.`); }
  const k = s.skill, b = k?.ready && k.models[k.best], own = b && s.summaries[k.best];
  const level = b ? Object.values(k.models).filter(x => x.error != null && x.error - b.error < 0.3).length : 0;
  if (b) add('Track record', `<b>${esc(modelName(k.best))}</b> ${level > 1 ? `leads near here, but ${level} models are about level` : 'has been closest near here'}: off by ${dec(b.error)} on average a day ahead.${own ? ` It says <b>${rangeOf(own)} ${unit()} ${point(own.dir_mean)}</b> for your window.` : ''}`);
  if (e.moved) { const w = e.moved.wind, t = e.moved.turn; add('Changed', Math.abs(w) < 1.5 && Math.abs(t ?? 0) < 15 ? `Little change since ${when(e.moved.since)}.` : `Since ${when(e.moved.since)} the forecast has ${[Math.abs(w) >= 1.5 ? `gone <b>${w > 0 ? 'up' : 'down'} ${kt(Math.abs(w))}</b>` : '', Math.abs(t ?? 0) >= 15 ? `swung ${Math.abs(Math.round(t))}° ${t > 0 ? 'clockwise' : 'anticlockwise'}` : ''].filter(Boolean).join(' and ')}.`); }
  if (m.pop_max >= 20) add('Rain', `Up to a <b>${Math.round(m.pop_max)}%</b> chance in an hour.`);
  if (s.tide.status === 'ok') {
    const near = s.tide.events.filter(x => x.t >= s.start && x.t <= s.end), next = s.tide.events.find(x => x.t > s.end);
    const nm = x => `${x.type} ${hm(x.t)}`;
    if (near.length || next) add('Tide', near.length ? `Turns in your window: <b>${near.map(nm).join(', ')}</b>.` : `${next.type === 'high' ? 'Rising' : 'Falling'} throughout, ${nm(next)}.`);
  }
  if (s.sun && s.end > s.sun.set) add('Light', `<b>Finishes after sunset</b>, ${hm(s.sun.set)}.`);
  return out;
}

// The Beaufort name for a wind speed in knots.
const BEAUFORT = [[1, 'Calm'], [4, 'Light air'], [7, 'Light breeze'], [11, 'Gentle breeze'], [17, 'Moderate breeze'], [22, 'Fresh breeze'], [28, 'Strong breeze'], [34, 'Near gale'], [41, 'Gale'], [48, 'Strong gale'], [56, 'Storm'], [64, 'Violent storm']];
const named = w => (BEAUFORT.find(([v]) => Math.round(w) < v) || [0, 'Hurricane force'])[1];
const trend = e => { const d = e.last - e.first; return e.peak - Math.max(e.first, e.last) >= 2 ? `peaking about ${hm(e.peak_t)}` : d >= 2 ? 'building' : d <= -2 ? 'easing' : 'steady'; };

const bomText = (s, op) => op.length ? op.map(p => { const o = s.official[s.zone_key], sea = s.zone_key === 'coastal'; return `<div class="bom"><b>${esc(o.area)}</b> <small>issued ${when(o.issued)}</small><p>${esc(p.winds)}${sea && p.seas ? ` Seas: ${esc(p.seas)}${p.swell ? ` Swell: ${esc(p.swell)}` : ''}` : ''}</p><p>${esc(p.weather)}</p>${p.caution ? `<p>${esc(p.caution)}</p>` : ''}</div>`; }).join('') : `<p>No BOM written forecast covers this window. <a href="${esc(D.state.urls.marine)}" rel="noopener">Open at BOM</a></p>`;

// The latest reading beside the blend for that same moment, whichever day is being planned.
function liveNow(st, f) {
  const o = st?.latest, i = o && !isStale(st) ? f.blend.findIndex(r => r.t > o.t) : -1;
  if (i < 1 || o.wind == null) return null;
  const a = f.blend[i - 1], b = f.blend[i], q = (o.t - a.t) / (b.t - a.t);
  return b.t - a.t > 3700 ? null : {station: st.id, t: o.t, wind: o.wind, dir: o.dir, model_wind: a.wind + (b.wind - a.wind) * q, model_dir: (q < 0.5 ? a : b).dir};
}

// Each tile is one question answered in a word or two. alert marks what deserves a second look; more() is the full answer.
function tiles(s, f, op, own, range) {
  const e = s.expect, m = s.blend || s.summaries[s.primary] || Object.values(s.summaries)[0], x = explain(s), k = s.skill, out = [], st = station(s.station);
  const add = (id, q, word, sub, pic, alert, title, more) => out.push({id, q, word, sub, pic, alert, title, more});
  const [x0, x1] = range, dayChart = (el, panels, label) => chart(el, {x0, x1, band: [s.start, s.end], label, panels});
  const where = `${dow(s.start)} ${hm(s.start)} to ${hm(s.end)}`;
  if (m) {
    const light = m.net_shift == null || m.wind_max < 5, n = Math.abs(Math.round(m.net_shift ?? 0)), sw = e?.swing, inside = sw && sw.t1 > s.start && sw.t0 < s.end, a = m.net_shift < 0 ? m.dir_to : m.dir_from, b = m.net_shift < 0 ? m.dir_from : m.dir_to;
    add('dir', 'Wind shift', light ? 'Too light to say' : n < 10 ? 'Holds' : `${m.net_shift > 0 ? 'Veers' : 'Backs'} ${n}°`, inside ? `Change ${hm(sw.t0)} to ${hm(sw.t1)}` : sw ? `Later: ${point(sw.to_dir)} by ${hm(sw.t1)}` : light ? '' : `near ${deg(m.dir_mean)}`, light || n < 10 ? arrow(m.dir_mean, 26) : arrow(a, 20) + arrow(b, 20), !light && n >= 20 || inside, 'Wind shift', () => ({html: `${x.Direction || ''}<div id="tc"></div><p class="dim">Veering is clockwise, backing is anticlockwise. Shaded: your window.</p>`, after: () => dayChart($('#tc'), [{title: 'Direction, from', h: 190, dir: true, fmt: v => `${point(v)} ${deg(v)}`, series: [...ranked().map(q => ({name: modelName(q), color: 'var(--past)', pts: f.models[q].rows.map(r => [r.t, r.dir]), kind: 'dots', r: 2, gap: 3700, quiet: true})), {name: 'Forecast from', color: 'var(--ink)', pts: own.map(r => [r.t, r.dir]), kind: 'dots', r: 4, gap: 3700}, {name: 'Measured from', color: color(st.id), pts: s.observed.map(o => [o.t, o.dir]), kind: 'dots'}]}], 'Wind direction through the day')}));
  }
  const sums = ranked().filter(q => s.summaries[q]).map(q => [q, s.summaries[q]]);
  if (e && sums.length > 1) {
    const mids = sums.map(([, q]) => (q.wind_min + q.wind_max) / 2), top = Math.max(20, ...mids) * 1.05, mid = (s.blend.wind_min + s.blend.wind_max) / 2;
    add('models', 'Do models agree?', e.gap <= 3 ? 'Yes' : e.gap <= 6 ? 'Partly' : 'No', `${spd(e.lo)} to ${spd(e.hi)} ${unit()}`, `<span class="strip7">${mids.map(v => `<i style="left:${v / top * 100}%"></i>`).join('')}<b style="left:${mid / top * 100}%"></b></span>`, e.gap > 6, 'What each model says', () => ({html: `${x.Agreement || ''}${x.Changed || ''}${lanes([{m: 'blend', lo: s.blend.wind_min, hi: s.blend.wind_max, gust: s.blend.gust_max, dir: s.blend.dir_mean}, ...sums.map(([q, v]) => ({m: q, lo: v.wind_min, hi: v.wind_max, gust: v.gust_max, dir: v.dir_mean}))])}<p><a href="#models">Hour by hour in Models</a></p>`}));
  }
  const b = e?.bom;
  add('bom', "BOM's forecaster", b ? `Up to ${spd(b.top)} ${unit()}` : op.length ? 'In line' : s.end < now() ? 'Time has passed' : 'None yet', b ? `${b.top > b.model_top ? 'Stronger' : 'Lighter'} than the models` : op.length ? 'with the models' : s.end < now() ? '' : 'for this window', '', !!b, "BOM's written forecast", () => ({html: `${x['BOM differs'] || ''}${bomText(s, op)}<p class="dim">BOM's text is a forecaster's judgement; the blend is this app's sum of models. If they differ, look at why.</p>`}));
  const l = e?.live, o = st?.latest, d = l && l.wind - l.model_wind;
  add('now', 'Right now', o && !isStale(st) ? `${spd(o.wind)} ${unit()} ${point(o.dir)}` : 'No fresh reading', l ? Math.abs(d) < 2 ? 'On forecast' : `${spd(Math.abs(d))} ${unit()} ${d > 0 ? 'stronger' : 'lighter'} than forecast` : esc(st?.short || ''), o && !isStale(st) ? arrow(o.dir, 26) : '', !!l && Math.abs(d) >= 4 && isoDay(s.start) === isoDay(now()), `Right now at ${esc(st?.short || 'the nearest station')}`, () => ({html: `${x['Right now'] || '<p>No fresh reading to compare with the forecast.</p>'}<div id="tc"></div><p><a href="#now">All live readings</a></p>`, after: () => { const n = now(); chart($('#tc'), {x0: n - 9 * 3600, x1: n + 3 * 3600, label: 'Measured wind against the forecast', panels: [{title: `Wind, ${unit()}`, h: 150, floor: conv(12), fmt: v => Math.round(v), unit: unit(), series: [{name: 'Forecast', color: 'var(--ink)', pts: f.blend.map(r => [r.t, conv(r.wind)]), gap: 3700}, {name: `${st.short} measured`, color: color(st.id), pts: (D.series?.stations[st.id] || []).map(r => [r.t, r.wind == null ? null : conv(r.wind)])}]}]}); $('#tc').insertAdjacentHTML('afterend', legend([['Forecast', 'var(--ink)'], [`${st.short} measured`, color(st.id)]])); }}));
  if (s.tide.status === 'ok') {
    const inn = s.tide.events.filter(q => q.t >= s.start && q.t <= s.end), next = s.tide.events.find(q => q.t > s.end);
    if (inn.length || next) add('tide', 'Tide', inn.length ? `${inn[0].type === 'high' ? 'High' : 'Low'} ${hm(inn[0].t)}` : next.type === 'high' ? 'Rising' : 'Falling', inn.length ? 'turns in your window' : `${next.type} ${hm(next.t)}`, '', false, 'Tide', () => ({html: `${x.Tide || ''}<div id="tc"></div><p class="dim">${s.tide.kind === 'modelled' ? `Ocean model, approximate: metres from mean sea level, not chart depths. <a href="${esc(s.tide.url)}" rel="noopener">Official BOM tide times</a>` : 'Dots are official predictions; the line only joins them.'} Height, not current.</p>`, after: () => dayChart($('#tc'), [tidePanel(s.tide, 130)], 'Tide through the day')}));
  } else add('tide', 'Tide', 'Unavailable', '', '', false, 'Tide', () => ({html: `<p>${esc(s.tide.reason || 'Not available')}. <a href="${esc(s.tide.url)}" rel="noopener">Official tables</a></p>`}));
  if (m) add('rain', 'Rain', m.pop_max == null ? 'Unknown' : m.pop_max < 10 ? 'Unlikely' : `${Math.round(m.pop_max)}% chance`, m.pop_max == null ? '' : m.pop_max < 10 ? 'under 10% each hour' : 'in the wettest hour', '', m.pop_max >= 50, 'Rain and air', () => ({html: `${x.Rain || '<p>Little chance of rain in your window.</p>'}<div id="tc"></div>`, after: () => dayChart($('#tc'), [{title: 'Rain chance, %', h: 90, min: 0, max: 100, step: 50, fmt: v => Math.round(v), unit: '%', series: [{name: 'Rain', color: 'var(--rain)', pts: own.map(r => [r.t, r.pop]), kind: 'bar', gap: 3700}]}, {title: 'Air, °C', h: 90, min: 0, max: 45, step: 15, fmt: v => v.toFixed(0), unit: '°C', series: [{name: 'Air', color: 'var(--gust)', pts: own.map(r => [r.t, r.temp]), gap: 3700}]}], 'Rain and air temperature')}));
  if (s.waves?.rows.length) { const r = s.waves.rows.reduce((q, z) => z.hs > q.hs ? z : q); add('sea', D.state.venue === 'sydney' ? 'Offshore sea' : 'Sea', `${r.hs.toFixed(1)} m`, `${r.tp?.toFixed(0) ?? '–'} s from ${point(r.dir)}`, '', false, D.state.venue === 'sydney' ? 'Offshore sea' : 'Sea state', () => ({html: `<table class="num"><thead><tr><th></th><th>Total</th><th>Swell</th><th>Period</th><th>From</th></tr></thead><tbody>${s.waves.rows.map(q => `<tr><th>${hm(q.t)}</th><td>${q.hs.toFixed(1)} m</td><td>${q.swell?.toFixed(1) ?? '–'} m</td><td>${q.swell_tp?.toFixed(0) ?? '–'} s</td><td>${point(q.swell_dir)}</td></tr>`).join('')}</tbody></table><p class="dim">Model point ${s.waves.grid.lat.toFixed(2)}, ${s.waves.grid.lon.toFixed(2)}. ${esc(s.waves.note)}</p>`})); }
  add('record', 'Best model lately', k?.ready ? esc(modelName(k.best)) : 'Not scored yet', k?.ready ? `off by ${dec(k.models[k.best].error)}` : 'needs 24 h of readings', '', false, 'Model track record', () => ({html: `${x['Track record'] || ''}${record(s)}`}));
  out.forEach(t => { const g = t.more; t.more = () => ({title: t.title, sub: where, ...g()}); });
  return out;
}

function paint(box, rest, s, f) {
  const w = s.warnings, st = station(s.station), m = s.blend || s.summaries[s.primary] || Object.values(s.summaries)[0], own = s.primary === 'blend' ? f.blend : f.models[s.primary]?.rows || [], e = s.expect;
  const op = s.official?.[s.zone_key]?.periods.filter(p => p.start < s.end && p.end > s.start) || [], checked = f.checked || Object.values(f.models)[0]?.fetched;
  if (e) e.live ||= liveNow(st, f);
  // The whole sailing day, or the window if it runs outside that.
  const [h, mi] = hm(s.start).split(':').map(Number), mid0 = s.start - h * 3600 - mi * 60, x0 = Math.min(s.start - 1800, mid0 + 5.5 * 3600), x1 = Math.max(s.end + 1800, mid0 + 21.5 * 3600), rows = own.filter(r => r.t >= x0 + 1200 && r.t <= x1 - 1200);
  const T = tiles(s, f, op, own, [x0, x1]), late = s.sun && s.end > s.sun.set, x = explain(s);
  const span = (a, b) => `${dow(a)} ${hm(a)}–${hm(b)}`, count = Object.keys(s.summaries).length;
  const hint = `<span>Tap an hour, or <b>press and hold</b> for every model. Slide the ${(s.end - s.start) / 3600} h block to change your time.</span>`;
  box.classList.remove('busy');
  box.innerHTML = `<section class="wide lead">
    ${w.status !== 'ok' ? '<p class="flag grey">Warning feed unavailable. Check BOM before launching.</p>' : w.items.map(q => `<p class="flag red">Warning: ${esc(q.title)}, ${esc(q.areas.join(', ') || 'see official text')}</p>`).join('')}
    ${m ? `<button type="button" class="glance" aria-label="Wind for your window, open the full chart">${compass(m.dir_mean, spd(m.wind_min) === spd(m.wind_max) ? spd(m.wind_max) : `${spd(m.wind_min)}–${spd(m.wind_max)}`, unit(), m.dir_from == null || m.dir_width < 3 ? null : {from: m.dir_from, width: m.dir_width}, ranked().map(q => s.summaries[q]?.dir_mean).filter(d => d != null))}
      <span class="say"><small>${esc(areaName())}, <span id="wl">${span(s.start, s.end)}</span></small><strong>${named(m.wind_max)}${e ? `, ${trend(e)}` : ''}</strong><span class="big3"><span><small>From</small><b>${point(m.dir_mean)}</b></span><span><small>Gusts</small><b>${m.gust_max == null ? '–' : spd(m.gust_max)}</b></span></span></span></button>` : '<p class="empty">No model covers this window.</p>'}
    ${e?.bom && e.bom.top > e.bom.model_top ? `<p class="flag amber">BOM says up to <b>${kt(e.bom.top)}</b>. Plan for the stronger.</p>` : ''}${s.end < now() ? '<p class="flag grey">This time has passed. Slide the block or pick another day.</p>' : ''}${late ? `<p class="flag amber">Finishes after sunset, ${hm(s.sun.set)}</p>` : ''}${s.flags.map(q => `<p class="flag amber">Review: ${esc(q)}</p>`).join('')}
    ${rows.length ? `<div id="rb"></div><p class="read" id="rd">${hint}</p>` : ''}</section>`;
  rest.innerHTML = `<div class="tiles">${T.map(t => `<button type="button" class="tile ${t.alert ? 'alert' : ''}" data-k="${t.id}"><small>${t.q}${t.alert ? '<span class="sr">, worth a look</span>' : ''}</small><b>${t.word}</b><small>${t.sub}</small>${t.pic ? `<span class="pic ${t.pic.startsWith('<svg') ? 'side' : ''}">${t.pic}</span>` : ''}</button>`).join('')}</div>
    <section><details class="fold"><summary><h2>Compare start times</h2></summary>${s.windows.length ? `<table class="num pick"><thead><tr><th>Start</th><th>Mean</th><th>Gust</th><th>From</th><th>Shift</th><th>Rain</th></tr></thead><tbody>${s.windows.map(q => `<tr class="${q.start === s.start ? 'on' : ''}"><th><button type="button" data-s="${hm(q.start)}">${hm(q.start)}</button></th><td>${spd(q.wind_min)}–${spd(q.wind_max)}</td><td>${spd(q.gust_max)}</td><td>${point(q.dir_mean)}</td><td>${q.net_shift == null ? '–' : signed(q.net_shift) + '°'}</td><td>${q.pop_max == null ? '–' : Math.round(q.pop_max)}%</td></tr>`).join('')}</tbody></table><p class="dim">Each lasts ${(s.end - s.start) / 3600} h. Figures only: no window is rated safe.</p>` : '<p class="empty">No start times left this day</p>'}</details></section>
    <section><details class="fold" id="bf"><summary><h2>Briefing to copy or print</h2></summary><div class="bar"><button type="button" id="cp">Copy</button>${navigator.share ? '<button type="button" id="sh">Share</button>' : ''}<button type="button" id="pr">Print</button></div><pre id="bt">Preparing…</pre></details></section>
    <p class="dim wide">${s.blend ? `Wind is this app's weighted blend of ${count} models, not a weather service's forecast.` : 'Too few models to blend, so this is one model only.'} ${checked ? `Checked ${when(checked)}.` : ''}${f.status === 'stale' ? ' <b class="badge show">Stale</b>' : ''}</p>`;

  const fullPage = () => ({title: 'Wind through the day', sub: span(s.start, s.end), html: `${x.Wind || ''}${x.Changed || ''}<div id="pc"></div>${legend([[modelName(s.primary), 'var(--ink)'], ['Gust', 'var(--gust)', 'dash'], ['Range of models', 'var(--range)', 'box'], ...(s.observed.length ? [[`${st.short} measured`, color(st.id)]] : [])])}`, after: () => {
    const col = k => own.map(r => [r.t, r[k] == null ? null : conv(r[k])]), refs = [['max_wind', 'my mean limit'], ['max_gust', 'my gust limit']].filter(([k]) => s.limits[k]).map(([k, n]) => ({v: conv(s.limits[k]), name: `${n} ${spd(s.limits[k])}`}));
    chart($('#pc'), {x0, x1, band: [s.start, s.end], label: 'Forecast for the day, with your window shaded', panels: [{title: `Wind, ${unit()}`, h: 170, floor: conv(12), refs, fmt: v => Math.round(v), unit: unit(), series: [{name: 'Models', color: 'var(--range)', pts: spreadPts(f.models, x0, x1), kind: 'range', gap: 3700, quiet: true}, {name: 'Gust', color: 'var(--gust)', pts: col('gust'), dash: '5 4', w: 1.75, gap: 3700}, {name: 'Mean', color: 'var(--ink)', pts: col('wind'), gap: 3700}, {name: `${st.short} measured`, color: color(st.id), pts: s.observed.map(o => [o.t, conv(o.wind)])}]},
      {title: 'Direction, from', h: 90, dir: true, fmt: v => `${point(v)} ${deg(v)}`, series: [{name: 'Forecast from', color: 'var(--ink)', pts: own.map(r => [r.t, r.dir]), kind: 'dots', gap: 3700}, {name: 'Measured from', color: color(st.id), pts: s.observed.map(o => [o.t, o.dir]), kind: 'dots'}]}]});
  }});
  if ($('.glance', box)) { $('.glance', box).onclick = () => sheet(fullPage); press($('.lead', box), '.glance', () => sheet(fullPage)); }
  if (rows.length) ribbon($('#rb'), {rows, x0, x1, start: s.start, end: s.end, bom: e?.bom, tide: tideLine(s.tide), hold: t => sheet(hourPage(t)),
    pick: r => { $('#rd').innerHTML = r ? `<span><b>${hm(r.t)}</b> ${point(r.dir)} <b>${spd(r.wind)}</b>${r.gust == null ? '' : `, gusts <b>${spd(r.gust)}</b>`}${r.lo == null ? '' : `, models ${spd(r.lo)}–${spd(r.hi)}`}</span><button type="button" data-t="${r.t}">All models</button>` : hint; if (r) $('#rd button').onclick = () => sheet(hourPage(r.t)); },
    slide: (a, b, done) => { $('#wl').textContent = span(a, b); if (done) setPlan(hm(a), (b - a) / 60); }});
  const openTile = b => sheet(T.find(t => t.id === b.dataset.k).more);
  $$('.tile', rest).forEach(b => b.onclick = () => openTile(b));
  press($('.tiles', rest), '.tile', openTile);
  $$('[data-s]', rest).forEach(b => b.onclick = () => setPlan(b.dataset.s, S.plan.minutes));
  $$('.fold', rest).forEach((d, i) => { d.open = folds.has(i); d.ontoggle = () => folds[d.open ? 'add' : 'delete'](i); });
  api('briefing', params()).then(b => {
    const t = $('#bt'); if (!t || s !== last) return; t.textContent = b.text;
    $('#cp').onclick = async ev => { try { await navigator.clipboard.writeText(b.text); ev.target.textContent = 'Copied'; say('Briefing copied'); } catch { getSelection().selectAllChildren(t); ev.target.textContent = 'Selected, press copy'; } };
    if ($('#sh')) $('#sh').onclick = () => navigator.share({title: 'Race weather briefing', text: b.text}).catch(() => {});
    $('#pr').onclick = () => print();
  }).catch(() => { if ($('#bt')) $('#bt').textContent = 'Briefing unavailable'; });
}
const folds = new Set();
