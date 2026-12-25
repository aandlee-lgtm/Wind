import {S, D, save, api, $, $$, esc, hm, dayName, dow, when, now, unit, conv, spd, point, deg, arrow, vmean, station, areaName} from './core.js';
import {chart} from './charts.js';

const BINS = [5, 10, 15, 20, 25], bin = w => BINS.filter(b => w >= b).length, TINT = i => `var(--q${i})`;
const binNames = () => ['0', ...BINS].map((b, i) => i < 5 ? `${spd(+b)}–${spd(BINS[i])}` : `${spd(25)}+`);
let seq = 0;

export function render(v) {
  const h = S.hist, num = (k, l, a, b) => `<label>${l}<input type="number" name="${k}" min="${a}" max="${b}" value="${h[k] ?? ''}" ${k === 'lo' || k === 'hi' ? '' : 'required'}></label>`;
  v.className = 'hist';
  v.innerHTML = `<form class="controls" id="hf"><label>Station<select name="station">${D.state.stations.map(s => `<option value="${s.id}" ${s.id === h.station ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
    <label>Days<select name="days">${[3, 5, 7, 14, 30].map(d => `<option ${d === h.days ? 'selected' : ''}>${d}</option>`).join('')}</select></label>
    <details><summary>Sea-breeze definition</summary><div class="lims">${num('lo', 'Sector from, °', 0, 360)}${num('hi', 'Sector to, °', 0, 360)}${num('min_kt', 'Mean at least, kt', 1, 40)}${num('persist', 'Held for, min', 30, 240)}</div></details></form><div id="ho"><p class="empty">Loading history…</p></div>`;
  $('#hf').onsubmit = e => e.preventDefault();
  $('#hf').onchange = () => { if (!$('#hf').checkValidity()) return; const f = Object.fromEntries(new FormData($('#hf'))); save({hist: {station: f.station, days: +f.days, lo: f.lo === '' ? null : +f.lo, hi: f.hi === '' ? null : +f.hi, min_kt: +f.min_kt, persist: +f.persist}}); load(); };
  load();
}

async function load() {
  const me = ++seq;
  const [h, s, f] = await Promise.allSettled([api('history', S.hist), api('similar', {station: S.hist.station}), api('verification')]);
  if (me !== seq || !$('#ho')) return;
  if (!h.value) { $('#ho').innerHTML = '<p class="empty">History could not be loaded</p>'; return; }
  paint($('#ho'), h.value, s.value, f.value);
}

const hours = d => [...Array(Math.round((d.end - d.day) / 3600))].map((_, i) => {
  const t = d.day + i * 3600, r = d.rows.filter(x => x.t >= t && x.t < t + 3600);
  return {t, n: r.length, wind: r.length ? r.reduce((a, x) => a + x.wind, 0) / r.length : null, dir: vmean(r.map(x => x.dir)), gust: Math.max(...r.map(x => x.gust ?? -1))};
});
function heat(days) {
  return `<div class="heat" role="table" aria-label="Hourly mean wind by day"><div class="hr" role="row"><span role="columnheader"></span>${[...Array(24)].map((_, i) => `<span role="columnheader">${i % 3 ? '' : i}</span>`).join('')}</div>${days.map(d => `<div class="hr" role="row"><span role="rowheader">${dow(d.day)}</span>${hours(d).slice(0, 24).map(c => {
    const l = c.n ? `${hm(c.t)}: ${spd(c.wind)} ${unit()} from ${point(c.dir)}, ${c.n} samples` : `${hm(c.t)}: no data`;
    return `<span role="cell" tabindex="-1" class="c ${c.n ? '' : 'gap'} ${bin(c.wind || 0) > 2 ? 'dk' : ''}" ${c.n ? `style="background:${TINT(bin(c.wind))}"` : ''} title="${l}" aria-label="${l}">${c.n ? arrow(c.dir, 12) : ''}</span>`; }).join('')}</div>`).join('')}</div>
    <div class="legend">${binNames().map((n, i) => `<span><i class="box" style="--c:${TINT(i)}"></i>${n}</span>`).join('')}<span>${unit()}</span><span><i class="gapk"></i>no data</span></div>`;
}
function rose(rows) {
  const r = rows.filter(x => x.dir != null && x.wind > 0), N = 16, c = [...Array(N)].map(() => [0, 0, 0, 0, 0, 0]);
  if (r.length < 24) return '<p class="empty">Needs at least 24 readings</p>';
  r.forEach(x => c[Math.round(x.dir / 22.5) % N][bin(x.wind)]++);
  const max = Math.max(...c.map(a => a.reduce((p, q) => p + q))), P = (a, q) => `${(Math.sin(a) * q).toFixed(1)} ${(-Math.cos(a) * q).toFixed(1)}`;
  let s = [1, .5].map(k => `<circle r="${80 * k}" class="ring"/><text class="tick" x="${80 * k * 0.71 + 3}" y="${-80 * k * 0.71 - 3}">${Math.round(100 * max * k / r.length)}%</text>`).join('');
  c.forEach((a, i) => { let q = 0; const m = i * Math.PI / 8, w = Math.PI / 20; a.forEach((n, b) => { if (!n) return; const e = q + 80 * n / max; s += `<path d="M${P(m - w, q)}L${P(m - w, e)}A${e} ${e} 0 0 1 ${P(m + w, e)}L${P(m + w, q)}Z" class="petal" style="fill:${TINT(b)}"><title>${point(i * 22.5)} ${binNames()[b]} ${unit()}: ${Math.round(100 * n / r.length)}%</title></path>`; q = e; }); });
  s += ['N', 'E', 'S', 'W'].map((l, i) => `<text class="tick strong" text-anchor="middle" x="${[0, 95, 0, -95][i]}" y="${[-91, 4, 98, 4][i]}">${l}</text>`).join('');
  return `<svg class="rose" viewBox="-104 -104 208 208" role="img" aria-label="Share of readings by direction the wind came from">${s}</svg><p class="dim">${r.length} readings, direction wind came from</p>`;
}
const mins = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(Math.round(m % 60)).padStart(2, '0')}`;

function paint(box, h, sim, ver) {
  const st = station(h.station), q = h.summary, sec = h.sector;
  box.innerHTML = `<section class="wide"><h2>${esc(st.name)}, hour by hour <small>measured, archive from ${h.archive_from ? dayName(h.archive_from) : '–'}</small></h2>${heat(h.days)}</section>
    <section class="wide"><h2>Same time of day <small>mean, ${unit()}</small></h2><div id="tod"></div><div class="legend"><span><i style="--c:var(--accent)"></i>Today</span><span><i style="--c:var(--past)"></i>Earlier days</span></div></section>
    <section><h2>Wind rose <small>${h.days.length} days</small></h2>${rose(h.days.flatMap(d => d.rows))}</section>
    <section><h2>Sea-breeze arrival</h2><p>${sec.lo == null || sec.hi == null ? 'Open <b>Sea-breeze definition</b> above and enter the sector the breeze comes from on this coast.' : q.median == null ? `<b>${q.onsets}</b> arrivals on <b>${q.adequate}</b> of ${q.total} well-sampled days. A typical time needs five arrivals.` : `Median <b>${mins(q.median)}</b>, range ${mins(q.range[0])}–${mins(q.range[1])}, from ${q.onsets} arrivals on ${q.adequate} of ${q.total} well-sampled days.`}</p>
      <table class="num"><thead><tr><th>Day</th><th>Arrival</th><th>Coverage</th></tr></thead><tbody>${h.days.map(d => `<tr><th>${dayName(d.day)}</th><td>${d.onset ? `<b>${hm(d.onset)}</b>` : esc(d.status)}</td><td>${Math.round(d.coverage * 100)}%</td></tr>`).join('')}</tbody></table>
      <p class="dim" ${sec.lo == null || sec.hi == null ? 'hidden' : ''}>First shift into ${deg(sec.lo)}–${deg(sec.hi)} between 08:00 and 20:00 at ${sec.min_kt} kt or more, held ${sec.persist_min} min. A chosen sector: gradient winds from there count too, and sea breezes from elsewhere do not.</p></section>
    <section><h2>Days like this morning</h2>${!sim ? '<p class="empty">Unavailable</p>' : sim.matches.length ? `<table class="num"><thead><tr><th>Day</th><th>7–10 am</th><th>Afternoon</th><th>Peak gust</th></tr></thead><tbody>${sim.matches.map(m => `<tr><th>${dayName(m.day)}</th><td>${spd(m.wind)} ${point(m.dir)}</td><td>${spd(m.pm_wind)} ${point(m.pm_dir)}</td><td>${spd(m.pm_gust)}</td></tr>`).join('')}</tbody></table><p class="dim">What followed on similar mornings. Not a forecast.</p>` : sim.available < sim.needed ? `<p>Needs ${sim.needed} sampled mornings. The archive holds <b>${sim.available}</b> so far.</p>` : '<p>This morning is not yet sampled well enough to compare.</p>'}</section>
    <section class="wide"><h2>Model error against stations <small>forecasts held ${ver?.lead_hours ?? 6} h or more ahead, last 30 days</small></h2>${ver?.rows.some(r => r.wind.n) ? `<div class="scroll"><table class="num"><thead><tr><th>Model</th><th>Station</th><th>Mean, kt</th><th>Gust, kt</th><th>Direction</th><th>Hours</th></tr></thead><tbody>${ver.rows.filter(r => r.wind.n).map(r => `<tr><th>${esc(r.model)}</th><td>${esc(r.station)}</td><td>${r.wind.mae}</td><td>${r.gust.mae ?? '–'}</td><td>${r.dir.mae == null ? '–' : r.dir.mae + '°'}</td><td>${r.wind.n}${r.wind.n < 48 ? ' <small>too few to rank</small>' : ''}</td></tr>`).join('')}</tbody></table></div><p class="dim">Mean absolute error. Only forecasts stored before the hour they describe are scored.</p>` : '<p>No scores yet. The first appear about six hours after collection starts.</p>'}</section>`;
  const t0 = h.days.at(-1).day, series = h.days.map((d, i) => ({name: dayName(d.day), color: i === h.days.length - 1 ? 'var(--accent)' : 'var(--past)', w: i === h.days.length - 1 ? 2.5 : 1.25, pts: d.rows.map(r => [r.t - d.day + t0, conv(r.wind)])}));
  chart($('#tod'), {x0: t0, x1: h.days.at(-1).end, label: 'Mean wind by time of day', panels: [{title: '', h: 150, floor: conv(15), series, fmt: v => S.unit === 'ms' ? v.toFixed(1) : Math.round(v), unit: unit()}]});
}
