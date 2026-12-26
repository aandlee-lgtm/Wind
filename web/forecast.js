// The main screen: what to expect on the water, for the window you choose.
import {S, D, save, api, $, $$, esc, hm, when, dayName, dow, isoDay, unit, conv, spd, signed, point, deg, arrow, color, km, station, areaName, where, now, say, modelName} from './core.js';
import {chart, legend} from './charts.js';
import {spreadPts, tidePanel} from './now.js';

let seq = 0, last = null, painted = 0;
const params = () => ({...where(), date: S.plan.date, start: S.plan.start, minutes: S.plan.minutes, model: S.model, ...S.limits});
const LIM = [['max_wind', 'Mean above, kt'], ['max_gust', 'Gust above, kt'], ['min_wind', 'Mean below, kt'], ['max_shift', 'Hourly shift above, °']];
export const DAYS = () => [...Array(7)].map((_, i) => now() + i * 86400);

// One button per day with the afternoon in brief, so the week can be read without opening anything.
export function dayStrip() {
  const by = Object.fromEntries((D.forecast?.afternoons || []).map(a => [a.date, a]));
  return `<div class="days" role="group" aria-label="Day, with the blended wind for noon to 6 pm">${DAYS().map((t, i) => { const d = isoDay(t), a = by[d]; return `<button type="button" data-d="${d}" aria-pressed="${d === S.plan.date}"><span>${i ? dayName(t).replace(',', '') : 'Today'}</span>${a ? `<b>${spd(a.wind_min)}–${spd(a.wind_max)}</b><small>${arrow(a.dir, 12)} ${point(a.dir)}</small>` : `<b>–</b><small>${i || !D.forecast?.afternoons.length ? 'no data' : 'pm over'}</small>`}</button>`; }).join('')}</div>`;
}
export const checkDay = () => { const n = now(); if (!S.plan.date || S.plan.date < isoDay(n) || S.plan.date > isoDay(n + 6 * 86400)) save({plan: {...S.plan, date: isoDay(n)}}); };
export const bindDays = (v, go) => $$('.days [data-d]', v).forEach(b => b.onclick = () => { save({plan: {...S.plan, date: b.dataset.d}}); $$('.days [data-d]', v).forEach(x => x.setAttribute('aria-pressed', x === b)); go(); });

export function render(v) {
  checkDay();
  v.className = 'plan';
  v.innerHTML = `<div class="top">${dayStrip()}<form class="controls" id="pf"><label>On water<input type="time" name="start" step="900" required value="${esc(S.plan.start)}"></label>
    <label>Duration<select name="minutes">${[60, 90, 120, 180, 240, 300, 360, 480].map(m => `<option value="${m}" ${m === S.plan.minutes ? 'selected' : ''}>${m / 60} h</option>`).join('')}</select></label>
    <details ${Object.values(S.limits).some(Boolean) ? 'open' : ''}><summary>My limits</summary><div class="lims">${LIM.map(([k, l]) => `<label>${l}<input type="number" inputmode="numeric" min="0" max="180" name="${k}" value="${esc(S.limits[k] ?? '')}"></label>`).join('')}</div><p class="dim">Your own planning flags, not official limits.</p></details></form></div><div id="po"><p class="empty">Loading forecast…</p></div>`;
  bindDays(v, load);
  $('#pf').onsubmit = e => e.preventDefault();
  $('#pf').onchange = () => {
    const f = new FormData($('#pf'));
    if (!f.get('start')) return;
    save({plan: {...S.plan, start: f.get('start'), minutes: +f.get('minutes')}, limits: Object.fromEntries(LIM.map(([k]) => [k, f.get(k) || null]))});
    load();
  };
  load();
}
// Called by the background poll. Leaves the page alone while it is being used.
export const refresh = v => { if (now() - painted > 280 && !v.contains(document.activeElement)) load(); };

async function load() {
  const me = ++seq;
  try {
    const s = await api('session', params());
    if (me !== seq || !$('#po')) return;
    last = s; painted = now(); paint($('#po'), s, D.forecast || {models: {}, blend: [], afternoons: []});
  } catch (e) { if (me === seq && $('#po')) $('#po').innerHTML = `<p class="empty">${e.status === 400 ? esc(e.message) : 'Forecast could not be loaded. Check the connection and try Refresh.'}</p>`; }
}

const turned = d => `${d > 0 ? 'veers (clockwise)' : 'backs (anticlockwise)'} ${Math.abs(Math.round(d))}°`;
const kt = x => `${spd(x)} ${unit()}`;

const dec = v => `${conv(v).toFixed(1)} ${unit()}`;
const rangeOf = x => spd(x.wind_min) === spd(x.wind_max) ? spd(x.wind_max) : `${spd(x.wind_min)}–${spd(x.wind_max)}`;

// How each model has done near here, how much it counts, and what it says now.
function record(s) {
  const k = s.skill;
  if (!k?.ready) return `<section class="wide"><h2>Model track record</h2><p>Not enough readings to score the models here yet, so they all count equally. Scores need 24 hours of readings from a nearby station.</p></section>`;
  const st = k.stations[0], near = station(st.id), top = k.models[k.best].weight, order = Object.keys(k.models).sort((a, b) => k.models[b].weight - k.models[a].weight);
  const why = {local: 'A station sits on or beside this water, so the record counts strongly.', near: 'The nearest station is some way off, so the record shifts the weights only a little.', far: 'The nearest station is too far away to say much about this water, so the models count almost equally.'}[k.reach];
  return `<section class="wide"><h2>Model track record <small>last ${k.days} days, up to ${Math.max(...k.stations.map(x => x.hours))} h of readings</small></h2><div class="scroll"><table class="num rec"><thead><tr><th>Model</th><th>Share</th><th>Off by</th><th>Your window</th></tr></thead><tbody>${order.map(m => { const x = k.models[m], w = s.summaries[m], pc = Math.round(x.weight * 100); return `<tr class="${m === k.best ? 'on' : ''}"><th>${esc(modelName(m))}${m === k.best ? '<small>closest near here</small>' : ''}</th><td><span class="share"><i style="width:${x.weight / top * 100}%"></i></span> ${pc}%</td><td>${x.error == null ? '–' : `<b>${dec(x.error)}</b><small>${Math.abs(x.bias) < 0.75 ? 'no lean' : x.bias > 0 ? 'runs strong' : 'runs light'}</small>`}</td><td>${w ? `${rangeOf(w)} ${point(w.dir_mean)}` : '–'}</td></tr>`; }).join('')}</tbody></table></div>
    <p class="dim">Each model's forecast from a day earlier, checked against BOM readings at ${k.stations.slice(0, 3).map(x => `${esc(station(x.id).short)} (${x.km < 1 ? 'here' : Math.round(x.km) + ' km'})`).join(', ')}${k.stations.length > 3 ? ` and ${k.stations.length - 3} more` : ''}. ${why} <a href="#models">Station by station</a></p></section>`;
}

// Turns the server's facts into short sentences. Says nothing where there is no fact.
function expectations(s) {
  const e = s.expect, m = s.blend, out = [], add = (k, t) => out.push(`<div><dt>${k}</dt><dd>${t}</dd></div>`);
  if (!e || !m) return '';
  const d = e.last - e.first, bump = e.peak - Math.max(e.first, e.last) >= 2;
  add('Wind', bump ? `Peaks near <b>${kt(e.peak)}</b> about ${hm(e.peak_t)}, starting at ${spd(e.first)} and ending at ${spd(e.last)}.` : d >= 2 ? `<b>Builds</b> from ${spd(e.first)} to ${kt(e.last)}.` : d <= -2 ? `<b>Eases</b> from ${spd(e.first)} to ${kt(e.last)}.` : `<b>Steady</b> near ${kt((e.first + e.last) / 2)}.`);
  if (e.bom) { const b = e.bom, more = b.top > b.model_top; add('BOM differs', `BOM's forecaster goes up to <b>${kt(b.top)}</b>; the blend of the models tops out at ${kt(b.model_top)} over the same hours. ${more ? '<b>Plan for the stronger.</b>' : 'The models are stronger.'}`); }
  const sw = e.swing, inside = sw && sw.t1 > s.start && sw.t0 < s.end;
  let dir = m.net_shift == null || m.wind_max < 5 ? 'Too light to call a direction.' : Math.abs(m.net_shift) >= 10 ? `<b>${turned(m.net_shift).replace(/^./, c => c.toUpperCase())}</b>, from ${deg(m.dir_from)} to ${deg(m.dir_to)}.` : `Holds near <b>${deg(m.dir_mean)}</b>.`;
  if (m.net_shift < 0 && Math.abs(m.net_shift) >= 10 && m.wind_max >= 5) dir = dir.replace(/from (\S+) to (\S+)\.$/, 'from $2 to $1.');
  if (sw) dir += ` Day's big change: ${point(sw.from_dir)} to ${point(sw.to_dir)}, ${hm(sw.t0)} to ${hm(sw.t1)}${inside ? ', <b>overlapping your window</b>' : ''}.`;
  add('Direction', dir);
  const odd = e.apart.map(x => `${esc(modelName(x.model))} is ${kt(Math.abs(x.diff))} ${x.diff > 0 ? 'stronger' : 'lighter'} than the rest`);
  add('Agreement', `${e.gap <= 3 ? '<b>Models agree</b>' : e.gap <= 6 ? '<b>Models differ somewhat</b>' : '<b>Models disagree</b>'}: ${spd(e.lo)} to ${kt(e.hi)} across ${e.models}, usually ${kt(e.gap)} apart.${odd.length ? ` ${odd.join('; ')}.` : ''} <a href="#models">See every model</a>`);
  if (e.live) { const l = e.live, x = l.wind - l.model_wind, st = station(l.station), c = D.state.areas[S.area] || D.state.clubs[S.club]; add('Right now', `${esc(st.short)}, ${km(c, st) < 1 ? 'close by' : `${km(c, st).toFixed(0)} km away`}, read <b>${kt(l.wind)} ${point(l.dir)}</b> at ${hm(l.t)}. The blend for then was ${kt(l.model_wind)} ${point(l.model_dir)}, so it ${Math.abs(x) < 2 ? 'is <b>on forecast</b>' : `is running <b>${kt(Math.abs(x))} ${x > 0 ? 'stronger' : 'lighter'}</b>`}. <a href="#now">Live readings</a>`); }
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
  return `<dl class="intel">${out.join('')}</dl>`;
}

function paint(box, s, f) {
  const w = s.warnings, st = station(s.station), m = s.blend || s.summaries[s.primary] || Object.values(s.summaries)[0], own = s.primary === 'blend' ? f.blend : f.models[s.primary]?.rows || [];
  const key = s.zone_key, op = s.official?.[key]?.periods.filter(p => p.start < s.end && p.end > s.start) || [];
  const checked = f.checked || Object.values(f.models)[0]?.fetched;
  box.innerHTML = `<section class="wide lead"><h2>What to expect <small>${esc(areaName())}, ${dow(s.start)} ${hm(s.start)} to ${hm(s.end)}</small></h2>
    ${w.status !== 'ok' ? '<p class="flag grey">Warning feed unavailable. Check BOM before launching.</p>' : w.items.map(x => `<p class="flag red">Warning: ${esc(x.title)}, ${esc(x.areas.join(', ') || 'see official text')}</p>`).join('')}
    ${m ? `<div class="call">${arrow(m.dir_mean, 44)}<p><b>${point(m.dir_mean)} ${spd(m.wind_min) === spd(m.wind_max) ? spd(m.wind_max) : `${spd(m.wind_min)}–${spd(m.wind_max)}`}</b> ${unit()}<span>${m.gust_max == null ? '' : `gusts to <b>${spd(m.gust_max)}</b>`}</span></p></div>${expectations(s)}` : '<p class="empty">No model covers this window.</p>'}
    ${s.flags.map(x => `<p class="flag amber">Review: ${esc(x)}</p>`).join('')}
    ${op.length ? op.map(p => `<div class="bom"><b>BOM forecaster, ${esc(s.official[key].area)}</b> <small>issued ${when(s.official[key].issued)}</small><p>${esc(p.winds)}${key === 'coastal' && p.seas ? ` Seas: ${esc(p.seas)}${p.swell ? ` Swell: ${esc(p.swell)}` : ''}` : ''}</p><p>${esc(p.weather)}</p>${p.caution ? `<p>${esc(p.caution)}</p>` : ''}</div>`).join('') : `<p class="dim">No BOM written forecast covers this window. <a href="${esc(D.state.urls.marine)}" rel="noopener">Open at BOM</a></p>`}
    <p class="dim">${s.blend ? 'The headline is a blend of the models, weighted by this app. BOM\'s text is a forecaster\'s judgement: if they differ, look at why.' : 'Too few models to blend, so this is one model only.'} ${checked ? `Models checked ${when(checked)}` : ''}${f.status === 'stale' ? ' <b class="badge show">Stale</b>' : ''}</p></section>
    ${record(s)}
    <section class="wide"><h2>The day <small>shaded: your window</small></h2><div id="pc"></div>
    ${legend([[modelName(s.primary), 'var(--ink)'], ['Gust', 'var(--gust)', 'dash'], ['Range of models', 'var(--range)', 'box'], ...(s.observed.length ? [[`${st.short} measured`, color(st.id)]] : [])])}</section>
    <section><h2>Other start times <small>${esc(modelName(s.primary))}, ${(s.end - s.start) / 3600} h</small></h2>${s.windows.length ? `<table class="num pick"><thead><tr><th>Start</th><th>Mean</th><th>Gust</th><th>From</th><th>Shift</th><th>Rain</th></tr></thead><tbody>${s.windows.map(x => `<tr class="${x.start === s.start ? 'on' : ''}"><th><button type="button" data-s="${hm(x.start)}">${hm(x.start)}</button></th><td>${spd(x.wind_min)}–${spd(x.wind_max)}</td><td>${spd(x.gust_max)}</td><td>${point(x.dir_mean)}</td><td>${x.net_shift == null ? '–' : signed(x.net_shift) + '°'}</td><td>${x.pop_max == null ? '–' : Math.round(x.pop_max)}%</td></tr>`).join('')}</tbody></table><p class="dim">Figures only. No window is rated safe.</p>` : '<p class="empty">No start times left this day</p>'}</section>
    ${s.waves ? `<section><h2>${D.state.venue === 'sydney' ? 'Offshore sea' : 'Sea state'} <small>model point ${s.waves.grid.lat.toFixed(2)}, ${s.waves.grid.lon.toFixed(2)}</small></h2><table class="num"><thead><tr><th></th><th>Total</th><th>Swell</th><th>Period</th><th>From</th></tr></thead><tbody>${s.waves.rows.map(r => `<tr><th>${hm(r.t)}</th><td>${r.hs.toFixed(1)} m</td><td>${r.swell?.toFixed(1) ?? '–'} m</td><td>${r.swell_tp?.toFixed(0) ?? '–'} s</td><td>${point(r.swell_dir)}</td></tr>`).join('')}</tbody></table><p class="dim">${esc(s.waves.note)}</p></section>` : ''}
    <section><h2>Briefing</h2><div class="bar"><button type="button" id="cp">Copy</button>${navigator.share ? '<button type="button" id="sh">Share</button>' : ''}<button type="button" id="pr">Print</button></div><details class="tbl"><summary>Read the text</summary><pre id="bt">Preparing…</pre></details></section>`;
  // The whole sailing day, or the window if it runs outside that.
  const h0 = +hm(s.start).slice(0, 2) * 3600 + +hm(s.start).slice(3) * 60, mid0 = s.start - h0;
  const x0 = Math.min(s.start - 3600, mid0 + 6 * 3600), x1 = Math.max(s.end + 3600, mid0 + 21 * 3600), col = k => own.map(r => [r.t, r[k] == null ? null : conv(r[k])]);
  const refs = [['max_wind', 'my mean limit'], ['max_gust', 'my gust limit']].filter(([k]) => s.limits[k]).map(([k, l]) => ({v: conv(s.limits[k]), name: `${l} ${spd(s.limits[k])}`}));
  const panels = [{title: `Wind, ${unit()}`, h: 150, floor: conv(12), refs, fmt: v => Math.round(v), unit: unit(), series: [{name: 'Models', color: 'var(--range)', pts: spreadPts(f.models, x0, x1), kind: 'range', gap: 3700, quiet: true}, {name: 'Gust', color: 'var(--gust)', pts: col('gust'), dash: '5 4', w: 1.75, gap: 3700}, {name: 'Mean', color: 'var(--ink)', pts: col('wind'), gap: 3700}, {name: `${st.short} measured`, color: color(st.id), pts: s.observed.map(o => [o.t, conv(o.wind)])}]},
    {title: 'Direction, from', h: 90, dir: true, fmt: v => `${point(v)} ${deg(v)}`, series: [{name: 'Forecast from', color: 'var(--ink)', pts: own.map(r => [r.t, r.dir]), kind: 'dots', gap: 3700}, {name: 'Measured from', color: color(st.id), pts: s.observed.map(o => [o.t, o.dir]), kind: 'dots'}]},
    {title: 'Rain chance, %', h: 34, min: 0, max: 100, step: 50, fmt: v => Math.round(v), unit: '%', series: [{name: 'Rain', color: 'var(--rain)', pts: own.map(r => [r.t, r.pop]), kind: 'bar', gap: 3700}]}];
  if (s.tide.status === 'ok') panels.push(tidePanel(s.tide, 70));
  chart($('#pc'), {x0, x1, band: [s.start, s.end], label: 'Forecast for the day, with your window shaded', panels});
  $$('[data-s]', box).forEach(b => b.onclick = () => { save({plan: {...S.plan, start: b.dataset.s}}); $('[name=start]').value = b.dataset.s; load(); });
  api('briefing', params()).then(b => {
    const t = $('#bt'); if (!t || s !== last) return; t.textContent = b.text;
    $('#cp').onclick = async e => { try { await navigator.clipboard.writeText(b.text); e.target.textContent = 'Copied'; say('Briefing copied'); } catch { t.closest('details').open = true; getSelection().selectAllChildren(t); e.target.textContent = 'Selected, press copy'; } };
    if ($('#sh')) $('#sh').onclick = () => navigator.share({title: 'Race weather briefing', text: b.text}).catch(() => {});
    $('#pr').onclick = () => { t.closest('details').open = true; print(); };
  }).catch(() => { if ($('#bt')) $('#bt').textContent = 'Briefing unavailable'; });
}
