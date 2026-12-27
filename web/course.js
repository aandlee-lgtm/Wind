// The race course: a standard shape, marks tapped on the map, or marks traced over a picture of it.
// The picture never leaves this device. Only leg bearings and lengths go to the server.
import {S, D, save, $, $$, esc, deg, delta, km, arrow, spd, unit, point, hm} from './core.js';
import {leaflet} from './map.js';
import {press, sheet, closeSheet} from './look.js';
import {twoTone} from './twotone.js';
import {readPos, showPos} from './position.js';

const RAD = Math.PI / 180, NM = 1.852;
export const BOATS = {dinghy: 'Dinghy, no spinnaker', skiff: 'Skiff or fast dinghy with gennaker', cat: 'Catamaran', sports: 'Sports boat or small keelboat', yacht: 'Yacht, 30 to 45 ft'};
const SHAPES = {wl: 'Windward–leeward', tri: 'Triangle', oly: 'Triangle, then windward–leeward'};
const BLANK = {kind: 'map', type: 'wl', laps: 2, top: false, len: 1, bear: null, gun: null, mins: null, line: null, line_m: null, north: false, map: {pts: [], seq: [], base: 0}, pic: {pts: [], seq: []}};
export const course = () => ({...BLANK, ...(S.courses?.[S.club] || {})});
const put = patch => save({courses: {...S.courses, [S.club]: {...course(), ...patch}}});
export const gun = () => course().gun || S.plan.start;

// Compass variation, degrees east. When it is set, every bearing on this tab is typed and shown magnetic.
const vari = () => +S.vari || 0;
const turn = d => ((d % 360) + 360) % 360;
export const brg = t => t == null ? '–' : `${deg(t - vari())}${vari() ? 'M' : 'T'}`;
const toTrue = d => turn(+d + vari());

const between = (a, b) => [turn(Math.atan2((b[1] - a[1]) * Math.cos((a[0] + b[0]) / 2 * RAD), b[0] - a[0]) / RAD), km({lat: a[0], lon: a[1]}, {lat: b[0], lon: b[1]}) / NM];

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
  if (c.kind === 'map') return {rel: false, legs: pairs.map(([a, b]) => between(a, b))};
  const raw = pairs.map(([a, b]) => [turn(Math.atan2(b[0] - a[0], a[1] - b[1]) / RAD), Math.hypot(b[0] - a[0], b[1] - a[1])]);
  const base = c.north ? 0 : (c.bear == null ? 0 : toTrue(c.bear)) - raw[0][0];
  return {rel: !c.north && c.bear == null, legs: raw.map(([b, d]) => [turn(b + base), d / raw[0][1] * c.len])};
}
export const lineTrue = () => { const l = course().line; return l == null ? null : toTrue(l); };
export const describe = () => { const c = course(); return c.kind === 'std' ? `${SHAPES[c.type]}${c.type === 'oly' ? '' : `, ${c.laps} ${c.laps > 1 ? 'laps' : 'lap'}`}, ${c.len} nm first leg` : c.kind === 'map' ? 'Marks from the club map' : 'Traced from a picture'; };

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
// On the map a place is [lat, lon, name]. The first `base` places are kept from earlier courses, sailed or not.
const add = (kind, p) => { const m = course()[kind]; if (m.seq.length > 30) return; put({[kind]: {...m, pts: [...m.pts, p], seq: [...m.seq, m.pts.length]}}); };
const again = (kind, i) => { const m = course()[kind]; if (m.seq.at(-1) !== i && m.seq.length <= 30) put({[kind]: {...m, seq: [...m.seq, i]}}); };
const move = (kind, i, p) => { const m = course()[kind]; put({[kind]: {...m, pts: m.pts.map((q, n) => n === i ? [...p, ...q.slice(2)] : q)}}); };
const undo = kind => { const m = course()[kind], seq = m.seq.slice(0, -1), pts = [...m.pts], keep = Math.max(m.base || 0, Math.max(-1, ...seq) + 1); while (pts.length > keep && !pts.at(-1)[2]) pts.pop(); put({[kind]: {...m, pts, seq}}); };
const remove = i => { const m = course().map; put({map: {pts: m.pts.filter((_, n) => n !== i), seq: m.seq.filter(n => n !== i).map(n => n > i ? n - 1 : n).filter((n, k, a) => n !== a[k - 1]), base: m.base > i ? m.base - 1 : m.base}}); };
const label = (m, i) => m.seq.map((n, k) => n === i ? k ? k : 'S' : null).filter(x => x != null).join(' ');
const told = (m, kind) => m.seq.length > 1 ? `${m.seq.length - 1} ${m.seq.length > 2 ? 'legs' : 'leg'}. Tap the next mark. Tap one again to round it again, drag to move it${kind === 'map' ? ', hold to name or remove it' : ''}. The last is the finish.`
  : m.seq.length ? `Now tap the first mark.${kind === 'map' && breeze ? ' The dashed line runs straight into the forecast wind.' : ''}`
  : kind === 'map' && m.pts.length ? 'Tap your start: a mark you kept, or a new spot.' : kind === 'map' ? 'Tap the water where you start.' : 'Tap where you start.';
const title = (m, i) => m.pts[i][2] || (!label(m, i) ? 'Kept mark' : m.seq[0] === i ? 'Start' : `Mark ${label(m, i)}`);

// The plan above the editor appears and changes height as marks go in. Keep what is under the finger where it is.
export function steady(fn) {
  const e = $('#ed'), hold = e?.closest('details').open && (scrollY > 0 || laying) && ($('#tsv') || $('#cm') || e), y = hold && hold.getBoundingClientRect().top;
  fn();
  if (hold && hold.isConnected) scrollBy(0, hold.getBoundingClientRect().top - y);
}

let cmap = null, group = null, base = null, breeze = null, repaint = null, raceOpen = false, laying = false;
export const leave = () => { cmap?.remove(); cmap = group = repaint = null; laying = false; };
// The forecast wind at the start, drawn in the corner of the map. Null when there is none.
export function setWind(w) { breeze = w; repaint?.(); }
// Clubs stand on land, so the map opens on the water off the club.
const home = () => cmap.setView(D.state.clubs[S.club].water, 13, {animate: false});

const field = (n, l, v, extra = '') => `<label>${l}<input name="${n}" value="${esc(v ?? '')}" ${extra}></label>`;
const number = (n, l, v, lo, hi, step = 1) => field(n, l, v, `type="number" inputmode="decimal" min="${lo}" max="${hi}" step="${step}"`);
const opts = (o, v) => Object.entries(o).map(([k, l]) => `<option value="${k}" ${String(v) === k ? 'selected' : ''}>${l}</option>`).join('');
const KINDS = [['map', 'Club map', 'Tap where the marks are'], ['std', 'Standard', 'Pick a shape and a length'], ['pic', 'Picture', 'Trace a photo or screenshot']];

// Draws the editor into el and calls changed() after every edit.
export function editor(el, changed) {
  leave();
  const c = course(), edit = patch => { put(patch); changed(); };
  const compass = vari() ? 'magnetic' : 'true', bear = number('bear', `First leg bearing, ° ${compass}`, c.bear, 0, 360).replace('<input', '<input placeholder="Into the wind"');
  const pane = c.kind === 'std' ? `<label>Course<select name="type">${opts(SHAPES, c.type)}</select></label>${c.type === 'oly' ? '' : `<label>Laps<select name="laps">${opts({1: 1, 2: 2, 3: 3, 4: 4, 5: 5}, c.laps)}</select></label>`}${number('len', 'First leg length, nm', c.len, 0.05, 50, 0.05)}${bear}${c.type === 'wl' ? `<label>Finish<select name="top">${opts({false: 'At the bottom, downwind', true: 'At the top, upwind'}, c.top)}</select></label>` : ''}`
    : c.kind === 'pic' ? `<label class="file">${picture() ? 'Change the picture' : 'Choose or take a picture'}<input type="file" accept="image/*" id="cf"></label>${picture() ? `<label>Direction in the picture<select name="north">${opts({false: 'Not to compass, just a diagram', true: 'North is at the top'}, c.north)}</select></label>${number('len', 'First leg length, nm', c.len, 0.05, 50, 0.05)}${c.north ? '' : bear}` : ''}` : '';
  const marks = c.kind === 'map' || c.kind === 'pic' && picture();
  el.innerHTML = `<div class="kinds" role="group" aria-label="How to enter the course">${KINDS.map(([k, l, s]) => `<button type="button" data-kind="${k}" aria-pressed="${c.kind === k}"><b>${l}</b><small>${s}</small></button>`).join('')}</div>
    ${c.kind ? `<form id="ce"><div class="controls">${pane}</div>${marks ? `<p class="read"><span id="mh" role="status">${told(c[c.kind], c.kind)}</span><span class="bar"><button type="button" id="mu">Undo</button><button type="button" id="mc">Clear</button></span></p>${c.kind === 'map' ? `<div class="cmw"><div id="cm" role="application" aria-label="Map around ${esc(D.state.club_name)} for placing marks. Marks can also be added by position below."></div><div id="cw" hidden></div></div><div class="bar mks" id="ml" role="group" aria-label="Marks"></div>` : `<div class="trace"><img alt="Your course picture" src="${picture().src}"><svg id="tsv" role="application" aria-label="Tap to place marks on the picture"></svg></div>`}` : ''}<p class="dim" id="cn"></p>
    <details class="fold race0" ${raceOpen ? 'open' : ''}><summary><h3>Your race <small id="rs"></small></h3></summary><div class="controls">${field('gun', 'Start time', gun(), 'type="time" required')}<label>Boat<select name="boat">${opts(BOATS, S.boat || 'dinghy')}</select></label>${number('mins', 'Usual race time, min', c.mins, 5, 1440)}${number('line', `Start line, boat to pin, ° ${compass}`, c.line, 0, 360)}${number('line_m', 'Line length, m', c.line_m, 10, 5000)}${number('vari', 'Compass variation, ° east', S.vari || '', -30, 30, 0.1)}</div>
    <p class="dim">Only the start time and boat are needed. Your usual race time corrects the boat speed, which is a rough guess otherwise. For the line, stand at the committee boat and take a bearing to the pin. To use compass bearings, enter the variation from your chart: east is plus, west is minus. Left empty, bearings are true.</p></details><div class="bar"><button type="button" id="cd1">Show my strategy</button></div></form>` : ''}`;
  $$('[data-kind]', el).forEach(b => b.onclick = () => { put({kind: b.dataset.kind}); editor(el, changed); changed(); });
  const f = $('#ce', el);
  if (!f) return;
  const sum = () => { $('#rs', el).textContent = `${gun()} start, ${BOATS[S.boat || 'dinghy'].toLowerCase()}`; };
  sum(); $('.race0', el).ontoggle = e => { raceOpen = e.target.open; };
  const note = t => { $('#cn', el).textContent = t; };
  f.onsubmit = e => e.preventDefault();
  f.onchange = e => {
    const {name, value, validity} = e.target;
    if (!name) return;
    if (!validity.valid) { e.target.reportValidity(); return; }
    if (name === 'boat') { save({boat: value}); sum(); changed(); return; }
    if (name === 'vari') { save({vari: value === '' ? null : +value}); editor(el, changed); changed(); return; }
    if ((name === 'gun' || name === 'len') && !value) return;
    edit({[name]: name === 'top' || name === 'north' ? value === 'true' : name === 'type' || name === 'gun' ? value : value === '' ? null : +value});
    sum();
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
  const after = () => { laying = true; redraw(); steady(() => { $('#mh', el).textContent = told(course()[kind], kind); list(); }); changed(); };
  $('#mu', el).onclick = () => { undo(kind); after(); };
  $('#mc', el).onclick = () => {
    const m = course()[kind];
    if (kind === 'map' && m.seq.length) put({map: {...m, seq: [], base: m.pts.length}});
    else if (kind === 'map' && !confirm(`Remove all ${m.pts.length} marks from the ${D.state.club_short} map?`)) return;
    else put({[kind]: {pts: [], seq: [], base: 0}});
    after();
  };
  function list() {
    const m = course()[kind], c = $('#mc', el);
    $('#mu', el).disabled = !m.seq.length; c.disabled = !m.pts.length;
    if (kind !== 'map') return;
    c.textContent = m.seq.length || !m.pts.length ? 'New course' : 'Remove all';
    $('#ml', el).innerHTML = m.pts.map((_, i) => `<button type="button" class="chip" data-mk="${i}">${label(m, i) && m.pts[i][2] ? `<b>${label(m, i)}</b> ` : ''}${esc(title(m, i))}</button>`).join('') + '<button type="button" class="chip" id="mp">Add by position</button><button type="button" class="chip" id="mz">Back to club</button>' + `<button type="button" class="chip" id="mt0" aria-pressed="${!!S.detail}">Streets and buoys</button>`;
    $('#mt0', el).onclick = e => { save({detail: !S.detail}); e.currentTarget.setAttribute('aria-pressed', !!S.detail); if (cmap) drawBase(); };
    $$('[data-mk]', el).forEach(b => b.onclick = () => sheet(markPage(+b.dataset.mk)));
    $('#mp', el).onclick = () => sheet(markPage(null));
    $('#mz', el).onclick = () => { if (cmap) home(); };
  }
  // One mark: its name, its position as typed from the sailing instructions, and what to do with it.
  function markPage(i) { return () => {
    const m = course().map, p = i == null ? null : m.pts[i], was = p ? showPos(p) : '', club = D.state.clubs[S.club];
    return {title: p ? esc(title(m, i)) : 'Add a mark by position', sub: p ? `${(km(club, {lat: p[0], lon: p[1]}) / NM).toFixed(2)} nm from ${esc(D.state.club_short)}` : 'From the sailing instructions or your GPS',
      html: `<form id="mf0"><div class="controls"><label>Name, if it has one<input name="nm" maxlength="24" autocomplete="off" value="${esc(p?.[2] || '')}"></label><label class="wide">Position<input name="ps" autocomplete="off" value="${esc(was)}" placeholder="35 01.250 S 138 30.500 E"></label></div><p class="dim" id="me" role="alert">Degrees and minutes, or decimal degrees. The map datum is WGS84, as on a GPS.</p>
        <div class="bar"><button type="submit">${p ? 'Save' : 'Add to the course'}</button>${p ? `<button type="button" id="mn" ${m.seq.at(-1) === i || m.seq.length > 30 ? 'disabled' : ''}>${m.seq.length ? 'Sail to it next' : 'Start here'}</button><button type="button" id="mr">Remove</button>` : ''}</div></form>`,
      after: d => {
        const f = $('#mf0', d), done = () => { closeSheet(); after(); };
        f.onsubmit = e => {
          e.preventDefault();
          const name = f.nm.value.trim(), text = f.ps.value.trim(), q = p && text === was ? p : readPos(text), far = q && km(club, {lat: q[0], lon: q[1]});
          if (!q || far > 100) { $('#me', d).textContent = q ? `That is ${Math.round(far)} km from ${D.state.club_short}. Check the numbers.` : 'That could not be read. Try 35 01.250 S 138 30.500 E.'; f.ps.focus(); return; }
          const at = [q[0], q[1], ...(name ? [name] : [])];
          if (p) put({map: {...course().map, pts: course().map.pts.map((z, n) => n === i ? at : z)}});
          else if (m.seq.length > 30) { $('#me', d).textContent = 'The course already has 30 legs, the most it can hold.'; return; }
          else add('map', at);
          done(); cmap?.panInside(at.slice(0, 2), {padding: [50, 50]});
        };
        if (p) { $('#mn', d).onclick = () => { again('map', i); done(); }; $('#mr', d).onclick = () => { remove(i); done(); }; }
      }};
  }; }
  list();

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
  function drawBase() {
    const L = window.L, url = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', o = {maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'};
    base.clearLayers();
    if (!S.detail) { twoTone(L, url, o).addTo(base); return; }
    L.tileLayer(url, o).addTo(base);
    L.tileLayer('https://tiles.openseamap.org/seamark/{z}/{x}/{y}.png', {maxZoom: 18, attribution: 'Sea marks © <a href="https://www.openseamap.org/">OpenSeaMap</a>'}).addTo(base);
  }
  function drawMap() {
    const w = $('#cw', el);
    w.hidden = !breeze;
    if (breeze) w.innerHTML = `${arrow(breeze.dir, 30)}<span><b>${spd(breeze.wind)} ${unit()} ${point(breeze.dir)}</b><small>forecast ${hm(breeze.t)}</small></span>`;
    if (!cmap) return;
    const L = window.L, m = course().map, at = n => m.pts[n].slice(0, 2), seen = new Set();
    group.clearLayers();
    if (breeze && m.seq.length === 1) { const [la, lo] = at(m.seq[0]), a = breeze.dir * RAD, d = 1.5 / 60; L.polyline([[la, lo], [la + d * Math.cos(a), lo + d * Math.sin(a) / Math.cos(la * RAD)]], {className: 'upw', interactive: false}).addTo(group); }
    L.polyline(m.seq.map(at), {className: 'crl', interactive: false}).addTo(group);
    // Length and bearing on each leg with room for it. A leg sailed both ways is labelled once, in the first direction.
    m.seq.slice(1).forEach((n, k) => {
      const o = m.seq[k], id = [o, n].sort().join(), a = at(o), b = at(n);
      if (seen.has(id) || cmap.latLngToLayerPoint(a).distanceTo(cmap.latLngToLayerPoint(b)) < 105) return;
      seen.add(id);
      const [t, d] = between(a, b);
      L.marker([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], {interactive: false, keyboard: false, icon: L.divIcon({className: 'clg', html: `${d.toFixed(2)} nm<br>${brg(t)}`, iconSize: [58, 30], iconAnchor: [29, 15]})}).addTo(group);
    });
    m.pts.forEach((p, i) => {
      const l = label(m, i), k = L.marker(at(i), {draggable: true, title: title(m, i), icon: L.divIcon({className: `cmk ${l ? '' : 'off'}`, html: `<span data-i="${i}">${l.length > 5 ? `${l.split(' ')[0]}–${l.split(' ').at(-1)}` : l || '+'}</span>${p[2] ? `<em>${esc(p[2])}</em>` : ''}`, iconSize: [36, 36], iconAnchor: [18, 18]})}).addTo(group);
      k.on('click', () => { again('map', i); after(); });
      k.on('dragend', () => { const q = k.getLatLng(); move('map', i, [+q.lat.toFixed(5), +q.lng.toFixed(5)]); after(); });
    });
  }
  repaint = () => { drawMap(); $('#mh', el).textContent = told(course().map, 'map'); };
  press($('.cmw', el), '.cmk', b => sheet(markPage(+$('[data-i]', b).dataset.i)));
  drawMap();
  leaflet().then(L => {
    const box = $('#cm', el);
    if (!box || cmap) return;
    const club = D.state.clubs[S.club], pts = course().map.pts;
    cmap = L.map(box, {maxZoom: 17, minZoom: 8});
    cmap.attributionControl.setPrefix(false);
    if (pts.length > 1) cmap.fitBounds(pts.map(p => p.slice(0, 2)), {padding: [45, 45], maxZoom: 16}); else home();
    base = L.layerGroup().addTo(cmap); drawBase();
    L.marker([club.lat, club.lon], {interactive: false, keyboard: false, icon: L.divIcon({className: 'mk club own', html: esc(club.short), iconSize: [64, 30], iconAnchor: [32, 15]})}).addTo(cmap);
    L.control.scale({imperial: false, position: 'topleft'}).addTo(cmap);
    group = L.layerGroup().addTo(cmap);
    cmap.on('click', e => { add('map', [+e.latlng.lat.toFixed(5), +e.latlng.lng.toFixed(5)]); after(); });
    cmap.on('zoomend', drawMap);
    drawMap();
  }).catch(() => note('The map could not load. Use a standard course instead.'));
}
// The map measures itself when drawn, so tell it when its panel opens.
export const settle = () => cmap?.invalidateSize();
