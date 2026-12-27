// The day in one picture: direction, wind, gusts, tide and your time on the water, all on one clock.
import {$, $$, esc, hm, unit, spd, conv, point, deg, arrow, now, strength, tint} from './core.js';
import {press} from './look.js';

const STEP = 1800, observers = new WeakMap();
const nearest = (rows, t) => rows.reduce((a, r) => Math.abs(r.t - t) < Math.abs(a.t - t) ? r : a);

// o: rows (half-hourly, knots), x0, x1, and optionally start, end, bom {top}, tide, hold(t), pick(row|null), slide(start, end, done)
export function ribbon(el, o) {
  const draw = () => paint(el, o);
  draw();
  observers.get(el)?.disconnect();
  let last = el.clientWidth;
  const ro = new ResizeObserver(() => { if (Math.abs(el.clientWidth - last) > 2) { last = el.clientWidth; draw(); } });
  ro.observe(el); observers.set(el, ro);
}

function paint(el, o) {
  const W = Math.max(260, el.clientWidth), {rows, x0, x1} = o, X = t => (t - x0) / (x1 - x0) * W, cw = W * STEP / (x1 - x0), bw = Math.min(30, cw - (cw < 16 ? 2 : 4));
  const top = Math.max(12, o.bom?.top ?? 0, ...rows.map(r => Math.max(r.wind ?? 0, r.gust ?? 0))) * 1.12, H0 = 44, H = 96, base = H0 + H, Y = v => base - v / top * H;
  const curve = o.tide?.curve || o.tide?.guide, tideH = curve ? 46 : 0, full = base + 20 + tideH, peak = rows.reduce((a, r) => (r.gust ?? -1) > (a?.gust ?? -1) ? r : a, null);
  let s = '';
  // Each column is centred on its own time. Every column is drawn; numbers thin out to the hour, or two, when they would touch.
  const need = spd(10).includes('.') ? 30 : 17, every = [1, 2, 4].find(n => cw * n >= need) || 6, onHour = rows.some(r => hm(r.t).endsWith(':00'));
  rows.forEach(r => {
    const x = X(r.t), [hh, mm] = hm(r.t).split(':').map(Number), show = onHour ? (hh * 2 + mm / 30) % every === 0 : hh % Math.ceil(every / 2) === 0;
    if (x < -1 || x > W + 1 || r.wind == null) return;
    if (r.gust != null) s += `<rect class="gb" x="${x - bw / 2}" width="${bw}" y="${Y(r.gust)}" height="${base - Y(r.gust)}" rx="3"/><line class="gc" x1="${x - bw / 2}" x2="${x + bw / 2}" y1="${Y(r.gust)}" y2="${Y(r.gust)}"/>`;
    s += `<rect class="wb" x="${x - bw / 2}" width="${bw}" y="${Y(r.wind)}" height="${base - Y(r.wind)}" rx="3" style="fill:${tint(strength(r.wind))}"/>`;
    if (show && r.dir != null) s += `<path class="ar" transform="translate(${x} 11) rotate(${r.dir + 180})" d="M0-7 4.5 6 0 3-4.5 6z"/>`;
    if (show) s += `<text class="n" x="${x}" y="35">${spd(r.wind)}</text>`;
    if (r.pop >= 30) s += `<circle class="wet" cx="${x}" cy="${base + 5}" r="2.5"/>`;
    if (hh % 3 === 0 && (mm === 0 || !onHour)) { const lab = hm(r.t).endsWith(':00') ? +hm(r.t).slice(0, 2) : hm(r.t); if (x > 14 && x < W - 14) s += `<text class="tick" x="${x}" y="${base + 17}" text-anchor="middle">${lab}</text>`; }
  });
  const hid = o.bom && peak?.t >= o.start - 1800 && peak.t <= o.end + 1800 && Math.abs(peak.gust - o.bom.top) / top * H < 16;  // the two labels would overprint
  if (peak?.gust != null && !hid) s += `<text class="tick g" x="${Math.max(16, Math.min(W - 16, X(peak.t)))}" y="${Y(peak.gust) - 4}" text-anchor="middle">${spd(peak.gust)}</text>`;
  if (o.bom && o.start) { const a = X(Math.max(x0, o.start)), b = X(Math.min(x1, o.end)); s += `<line class="bomline" x1="${a}" x2="${b}" y1="${Y(o.bom.top)}" y2="${Y(o.bom.top)}"/><text class="tick halo strong" x="${(a + b) / 2}" y="${Y(o.bom.top) - 4}" text-anchor="middle">BOM ${spd(o.bom.top)}</text>`; }
  if (tideH) {
    const c = curve.filter(p => p[0] >= x0 - 3600 && p[0] <= x1 + 3600), hs = c.map(p => p[1]), lo = Math.min(...hs), hi = Math.max(...hs), T = v => full - 6 - (v - lo) / (hi - lo || 1) * (tideH - 24);
    if (c.length > 1) {
      const line = c.map(p => `${X(p[0]).toFixed(1)},${T(p[1]).toFixed(1)}`).join(' ');
      s += `<polygon class="tf" points="${X(c[0][0])},${full} ${line} ${X(c.at(-1)[0])},${full}"/><polyline class="tl" points="${line}"/>`;
      o.tide.events.filter(e => X(e.t) > 24 && X(e.t) < W - 24).forEach(e => { s += `<text class="tick halo" x="${X(e.t)}" y="${T(Math.min(hi, Math.max(lo, e.h))) - 5}" text-anchor="middle">${e.type === 'high' ? 'High' : 'Low'} ${hm(e.t)}</text>`; });
    }
  }
  const n = now(), nl = n > x0 && n < x1 ? `<line class="nowline" x1="${X(n)}" x2="${X(n)}" y1="${H0 - 4}" y2="${base}"/>` : '';
  el.classList.add('rib');
  el.innerHTML = `${o.slide ? '<div class="win"></div>' : ''}<svg width="${W}" height="${full}" viewBox="0 0 ${W} ${full}" aria-hidden="true">${s}${nl}</svg>
    <div class="hrs" role="group" aria-label="Half-hours. Arrow keys move, Enter opens every model." style="height:${full}px">${rows.filter(r => r.wind != null && X(r.t) >= -1 && X(r.t) <= W + 1).map((r, i) => `<button type="button" data-t="${r.t}" tabindex="${i ? -1 : 0}" style="left:${X(r.t) - cw / 2}px;width:${cw}px" aria-label="${hm(r.t)}, ${spd(r.wind)} ${unit()} from ${point(r.dir)}${r.gust == null ? '' : `, gusts ${spd(r.gust)}`}"></button>`).join('')}</div>
    ${o.slide ? `<div class="rail"><div class="blk" role="slider" tabindex="0" aria-label="Your time on the water. Arrow keys move it, Shift with arrow keys changes its length." aria-valuemin="${x0}" aria-valuemax="${x1}"><i data-g="a"></i><span></span><i data-g="b"></i></div></div>` : ''}`;

  const hrs = $('.hrs', el), btns = $$('button', hrs);
  const mark = b => { btns.forEach(x => { x.classList.toggle('sel', x === b); x.tabIndex = x === b ? 0 : -1; }); o.pick?.(b ? rows.find(r => r.t === +b.dataset.t) : null); };
  const at = e => { const r = hrs.getBoundingClientRect(), t = x0 + (e.clientX - r.left) / W * (x1 - x0), q = nearest(rows.filter(z => btns.some(b => +b.dataset.t === z.t)), t); return btns.find(b => +b.dataset.t === q.t); };
  let from = null, scrub = false;
  if (btns.length) {
    hrs.onpointerdown = e => { from = e.clientX; scrub = false; };
    hrs.onpointermove = e => { if (from != null && Math.abs(e.clientX - from) > 10) scrub = true; if (scrub && from != null || e.pointerType === 'mouse' && o.pick) mark(at(e)); };
    hrs.onpointerup = hrs.onpointercancel = () => { from = null; };
    hrs.onclick = e => { const b = e.target.closest('button'); if (!b || scrub) { scrub = false; return; } if (e.detail === 0 || !o.pick) o.hold(+b.dataset.t); else mark(b); };
    hrs.onkeydown = e => { const d = {ArrowLeft: -1, ArrowRight: 1}[e.key]; if (!d) return; e.preventDefault(); const b = btns[Math.max(0, Math.min(btns.length - 1, btns.indexOf(document.activeElement) + d))]; mark(b); b.focus(); };
    press(hrs, 'button', b => o.hold(+b.dataset.t));
  }
  if (!o.slide) return;

  const blk = $('.blk', el), win = $('.win', el);
  let a = o.start, b = o.end;
  const place = () => {
    for (const x of [blk, win]) { x.style.left = `${X(a)}px`; x.style.width = `${X(b) - X(a)}px`; }
    win.style.height = `${full}px`;
    $('span', blk).textContent = `${(b - a) / 3600} h`;
    blk.setAttribute('aria-valuenow', a); blk.setAttribute('aria-valuetext', `${hm(a)} to ${hm(b)}`);
  };
  const move = (g, d, a0, b0) => {
    const len = b0 - a0;
    if (g === 'a') a = Math.min(b0 - 3600, Math.max(x0, b0 - 8 * 3600, a0 + d));
    else if (g === 'b') b = Math.max(a0 + 3600, Math.min(x1, a0 + 8 * 3600, b0 + d));
    else { a = Math.max(x0, Math.min(x1 - len, a0 + d)); b = a + len; }
    place(); o.slide(a, b, false);
  };
  place();
  let drag = null, later;
  blk.onpointerdown = e => { if (e.button) return; e.preventDefault(); blk.focus({preventScroll: true}); drag = {x: e.clientX, g: e.target.dataset.g, a, b}; blk.setPointerCapture(e.pointerId); blk.classList.add('drag'); };
  blk.onpointermove = e => { if (drag) move(drag.g, Math.round((e.clientX - drag.x) / W * (x1 - x0) / STEP) * STEP, drag.a, drag.b); };
  blk.onpointerup = blk.onpointercancel = () => { if (!drag) return; const moved = drag.a !== a || drag.b !== b; drag = null; blk.classList.remove('drag'); if (moved) o.slide(a, b, true); };
  blk.onkeydown = e => { const d = {ArrowLeft: -1, ArrowRight: 1}[e.key]; if (!d) return; e.preventDefault(); move(e.shiftKey ? 'b' : '', d * STEP, a, b); clearTimeout(later); later = setTimeout(() => o.slide(a, b, true), 700); };
}

// Official tables give only highs and lows. Joined by a smooth curve, as on the tide chart.
export function tideLine(tide) {
  if (tide?.status !== 'ok') return null;
  if (tide.curve) return tide;
  const guide = [];
  tide.events.forEach((a, i) => { const b = tide.events[i + 1]; if (b) for (let k = 0; k <= 24; k++) guide.push([a.t + (b.t - a.t) * k / 24, a.h + (b.h - a.h) * (1 - Math.cos(Math.PI * k / 24)) / 2]); });
  return {...tide, guide};
}
