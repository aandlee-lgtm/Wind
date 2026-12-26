// Looking closer: press and hold, and the panel that slides up with the detail.
import {S, D, save, $, $$, esc, hm, when, dayName, dow, isoDay, unit, conv, spd, point, deg, arrow, km, station, isStale, ago, now, modelName, strength, tint} from './core.js';
import {chart, legend} from './charts.js';
import {windChart, dynamics} from './now.js';
import {ribbon} from './ribbon.js';

// Tap keeps its usual meaning. Holding for half a second, a right-click or the menu key calls hold(element).
export function press(root, sel, hold) {
  let timer, x, y, held = false;
  const stop = () => { clearTimeout(timer); timer = 0; $$('.pressing', root).forEach(e => e.classList.remove('pressing')); };
  const go = el => { stop(); held = true; navigator.vibrate?.(12); hold(el); };
  root.addEventListener('pointerdown', e => {
    held = false; stop();
    const el = e.target.closest(sel);
    if (!el || e.button) return;
    x = e.clientX; y = e.clientY; el.classList.add('pressing');
    timer = setTimeout(() => go(el), 480);
  });
  root.addEventListener('pointermove', e => { if (timer && Math.hypot(e.clientX - x, e.clientY - y) > 10) stop(); });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(n => root.addEventListener(n, stop));
  root.addEventListener('contextmenu', e => { const el = e.target.closest(sel); if (!el) return; e.preventDefault(); if (held) return; const touch = !!timer; go(el); held = touch; });
  root.addEventListener('click', e => { if (held) { held = false; e.preventDefault(); e.stopPropagation(); } }, true);
}

// One panel. Each page is a function returning {title, sub, html, after}, so Back can redraw the one before.
const stack = [];
export function sheet(page) { stack.push(page); show(); }
const swap = page => { stack[stack.length - 1] = page; show(); };
export const closeSheet = () => { const d = $('#sheet'); stack.length = 0; if (d.open) d.close(); };
function show() {
  const d = $('#sheet'), p = stack.at(-1)();
  d.innerHTML = `<div class="grab"><i></i></div><div class="sh"><div><h2 tabindex="-1">${p.title}</h2>${p.sub ? `<small>${p.sub}</small>` : ''}</div>${stack.length > 1 ? '<button type="button" id="sb">Back</button>' : ''}<button type="button" id="sx">Close</button></div><div class="sc">${p.html}</div>`;
  d.style.transform = '';
  if (!d.open) d.showModal();
  $('.sc', d).scrollTop = 0; $('h2', d).focus({preventScroll: true});
  $('#sx').onclick = closeSheet;
  if ($('#sb')) $('#sb').onclick = () => { stack.pop(); show(); };
  let y0 = null, dy = 0;
  const g = $('.grab', d);
  g.onpointerdown = e => { y0 = e.clientY; dy = 0; g.setPointerCapture(e.pointerId); };
  g.onpointermove = e => { if (y0 != null) { dy = Math.max(0, e.clientY - y0); d.style.transform = `translateY(${dy}px)`; } };
  g.onpointerup = g.onpointercancel = () => { y0 = null; if (dy > 80) closeSheet(); else d.style.transform = ''; };
  $$('[data-m]', d).forEach(b => b.onclick = () => sheet(modelPage(b.dataset.m)));
  p.after?.(d);
}
{
  const d = $('#sheet');
  let down = false;  // lifting the finger that opened the panel must not close it
  d.addEventListener('pointerdown', e => { down = e.target === d; });
  d.addEventListener('click', e => { if (e.target === d && down) closeSheet(); });
  d.addEventListener('close', () => { if (!d.open) { stack.length = 0; d.innerHTML = ''; } });  // the event arrives late, perhaps after another panel has opened
  addEventListener('hashchange', closeSheet);
}

const kt = x => `${spd(x)} ${unit()}`, dec = v => `${conv(v).toFixed(1)} ${unit()}`;
export const rangeOf = x => spd(x.wind_min) === spd(x.wind_max) ? spd(x.wind_max) : `${spd(x.wind_min)}–${spd(x.wind_max)}`;
const share = m => D.forecast?.skill?.models[m]?.weight ?? 0;
export const ranked = () => Object.keys(D.forecast?.models || {}).sort((a, b) => share(b) - share(a));
const fact = (k, v, s = '') => v == null ? '' : `<div><dt>${k}</dt><dd>${v}${s ? `<small>${s}</small>` : ''}</dd></div>`;

// Models side by side on one scale. rows: [{m, lo, hi, gust, dir}], speeds in knots.
export function lanes(rows) {
  const max = Math.max(12, ...rows.map(r => Math.max(r.hi, r.gust ?? 0))) * 1.04, at = v => (v / max * 100).toFixed(1) + '%';
  return `<div class="lanes">${rows.map(r => { const own = r.m === 'blend', text = spd(r.lo) === spd(r.hi) ? spd(r.hi) : `${spd(r.lo)}–${spd(r.hi)}`, tag = own ? 'div' : 'button';
    return `<${tag} ${own ? '' : `type="button" data-m="${r.m}"`} class="lane ${own ? 'own' : ''}"><span>${esc(modelName(r.m))}<small>${own ? 'all models' : r.m === D.forecast?.skill?.best ? 'closest lately' : `${Math.round(share(r.m) * 100)}% of blend`}</small></span><span class="trk"><i style="width:${at(r.hi)};background:${tint(strength(r.hi))}"></i>${r.gust == null ? '' : `<u style="left:${at(r.gust)}"></u>`}</span><b>${text}</b><span class="dr">${arrow(r.dir, 13)} ${point(r.dir)}</span></${tag}>`; }).join('')}</div>
    <p class="dim">Bar: wind, ${unit()}. Orange tick: gust, where the model gives one. Tap a model for its record.</p>`;
}

export const hourPage = t => () => {
  const f = D.forecast, b = f.blend.find(r => r.t === t), ts = (f.blend.length ? f.blend : Object.values(f.models)[0].rows).map(r => r.t), i = ts.indexOf(t);
  const rows = ranked().map(m => [m, f.models[m].rows.find(r => r.t === t)]).filter(([, r]) => r?.wind != null);
  const lane = (m, r) => ({m, lo: r.wind, hi: r.wind, gust: r.gust, dir: r.dir});
  return {title: `${dow(t)} ${hm(t)}`, sub: b ? `${point(b.dir)} ${deg(b.dir)}, ${kt(b.wind)}${b.gust == null ? '' : `, gusts ${spd(b.gust)}`}. Models say ${spd(b.lo)} to ${spd(b.hi)}.` : '',
    html: `<div class="bar step"><button type="button" data-go="-1" ${i < 1 ? 'disabled' : ''}>Hour before</button><button type="button" data-go="1" ${i < 0 || i >= ts.length - 1 ? 'disabled' : ''}>Hour after</button></div>
      ${lanes([...(b ? [lane('blend', b)] : []), ...rows.map(([m, r]) => lane(m, r))])}
      ${b ? `<dl class="key grid">${fact('Rain chance', b.pop == null ? null : `${Math.round(b.pop)}%`, b.rain ? `${b.rain.toFixed(1)} mm` : '')}${fact('Air', b.temp == null ? null : `${b.temp.toFixed(0)}°`)}${fact('Pressure', b.pres?.toFixed(0), 'hPa')}${fact('UV', b.uv?.toFixed(0))}${fact('Visibility', b.vis == null ? null : (b.vis / 1000).toFixed(0), 'km')}</dl>` : ''}`,
    after: d => $$('[data-go]', d).forEach(x => x.onclick = () => { const n = +x.dataset.go; swap(hourPage(ts[i + n])); $(`[data-go="${n}"]:not(:disabled)`, d)?.focus(); })};
};

export const modelPage = m => () => {
  const f = D.forecast, x = f.models[m], k = f.skill, r = k?.models[m], day = S.plan.date, on = rows => rows.filter(q => isoDay(q.t) === day), rows = x ? on(x.rows) : [], blend = on(f.blend);
  const col = (rs, key) => rs.map(q => [q.t, q[key] == null ? null : conv(q[key])]);
  const lean = r?.bias == null ? null : Math.abs(r.bias) < 0.75 ? 'no lean' : `usually ${dec(Math.abs(r.bias))} too ${r.bias > 0 ? 'strong' : 'light'}`;
  return {title: esc(modelName(m)), sub: `${m === k?.best && k.ready ? 'Closest near here lately. ' : ''}${D.state.model_km?.[m] ?? '–'} km grid${x?.run ? `, run started ${when(x.run)}` : ''}${x ? `, covers until ${when(x.rows.at(-1).t)}` : ''}`,
    html: `<dl class="key grid">${fact('Share of blend', `${Math.round(share(m) * 100)}%`)}${k?.ready && r?.error != null ? fact('Off by', dec(r.error), 'on average, a day ahead') + fact('Lean', `<span class="sm">${lean}</span>`) + fact('Direction', r.dir == null ? null : `${Math.round(r.dir)}°`, 'average error') : ''}</dl>
      ${rows.length ? `<h3>${dayName(rows[0].t)}</h3><div id="mch"></div>${legend([[modelName(m), 'var(--gust)'], ['Its gusts', 'var(--gust)', 'dash'], ['Weighted blend', 'var(--ink)']])}` : '<p class="empty">This model has no values for this day.</p>'}
      ${k?.ready && r?.stations.length ? `<h3>How far off at each station</h3><table class="num"><thead><tr><th>Station</th><th>Wind</th><th>Direction</th><th>Hours</th></tr></thead><tbody>${r.stations.map(s => `<tr><th>${esc(station(s.station)?.short)}<small> ${Math.round(k.stations.find(q => q.id === s.station).km)} km</small></th><td><b>${dec(s.wind)}</b></td><td>${s.dir == null ? '–' : Math.round(s.dir) + '°'}</td><td>${s.n}</td></tr>`).join('')}</tbody></table>` : ''}
      <div class="bar"><button type="button" id="mf">Compare it in Models</button></div>`,
    after: d => {
      $('#mf').onclick = () => { save({focus: m}); closeSheet(); if (location.hash === '#models') dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = 'models'; };
      if (rows.length) chart($('#mch'), {x0: rows[0].t, x1: rows.at(-1).t, label: `${modelName(m)} against the blend`, panels: [{title: `Wind, ${unit()}`, h: 130, floor: conv(12), fmt: v => Math.round(v), unit: unit(), series: [{name: 'Its gust', color: 'var(--gust)', pts: col(rows, 'gust'), dash: '5 4', w: 1.5, gap: 3700}, {name: modelName(m), color: 'var(--gust)', pts: col(rows, 'wind'), w: 2.5, gap: 3700}, {name: 'Blend', color: 'var(--ink)', pts: col(blend, 'wind'), gap: 3700}]},
        {title: 'Direction, from', h: 80, dir: true, fmt: v => `${point(v)} ${deg(v)}`, series: [{name: 'Its direction', color: 'var(--gust)', pts: rows.map(q => [q.t, q.dir]), kind: 'dots', gap: 3700}, {name: 'Blend from', color: 'var(--ink)', pts: blend.map(q => [q.t, q.dir]), kind: 'dots', gap: 3700}]}]});
    }};
};

export const dayPage = (date, choose) => () => {
  const f = D.forecast, a = f.afternoons.find(x => x.date === date), rows = f.blend.filter(r => isoDay(r.t) === date), sail = rows.filter(r => +hm(r.t).slice(0, 2) >= 6 && +hm(r.t).slice(0, 2) <= 21);
  const top = (k, g = Math.max) => { const v = sail.map(r => r[k]).filter(x => x != null); return v.length ? g(...v) : null; }, t = top('temp'), p = top('pop');
  const gap = a ? a.spread <= 3 ? 'Models agree' : a.spread <= 6 ? 'Models differ somewhat' : 'Models disagree' : '';
  return {title: sail.length ? dayName(sail[0].t) : date, sub: a ? `Afternoon ${rangeOf(a)} ${unit()} ${point(a.dir)}. ${gap}: ${spd(a.lo)} to ${spd(a.hi)}.` : 'No afternoon figures held.',
    html: `${sail.length ? '<div id="dr"></div>' : '<p class="empty">No forecast held for this day.</p>'}<dl class="key grid">${fact('Top gust', top('gust') == null ? null : spd(top('gust')), unit())}${fact('Rain chance', p == null ? null : `${Math.round(p)}%`, 'highest hour')}${fact('Air', t == null ? null : `${t.toFixed(0)}°`, 'highest')}</dl>${choose ? '<div class="bar"><button type="button" id="dg">Plan this day</button></div>' : ''}`,
    after: () => { if (sail.length) ribbon($('#dr'), {rows: sail, x0: sail[0].t - 1800, x1: sail.at(-1).t + 1800, hold: t => sheet(hourPage(t))}); if ($('#dg')) $('#dg').onclick = () => { closeSheet(); choose(date); }; }};
};

export const stationPage = (id, main) => () => {
  const s = station(id), o = s.latest;
  return {title: esc(s.name), sub: `${km(D.state.clubs[S.club], s).toFixed(1)} km from ${esc(D.state.club_short)}${s.height_m == null ? '' : `, ${s.height_m} m above sea level`}${o ? `. ${isStale(s) ? '<b class="badge show">Stale</b> ' : ''}Observed ${when(o.t)}, ${ago(o.t)}` : ''}`,
    html: `${o ? `<dl class="key grid">${fact('Mean', spd(o.wind), unit())}${fact('Gust', o.gust == null ? null : spd(o.gust), unit())}${fact('From', o.dir == null ? null : `${arrow(o.dir, 18)} ${point(o.dir)}`, deg(o.dir))}</dl>` : '<p class="empty">No reading held</p>'}<div id="stc"></div>${dynamics(id)}${main ? '<div class="bar"><button type="button" id="su">Make this my main station</button></div>' : ''}`,
    after: () => { windChart($('#stc'), 6, id, false); if ($('#su')) $('#su').onclick = () => { closeSheet(); main(id); }; }};
};
