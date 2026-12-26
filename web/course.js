// The race course: a standard shape, marks tapped on the map, or marks traced over a picture of it.
// The picture never leaves this device. Only leg bearings and lengths go to the server.
import {S, D, save, $, $$, esc, deg, delta, km} from './core.js';
import {leaflet} from './map.js';

const RAD = Math.PI / 180, NM = 1.852;
export const BOATS = {dinghy: 'Dinghy, no spinnaker', skiff: 'Skiff or fast dinghy with gennaker', cat: 'Catamaran', sports: 'Sports boat or small keelboat', yacht: 'Yacht, 30 to 45 ft'};
const SHAPES = {wl: 'Windward–leeward', tri: 'Triangle', oly: 'Triangle, then windward–leeward'};
const BLANK = {kind: null, type: 'wl', laps: 2, top: false, len: 1, bear: null, gun: null, mins: null, line: null, line_m: null, north: false, map: {pts: [], seq: []}, pic: {pts: [], seq: []}};
export const course = () => ({...BLANK, ...(S.courses?.[S.club] || {})});
const put = patch => save({courses: {...S.courses, [S.club]: {...course(), ...patch}}});
export const gun = () => course().gun || S.plan.start;

// Compass variation, degrees east. When it is set, every bearing on this tab is typed and shown magnetic.
const vari = () => +S.vari || 0;
const turn = d => ((d % 360) + 360) % 360;
export const brg = t => t == null ? '–' : `${deg(t - vari())}${vari() ? 'M' : 'T'}`;
const toTrue = d => turn(+d + vari());

// Legs as [bearing, nautical miles]. rel: 0 is straight into the wind at the start.
export function legs() {
  const c = course();
  if (!c.kind) return null;
  if (c.kind === 'std') {
    const L = c.len, r = L / Math.SQRT2, tri = [[0, L], [225, r], [135, r]], lap = [[0, L], [180, L]];
    let out = [...Array(c.laps)].flatMap(() => c.type === 'wl' ? lap : tri);
    if (c.type === 'wl' && c.top) out = out.slice(0, -1);
    if (c.type === 'oly') out = [...tri, ...lap, [0, L]];
    return {rel: c.bear == null, legs: out.map(([b, d]) => [turn(b + (c.bear == null ? 0 : toTrue(c.bear))), d])};
  }
  const {pts, seq} = c[c.kind], pairs = seq.slice(1).map((n, i) => [pts[seq[i]], pts[n]]);
  if (!pairs.length) return null;
  if (c.kind === 'map') return {rel: false, legs: pairs.map(([a, b]) => { const A = {lat: a[0], lon: a[1]}, B = {lat: b[0], lon: b[1]}; return [turn(Math.atan2((b[1] - a[1]) * Math.cos((a[0] + b[0]) / 2 * RAD), b[0] - a[0]) / RAD), km(A, B) / NM]; })};
  const raw = pairs.map(([a, b]) => [turn(Math.atan2(b[0] - a[0], a[1] - b[1]) / RAD), Math.hypot(b[0] - a[0], b[1] - a[1])]);
  const base = c.north ? 0 : (c.bear == null ? 0 : toTrue(c.bear)) - raw[0][0];
  return {rel: !c.north && c.bear == null, legs: raw.map(([b, d]) => [turn(b + base), d / raw[0][1] * c.len])};
}
export const lineTrue = () => { const l = course().line; return l == null ? null : toTrue(l); };
export const describe = () => { const c = course(); return c.kind === 'std' ? `${SHAPES[c.type]}${c.type === 'oly' ? '' : `, ${c.laps} ${c.laps > 1 ? 'laps' : 'lap'}`}, ${c.len} nm first leg` : c.kind === 'map' ? 'Marks set on the map' : 'Traced from a picture'; };

// ---- the picture, kept on the device
const PIC = 'hrw-pic';
let memo = null;
const picture = () => { if (memo?.club === S.club) return memo; try { const p = JSON.parse(localStorage[PIC] || 'null'); return p?.club === S.club ? memo = p : null; } catch { return null; } };
async function readPicture(file) {
  const b = await createImageBitmap(file), f = Math.min(1, 1400 / Math.max(b.width, b.height));
  const c = Object.assign(document.createElement('canvas'), {width: Math.round(b.width * f), height: Math.round(b.height * f)}), g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(b, 0, 0, c.width, c.height); b.close();
  memo = {club: S.club, src: c.toDataURL('image/jpeg', 0.8), w: c.width, h: c.height};
  try { localStorage[PIC] = JSON.stringify(memo); return true; } catch { return false; }
}

// ---- marks, the same for map and picture: places, and the order they are sailed
const add = (kind, p) => { const m = course()[kind]; if (m.seq.length > 30) return; put({[kind]: {pts: [...m.pts, p], seq: [...m.seq, m.pts.length]}}); };
const again = (kind, i) => { const m = course()[kind]; if (m.seq.at(-1) !== i && m.seq.length <= 30) put({[kind]: {...m, seq: [...m.seq, i]}}); };
const move = (kind, i, p) => { const m = course()[kind]; put({[kind]: {...m, pts: m.pts.map((q, n) => n === i ? p : q)}}); };
const undo = kind => { const m = course()[kind], seq = m.seq.slice(0, -1); put({[kind]: {pts: m.pts.slice(0, Math.max(-1, ...seq) + 1), seq}}); };
const label = (m, i) => m.seq.map((n, k) => n === i ? k ? k : 'S' : null).filter(x => x != null).join(' ');
const told = m => m.seq.length < 2 ? (m.seq.length ? 'Now tap the first mark.' : 'Tap where you start.') : `${m.seq.length - 1} ${m.seq.length > 2 ? 'legs' : 'leg'}. Tap the next mark. Tap one again to round it again, or drag to move it. The last is the finish.`;

// The plan above the editor changes height as marks go in. Keep what is under the finger where it is.
export function steady(fn) {
  const e = $('#ed'), hold = e?.closest('details').open && scrollY > 0 && ($('#tsv') || $('#cm') || e), y = hold && hold.getBoundingClientRect().top;
  fn();
  if (hold && hold.isConnected) scrollBy(0, hold.getBoundingClientRect().top - y);
}

let cmap = null, group = null;
export const leave = () => { cmap?.remove(); cmap = group = null; };

const field = (n, l, v, extra = '') => `<label>${l}<input name="${n}" value="${esc(v ?? '')}" ${extra}></label>`;
const number = (n, l, v, lo, hi, step = 1) => field(n, l, v, `type="number" inputmode="decimal" min="${lo}" max="${hi}" step="${step}"`);
const opts = (o, v) => Object.entries(o).map(([k, l]) => `<option value="${k}" ${String(v) === k ? 'selected' : ''}>${l}</option>`).join('');
const KINDS = [['std', 'Standard course', 'Pick a shape and a length'], ['map', 'Marks on the map', 'Tap where they are laid'], ['pic', 'Picture of the course', 'Trace a photo or screenshot']];

// Draws the editor into el and calls changed() after every edit.
export function editor(el, changed) {
  leave();
  const c = course(), edit = patch => { put(patch); changed(); };
  const compass = vari() ? 'magnetic' : 'true', bear = number('bear', `First leg bearing, ° ${compass}`, c.bear, 0, 360).replace('<input', '<input placeholder="Into the wind"');
  const pane = c.kind === 'std' ? `<label>Course<select name="type">${opts(SHAPES, c.type)}</select></label>${c.type === 'oly' ? '' : `<label>Laps<select name="laps">${opts({1: 1, 2: 2, 3: 3, 4: 4, 5: 5}, c.laps)}</select></label>`}${number('len', 'First leg length, nm', c.len, 0.05, 50, 0.05)}${bear}${c.type === 'wl' ? `<label>Finish<select name="top">${opts({false: 'At the bottom, downwind', true: 'At the top, upwind'}, c.top)}</select></label>` : ''}`
    : c.kind === 'pic' ? `<label class="file">${picture() ? 'Change the picture' : 'Choose or take a picture'}<input type="file" accept="image/*" id="cf"></label>${picture() ? `<label>Direction in the picture<select name="north">${opts({false: 'Not to compass, just a diagram', true: 'North is at the top'}, c.north)}</select></label>${number('len', 'First leg length, nm', c.len, 0.05, 50, 0.05)}${c.north ? '' : bear}` : ''}` : '';
  const marks = c.kind === 'map' || c.kind === 'pic' && picture();
  el.innerHTML = `<div class="kinds" role="group" aria-label="How to enter the course">${KINDS.map(([k, l, s]) => `<button type="button" data-kind="${k}" aria-pressed="${c.kind === k}"><b>${l}</b><small>${s}</small></button>`).join('')}</div>
    ${c.kind ? `<form id="ce"><div class="controls">${pane}</div>${marks ? `<p class="read"><span id="mh">${told(c[c.kind])}</span><span class="bar"><button type="button" id="mu">Undo</button><button type="button" id="mc">Clear</button></span></p>${c.kind === 'map' ? '<div id="cm" role="application" aria-label="Map for placing marks"></div>' : `<div class="trace"><img alt="Your course picture" src="${picture().src}"><svg id="tsv" role="application" aria-label="Tap to place marks on the picture"></svg></div>`}` : ''}<p class="dim" id="cn"></p>
    <h3>Your race</h3><div class="controls">${field('gun', 'Start time', gun(), 'type="time" required')}<label>Boat<select name="boat">${opts(BOATS, S.boat || 'dinghy')}</select></label>${number('mins', 'Usual race time, min', c.mins, 5, 1440)}${number('line', `Start line, boat to pin, ° ${compass}`, c.line, 0, 360)}${number('line_m', 'Line length, m', c.line_m, 10, 5000)}${number('vari', 'Compass variation, ° east', S.vari || '', -30, 30, 0.1)}</div>
    <p class="dim">Only the start time and boat are needed. Your usual race time corrects the boat speed, which is a rough guess otherwise. For the line, stand at the committee boat and take a bearing to the pin. To use compass bearings, enter the variation from your chart: east is plus, west is minus. Left empty, bearings are true.</p><div class="bar"><button type="button" id="cd1">Show my strategy</button></div></form>` : ''}`;
  $$('[data-kind]', el).forEach(b => b.onclick = () => { put({kind: b.dataset.kind}); editor(el, changed); changed(); });
  const f = $('#ce', el);
  if (!f) return;
  const note = t => { $('#cn', el).textContent = t; };
  f.onsubmit = e => e.preventDefault();
  f.onchange = e => {
    const {name, value, validity} = e.target;
    if (!name) return;
    if (!validity.valid) { e.target.reportValidity(); return; }
    if (name === 'boat') { save({boat: value}); changed(); return; }
    if (name === 'vari') { save({vari: value === '' ? null : +value}); editor(el, changed); changed(); return; }
    if ((name === 'gun' || name === 'len') && !value) return;
    edit({[name]: name === 'top' || name === 'north' ? value === 'true' : name === 'type' || name === 'gun' ? value : value === '' ? null : +value});
    if (name === 'type' || name === 'north') { editor(el, changed); $(`[name=${name}]`, el)?.focus(); }
  };
  if ($('#cf', el)) $('#cf', el).onchange = async e => {
    const file = e.target.files[0];
    if (!file) return;
    try { const kept = await readPicture(file); put({pic: {pts: [], seq: []}}); editor(el, changed); if (!kept) note('This picture is too big to keep on the device. It will be gone when you close the app, but the marks stay.'); changed(); }
    catch { note('That file could not be opened as a picture. Try a JPEG, PNG or a screenshot.'); }
  };
  if (!marks) return;
  const kind = c.kind, redraw = kind === 'map' ? drawMap : drawTrace;
  const after = () => { redraw(); steady(() => { $('#mh', el).textContent = told(course()[kind]); }); changed(); };
  $('#mu', el).onclick = () => { undo(kind); after(); };
  $('#mc', el).onclick = () => { put({[kind]: {pts: [], seq: []}}); after(); };

  function drawTrace() {
    const p = picture(), svg = $('#tsv', el), m = course().pic, W = 1000, H = W * p.h / p.w, at = q => [q[0] * W, q[1] * W];
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    const px = W / (svg.clientWidth || 360), r = 15 * px;
    svg.innerHTML = `<polyline points="${m.seq.map(n => at(m.pts[n]).join()).join(' ')}" style="stroke-width:${3 * px}"/>${m.pts.map((q, i) => { const [x, y] = at(q); return `<g data-i="${i}"><circle cx="${x}" cy="${y}" r="${r * 1.45}" class="hit"/><circle cx="${x}" cy="${y}" r="${r}"/><text x="${x}" y="${y + 5 * px}" style="font-size:${Math.min(14, 38 / Math.max(2, label(m, i).length)) * px}px">${label(m, i)}</text></g>`; }).join('')}`;
  }
  if (kind === 'pic') {
    const svg = $('#tsv', el), spot = e => { const b = svg.getBoundingClientRect(); return [Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)), Math.min(b.height, Math.max(0, e.clientY - b.top)) / b.width]; };
    let held = null, far = false, sx, sy;
    svg.onpointerdown = e => { const g = e.target.closest('[data-i]'); held = g ? +g.dataset.i : null; far = false; sx = e.clientX; sy = e.clientY; if (g) svg.setPointerCapture(e.pointerId); };
    svg.addEventListener('touchmove', e => { if (held != null) e.preventDefault(); }, {passive: false});  // dragging a mark must not scroll the page
    svg.onpointermove = e => { if (held == null || !far && Math.hypot(e.clientX - sx, e.clientY - sy) < 7) return; far = true; move('pic', held, spot(e)); drawTrace(); };
    svg.onpointercancel = () => { held = null; };
    svg.onpointerup = () => { if (held == null) return; if (!far) again('pic', held); };
    svg.onclick = e => { if (held == null) add('pic', spot(e)); held = null; after(); };
    drawTrace();
    return;
  }
  function drawMap() {
    if (!cmap) return;
    const L = window.L, m = course().map;
    group.clearLayers();
    L.polyline(m.seq.map(n => m.pts[n]), {color: '#12313D', weight: 3, interactive: false}).addTo(group);
    m.pts.forEach((p, i) => {
      const k = L.marker(p, {draggable: true, title: `Mark ${label(m, i)}`, icon: L.divIcon({className: 'cmk', html: label(m, i), iconSize: [34, 34], iconAnchor: [17, 17]})}).addTo(group);
      k.on('click', () => { again('map', i); after(); });
      k.on('dragend', () => { const q = k.getLatLng(); move('map', i, [+q.lat.toFixed(5), +q.lng.toFixed(5)]); after(); });
    });
  }
  leaflet().then(L => {
    const box = $('#cm', el);
    if (!box || cmap) return;
    const club = D.state.clubs[S.club], pts = course().map.pts;
    cmap = L.map(box, {maxZoom: 17, minZoom: 8});
    if (pts.length > 1) cmap.fitBounds(pts, {padding: [40, 40]}); else cmap.setView(pts[0] || [club.lat, club.lon], 14);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'}).addTo(cmap);
    L.control.scale({imperial: false}).addTo(cmap);
    group = L.layerGroup().addTo(cmap);
    cmap.on('click', e => { add('map', [+e.latlng.lat.toFixed(5), +e.latlng.lng.toFixed(5)]); after(); });
    drawMap();
  }).catch(() => note('The map could not load. Use a standard course instead.'));
}
// The map measures itself when drawn, so tell it when its panel opens.
export const settle = () => cmap?.invalidateSize();
