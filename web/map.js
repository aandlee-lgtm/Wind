import {S, D, save, $, $$, esc, hm, when, ago, unit, spd, point, deg, arrow, isStale, now, api, where, color} from './core.js';
import {shown, pickModel} from './now.js';

const LEAFLET = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet';
let lib, map, layer, pinning = false, hour = 0, fields = {};
const layers = {obs: true, model: true, clubs: true};
const load = () => lib ||= new Promise((ok, no) => {
  const c = Object.assign(document.createElement('link'), {rel: 'stylesheet', href: LEAFLET + '.css', integrity: 'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=', crossOrigin: ''});
  const s = Object.assign(document.createElement('script'), {src: LEAFLET + '.js', integrity: 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=', crossOrigin: ''});
  s.onload = () => ok(window.L); s.onerror = () => { lib = null; no(new Error('map')); };
  document.head.append(c, s);
});
export const leave = () => { map?.remove(); map = null; };

export async function render(v) {
  leave();
  const base = Math.floor(now() / 3600) * 3600;
  v.className = 'mapv';
  v.innerHTML = `<div class="controls"><div class="bar">${[['obs', 'Measured'], ['model', 'Model'], ['clubs', 'Clubs']].map(([k, l]) => `<button type="button" class="chip" data-l="${k}" aria-pressed="${layers[k]}">${l}</button>`).join('')}<button type="button" class="chip" id="pin" aria-pressed="false">${S.pin ? 'Move my pin' : 'Set my pin'}</button></div>
    <label class="slide">Model time <b id="ht"></b><input type="range" id="hr" min="0" max="48" value="${hour}"></label></div><div id="map" role="application" aria-label="Map around ${esc(D.state.club_name)}. The table below holds the same readings."></div>
    <section><h2>Readings and model at the same places</h2><div id="mt" class="scroll"></div><p class="dim">Planning context, not a chart. Solid arrows are measured; outlined arrows are model values. Nearby areas can share one 9–25 km model cell, so matching arrows are not local detail.</p>
    <div class="links">${D.state.links.filter(([n]) => /radar|Port Authority|notices|marine forecasts/i.test(n)).map(([n, u]) => `<a href="${esc(u)}" rel="noopener">${esc(n)}</a>`).join('')}</div></section>`;
  const areas = Object.entries(D.state.areas);
  const got = await Promise.allSettled(areas.map(([k]) => api('forecast', {area: k})));
  fields = Object.fromEntries(areas.map(([k], i) => [k, got[i].value]));
  if (!$('#hr')) return;
  const paint = () => {
    const t = base + hour * 3600, at = k => { const m = fields[k]?.models[S.model] || Object.values(fields[k]?.models || {})[0]; return m?.rows.find(r => r.t === t); };
    $('#ht').textContent = `${when(t)}${hour ? '' : ' (this hour)'}`;
    $('#hr').setAttribute('aria-valuetext', when(t));
    $('#mt').innerHTML = `<table class="num"><thead><tr><th>Place</th><th>Type</th><th>Mean, ${unit()}</th><th>Gust</th><th>From</th><th>Time</th></tr></thead><tbody>${shown().map(s => { const o = s.latest; return `<tr><th>${esc(s.name)}</th><td>measured</td>${o ? `<td><b>${spd(o.wind)}</b></td><td>${spd(o.gust)}</td><td>${arrow(o.dir)} ${point(o.dir)} ${deg(o.dir)}</td><td>${when(o.t)}${isStale(s) ? ' stale' : ''}</td>` : '<td colspan="4">No reading</td>'}</tr>`; }).join('')}
      ${areas.map(([k, a]) => { const r = at(k); return `<tr><th>${esc(a.name)}</th><td>model</td>${r ? `<td>${spd(r.wind)}</td><td>${spd(r.gust)}</td><td>${arrow(r.dir)} ${point(r.dir)} ${deg(r.dir)}</td><td>${when(t)}</td>` : '<td colspan="4">Unavailable</td>'}</tr>`; }).join('')}</tbody></table>`;
    if (!map) return;
    const L = window.L; layer.clearLayers();
    const mark = (lat, lon, html, cls, pop, y = 15) => L.marker([lat, lon], {icon: L.divIcon({className: 'mk ' + cls, html, iconSize: [64, 30], iconAnchor: [32, y]}), keyboard: true, title: pop.replace(/<[^>]+>/g, ' ')}).bindPopup(pop).addTo(layer);
    if (layers.model) areas.forEach(([k, a]) => { const r = at(k); if (r) mark(a.lat, a.lon, `${arrow(r.dir, 16)}<b>${spd(r.wind)}</b>`, 'model', `<b>${esc(a.name)}</b><br>Model ${spd(r.wind)} ${unit()}, gust ${spd(r.gust)}, from ${deg(r.dir)}T<br>${when(t)}`, -20); });
    if (layers.obs) shown().forEach(s => { const o = s.latest; mark(s.lat, s.lon, o ? `${arrow(o.dir, 16)}<b>${spd(o.wind)}</b>` : '–', 'obs' + (isStale(s) ? ' old' : ''), `<b>${esc(s.name)}</b><br>${o ? `Measured ${spd(o.wind)} ${unit()}, gust ${spd(o.gust)}, from ${deg(o.dir)}T<br>${when(o.t)}${isStale(s) ? ', stale' : ''}` : 'No reading'}<br>BOM station ${s.bom_id}, ${s.height_m} m<br><a href="#history" data-hist="${s.id}">History</a>`); });
    if (layers.clubs) Object.entries(D.state.clubs).forEach(([k, c]) => mark(c.lat, c.lon, esc(c.short), 'club', `<b>${esc(c.name)}</b><br>${esc(c.place)}, approximate position`));
    if (S.pin) mark(S.pin.lat, S.pin.lon, 'My pin', 'mine', `My planning pin<br>${S.pin.lat.toFixed(3)}, ${S.pin.lon.toFixed(3)}`);
  };
  $('#hr').oninput = e => { hour = +e.target.value; paint(); };
  paint();
  $$('[data-l]', v).forEach(b => b.onclick = () => { layers[b.dataset.l] = !layers[b.dataset.l]; b.setAttribute('aria-pressed', layers[b.dataset.l]); paint(); });
  try {
    const L = await load();
    if (!$('#map')) return;
    const c = D.state.clubs[S.club];
    map = L.map('map', {scrollWheelZoom: false, minZoom: 8, maxZoom: 16});
    if (D.state.venue === 'sydney') map.setView([(c.lat - 33.835) / 2, 151.25], 13);
    else map.fitBounds([[c.lat, c.lon], ...shown().slice(0, 3).map(s => [s.lat, s.lon])], {padding: [40, 40], maxZoom: 13});
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'}).addTo(map);
    layer = L.layerGroup().addTo(map);
    map.on('popupopen', e => { const a = e.popup.getElement().querySelector('[data-hist]'); if (a) a.onclick = () => save({hist: {...S.hist, station: a.dataset.hist}}); });
    map.on('click', e => {
      if (!pinning) return;
      const lat = +e.latlng.lat.toFixed(3), lon = +e.latlng.lng.toFixed(3);
      const {lat: [a, b], lon: [x, y]} = D.state.box;
      if (lat < a || lat > b || lon < x || lon > y) return;
      pinning = false; $('#pin').setAttribute('aria-pressed', 'false'); $('#pin').textContent = 'Move my pin';
      save({pin: {lat, lon}, area: 'pin', principal: null}); dispatchEvent(new Event('hrw-area')); paint();
    });
    $('#pin').onclick = e => { pinning = !pinning; e.target.setAttribute('aria-pressed', pinning); e.target.textContent = pinning ? 'Tap the map' : 'Set my pin'; };
    paint();
  } catch { if ($('#map')) { $('#map').innerHTML = '<p class="empty">Map could not load. The table below has every reading.</p>'; $('#pin').disabled = true; } }
}
