// Every value from every model, every half-hour on one shared clock.
import {S, D, save, api, $, $$, esc, hm, when, dayName, isoDay, unit, conv, spd, signed, point, deg, arrow, station, where, now, nearestArea, strength} from './core.js';
import {chart, legend} from './charts.js';
import {dayStrip, bindDays, checkDay} from './forecast.js';
import {press, sheet, hourPage, modelPage} from './look.js';
import {from, band, strengthKey} from './ui.js';

let seq = 0;
const one = v => v.toFixed(1), whole = v => String(Math.round(v)), sp = v => S.unit === 'ms' ? v.toFixed(1) : whole(v);
const id = v => v;
const VALUES = () => ({
  wind: {name: 'Wind', unit: unit(), conv, fmt: sp, floor: conv(12)},
  gust: {name: 'Gust', unit: unit(), conv, fmt: sp, floor: conv(12)},
  dir: {name: 'Direction', unit: '° true, from', conv: id, fmt: v => `${point(v)} ${deg(v)}`, dir: true},
  pop: {name: 'Rain chance', unit: '%', conv: id, fmt: whole, min: 0, max: 100, step: 50},
  rain: {name: 'Rain', unit: 'mm in the hour', conv: id, fmt: one, floor: 1},
  temp: {name: 'Air temperature', unit: '°C', conv: id, fmt: one, tight: 5},
  pres: {name: 'Pressure', unit: 'hPa', conv: id, fmt: one, tight: 5},
  uv: {name: 'UV index', unit: '', conv: id, fmt: one, floor: 3},
  vis: {name: 'Visibility', unit: 'km', conv: v => v / 1000, fmt: whole, floor: 10},
});

export function render(v) {
  checkDay();
  v.className = 'plan';
  const V = VALUES();
  v.innerHTML = `<div class="top">${dayStrip()}<div class="bar vals" role="group" aria-label="Value">${[...Object.entries(V).map(([k, x]) => [k, x.name]), ['all', 'Everything']].map(([k, n]) => `<button type="button" class="chip" data-v="${k}" aria-pressed="${k === S.value}">${n}</button>`).join('')}</div></div><div id="po"></div>`;
  bindDays(v, load);
  $$('[data-v]', v).forEach(b => b.onclick = () => { save({value: b.dataset.v}); $$('[data-v]', v).forEach(x => x.setAttribute('aria-pressed', x === b)); paint(); });
  load();
}

// The working behind the shares: every model at every station scored.
function stationScores(sk, models) {
  if (!sk?.ready) return '<section class="wide"><h2>Accuracy, station by station</h2><p>No scores yet. They need 24 hours of readings.</p></section>';
  return `<section class="wide"><details class="fold"><summary><h2>Accuracy at each station <small>average error in ${unit()}, with direction below</small></h2></summary><div class="scroll"><table class="num rec"><thead><tr><th>Model</th>${sk.stations.map(x => `<th>${esc(station(x.id).short)}<br>${x.km < 1 ? 'here' : Math.round(x.km) + ' km'}, ${x.hours} h</th>`).join('')}</tr></thead><tbody>${models.map(([m, x]) => `<tr><th>${esc(x.name)}</th>${sk.stations.map(s => { const g = sk.models[m]?.stations.find(y => y.station === s.id), low = Math.min(...Object.values(sk.models).map(y => y.stations.find(z => z.station === s.id)?.wind ?? Infinity)); return g ? `<td class="${g.wind === low ? 'on' : ''}"><b>${conv(g.wind).toFixed(1)}</b><small>${g.dir == null ? '–' : Math.round(g.dir) + '°'}</small></td>` : '<td>–</td>'; }).join('')}</tr>`).join('')}</tbody></table></div><p class="dim">Shaded: lowest wind error at that station. These are forecasts made a day ahead, scored on hourly BOM readings from the last ${sk.days} days. The app's test on 90 stations: these scores cut the blend's error by about 13% beside a station and by 1% within 12 km.</p></details></section>`;
}

// Models step on whole UTC hours, which are half past on Adelaide and Darwin clocks.
const hourly = () => `The models step hourly, at ${hm(Math.floor(now() / 3600) * 3600).slice(2)} here. The times between are Open-Meteo's estimates, except rain amount and UV, which show the next hour's figure.`;

let session = null;
const open = new Set();  // folds stay as you left them
async function load() {
  const me = ++seq;
  session = null; paint();
  try {
    const s = await api('session', {...where(), date: S.plan.date, start: S.plan.start, minutes: S.plan.minutes, model: S.model});
    if (me === seq && $('#po')) { session = s; paint(); }
  } catch { /* the tables stand without the race window */ }
}

function paint() {
  const box = $('#po'), f = D.forecast, V = VALUES();
  if (!box) return;
  const sk = f?.skill, share = m => sk?.models[m]?.weight ?? 0, models = Object.entries(f?.models || {}).sort((a, b) => share(b[0]) - share(a[0])), clock = models.map(([, m]) => m.rows).sort((a, b) => b.length - a.length)[0] || [];
  const ts = clock.map(r => r.t).filter(t => isoDay(t) === S.plan.date);
  if (!ts.length) { box.innerHTML = '<section class="wide"><p class="empty">No model values held for this day.</p></section>'; return; }
  const k0 = V[S.value] ? S.value : S.value === 'all' ? 'all' : 'wind', keys = k0 === 'all' ? Object.keys(V) : [k0], s = session;
  const on = t => s && t >= s.start && t <= s.end ? 'on' : '', cellv = (k, r) => r?.[k] == null ? '–' : k === 'dir' ? `${from(r.dir)}<small>${deg(r.dir)}</small>` : k === 'wind' ? `${arrow(r.dir)} <b>${V.wind.fmt(conv(r.wind))}</b>` : V[k].fmt(V[k].conv(r[k]));
  const focus = f.models[S.focus] ? S.focus : sk?.best && f.models[sk.best] ? sk.best : models[0][0];
  const by = Object.fromEntries([['blend', f.blend], ...models.map(([k, m]) => [k, m.rows])].map(([k, rows]) => [k, Object.fromEntries(rows.map(r => [r.t, r]))]));
  const heat = (k, r) => (k === 'wind' || k === 'gust') && r?.[k] != null ? `style="${band(strength(r[k]))}"` : '';
  const line = (label, note, k, src, cls = '') => {
    if (!ts.some(t => src[t]?.[k] != null)) return `<tr><th>${label}<small>${note}</small></th><td class="none" colspan="${ts.length}">${cls === 'mid' ? 'Needs three models that supply it' : 'Not supplied by this model'}</td></tr>`;
    return `<tr class="${cls}"><th>${label}<small>${note}</small></th>${ts.map(t => `<td data-t="${t}" ${heat(k, src[t]) || `class="${on(t)}"`}>${cellv(k, src[t])}</td>`).join('')}</tr>`;
  };
  const range = k => { const g = t => { const vs = models.map(([m]) => by[m][t]?.[k]).filter(x => x != null).map(V[k].conv); return vs.length < 2 ? '–' : `${V[k].fmt(Math.min(...vs))}–<wbr>${V[k].fmt(Math.max(...vs))}`; }; return `<tr><th>Range<small>lowest to highest</small></th>${ts.map(t => `<td class="rg ${on(t)}">${g(t)}</td>`).join('')}</tr>`; };
  const group = k => `${keys.length > 1 ? `<tr class="grp"><th>${V[k].name}${V[k].unit ? `, ${V[k].unit}` : ''}</th><td colspan="${ts.length}"></td></tr>` : ''}${line('Forecast', 'weighted blend', k, by.blend, 'mid')}${k === 'dir' ? '' : range(k)}${models.map(([m, x]) => line(`<button type="button" data-m="${m}" aria-pressed="${m === focus}">${esc(x.name)}</button>`, `${m === sk?.best ? '<b>closest near here</b>, ' : ''}${Math.round(share(m) * 100)}% of blend`, k, by[m], m === focus ? 'foc' : '')).join('')}`;
  const c = D.state.areas[nearestArea()], sums = s ? Object.entries(s.summaries) : [], arc = x => x.dir_from == null ? '–' : x.dir_width < 1 ? deg(x.dir_from) : `${deg(x.dir_from)} to ${deg(x.dir_to)}`;
  const row = (n, g) => `<tr><th>${n}</th>${s.blend ? `<td class="on">${g(s.blend)}</td>` : ''}${sums.map(([, x]) => `<td>${g(x)}</td>`).join('')}</tr>`;
  box.innerHTML = `<section class="wide"><h2>${k0 === 'all' ? 'Every value' : V[k0].name} <small>${dayName(ts[0])}${k0 !== 'all' && V[k0].unit ? `, ${V[k0].unit}` : ''}</small></h2>
    ${k0 === 'all' ? '' : `<div id="mc"></div>${legend([['Forecast (blend)', 'var(--ink)'], [`${f.models[focus].name}${focus === sk?.best ? ', closest near here' : ''}`, 'var(--pick)'], ['Other models', 'var(--past)']])}`}
    <div class="scroll sbs" tabindex="0" role="region" aria-label="Values from each model, scrolls sideways"><table class="num"><thead><tr><th></th>${ts.map(t => `<th data-t="${t}" class="${on(t)}">${hm(t)}</th>`).join('')}</tr></thead><tbody>${keys.map(group).join('')}</tbody></table></div>${['wind', 'gust', 'all'].includes(k0) ? strengthKey() : ''}
    <p class="dim">${s ? `Underlined times are your window, ${hm(s.start)} to ${hm(s.end)}. ` : ''}<b>Tap a model</b> to pick it out on the chart. <b>Hold a model</b> for its record, or <b>hold a time</b> to compare them all. The blend is this app's own weighted average, not a weather service's forecast. A dash means the model gave no usable value for that time. ${hourly()} BOM's finer local model is not available to this app: <a href="https://www.windy.com/multimodel/${c.lat.toFixed(3)}/${c.lon.toFixed(3)}" target="_blank" rel="noopener noreferrer">compare it on Windy</a>.</p></section>
    ${sums.length ? `<section class="wide"><details class="fold"><summary><h2>Totals for your window <small>${hm(s.start)} to ${hm(s.end)}</small></h2></summary><div class="scroll"><table class="num"><thead><tr><th></th>${s.blend ? '<th>Forecast</th>' : ''}${sums.map(([k]) => `<th>${esc(D.state.models[k])}</th>`).join('')}</tr></thead><tbody>
      ${row(`Wind, ${unit()}`, x => `<b>${spd(x.wind_min)}–${spd(x.wind_max)}</b>`)}${row(`Peak gust, ${unit()}`, x => spd(x.gust_max))}${row('Direction', x => `${from(x.dir_mean)} <small>${arc(x)}</small>`)}${row('Net shift', x => x.net_shift == null ? '–' : signed(x.net_shift) + '°')}
      ${row('Biggest hourly shift', x => x.max_step == null ? '–' : `${signed(x.max_step)}° <small>by ${hm(x.max_step_t)}</small>`)}${row('Rain chance', x => x.pop_max == null ? '–' : Math.round(x.pop_max) + '%')}${row('Pressure change', x => x.pres_change == null ? '–' : `${signed(x.pres_change, one)} hPa`)}</tbody></table></div>
      ${s.agreement ? `<p>Models differ by up to <b>${spd(s.agreement.speed_spread)} ${unit()}</b> (at ${hm(s.agreement.speed_t)}) and <b>${Math.round(s.agreement.dir_spread)}°</b>.</p>` : ''}</details></section>` : ''}
    ${stationScores(sk, models)}<section class="wide"><details class="fold"><summary><h2>Grid, run times and coverage</h2></summary><div class="scroll"><table class="num"><thead><tr><th>Model</th><th>Grid</th><th>Run started</th><th>Fetched</th><th>Covers until</th></tr></thead><tbody>${models.map(([k, m]) => `<tr><th>${esc(m.name)}</th><td>${D.state.model_km?.[k] ?? '–'} km</td><td>${m.run ? when(m.run) : '–'}</td><td>${when(m.fetched)}</td><td>${when(m.rows.at(-1).t)}</td></tr>`).join('')}</tbody></table></div><p class="dim">Wind is an hourly mean; gust is the peak of the hour before. A 9–28 km grid cannot show local funnelling or shelter. ${f.status === 'stale' ? '<b class="badge show">Stale</b>' : ''}</p></details></section>`;
  $$('.fold', box).forEach((d, i) => { d.open = open.has(i); d.ontoggle = () => open[d.open ? 'add' : 'delete'](i); });
  const first = $('.sbs th.on', box) || $$('.sbs tr.mid td', box)[12];
  if (first) $('.sbs', box).scrollLeft = Math.max(0, first.offsetLeft - $('.sbs tbody th', box).offsetWidth - 40);
  press($('.sbs', box), '[data-m],[data-t]', b => sheet(b.dataset.m ? modelPage(b.dataset.m) : hourPage(+b.dataset.t)));
  $$('.sbs [data-m]', box).forEach(b => b.onclick = () => { save({focus: b.dataset.m}); const at = $('.sbs', box).scrollLeft; paint(); $('.sbs').scrollLeft = at; $(`.sbs [data-m="${b.dataset.m}"]`).focus({preventScroll: true}); });
  if (k0 === 'all') return;
  const x = V[k0], x0 = ts[0], x1 = ts.at(-1), pts = rows => rows.filter(r => r.t >= x0 && r.t <= x1).map(r => [r.t, r[k0] == null ? null : x.conv(r[k0])]);
  const kind = x.dir ? {kind: 'dots'} : {}, vals = models.flatMap(([, m]) => pts(m.rows)).map(p => p[1]).filter(y => y != null), lim = x.tight && vals.length ? {min: Math.floor(Math.min(...vals) / x.tight) * x.tight, max: Math.ceil((Math.max(...vals) + 0.01) / x.tight) * x.tight, step: x.tight} : x.max ? {min: x.min, max: x.max, step: x.step} : {floor: x.floor};
  chart($('#mc'), {x0, x1, band: s ? [s.start, s.end] : null, label: `${x.name} from each model`, panels: [{title: '', h: 170, dir: x.dir, fmt: x.fmt, unit: x.dir ? '' : x.unit, ...lim,
    series: [...models.filter(([m]) => m !== focus).map(([, m]) => ({name: m.name, color: 'var(--past)', pts: pts(m.rows), w: 1.25, gap: 3700, ...kind})), {name: f.models[focus].name, color: 'var(--pick)', pts: pts(f.models[focus].rows), w: 2.5, gap: 3700, ...kind}, {name: 'Forecast', color: 'var(--ink)', pts: pts(f.blend), w: 3, gap: 3700, ...kind}]}]});
}
export const refresh = v => { if (!v.contains(document.activeElement)) paint(); };
