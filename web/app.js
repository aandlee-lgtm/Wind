import {S, D, save, api, $, $$, esc, hms, zone, when, span, now, where, nearestArea, say} from './core.js';
import * as nowV from './now.js';
import * as plan from './plan.js';
import * as map from './map.js';
import * as history from './history.js';
import {open} from './settings.js';

const VIEWS = {now: ['Now', nowV], plan: ['Plan', plan], map: ['Map', map], history: ['History', history]};
const view = () => VIEWS[location.hash.slice(1)] ? location.hash.slice(1) : 'now';
let shownView = null, timer, openWarn = false;

function chrome() {
  const v = view();
  $('#nav').innerHTML = Object.entries(VIEWS).map(([k, [l]]) => `<a href="#${k}" ${k === v ? 'aria-current="page"' : ''}>${l}</a>`).join('');
  $('#club').innerHTML = ['RSYS', 'CYCA'].map(c => `<button type="button" data-c="${c}" aria-pressed="${S.club === c}">${c}</button>`).join('');
  $$('[data-c]').forEach(b => b.onclick = () => { save({club: b.dataset.c}); chrome(); draw(); $(`[data-c="${b.dataset.c}"]`).focus(); });
  if (D.state) $('#area').innerHTML = Object.entries(D.state.areas).map(([k, a]) => `<option value="${k}" ${S.area === k ? 'selected' : ''}>${esc(a.name)}</option>`).join('') + (S.pin ? `<option value="pin" ${S.area === 'pin' ? 'selected' : ''}>My pin</option>` : '');
}

function warnings() {
  const w = D.state.warnings, el = $('#warn'), stale = w.status !== 'ok' || now() - w.checked > 1800;
  const items = w.items.filter(x => (x.end || x.expiry || Infinity) > now());
  let h = stale ? `<div class="strip grey"><b>Warning status unknown.</b> ${w.checked ? `Last checked ${when(w.checked)}. ` : ''}<a href="https://www.bom.gov.au/nsw/warnings/" rel="noopener">Check BOM warnings</a></div>` : '';
  if (items.length) h += `<details class="strip red" ${openWarn ? 'open' : ''}><summary><b>${items.length > 1 ? `${items.length} warnings` : 'Warning'}</b> ${items.map(x => esc(x.title)).join('; ')}</summary>${items.map(x => `<div><b>${esc(x.title)}</b><p>${esc(x.summary)}</p><p>${esc(x.areas.join(', ') || 'Area not coded')}. ${x.upcoming ? `Starts ${when(x.start)}. ` : ''}Until ${x.end || x.expiry ? when(x.end || x.expiry) : 'further notice'}. Issued ${when(x.issued)} by the ${esc(x.issuer)}. <a href="${esc(x.url)}" rel="noopener">Official text</a></p></div>`).join('')}</details>`;
  else if (!stale) h += `<div class="none">No BOM warnings listed for Sydney waters, checked ${when(w.checked)}</div>`;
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
  if (shownView === 'map' && v !== 'map') map.leave();
  VIEWS[v][1].render($('#view'));
  shownView = v;
  warnings(); ages();
}

async function load(quiet) {
  clearTimeout(timer);
  const btn = $('#refresh');
  btn.disabled = true;
  const [s, r, f] = await Promise.allSettled([api('state', {area: nearestArea()}), api('series', {hours: 12}), api('forecast', where())]);
  btn.disabled = false;
  if (r.value) D.series = r.value;
  if (f.value) D.forecast = f.value;
  const bar = $('#offline');
  if (s.value) D.state = s.value; else D.offline = true;
  bar.hidden = !D.offline;
  if (D.offline) bar.textContent = D.state ? `Offline. Showing readings saved ${when(D.state.now)}.` : 'Cannot reach the server and nothing is saved on this device yet.';
  if (D.state) {
    chrome();
    // A background poll must not wipe a form being edited or an open table; those views reload on demand.
    if (!quiet || view() === 'now' && !$('#view details[open]') && !$('#view').contains(document.activeElement)) draw(); else { warnings(); ages(); }
  } else $('#view').innerHTML = '<p class="empty">No readings available. <a href="https://www.bom.gov.au/nsw/observations/sydney.shtml" rel="noopener">BOM observations</a></p>';
  if (S.poll || D.offline) timer = setTimeout(() => load(true), (S.poll || 60) * 1000);
}

$('#area').onchange = e => { save({area: e.target.value, principal: null}); load(); };
addEventListener('hrw-area', () => { chrome(); load(true); });
$('#refresh').onclick = async () => {
  const before = D.state?.sources.find(s => s.id === 'bom_obs')?.last_success;
  try { await fetch('/api/refresh', {method: 'POST'}); await new Promise(r => setTimeout(r, 2500)); } catch { /* load() reports offline */ }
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
