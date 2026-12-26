// Small SVG charts: stacked panels on one shared time axis, crosshair, keyboard reading, and a data table.
import {esc, hm, dow, now, point, delta, vmean} from './core.js';

const nice = max => [1, 2, 5, 10, 20, 25, 50, 100, 200].find(s => max / s <= 4) || 500;
const observers = new WeakMap();

function xTicks(x0, x1, w) {
  const steps = [600, 900, 1800, 3600, 7200, 10800, 21600, 43200, 86400], n = Math.max(2, w / 70), step = steps.find(s => (x1 - x0) / s <= n) || 172800;
  const p = hm(x0).split(':'), base = x0 - (+p[0] * 3600 + +p[1] * 60) - x0 % 60, out = [];
  for (let t = base; t <= x1; t += step) if (t >= x0) out.push(t);
  return out;
}

// spec: {x0, x1, band, label, panels: [{h, title, dir, min, max, fmt, unit, series: [{name, color, pts: [[t, v]], kind, gap, w, dash, axis}], refs}]}
export function chart(el, spec) {
  const draw = () => paint(el, spec);
  draw();
  observers.get(el)?.disconnect();
  let last = el.clientWidth;
  const ro = new ResizeObserver(() => { if (Math.abs(el.clientWidth - last) > 2) { last = el.clientWidth; draw(); } });
  ro.observe(el);
  observers.set(el, ro);
}

function paint(el, spec) {
  const W = Math.max(260, el.clientWidth), L = 34, R = 10, w = W - L - R, {x0, x1} = spec;
  const X = t => L + (t - x0) / (x1 - x0) * w;
  let y = 4, svg = '';
  const all = [];
  if (spec.band) svg += `<rect class="band" x="${X(Math.max(x0, spec.band[0]))}" width="${Math.max(1, X(Math.min(x1, spec.band[1])) - X(Math.max(x0, spec.band[0])))}" y="0" height="100%"/>`;
  const xt = xTicks(x0, x1, w), H = spec.panels.reduce((a, p) => a + p.h + 20, 0) + 20;
  xt.forEach(t => { svg += `<line class="grid" x1="${X(t)}" x2="${X(t)}" y1="4" y2="${H - 18}"/>`; });
  for (const p of spec.panels) {
    const inside = s => s.pts.filter(([t]) => t >= x0 && t <= x1), vals = p.series.flatMap(s => inside(s).flatMap(q => q.slice(1))).filter(v => v != null);
    y += 14;
    svg += `<text class="ptitle" x="${L}" y="${y - 4}">${esc(p.title)}</text>`;
    let lo, hi, ticks, mapV = v => v, lab = v => v;
    if (p.dir) {
      const c = vmean(vals) ?? 0, off = vals.map(v => delta(c, v)), r = Math.min(180, Math.max(45, ...off.map(Math.abs)) + 10);
      lo = c - r; hi = c + r; mapV = v => c + delta(c, v);
      const st = r > 100 ? 90 : 45;
      ticks = []; for (let v = Math.ceil(lo / st) * st; v <= hi; v += st) ticks.push(v);
      lab = v => point(v);
    } else {
      lo = p.min ?? 0; hi = p.max ?? Math.max(p.floor ?? 10, ...vals) * 1.05;
      const st = p.step || nice(hi - lo);
      ticks = []; for (let v = Math.ceil(lo / st) * st; v <= hi + 1e-9; v += st) ticks.push(+v.toFixed(2));
    }
    const top = y, Y = v => top + p.h - (v - lo) / (hi - lo) * p.h;
    ticks.forEach(v => { svg += `<line class="grid" x1="${L}" x2="${L + w}" y1="${Y(v)}" y2="${Y(v)}"/><text class="tick" x="${L - 5}" y="${Y(v) + 3.5}" text-anchor="end">${lab(v)}</text>`; });
    for (const ref of p.refs || []) if (ref.v <= hi) svg += `<line class="ref" x1="${L}" x2="${L + w}" y1="${Y(ref.v)}" y2="${Y(ref.v)}"/><text class="tick" x="${L + w}" y="${Y(ref.v) - 4}" text-anchor="end">${esc(ref.name)}</text>`;
    for (const s of p.series) {
      const pts = inside(s).filter(q => q[1] != null), gap = s.gap || 2700;
      if (s.kind === 'bar') {
        const bw = Math.min(24, Math.max(2, w * 3600 / (x1 - x0) - 2));
        pts.forEach(([t, v]) => { if (v > 0) svg += `<rect class="bar" x="${X(t) - bw / 2}" y="${Y(v)}" width="${bw}" height="${top + p.h - Y(v)}" rx="2" style="fill:${s.color}"/>`; });
      } else {
        const runs = [];
        pts.forEach((q, i) => {
          const wrap = p.dir && i && Math.abs(mapV(q[1]) - mapV(pts[i - 1][1])) > 180;
          if (!i || q[0] - pts[i - 1][0] > gap || wrap) runs.push([]);
          runs.at(-1).push(q);
        });
        for (const run of runs) {
          const line = i => run.map(q => `${X(q[0]).toFixed(1)},${Y(mapV(q[i])).toFixed(1)}`);
          if (s.kind === 'range') svg += `<polygon points="${line(1).concat(line(2).reverse()).join(' ')}" style="fill:${s.color}" class="range"/>`;
          else if (s.kind !== 'dots' && run.length > 1) svg += `<polyline points="${line(1).join(' ')}" class="line" style="stroke:${s.color};stroke-width:${s.w || 2}${s.dash ? ';stroke-dasharray:' + s.dash : ''}"/>`;
          if (s.kind === 'dots' || run.length === 1 && s.kind !== 'range') run.forEach(q => { svg += `<circle cx="${X(q[0])}" cy="${Y(mapV(q[1]))}" r="${s.r || 3}" class="dot" style="fill:${s.color}"/>`; });
          if (s.marks) run.forEach(q => { if (q[2]) svg += `<circle cx="${X(q[0])}" cy="${Y(q[1])}" r="4" class="dot" style="fill:${s.color}"/><text class="tick strong" x="${X(q[0])}" y="${Y(q[1]) + (q[2] === 'high' ? -8 : 15)}" text-anchor="middle">${q[1].toFixed(2)}</text>`; });
        }
      }
      if (!s.quiet) all.push({s, p, pts, Y: v => Y(mapV(v))});
    }
    y += p.h + 6;
  }
  const n = now();
  if (n > x0 && n < x1) svg += `<line class="nowline" x1="${X(n)}" x2="${X(n)}" y1="4" y2="${H - 18}"/><text class="tick strong halo" x="${X(n) + (n > (x0 + x1) / 2 ? -4 : 4)}" y="${14 + spec.panels[0].h}" text-anchor="${n > (x0 + x1) / 2 ? 'end' : 'start'}">now</text>`;
  xt.forEach(t => { const m = hm(t) === '00:00'; if (X(t) > L + 8 && X(t) < W - 14) svg += `<text class="tick" x="${X(t)}" y="${H - 4}" text-anchor="middle">${m ? dow(t) : hm(t)}</text>`; });
  const times = [...new Set(all.flatMap(a => a.pts.map(q => q[0])))].sort((a, b) => a - b);
  el.classList.add('chart');
  el.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" tabindex="0" role="img" aria-label="${esc(spec.label)}. Use left and right arrow keys to read values; a data table follows.">${svg}<line class="cross" y1="4" y2="${H - 18}" hidden/></svg><div class="tip" hidden></div>
    <details class="tbl"><summary>Data table</summary></details>`;
  if (!times.length) { el.insertAdjacentHTML('afterbegin', '<p class="empty over">No data for this period</p>'); }
  const val = (a, q) => q == null ? '–' : `${(a.p.fmt || (v => v))(q[1])}${a.p.unit ? ' ' + a.p.unit : ''}`;
  const near = (a, t) => { let b = null; for (const q of a.pts) if (!b || Math.abs(q[0] - t) < Math.abs(b[0] - t)) b = q; return b && Math.abs(b[0] - t) <= (a.s.gap || 2700) / 2 ? b : null; };
  const tip = el.querySelector('.tip'), cross = el.querySelector('.cross');
  let at = times.length - 1;
  const show = i => {
    if (!times.length) return;
    at = Math.max(0, Math.min(times.length - 1, i));
    const t = times[at];
    cross.setAttribute('x1', X(t)); cross.setAttribute('x2', X(t)); cross.removeAttribute('hidden');
    tip.innerHTML = `<b>${dow(t)} ${hm(t)}</b>` + all.map(a => ({a, q: near(a, t)})).filter(o => o.q).map(({a, q}) => `<div><i style="background:${a.s.color}"></i>${esc(a.s.name)} <b>${val(a, q)}</b></div>`).join('');
    tip.hidden = false;
    const tw = tip.offsetWidth;
    tip.style.left = `${Math.max(0, Math.min(W - tw, X(t) > W / 2 ? X(t) - tw - 10 : X(t) + 10))}px`;
  };
  const hide = () => { tip.hidden = true; cross.setAttribute('hidden', ''); };
  const root = el.querySelector('svg');
  const move = e => { const r = root.getBoundingClientRect(), t = x0 + ((e.clientX - r.left) - L) / w * (x1 - x0); let b = 0; times.forEach((q, i) => { if (Math.abs(q - t) < Math.abs(times[b] - t)) b = i; }); show(b); };
  root.onpointermove = move; root.onpointerdown = move; root.onpointerleave = e => { if (e.pointerType === 'mouse') hide(); }; root.onblur = hide;
  root.onkeydown = e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); show(tip.hidden ? times.length - 1 : at + (e.key === 'ArrowLeft' ? -1 : 1)); } else if (e.key === 'Escape') hide(); };
  el.querySelector('.tbl').ontoggle = e => {
    if (e.target.open && !e.target.querySelector('table')) e.target.insertAdjacentHTML('beforeend', `<div class="scroll"><table><thead><tr><th>Time</th>${all.map(a => `<th>${esc(a.s.name)}</th>`).join('')}</tr></thead><tbody>${
      times.map(t => `<tr><th>${dow(t)} ${hm(t)}</th>${all.map(a => `<td>${val(a, a.pts.find(q => q[0] === t))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
  };
}
export const legend = items => `<div class="legend">${items.map(([n, c, k]) => `<span><i class="${k || ''}" style="--c:${c}"></i>${esc(n)}</span>`).join('')}</div>`;

export function compass(d, speed, unitName, arc, dots = []) {
  const P = (a, r) => [Math.sin(a * Math.PI / 180) * r, -Math.cos(a * Math.PI / 180) * r].map(v => v.toFixed(1)).join(' ');
  let s = '';
  for (let a = 0; a < 360; a += 10) s += `<path class="${a % 90 ? a % 30 ? 't1' : 't2' : 't3'}" d="M${P(a, 88)}L${P(a, a % 30 ? 84 : 80)}"/>`;
  if (arc && arc.width > 0) s += `<path class="arc" d="M${P(arc.from, 88)}A88 88 0 ${arc.width > 180 ? 1 : 0} 1 ${P(arc.from + arc.width, 88)}"/>`;
  s += ['N', 'E', 'S', 'W'].map((c, i) => `<text class="card" x="${P(i * 90, 69).split(' ')[0]}" y="${+P(i * 90, 69).split(' ')[1] + 5}">${c}</text>`).join('');
  dots.forEach(a => { const [x, y] = P(a, 97).split(' '); s += `<circle class="md" cx="${x}" cy="${y}" r="4.5"/>`; });
  if (d != null) s += `<path class="needle" transform="rotate(${d})" d="M0-76 8-100 0-94-8-100z"/>`;
  return `<svg class="compass" viewBox="-103 -103 206 206" aria-hidden="true">${s}<text class="big${String(speed).length > 2 ? ' lg' : ''}" y="${String(speed).length > 2 ? 12 : 16}">${speed}</text><text class="unit" y="36">${unitName}</text></svg>`;
}

// The Live dial: a large arrow blowing the way the wind blows, with the speed at its heart.
// trail: [[direction, opacity]] of earlier readings; ghost: the forecast direction.
export function windDial(d, speed, unitName, arc, trail = [], ghost = null) {
  const at = (a, r) => [Math.sin(a * Math.PI / 180) * r, -Math.cos(a * Math.PI / 180) * r].map(v => +v.toFixed(1)), P = (a, r) => at(a, r).join(' ');
  let s = '<circle class="face" r="92"/>';
  for (let a = 0; a < 360; a += 10) s += `<path class="${a % 90 ? a % 30 ? 't1' : 't2' : 't3'}" d="M${P(a, 92)}L${P(a, a % 30 ? 88 : 84)}"/>`;
  if (arc && arc.width > 0) s += `<path class="arc" d="M${P(arc.from, 92)}A92 92 0 ${arc.width > 180 ? 1 : 0} 1 ${P(arc.from + arc.width, 92)}"/>`;
  ['N', 'E', 'S', 'W'].forEach((c, i) => { const [x, y] = at(i * 90, 108); s += `<text class="card" x="${x}" y="${y + 5.5}">${c}</text>`; });
  trail.forEach(([a, o]) => { const [x, y] = at(a, 92); s += `<circle class="tr" cx="${x}" cy="${y}" r="4.5" opacity="${o.toFixed(2)}"/>`; });
  if (d != null) s += `<path class="wind" transform="rotate(${d})" d="M-15-82 0-72 15-82V20H42L0 82-42 20H-15z"/>`;
  if (ghost != null) s += `<path class="ghost" transform="rotate(${ghost})" d="M0-78 10-104 0-97-10-104z"/>`;
  const n = String(speed).length;
  return `<svg class="compass dialw" viewBox="-120 -120 240 240" aria-hidden="true">${s}<circle class="hub" r="42"/><text class="big" y="${n > 2 ? 9 : 13}" style="font-size:${n > 2 ? 36 : 50}px">${speed}</text><text class="unit" y="29">${unitName}</text></svg>`;
}
