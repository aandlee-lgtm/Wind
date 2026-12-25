import {S, D, save, api, $, $$, esc, hm, when, dayName, isoDay, unit, conv, spd, signed, point, deg, COLOR, station, areaName, where, now, say} from './core.js';
import {chart, legend} from './charts.js';
import {spreadPts, tidePanel} from './now.js';

let seq = 0, last = null;
const params = () => ({...where(), date: S.plan.date, start: S.plan.start, minutes: S.plan.minutes, model: S.model, ...S.limits});
const LIM = [['max_wind', 'Mean above, kt'], ['max_gust', 'Gust above, kt'], ['min_wind', 'Mean below, kt'], ['max_shift', 'Hourly shift above, °']];

export function render(v) {
  const n = now(), days = [...Array(7)].map((_, i) => n + i * 86400);
  if (!S.plan.date || S.plan.date < isoDay(n)) save({plan: {...S.plan, date: isoDay(n)}});
  v.className = 'plan';
  v.innerHTML = `<form class="controls" id="pf"><label>Date<select name="date">${days.map(t => `<option value="${isoDay(t)}" ${isoDay(t) === S.plan.date ? 'selected' : ''}>${dayName(t)}</option>`).join('')}</select></label>
    <label>On water<input type="time" name="start" step="900" required value="${esc(S.plan.start)}"></label>
    <label>Duration<select name="minutes">${[60, 90, 120, 180, 240, 300, 360, 480].map(m => `<option value="${m}" ${m === S.plan.minutes ? 'selected' : ''}>${m / 60} h</option>`).join('')}</select></label>
    <label>Main model<select name="model">${Object.entries(D.state.models).map(([k, l]) => `<option value="${k}" ${k === S.model ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
    <details ${Object.values(S.limits).some(Boolean) ? 'open' : ''}><summary>My review limits</summary><div class="lims">${LIM.map(([k, l]) => `<label>${l}<input type="number" inputmode="numeric" min="0" max="180" name="${k}" value="${esc(S.limits[k] ?? '')}"></label>`).join('')}</div><p class="dim">Your own planning flags, not official limits.</p></details></form><div id="po"></div>`;
  $('#pf').onsubmit = e => e.preventDefault();
  $('#pf').onchange = e => {
    const f = new FormData($('#pf'));
    if (!f.get('start')) return;
    save({plan: {date: f.get('date'), start: f.get('start'), minutes: +f.get('minutes')}, model: f.get('model'), limits: Object.fromEntries(LIM.map(([k]) => [k, f.get(k) || null]))});
    load();
  };
  load();
}

async function load() {
  const me = ++seq, box = $('#po');
  try {
    const [s, f] = await Promise.all([api('session', params()), api('forecast', where())]);
    if (me !== seq || !$('#po')) return;
    last = s; D.forecast = f; paint(box, s, f);
  } catch (e) { if (me === seq && box) box.innerHTML = `<p class="empty">${e.status === 400 ? esc(e.message) : 'Plan could not be loaded. Check the connection and try Refresh.'}</p>`; }
}
const arc = s => s.dir_from == null ? '–' : s.dir_width < 1 ? deg(s.dir_from) : `${deg(s.dir_from)} to ${deg(s.dir_to)}`;

function paint(box, s, f) {
  const ms = Object.entries(s.summaries), nm = k => D.state.models[k], w = s.warnings, st = station(s.station), row = (n, g) => `<tr><th>${n}</th>${ms.map(([k, x]) => `<td class="${k === s.primary ? 'on' : ''}">${g(x)}</td>`).join('')}</tr>`;
  const key = s.area === 'heads' && !s.custom ? 'coastal' : 'enclosed', op = s.official?.[key]?.periods.filter(p => p.start < s.end && p.end > s.start) || [];
  box.innerHTML = `<section class="wide"><h2>${areaName()}, ${when(s.start)} to ${hm(s.end)}</h2>
    ${w.status !== 'ok' ? '<p class="flag grey">Warning feed unavailable. Check BOM before launching.</p>' : w.items.map(x => `<p class="flag red">Warning: ${esc(x.title)}, ${esc(x.areas.join(', ') || 'see official text')}</p>`).join('')}
    ${s.flags.map(x => `<p class="flag amber">Review: ${esc(x)}</p>`).join('')}
    ${op.map(p => `<div class="bom"><b>BOM, ${esc(s.official[key].area)}</b> <small>issued ${when(s.official[key].issued)}</small><p>${esc(p.winds)}</p><p>${esc(p.weather)}</p></div>`).join('')}<div id="pc"></div>
    ${legend([[`${nm(s.primary)} mean`, 'var(--ink)'], ['Gust', 'var(--gust)', 'dash'], ['Range of models', 'var(--range)', 'box'], ...(s.observed.length ? [[`${st.short} measured`, COLOR[st.id]]] : [])])}</section>
    <section><h2>In your window <small>${ms.length} models</small></h2>${ms.length ? `<div class="scroll"><table class="num"><thead><tr><th></th>${ms.map(([k]) => `<th>${esc(nm(k))}</th>`).join('')}</tr></thead><tbody>
      ${row(`Mean, ${unit()}`, x => `<b>${spd(x.wind_min)}–${spd(x.wind_max)}</b>`)}${row(`Peak gust, ${unit()}`, x => spd(x.gust_max))}${row('Direction', x => `${point(x.dir_mean)} <small>${arc(x)}</small>`)}${row('Net shift', x => x.net_shift == null ? '–' : signed(x.net_shift) + '°')}
      ${row('Biggest hourly shift', x => x.max_step == null ? '–' : `${signed(x.max_step)}° <small>by ${hm(x.max_step_t)}</small>`)}${row('Rain chance', x => x.pop_max == null ? '–' : x.pop_max + '%')}${row('Pressure', x => x.pres_change == null ? '–' : `${signed(x.pres_change, y => y.toFixed(1))} hPa`)}</tbody></table></div>
      ${s.agreement ? `<p>Models differ by up to <b>${spd(s.agreement.speed_spread)} ${unit()}</b> (at ${hm(s.agreement.speed_t)}) and <b>${Math.round(s.agreement.dir_spread)}°</b>.</p>` : ''}<p class="dim">Model wind is hourly; gust is the peak of the hour before. Grid cells are 9–25 km wide.</p>` : '<p class="empty">No model covers this window</p>'}
      ${s.sun ? `<p>Sunrise ${hm(s.sun.rise)}, sunset ${hm(s.sun.set)}${s.end > s.sun.set ? '. <b>Finishes after sunset.</b>' : ''}</p>` : ''}</section>
    <section><h2>Other start times <small>${esc(nm(s.primary))}, ${(s.end - s.start) / 3600} h</small></h2>${s.windows.length ? `<table class="num pick"><thead><tr><th>Start</th><th>Mean</th><th>Gust</th><th>From</th><th>Shift</th><th>Rain</th></tr></thead><tbody>${s.windows.map(x => `<tr class="${x.start === s.start ? 'on' : ''}"><th><button type="button" data-s="${hm(x.start)}">${hm(x.start)}</button></th><td>${spd(x.wind_min)}–${spd(x.wind_max)}</td><td>${spd(x.gust_max)}</td><td>${point(x.dir_mean)}</td><td>${x.net_shift == null ? '–' : signed(x.net_shift) + '°'}</td><td>${x.pop_max ?? '–'}%</td></tr>`).join('')}</tbody></table><p class="dim">Figures only. No window is rated safe.</p>` : '<p class="empty">No start times left this day</p>'}</section>
    ${s.waves ? `<section><h2>Offshore sea <small>model point ${s.waves.grid.lat.toFixed(2)}, ${s.waves.grid.lon.toFixed(2)}</small></h2><table class="num"><thead><tr><th></th><th>Total</th><th>Swell</th><th>Period</th><th>From</th></tr></thead><tbody>${s.waves.rows.map(r => `<tr><th>${hm(r.t)}</th><td>${r.hs.toFixed(1)} m</td><td>${r.swell?.toFixed(1) ?? '–'} m</td><td>${r.swell_tp?.toFixed(0) ?? '–'} s</td><td>${point(r.swell_dir)}</td></tr>`).join('')}</tbody></table><p class="dim">East of the Heads. Not harbour chop.</p></section>` : ''}
    <section><h2>Briefing</h2><div class="bar"><button type="button" id="cp">Copy</button>${navigator.share ? '<button type="button" id="sh">Share</button>' : ''}<button type="button" id="pr">Print</button></div><pre id="bt">Preparing…</pre></section>`;
  const x0 = s.start - 3600, x1 = s.end + 3600, m = f.models[s.primary] || Object.values(f.models)[0], n = now(), col = k => (m?.rows || []).map(r => [r.t, r[k] == null ? null : conv(r[k])]);
  const refs = [['max_wind', 'my mean limit'], ['max_gust', 'my gust limit']].filter(([k]) => s.limits[k]).map(([k, l]) => ({v: conv(s.limits[k]), name: `${l} ${spd(s.limits[k])}`}));
  const panels = [{title: `Wind, ${unit()}`, h: 150, floor: conv(12), refs, fmt: v => Math.round(v), unit: unit(), series: [{name: 'Models', color: 'var(--range)', pts: spreadPts(f.models, x0, x1), kind: 'range', gap: 3700, quiet: true}, {name: 'Model gust', color: 'var(--gust)', pts: col('gust'), dash: '5 4', w: 1.75, gap: 3700}, {name: 'Model mean', color: 'var(--ink)', pts: col('wind'), gap: 3700}, {name: `${st.short} measured`, color: COLOR[st.id], pts: s.observed.map(o => [o.t, conv(o.wind)])}]},
    {title: 'Direction, from', h: 90, dir: true, fmt: v => `${point(v)} ${deg(v)}`, series: [{name: 'Model from', color: 'var(--ink)', pts: (m?.rows || []).map(r => [r.t, r.dir]), kind: 'dots', gap: 3700}, {name: 'Measured from', color: COLOR[st.id], pts: s.observed.map(o => [o.t, o.dir]), kind: 'dots'}]},
    {title: 'Rain chance, %', h: 40, min: 0, max: 100, step: 50, unit: '%', series: [{name: 'Rain', color: 'var(--rain)', pts: (m?.rows || []).map(r => [r.t, r.pop]), kind: 'bar', gap: 3700}]}];
  if (s.tide.status === 'ok') panels.push(tidePanel(s.tide.events, 80));
  chart($('#pc'), {x0, x1, band: [s.start, s.end], label: 'Planned window with an hour either side', panels});
  $$('[data-s]', box).forEach(b => b.onclick = () => { save({plan: {...S.plan, start: b.dataset.s}}); $('[name=start]').value = b.dataset.s; load(); });
  api('briefing', params()).then(b => {
    const t = $('#bt'); if (!t || s !== last) return; t.textContent = b.text;
    $('#cp').onclick = async e => { try { await navigator.clipboard.writeText(b.text); e.target.textContent = 'Copied'; say('Briefing copied'); } catch { getSelection().selectAllChildren(t); e.target.textContent = 'Selected, press copy'; } };
    if ($('#sh')) $('#sh').onclick = () => navigator.share({title: 'Harbour briefing', text: b.text}).catch(() => {});
    $('#pr').onclick = () => print();
  }).catch(() => { if ($('#bt')) $('#bt').textContent = 'Briefing unavailable'; });
}
