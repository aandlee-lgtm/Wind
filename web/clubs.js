// Club search. Matches name, suburb, state or initials, with "&" and "and" treated alike.
import {S, D, $, $$, esc, api} from './core.js';

let all = null;
const plain = s => s.toLowerCase().replace(/&/g, ' and ').normalize('NFD').replace(/[^a-z0-9]+/g, ' ').trim();
const STOP = new Set(['and', 'the', 'of', 'club']);
export function search(list, text) {
  const words = plain(text).split(' ').filter(w => w && !STOP.has(w));
  if (!words.length) return [];
  return list.map(c => {
    const name = plain(c.name), parts = `${name} ${plain(c.place)} ${c.state.toLowerCase()} ${c.short.toLowerCase()}`.split(' ');
    if (!words.every(w => parts.some(p => p.startsWith(w)))) return null;
    return {c, rank: (words.length === 1 && c.short.toLowerCase() === words[0] ? 0 : name.startsWith(words[0]) ? 1 : 2)};
  }).filter(Boolean).sort((a, b) => a.rank - b.rank || a.c.name.localeCompare(b.c.name)).map(x => x.c);
}

export async function pick(done) {
  const d = $('#clubs');
  d.innerHTML = `<form method="dialog"><h1>Sailing from</h1><button class="quiet" aria-label="Close club list">Close</button></form>
    <label>Type your club<input id="cq" type="search" autocomplete="off" autocapitalize="words" spellcheck="false" enterkeyhint="search" placeholder="Name, suburb or initials"></label>
    <p id="cn" class="dim" role="status">Loading clubs…</p><ul id="cl"></ul><p class="dim" id="cs"></p>`;
  d.showModal();
  d.onclick = e => { if (e.target === d) d.close(); };
  $('#cq').focus();
  try { all ||= await api('clubs'); } catch { $('#cn').textContent = 'The club list could not be loaded. Check the connection.'; return; }
  const row = c => `<li><button type="button" data-id="${esc(c.id)}" ${c.id === S.club ? 'aria-current="true"' : ''}><b>${esc(c.name)}</b><small>${esc(c.short)}, ${esc(c.place)}, ${esc(c.state)}</small></button></li>`;
  const draw = () => {
    const q = $('#cq').value.trim(), hits = q ? search(all.clubs, q) : [S.club, ...S.recent].filter((x, i, a) => a.indexOf(x) === i).map(i => all.clubs.find(c => c.id === i)).filter(Boolean);
    $('#cn').textContent = !q ? `Recent. ${all.clubs.length} Australian clubs are listed.` : hits.length ? `${hits.length} ${hits.length === 1 ? 'club' : 'clubs'}${hits.length > 30 ? ', showing 30. Type more to narrow it.' : ''}` : 'No match. Try the suburb, or pick a nearby club and set a pin on its map.';
    $('#cl').innerHTML = hits.slice(0, 30).map(row).join('');
    $$('[data-id]', d).forEach(b => b.onclick = () => { d.close(); done(b.dataset.id); });
  };
  $('#cs').textContent = all.source;
  $('#cq').oninput = draw;
  $('#cq').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('#cl button')?.click(); } };
  draw();
}
