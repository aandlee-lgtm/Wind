import {S, D, save, api, $, $$, esc, hms, zone, when, span, now, where, nearestArea, adopt, say} from './core.js';
import * as nowV from './now.js';
import * as forecast from './forecast.js';
import * as strategy from './strategy.js';
import * as models from './models.js';
import * as map from './map.js';
import * as history from './history.js';
import {open} from './settings.js';
import {pick} from './clubs.js';

const VIEWS = {forecast: ['Forecast', forecast], strategy: ['Strategy', strategy], models: ['Models', models], now: ['Live', nowV], map: ['Map', map], history: ['History', history]};
const view = () => VIEWS[location.hash.slice(1)] ? location.hash.slice(1) : 'forecast';
let shownView = null, timer, openWarn = false, round = 0, eager = 0;

function chrome() {
  const v = view();
  $('#nav').innerHTML = Object.entries(VIEWS).map(([k, [l]]) => `<a href="#${k}" ${k === v ? 'aria-current="page"' : ''}>${l}</a>`).join('');
  $('#club').innerHTML = D.state ? `<b>${esc(D.state.club_short)}</b><span>${esc(D.state.club_name)}</span>` : 'Choose club';
  $('#club').setAttribute('aria-label', `Sailing from ${D.state?.club_name || 'no club yet'}. Change club`);
  if (D.state) $('#area').closest('label').hidden = Object.keys(D.state.areas).length < 2 && !S.pin;
  if (D.state) $('#area').innerHTML = Object.entries(D.state.areas).map(([k, a]) => `<option value="${k}" ${S.area === k ? 'selected' : ''}>${esc(a.name)}</option>`).join('') + (S.pin ? `<option value="pin" ${S.area === 'pin' ? 'selected' : ''}>My pin</option>` : '');
}

function warnings() {
  const w = D.state.warnings, el = $('#warn'), stale = w.status !== 'ok' || now() - w.checked > 1800;
  const items = w.items.filter(x => (x.end || x.expiry || Infinity) > now());
  let h = stale ? `<div class="strip grey"><b>Warning status unknown.</b> ${w.checked ? `Last checked ${when(w.checked)}. ` : ''}<a href="${esc(D.state.urls.warnings)}" rel="noopener">Check BOM warnings</a></div>` : '';
  if (items.length) h += `<details class="strip red" ${openWarn ? 'open' : ''}><summary><b>${items.length > 1 ? `${items.length} warnings` : 'Warning'}</b> ${items.map(x => esc(x.title)).join('; ')}</summary>${items.map(x => `<div><b>${esc(x.title)}</b><p>${esc(x.summary)}</p><p>${esc(x.areas.join(', ') || 'Area not coded')}. ${x.upcoming ? `Starts ${when(x.start)}. ` : ''}Until ${x.end || x.expiry ? when(x.end || x.expiry) : 'further notice'}. Issued ${when(x.issued)} by the ${esc(x.issuer)}. <a href="${esc(x.url)}" rel="noopener">Official text</a></p></div>`).join('')}</details>`;
  else if (!stale) h += `<div class="none">No BOM warnings listed for ${esc(D.state.waters)}, checked ${when(w.checked)}</div>`;
  el.innerHTML = h;
  if ($('details', el)) $('details', el).ontoggle = e => { openWarn = e.target.open; };
}

function ages() {
  $$('[data-ago]').forEach(e => { e.textContent = `${span(now() - e.dataset.ago)} ago`; });
  $$('[data-stale]').forEach(e => e.classList.toggle('stale', now() - e.dataset.stale > 1800));
}

function draw() {
  if (!D.state) return;
  const v = view();
  if (shownView && shownView !== v) VIEWS[shownView][1].leave?.();
  VIEWS[v][1].render($('#view'));
  shownView = v;
  warnings(); ages();
}

async function load(quiet) {
  clearTimeout(timer);
  const mine = ++round, btn = $('#refresh');
  btn.disabled = true;
  const [s, r, f] = await Promise.allSettled([api('state'), api('series', {hours: 12}), api('forecast', where())]);
  if (mine !== round) return;  // a newer request, perhaps for another club, has taken over
  btn.disabled = false;
  if (r.value) D.series = r.value;
  if (f.value) D.forecast = f.value;
  const bar = $('#offline');
  if (s.reason?.message === 'unknown club' && S.club !== 'RSYS') { save({club: 'RSYS'}); return load(); }
  if (s.value) {
    D.state = s.value; adopt(s.value);
    // The saved area did not belong to this club. adopt() has corrected it, so ask again.
    if (f.reason?.status === 400) { try { const again = await api('forecast', where()); if (mine === round) D.forecast = again; } catch { /* shown as unavailable */ } if (mine !== round) return; }
  } else D.offline = true;
  bar.hidden = !D.offline;
  if (D.offline) bar.textContent = D.state ? `Offline. Showing readings saved ${when(D.state.now)}.` : 'Cannot reach the server and nothing is saved on this device yet.';
  if (D.state) {
    chrome();
    // A background poll must not wipe a form being edited or an open table; those views reload on demand.
    if (!quiet || view() === 'now' && !$('#view details[open]:not(.fold)') && !$('#view :focus-visible') && !$('#sheet').open) draw(); else { warnings(); ages(); VIEWS[view()][1].refresh?.($('#view')); }
  } else $('#view').innerHTML = '<p class="empty">No readings available. <a href="https://www.bom.gov.au/" rel="noopener">BOM website</a></p>';
  // A club opened for the first time fills in over a few seconds, so look again soon.
  const filling = !D.offline && D.state?.sources.some(x => x.state === 'waiting' || x.id === 'models' && x.state === 'ok' && D.forecast?.status === 'unavailable') && ++eager < 25;
  if (filling) timer = setTimeout(() => load(false), 3000);
  else if (S.poll || D.offline) timer = setTimeout(() => load(true), (S.poll || 60) * 1000);
}

$('#club').onclick = () => pick(id => {
  if (id === S.club) return;
  map.leave(); strategy.leave();
  save({club: id, area: null, principal: null, recent: [id, ...S.recent.filter(x => x !== id)].slice(0, 5)});
  Object.assign(D, {state: null, series: null, forecast: null}); eager = 0; shownView = null;
  chrome(); $('#warn').innerHTML = ''; $('#view').innerHTML = '<p class="empty">Loading readings for this club…</p>';
  load().then(() => D.state && say(`Now showing ${D.state.club_name}`));
});
$('#area').onchange = e => { save({area: e.target.value, principal: null}); load(); };
addEventListener('hrw-area', () => { chrome(); load(true); });
$('#refresh').onclick = async () => {
  const before = D.state?.sources.find(s => s.id === 'bom_obs')?.last_success;
  try { await fetch(`/api/refresh?club=${encodeURIComponent(S.club)}`, {method: 'POST'}); await new Promise(r => setTimeout(r, 2500)); } catch { /* load() reports offline */ }
  await load();
  const after = D.state?.sources.find(s => s.id === 'bom_obs')?.last_success;
  say(D.offline ? 'Offline' : after !== before ? 'New data fetched' : `No newer fetch. Last ${when(after)}`);
};
$('#menu').onclick = () => D.state && open(() => { chrome(); load(); });
addEventListener('hashchange', () => { chrome(); draw(); $('#view').focus({preventScroll: true}); scrollTo(0, 0); });
document.addEventListener('visibilitychange', () => { if (document.hidden) nowV.remember(); else if (D.state && now() - D.state.now > 60) load(true); });
addEventListener('pagehide', () => nowV.remember());
addEventListener('online', () => load(true));
setInterval(() => { $('#clock').textContent = `${hms(now())} ${zone(now()).split(' ').pop()}`; }, 1000);
setInterval(ages, 15000);
chrome();
load();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
