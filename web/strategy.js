// The Strategy tab: your course set against the forecast. It says what the forecast supports, how sure it is, and what to check.
import {S, D, save, api, $, $$, esc, hm, when, dow, unit, spd, point, deg, arrow, delta, now, station, areaName, where, modelName, isoDay} from './core.js';
import {chart, legend} from './charts.js';
import {icon, from, BIG, tile} from './ui.js';
import {dayStrip, bindDays, checkDay} from './forecast.js';
import {press, sheet, ranked} from './look.js';
import {course, legs, gun, lineTrue, brg, describe, editor, settle, steady, setWind, leave as drop} from './course.js';

let seq = 0, last = null, lastKey = '', painted = 0, sel = 0;
export const leave = () => { seq++; drop(); };
const kt = x => `${spd(x)} ${unit()}`;
const NAME = {beat: 'Beat', reach: 'Reach', run: 'Run'};
const mins = s => `${Math.max(1, Math.round(s / 60))} min`;
const secs = s => s < 90 ? `${Math.round(s / 5) * 5} s` : `${(s / 60).toFixed(1)} min`;
const cap = s => s[0].toUpperCase() + s.slice(1);

const params = () => {
  const c = course(), l = legs();
  return l && {...where(), date: S.plan.date, gun: gun(), boat: S.boat || 'dinghy', mins: c.mins, line: lineTrue()?.toFixed(1), line_m: c.line_m, rel: l.rel ? 1 : null, legs: l.legs.map(([b, d]) => `${b.toFixed(1)}:${d.toFixed(3)}`).join()};
};

const name = () => { const h = $('#sc h2'); if (h) h.textContent = course().kind === 'map' ? `Course map, ${D.state.club_short}` : legs() ? 'Change the course or race' : 'Enter your race course'; };
// Before there is a course, one plain beat gives the forecast wind at the start, to lay marks against.
const breeze = s => setWind(s?.plan ? {wind: s.plan.wind, dir: s.plan.dir, t: s.gun} : null);

export function render(v) {
  checkDay(); drop();
  v.className = 'strat';
  const set = !!legs(), shown = !set || course().kind === 'map';
  v.innerHTML = `<div class="top">${dayStrip()}</div><div id="so"></div><section id="sc"><details class="fold" ${shown ? 'open' : ''}><summary><h2></h2></summary><div id="ed"></div></details></section><div id="st"></div>`;
  bindDays(v, load);
  const fold = $('#sc details');
  name();
  editor($('#ed'), () => { sel = 0; load(); });
  fold.ontoggle = settle;
  $('#sc').addEventListener('click', e => { if (e.target.id === 'cd1') { fold.open = course().kind === 'map'; scrollTo(0, 0); $('#view').focus({preventScroll: true}); } });
  load();
}
export const refresh = v => { if (now() - painted > 280 && !$(':focus-visible', v) && !$('#sheet').open) load(); };

const put = html => steady(() => { $('#so').classList.remove('busy'); $('#so').innerHTML = html; });
async function load() {
  const me = ++seq, q = params(), box = $('#so');
  if (!box) return;
  name();
  if (!q) {
    put(''); $('#st').innerHTML = intro;
    try { const s = await api('strategy', {...where(), date: S.plan.date, gun: gun(), rel: 1, legs: '0:0.5'}); if (me === seq) breeze(s); } catch { if (me === seq) breeze(null); }
    return;
  }
  const key = JSON.stringify([S.club, q]);
  if (last && key === lastKey) { paint(last); breeze(last); }
  else if (last && box.innerHTML) box.classList.add('busy');
  else put('<section><p class="empty">Working out your race…</p></section>');
  try {
    const s = await api('strategy', q);
    if (me !== seq || !$('#so')) return;
    last = s; lastKey = key; painted = now(); paint(s); breeze(s);
  } catch (e) { if (me === seq && $('#so')) { breeze(null); $('#st').innerHTML = ''; put(`<section><p class="empty">${e.status === 400 ? `Check the course: ${esc(e.message)}.` : 'The strategy could not be loaded. Check the connection and try Refresh.'}</p></section>`); } }
}
const intro = `<section><h2>What you get</h2><p>The end of the line nearer the wind, the side of each beat the forecast shift favours, your longer tack, what the current does to the laylines, and what to check before the start.</p><p class="dim">It only gives a side when the forecast supports one. Often it will not, and it says so.</p></section>`;

// ---- words
const sideWord = c => !c ? '' : c.side ? cap(c.side) : c.why === 'light' ? 'Too light' : c.why === 'split' ? 'Models split' : c.why === 'one tack' ? 'One tack' : 'No side';
const votes = c => `${c.agree} of ${c.models} models`;
const firstBeat = p => p.legs.find(l => l.kind === 'beat');

function sideText(l) {
  const c = l.call, up = l.kind === 'beat';
  if (l.kind === 'reach') return `<p>A straight leg on <b>${l.tack} tack</b>, ${Math.round(l.angle)}° off the wind. There is no side to choose. Watch the boats around you and sail high in the lulls, low in the gusts.</p>`;
  if (!c) return '<p>Your boat sails straight down this leg, so the shift gives no side. Look behind you and sail towards the darker water.</p>';
  if (c.side) return `<p><b>Go ${c.side}</b>, looking at the mark. The wind is forecast to ${l.shift > 0 ? 'veer (clockwise)' : 'back (anticlockwise)'} ${Math.abs(Math.round(l.shift))}° while you sail it. ${up ? 'Sail towards where the new wind comes from, then come back on the lifted tack.' : 'Take the better gybe while it lasts, then come back on the one the shift improves.'}</p><p>Worth up to <b>${secs(c.gain)}</b> if the forecast is exactly right and you go all the way. ${cap(votes(c))} say the same${c.against ? `, ${c.against} say the opposite` : ''}. ${c.level === 'clear' ? 'Lean that way, but keep some leverage in hand.' : 'Only a lean: do not go to the corner for it.'}</p>`;
  if (c.why === 'light') return '<p><b>Too light to call.</b> Under 5 kt the forecast direction means little. Go where you can see wind on the water.</p>';
  if (c.why === 'one tack') return `<p><b>Nearly all one tack</b>, on ${l.tack}. There is little to choose. Do not overstand.</p>`;
  if (c.why === 'split') return `<p><b>The models disagree</b> about the shift: ${votes(c)} favour the ${l.shift > 0 ? 'right' : 'left'}${c.against ? `, ${c.against} the other side` : ''}. Stay near the middle and trust your compass.</p>`;
  return `<p><b>No side from the forecast.</b> It expects less than about 3° of steady shift while you sail this leg. ${up ? 'Sail the lifted tack, tack on the headers' : 'Gybe on the lifts'} and stay near the middle.</p>`;
}
function tackText(l) {
  if (l.starboard == null) return '';
  const port = 1 - l.starboard, long = Math.max(port, l.starboard), name = l.starboard > port ? 'starboard' : 'port', verb = l.kind === 'beat' ? 'tack' : 'gybe';
  return `<p>${long < 0.58 ? `About equal time on each ${verb}.` : `<b>${Math.round(long * 100)}% on ${name} ${verb}</b>. Sail the longer ${verb} first unless a shift says otherwise.`}</p>`;
}
const setOf = c => { const a = Math.abs(c.along), r = Math.abs(c.right); return [a >= 0.1 ? `${c.along > 0 ? 'with you' : 'against you'}` : '', r >= 0.1 ? `to the ${c.right > 0 ? 'right' : 'left'}` : ''].filter(Boolean).join(' and '); };
function currentText(l) {
  const c = l.current;
  if (!c) return '';
  if (c.kn < 0.15 || !setOf(c)) return '<p>Hardly any current on this leg.</p>';
  const lay = l.kind === 'reach' ? (Math.abs(c.right) >= 0.1 ? ` Aim ${c.right > 0 ? 'left' : 'right'} of the mark and check it against the land behind.` : '')
    : ` ${Math.abs(c.along) < 0.1 ? '' : c.along > 0 ? 'It carries you to the mark, so turn before the usual layline.' : 'It holds you back, so go past the usual layline before you turn.'}${Math.abs(c.right) >= 0.1 ? ` Allow extra coming in from the ${c.right > 0 ? 'right' : 'left'}, less from the ${c.right > 0 ? 'left' : 'right'}.` : ''}`;
  return `<p>Current about <b>${c.kn.toFixed(1)} kt</b> ${setOf(c)}, looking at the mark.${lay}</p>`;
}
function startPlan(p) {
  if (p.legs[0].kind !== 'beat') return 'With no beat first, the end nearer the first mark usually matters more than the end nearer the wind. Aim for clear air and speed.';
  const l = p.line?.status === 'ok' ? p.line : null, c = p.legs[0]?.kind === 'beat' ? p.legs[0].call : null, side = c?.side, end = l && l.end !== 'even' ? l.end : null;
  const own = {right: 'boat', left: 'pin'}[side], says = {boat: 'committee boat end', pin: 'pin end'};
  if (side && end && own !== end) return `The ${says[end]} is nearer the wind, but you want the ${side}. Start partway towards the ${says[end]} with room to ${side === 'right' ? 'tack onto port early' : 'hold starboard tack'}.`;
  if (side) return `Start towards the <b>${says[own]}</b>${end ? ', which is also nearer the wind' : ''}, then ${side === 'right' ? 'tack onto port as soon as you are clear' : 'hold starboard tack out to the left'}.`;
  if (end) return `Start towards the <b>${says[end]}</b>. No side is favoured after that, so keep clear air and be free to tack.`;
  return l ? 'The line is close to even. Start where you have clear air and room to tack.' : 'No side is favoured by the forecast. Start where you have clear air, at the end nearer the wind.';
}
const headline = p => {
  const b = p.legs[0], c = b?.call;
  if (!b) return 'The forecast ends too soon';
  if (b.kind !== 'beat') return `First leg is a ${NAME[b.kind].toLowerCase()}`;
  return c.side ? `${c.level === 'clear' ? 'Favour' : 'Lean'} ${c.side} on the first beat` : c.why === 'light' ? 'Too light to call a side' : c.why === 'split' ? 'Models split: stay near the middle' : c.why === 'one tack' ? `First leg is nearly all ${b.tack} tack` : 'No favoured side: play the shifts';
};
const spreadOf = p => { const d = Object.values(p.dirs), off = d.map(x => delta(p.dir, x)); return d.length < 2 ? null : {lo: p.dir + Math.min(...off), hi: p.dir + Math.max(...off), width: Math.max(...off) - Math.min(...off)}; };

// ---- the picture of the course, turned so the wind at the start blows down the page
function drawing(s) {
  const p = s.plan, rad = d => (d - p.dir) * Math.PI / 180, pts = [[0, 0]];
  p.course.forEach(([b, d]) => { const [x, y] = pts.at(-1); pts.push([x + d * Math.sin(rad(b)), y - d * Math.cos(rad(b))]); });
  const xs = pts.map(q => q[0]), ys = pts.map(q => q[1]), w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys), W = 340, H = 330, k = Math.min(190 / (w || 1e-6), 196 / (h || 1e-6));
  const ox = W / 2 - (Math.max(...xs) + Math.min(...xs)) / 2 * k, oy = 82 + (196 - h * k) / 2 - Math.min(...ys) * k, at = q => [ox + q[0] * k, oy + q[1] * k], P = pts.map(at);
  const f = a => a.map(n => n.toFixed(1)).join();
  // Legs back and forth over the same water sit side by side.
  const seg = i => { const [a, b] = [P[i], P[i + 1]], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = -(b[1] - a[1]) / L * 5, ny = (b[0] - a[0]) / L * 5, tx = (b[0] - a[0]) / L * 17, ty = (b[1] - a[1]) / L * 17; return [[a[0] + nx + tx, a[1] + ny + ty], [b[0] + nx - tx, b[1] + ny - ty], [nx / 5, ny / 5], L]; };
  const leg = p.legs[sel], [a, b, n, L] = seg(sel), side = leg?.call?.side, sg = side === 'right' ? 1 : -1, reach = Math.min(60, L * 0.42);
  const shade = side ? `<path class="fav" d="M${f(P[sel])}L${f([(P[sel][0] + P[sel + 1][0]) / 2 + n[0] * sg * reach, (P[sel][1] + P[sel + 1][1]) / 2 + n[1] * sg * reach])}L${f(P[sel + 1])}z"/>` : '';
  const line = lineTrue() ?? p.square, lx = Math.sin(rad(line)), ly = -Math.cos(rad(line)), S0 = P[0], boat = [S0[0] - lx * 30, S0[1] - ly * 30], pin = [S0[0] + lx * 30, S0[1] + ly * 30], end = p.line?.end;
  const names = {};
  P.forEach((q, i) => { const id = Object.keys(names).find(z => { const [x, y] = z.split(',').map(Number); return Math.hypot(x - q[0], y - q[1]) < 9; }) || f(q); (names[id] ||= []).push(i); });
  const head = Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI, c = s.plan.current, cu = c && c.kn >= 0.15;
  const label = `Course with the wind at the top. ${p.legs.map((l, i) => `Leg ${i + 1}, ${NAME[l.kind]}${l.call?.side ? `, favour ${l.call.side}` : ''}`).join('. ')}`;
  return `<svg class="crs" viewBox="0 0 ${W} ${H}" role="img" aria-label="${label}"><g transform="translate(${W / 2} 24)"><path class="wd" d="M0 20-11-14 0-7 11-14z"/><text x="20" y="1" class="wt">${kt(p.wind)}</text><text x="20" y="17" class="ws">${point(p.dir)} ${brg(p.dir)}</text></g>
    <g transform="translate(26 32) rotate(${-p.dir})"><path class="nt" d="M0 14V-12M-5-5 0-13 5-5"/></g><text x="26" y="62" class="ws mid">N</text>
    ${cu ? `<g class="cu"><g transform="translate(${W - 30} 30) rotate(${c.towards - p.dir})"><path d="M0-14 6 0H2.5V14H-2.5V0H-6z"/></g><text x="${W - 30}" y="62" class="mid">${c.kn.toFixed(1)} kt</text></g>` : ''}
    ${shade}${p.course.map((_, i) => { const [u, v] = seg(i); return i === sel ? '' : `<path class="lg" d="M${f(u)}L${f(v)}"/>`; }).join('')}<path class="lg on" d="M${f(a)}L${f(b)}"/><path class="hd" transform="translate(${f(b)}) rotate(${head})" d="M7 0-6-6V6z"/>
    <path class="sl" d="M${f(boat)}L${f(pin)}"/><rect class="cb ${end === 'boat' ? 'on' : ''}" x="${boat[0] - 7}" y="${boat[1] - 5}" width="14" height="10" rx="3"/><circle class="cb ${end === 'pin' ? 'on' : ''}" cx="${pin[0]}" cy="${pin[1]}" r="5.5"/>
    ${Object.entries(names).map(([z, is]) => { const q = z.split(',').map(Number), t = is.filter(Boolean); return t.length ? `<circle class="mk0" cx="${q[0]}" cy="${q[1]}" r="${t.length > 1 ? 15 : 11}"/><text class="mt0 mid" x="${q[0]}" y="${q[1] + 4}" style="font-size:${t.length > 2 ? 10 : 11.5}px">${t.length > 3 ? `${t[0]}–${t.at(-1)}` : t.join('·')}</text>` : ''; }).join('')}
    ${side ? `<text class="ft mid" x="${(P[sel][0] + P[sel + 1][0]) / 2 + n[0] * sg * (reach + 24)}" y="${(P[sel][1] + P[sel + 1][1]) / 2 + n[1] * sg * (reach + 24) + 4}">${cap(side)}</text>` : ''}</svg>`;
}

// ---- detail panels
const legPage = (s, i) => () => {
  const l = s.plan.legs[i], tk = l.kind === 'beat' && s.plan.legs[i];
  const f = (k, v, x = '') => `<div><dt>${k}</dt><dd>${v}${x ? `<small>${x}</small>` : ''}</dd></div>`;
  return {title: `Leg ${i + 1}: ${NAME[l.kind].toLowerCase()}`, sub: `${hm(l.t0)} to about ${hm(l.t1)}`,
    html: `<div class="bar step"><button type="button" data-go="${i - 1}" ${i ? '' : 'disabled'}>Leg before</button><button type="button" data-go="${i + 1}" ${i < s.plan.legs.length - 1 ? '' : 'disabled'}>Leg after</button></div>
      ${sideText(l)}${tackText(l)}${currentText(l)}<dl class="key grid">${f('Bearing', brg(l.bearing))}${f('Length', `${l.dist.toFixed(2)} nm`)}${f('Wind', spd(l.wind0) === spd(l.wind1) ? spd(l.wind0) : `${spd(l.wind0)} to ${spd(l.wind1)}`, unit())}${f('From', brg((l.dir0 + delta(l.dir0, l.dir1) / 2)), `${point(l.dir0)}, turns ${Math.abs(Math.round(l.shift))}°`)}${tk && l.starboard != null ? f('Starboard tack', brg(l.dir0 - s.tack), 'heading on forecast') + f('Port tack', brg(l.dir0 + s.tack), 'heading on forecast') : ''}</dl>
      ${tk && l.starboard != null ? '<p class="dim">On starboard, a higher number than this is a lift. On port, a lower number is a lift.</p>' : ''}${dirHtml(s)}`,
    after: d => { dirChart(s, [l.t0, l.t1]); $$('[data-go]', d).forEach(b => b.onclick = () => sheet(legPage(s, +b.dataset.go))); }};
};
const dirHtml = s => `<div id="sdc"></div>${legend([['Forecast', 'var(--ink)'], ['Each model', 'var(--past)']])}<p class="dim">Degrees true. Shaded: the time you sail it.</p>`;
function dirChart(s, band) {
  const f = D.forecast, x0 = s.gun - 2 * 3600, x1 = (s.plan.finish || s.gun + 3 * 3600) + 2 * 3600;
  if (!f || !$('#sdc')) return;
  chart($('#sdc'), {x0, x1, band, label: 'Wind direction through the race in every model', panels: [{title: 'Direction, from', h: 150, dir: true, fmt: v => `${point(v)} ${deg(v)}`, series: [...ranked().map(m => ({name: modelName(m), color: 'var(--past)', pts: f.models[m].rows.map(r => [r.t, r.dir]), kind: 'dots', gap: 3700, quiet: true})), {name: 'Forecast', color: 'var(--ink)', pts: f.blend.map(r => [r.t, r.dir]), kind: 'dots', gap: 3700}]}]});
}

function tiles(s) {
  const p = s.plan, out = [], first = p.legs[0], end = p.legs.at(-1), race = [s.gun, p.finish || end.t1], add = (id, q, word, sub, pic, alert, title, html, after) => out.push({id, q, word, sub, pic, alert, more: () => ({title, sub: `${dow(s.gun)} ${hm(s.gun)}`, html, after})});
  const l = p.line, sq = `On the forecast wind a square line has the pin at <b>${brg(p.square)}</b> from the committee boat. If the pin bears less than that, the boat end is nearer the wind. If it bears more, the pin end is.`;
  const push = p.current && Math.abs(p.current.upwind) >= 0.15 ? `<p>Current of about ${Math.abs(p.current.upwind).toFixed(1)} kt ${p.current.upwind > 0 ? '<b>pushes you over the line</b>. Hold back and watch for an early start.' : '<b>pushes you back from the line</b>. Stay close to it.'}</p>` : '';
  add('start', 'Start line', !l ? 'Not entered' : l.status === 'odd' ? 'Check bearing' : {even: 'Even', boat: 'Boat end', pin: 'Pin end'}[l.end], !l ? `square: pin at ${brg(p.square)}` : l.status === 'odd' ? 'far from square' : l.end === 'even' ? 'square to the wind' : `${Math.abs(l.bias)}° nearer the wind`, icon('target'), !!l && Math.abs(l.bias) >= BIG.turn, 'Start line',
    `<p>${startPlan(p)}</p>${l?.status === 'odd' ? `<p>The bearing you entered is ${Math.abs(l.bias)}° from square to the forecast wind, more than a race committee would set. Either the bearing or the forecast is wrong. Take it from the committee boat to the pin, with the committee boat on the right looking upwind.</p>` : l?.gain_m ? `<p>The ${l.end} end is about <b>${l.gain_m} m</b> further upwind on your ${course().line_m} m line.</p>` : ''}${push}<p>${sq}</p><p class="dim">Lines get moved and the wind shifts: take the bearing again in the last few minutes.</p>`);
  if (first.starboard != null && first.kind === 'beat') { const port = 1 - first.starboard, big = Math.max(port, first.starboard); add('tacks', 'First beat', big < 0.58 ? 'Even tacks' : `${Math.round(big * 100)}% ${first.starboard > port ? 'starboard' : 'port'}`, big < 0.58 ? 'half on each' : 'the longer tack', '', false, 'Tacks on the first beat', `${tackText(first)}<p>On the forecast wind, starboard tack heads about <b>${brg(first.dir0 - s.tack)}</b> and port tack about <b>${brg(first.dir0 + s.tack)}</b>.</p><p class="dim">Assumes you tack through ${s.tack * 2}°. Write your own numbers down before the start: they tell you when you are lifted or headed.</p>`); }
  const seen = [p.wind, ...p.legs.map(x => x.wind1)], d = end.wind1 - p.wind;
  add('wind', 'Wind to the finish', d >= 2 ? 'Building' : d <= -2 ? 'Easing' : 'Steady', `${spd(Math.min(...seen))} to ${spd(Math.max(...seen))} ${unit()}${s.gust == null ? '' : `, gusts ${spd(s.gust)}`}`, icon(d >= 2 ? 'up' : d <= -2 ? 'down' : 'level'), false, 'Wind through the race', `<p>${d >= 2 ? `Builds from ${spd(p.wind)} to <b>${kt(end.wind1)}</b>. Set up so you can depower later.` : d <= -2 ? `Eases from ${spd(p.wind)} to <b>${kt(end.wind1)}</b>. Set up so you can add power later.` : `Stays near <b>${kt((p.wind + end.wind1) / 2)}</b>.`}</p><p>Forecast gusts over these hours reach ${s.gust == null ? 'an unknown strength' : `<b>${kt(s.gust)}</b>`}.</p><p><a href="#forecast">Full forecast</a></p>`);
  const t = p.legs.reduce((q, x) => q + delta(x.dir0, x.dir1), 0), n = Math.abs(Math.round(t)), sw = s.swing;
  add('shift', 'Wind shift', n < 5 ? 'Holds' : `${t > 0 ? 'Veers' : 'Backs'} ${n}°`, sw ? `big change ${hm(sw.t0)}–${hm(sw.t1)}` : 'start to finish', icon(n < 5 ? 'level' : t > 0 ? 'veer' : 'back'), n >= BIG.turn || !!sw, 'Shift through the race', `<p>${n < 5 ? 'The forecast direction hardly moves during your race.' : `The wind ${t > 0 ? 'veers (clockwise)' : 'backs (anticlockwise)'} about <b>${n}°</b> from start to finish.`}${sw ? ` The day's big change, ${point(sw.from_dir)} to ${point(sw.to_dir)}, is due ${hm(sw.t0)} to ${hm(sw.t1)}. <b>If it comes early or late, this plan changes.</b>` : ''}</p>${dirHtml(s)}`, () => dirChart(s, race));
  const g = spreadOf(p);
  if (g) add('agree', 'Models on direction', g.width <= 15 ? 'Agree' : g.width <= 35 ? 'Partly agree' : 'Disagree', `${Math.round(g.width)}° apart at the start`, icon(g.width <= 15 ? 'level' : 'spread'), g.width > 35, 'Do the models agree?', `<p>At the start the models range from <b>${brg(g.lo)}</b> to <b>${brg(g.hi)}</b>.${s.error ? ` The closest one near here lately has been about ${Math.round(s.error)}° out on average.` : ''}</p><table class="num"><tbody>${Object.entries(p.dirs).map(([m, x]) => `<tr><th>${esc(modelName(m))}</th><td>${from(x)}</td><td>${brg(x)}</td></tr>`).join('')}</tbody></table>${dirHtml(s)}`, () => dirChart(s, race));
  const c = p.current, slack = c && c.kn < 0.15;
  add('current', 'Current', c ? slack ? 'Slack' : `${c.kn.toFixed(1)} kt to ${point(c.towards)}` : 'Not known', c ? slack ? 'at the start' : first.current && setOf(first.current) ? `${setOf(first.current)}, leg 1` : 'at the start' : 'look at the marks', icon('wave', 18, 'water'), false, 'Current', c ? `${currentText(first)}${push}<p>Leg by leg: ${p.legs.map((x, i) => x.current ? `<b>${i + 1}</b> ${x.current.kn.toFixed(1)} kt to ${point(x.current.towards)}` : '').filter(Boolean).join(', ')}.</p><p class="dim">From an ocean model with cells about 8 km wide, ${s.tide.km} km from here. It is approximate, and least reliable near the shore. Look at the marks and moored boats before you trust it.</p>` : `<p>${esc(s.tide.reason || 'No current forecast for this time')}. Look at buoys and moored boats on the way out.</p>`);
  if (s.live) { const z = s.live, q = z.turn; add('live', 'Wind now', `${spd(z.wind)} ${unit()} ${point(z.dir)}`, q == null ? 'too light to compare' : Math.abs(q) < 10 ? 'matches forecast' : `${Math.abs(q)}° ${q > 0 ? 'right' : 'left'} of forecast`, `<span class="meas">${arrow(z.dir, 20)}</span>`, q != null && Math.abs(q) >= BIG.turn, `Now at ${esc(station(z.station)?.name || 'the nearest station')}`, `<p>Read <b>${kt(z.wind)} from ${brg(z.dir)}</b> at ${hm(z.t)}. The forecast for then was ${kt(z.model_wind)} from ${brg(z.model_dir)}.</p>${q != null && Math.abs(q) >= BIG.turn ? `<p><b>The forecast direction is off by ${Math.abs(q)}°.</b> Until they come together, treat the side and the line advice as doubtful.</p>` : ''}<p><a href="#now">All live readings</a></p>`); }
  return out;
}

function checks(s) {
  const p = s.plan, g = spreadOf(p), out = [], f = p.legs[0], c = f.call;
  if (g) out.push(`Take a wind direction 10 minutes before the start. Models say <b>${brg(g.lo)}</b> to <b>${brg(g.hi)}</b>. Outside that, trust your compass and not this page.`);
  if (c?.side) out.push(`This plan needs the wind to ${f.shift > 0 ? 'veer: numbers going up' : 'back: numbers going down'}. If it is already past <b>${brg(f.dir1)}</b> at the start, the shift came early and the ${c.side} may be done.`);
  else if (f.kind === 'beat') out.push('Sail each side for a few minutes before the start and compare with another boat. The forecast cannot see wind lines, the shore or clouds.');
  if (s.swing) out.push(`Watch for the big change, due ${hm(s.swing.t0)} to ${hm(s.swing.t1)}: ${point(s.swing.to_dir)} wind filling in, often seen first as darker water.`);
  out.push(`Take the line's bearing. On forecast it is square with the pin at <b>${brg(p.square)}</b>.`, p.current ? 'Look at the start marks for current. The model is only a guide close to shore.' : 'Look at the start marks for current. None is forecast for this water.');
  return out;
}

const paint = s => steady(() => fill(s));
function fill(s) {
  const box = $('#so'), rest = $('#st'), p = s.plan, w = s.warnings;
  box.classList.remove('busy');
  const flags = [w.status !== 'ok' ? '<p class="flag grey">Warning feed unavailable. Check BOM before launching.</p>' : w.items.map(q => `<p class="flag red">Warning: ${esc(q.title)}, ${esc(q.areas.join(', ') || 'see official text')}</p>`).join('')], amber = t => flags.push(`<p class="flag amber"><span>${t}</span></p>`);
  if (!p?.legs.length) { box.innerHTML = `<section>${flags.join('')}<p class="empty">${p ? 'The forecast ends, or the wind is too light, before your first leg is done.' : 'No forecast covers this start time.'} Pick another day or time.</p></section>`; rest.innerHTML = ''; return; }
  sel = Math.min(sel, p.legs.length - 1);
  const end = p.finish || p.legs.at(-1).t1, first = p.legs[0];
  if (s.gun < now() - 60) flags.push(`<p class="flag grey">${end < now() ? 'This race time has passed. Pick another day or start time.' : 'The start time has passed. This is the plan for a race under way.'}</p>`);
  if (s.stale) flags.push('<p class="flag grey">The forecast behind this is old.</p>');
  if (first.kind !== 'beat') amber(`On this forecast your first leg is a ${NAME[first.kind].toLowerCase()}, not a beat. Check its bearing, or expect the course to be moved.`);
  const g = spreadOf(p);
  if (g?.width > 35) amber(`The models are ${Math.round(g.width)}° apart on wind direction at your start. Treat this plan as a rough guide and check your compass.`);
  if (!p.finish) amber(`Only ${p.legs.length} of ${p.asked} legs could be worked out before the forecast ends.`);
  if (!p.fitted) amber('Your usual race time does not fit this course and wind, so a rough boat speed is used. Check the leg length.');
  if (!s.blended) amber('Too few models to compare, so no side can be given.');
  if (s.bom && s.bom.top > s.bom.model_top) amber(`BOM says up to <b>${kt(s.bom.top)}</b>, more than the ${kt(p.wind)} used here. Rig for the stronger; leg times would be shorter.`);
  if (s.sun && end > s.sun.set) amber(`Finishes after sunset, ${hm(s.sun.set)}`);
  const T = tiles(s), brief = l => l.kind === 'reach' ? `${NAME[l.kind]} on ${l.tack}, ${mins(l.t1 - l.t0)}` : `${NAME[l.kind]}, ${mins(l.t1 - l.t0)}. ${l.call ? l.call.side ? `<b>${cap(l.call.side)}</b>, ${votes(l.call)}` : sideWord(l.call) : 'Straight down'}`;
  box.innerHTML = `<section class="lead">${flags.join('')}<div class="race"><div id="cd"></div><div class="say"><small>${esc(areaName())}, ${dow(s.gun)} ${hm(s.gun)}${p.finish ? ` to about ${hm(end)}` : ''}</small><strong>${headline(p)}</strong><p>${startPlan(p)}</p>${first.call?.side ? `<p class="dim">Worth up to ${secs(first.call.gain)}. ${cap(votes(first.call))} agree.</p>` : ''}
      <div class="vals bar" role="group" aria-label="Legs">${p.legs.map((l, i) => `<button type="button" data-leg="${i}" aria-pressed="${i === sel}">${i + 1} ${NAME[l.kind]}</button>`).join('')}</div><p class="read"><span id="lr"></span><button type="button" id="ld">Detail</button></p></div></div><p class="dim">Drawn with the start wind at the top. ${esc(describe())}. Tap a leg, or <b>press and hold</b> for its detail.</p></section>`;
  const show = i => { sel = i; $('#cd').innerHTML = drawing(s); $('#lr').innerHTML = brief(p.legs[i]); $$('[data-leg]', box).forEach((b, n) => b.setAttribute('aria-pressed', n === i)); };
  show(sel);
  $$('[data-leg]', box).forEach(b => b.onclick = () => show(+b.dataset.leg));
  $('#ld').onclick = () => sheet(legPage(s, sel));
  press($('.race', box), '[data-leg]', b => sheet(legPage(s, +b.dataset.leg)));
  rest.innerHTML = `<div class="tiles">${T.map(tile).join('')}</div>
    <section><h2>Check on the water</h2><ol class="chk">${checks(s).map(x => `<li>${x}</li>`).join('')}</ol></section>
    <section><h2>Leg by leg</h2><div class="scroll"><table class="num pick"><thead><tr><th>Leg</th><th>From</th><th>Time</th><th>Wind, ${unit()}</th><th>Side</th></tr></thead><tbody>${p.legs.map((l, i) => `<tr><th><button type="button" data-lp="${i}">${i + 1} ${NAME[l.kind]}</button></th><td>${hm(l.t0)}</td><td>${mins(l.t1 - l.t0)}</td><td>${spd((l.wind0 + l.wind1) / 2)} ${from((l.dir0 + delta(l.dir0, l.dir1) / 2 + 360) % 360)}</td><td>${l.call?.side ? `<b>${cap(l.call.side)}</b>` : l.call ? sideWord(l.call) : '–'}</td></tr>`).join('')}</tbody></table></div><p class="dim">Side is looking at the next mark. Times are estimates${course().mins && p.fitted ? ', set by your usual race time' : ' from a rough boat speed: enter your usual race time to improve them'}.</p></section>
    <p class="dim wide">Planning help from ${s.blended ? `a weighted blend of ${s.models} models` : 'one model'} with 9–28 km cells. It judges only the steady shift, not gusts, shore effects or other boats. The whole course is given the same wind, the forecast for “${esc(areaName())}”. Check the sailing instructions and official warnings.</p>`;
  $$('[data-lp]', rest).forEach(b => b.onclick = () => sheet(legPage(s, +b.dataset.lp)));
  const open = b => sheet(T.find(t => t.id === b.dataset.k).more);
  $$('.tile', rest).forEach(b => b.onclick = () => open(b));
  press($('.tiles', rest), '.tile', open);
}
