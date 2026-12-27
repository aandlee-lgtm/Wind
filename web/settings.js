import {S, D, save, $, $$, esc, when, ago} from './core.js';
import {icon, strengthKey} from './ui.js';

const opt = (o, v) => Object.entries(o).map(([k, l]) => `<option value="${k}" ${String(v) === k ? 'selected' : ''}>${esc(l)}</option>`).join('');
export function open(changed) {
  const d = $('#dlg');
  const draw = () => {
    d.innerHTML = `<form method="dialog"><h1>Settings</h1><button class="quiet" aria-label="Close settings">Close</button></form>
    <form id="sf" class="lims"><label>Profile<select name="profile">${opt({dinghy: 'Dinghy or 420', keelboat: 'Inshore keelboat', offshore: 'Coastal or offshore', coach: 'Coach or race officer'}, S.profile)}</select></label>
      <label>Units<select name="unit">${opt({kn: 'Knots', kmh: 'km/h', ms: 'm/s'}, S.unit)}</select></label><label>Display<select name="theme">${opt({auto: 'Match device', light: 'Light', dark: 'Dark', sun: 'Sunlight, high contrast'}, S.theme)}</select></label>
      <label>Main forecast<select name="model">${opt({blend: 'Weighted blend', ...D.state.models}, S.model)}</select></label><label>Check for readings<select name="poll">${opt({60: 'Every minute', 300: 'Every 5 minutes', 0: 'Only when I refresh'}, S.poll)}</select></label></form>
    <fieldset><legend>Stations shown</legend>${D.state.stations.map(s => `<label class="ck"><input type="checkbox" value="${s.id}" ${S.hidden.includes(s.id) ? '' : 'checked'}>${esc(s.name)}</label>`).join('')}</fieldset>
    <h2>Source status</h2><div class="scroll"><table><thead><tr><th>Source</th><th>State</th><th>Last good fetch</th></tr></thead><tbody>${D.state.sources.map(s => `<tr><th><a href="${esc(s.url)}" rel="noopener">${esc(s.name)}</a></th><td><b class="state ${s.state}">${{ok: 'OK', stale: 'Stale', unavailable: 'Unavailable', waiting: 'Waiting'}[s.state]}</b></td><td>${s.last_success ? `${when(s.last_success)}, ${ago(s.last_success)}` : '–'}${s.error ? `<br><small>${esc(s.error)}</small>` : ''}</td></tr>`).join('')}</tbody></table></div>
    <h2>Official pages</h2><p class="links">${D.state.links.map(([n, u]) => `<a href="${esc(u)}" rel="noopener">${esc(n)}</a>`).join('')}</p>
    <h2>Colours and symbols</h2><dl class="help keys">
      <dt><i class="pip meas"></i>Measured <i class="pip fc" style="margin-left:10px"></i>Forecast</dt><dd>Measured wind is teal. Forecast wind is dark, or white on the dark display. This holds for dials and lines. On the map, forecast labels are white with a dark edge.</dd>
      <dt><i class="pip gust"></i>Orange</dt><dd>Gusts, and nothing else.</dd><dt><i class="pip water"></i>Blue</dt><dd>Water: rain, tide and sea.</dd><dt><i class="pip pick"></i>Purple</dt><dd>The one model you have picked out.</dd>
      <dt><i class="pip past"></i>Grey</dt><dd>Background: other models or earlier days. A grey "Stale" label means the figure is old.</dd>
      <dt><i class="bang">!</i>Yellow</dt><dd>Worth a second look. <b>Red</b> is kept for official warnings.</dd>
      <dt>Wind strength</dt><dd>Deeper colour is stronger wind.${strengthKey()}</dd>
      <dt>${icon('up')} ${icon('down')} ${icon('level')}</dt><dd>Building, easing or steady. Also stronger, lighter or matching.</dd><dt>${icon('veer')} ${icon('back')}</dt><dd>Veering (clockwise) and backing (anticlockwise).</dd>
      <dt>Arrows</dt><dd>Always point the way the wind is blowing, with the direction it comes from beside them.</dd><dt>Course</dt><dd>On Strategy the dark line is the chosen leg, and the shaded side is the one the forecast favours. The filled end of the start line is nearer the wind.</dd><dt>Selected</dt><dd>Your day, station or view is filled solid. Your time on the water is lightly shaded.</dd></dl>
    <h2>Reading the numbers</h2><dl class="help"><dt>Mean and gust</dt><dd>Station wind is BOM's 10-minute mean with the peak gust in that period. BOM does not publish lulls here, so none are shown.</dd>
      <dt>Direction</dt><dd>Where the wind comes from, in degrees true. Veering is clockwise, backing is anticlockwise. Shifts are withheld below 5 kt.</dd>
      <dt>Stale</dt><dd>A station reading older than 30 minutes. Trends stop until it recovers.</dd>
      <dt>Models</dt><dd>Seven models from five national centres and ECMWF, by way of Open-Meteo. Their grid cells are 9–28 km wide, so they miss local funnelling and shadows. The <b>weighted blend</b> is this app's own average. Each model counts by how close its day-old forecasts have been to nearby BOM stations over the last 14 days. Beside a station that matters a lot; past about 12 km the models count almost equally. It is not a forecast from any weather service. BOM's written forecast is a person's judgement and often differs.</dd>
      <dt>On the hour and half past</dt><dd>Forecasts are shown every 30 minutes. The models themselves step hourly on world time, which falls at half past on Adelaide and Darwin clocks. The times between are Open-Meteo's estimates. Where it has none, the next hour's figure is shown: always so for rain amount and UV. Accuracy scores use the hourly steps only.</dd>
      <dt>High or inland stations</dt><dd>A station well above the sea or away from the water often reads differently from the course. North Head, in Sydney, stands 90 m up.</dd>
      <dt>Tide</dt><dd>Sydney shows official predictions at Fort Denison above gauge zero. Elsewhere the curve comes from an ocean model, measured from mean sea level, so it is approximate and not for depths. Neither is tidal current.</dd>
      <dt>Strategy</dt><dd>Your course sailed through the forecast. A side is given only when the steady shift during the leg is worth it and most models agree. Boat speeds are rough guesses until you enter your usual race time. Current comes from an ocean model with 8 km cells, so it is approximate, and it is left out inside Sydney Harbour. On the course map, tap a mark to round it again, drag to move it, or hold it to name it, type its position or remove it. It is drawn in two tones, water and land, with names, roads and other markings in grey and buoys in their own colours. Full colour switches back. In two tones, bridges and very narrow water may be shaded as land. The map is not a chart. Your marks and any picture stay on your device: only leg bearings and lengths are sent to this app's own server.</dd>
      <dt>Not shown</dt><dd>Club station wind, measured tide level, measured current, lightning and radar images: no authorised feed is connected.</dd></dl>
    <h2>Credits</h2><p class="dim">Observations, warnings and written forecasts: © Commonwealth of Australia, Bureau of Meteorology. Model data: <a href="https://open-meteo.com/" rel="noopener">Open-Meteo.com</a>, CC BY 4.0, from ECMWF, NOAA, DWD, UK Met Office, Environment Canada and Météo-France. Waves, sea level and current: Météo-France, using E.U. Copernicus Marine Service information. Tides: Transport for NSW and the Bureau of Meteorology. Map: © OpenStreetMap contributors. Sea marks: © OpenSeaMap contributors. Land heights behind the club maps: Copernicus DEM, by way of Open-Meteo. Clubs: © OpenStreetMap contributors, ODbL. Independent of every club listed.</p>
    <p><b>Planning aid only.</b> It does not replace official warnings, marine notices, race instructions or your own judgement.</p>`;
    $('#sf').onchange = e => { const k = e.target.name; save({[k]: k === 'poll' ? +e.target.value : e.target.value}); document.documentElement.dataset.theme = S.theme; changed(); };
    $$('.ck input', d).forEach(c => c.onchange = () => { const off = $$('.ck input', d).filter(x => !x.checked).map(x => x.value); if (off.length === D.state.stations.length) { c.checked = true; return; } save({hidden: off, principal: off.includes(S.principal) ? null : S.principal}); changed(); });
  };
  draw();
  d.showModal();
  d.onclick = e => { if (e.target === d) d.close(); };
}
