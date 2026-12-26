// The shared visual vocabulary. Every tab draws with these, so a mark means the same thing wherever it appears.
// The rules are written down in docs/DESIGN.md.
import {BINS, S, unit, conv, spd, signed, point, arrow, strength, tint} from './core.js';
import {legend} from './charts.js';

const TURN = '<path d="M-4.6 4A6 6 0 1 1 5.6 1" style="fill:none;stroke:currentColor;stroke-width:2.2"/><path d="M2.2 .6H8.4L5.4 6.4z"/>';
const ICON = {
  up: '<path d="M0-7 6 1H2V7H-2V1H-6z"/>', down: '<path d="M0 7-6-1H-2V-7H2V-1H6z"/>', level: '<path d="M-6-4H6V-1.4H-6zM-6 1.4H6V4H-6z"/>', peak: '<path d="M0-6 7.5 5H3.6L0-.4-3.6 5H-7.5z"/>',
  veer: TURN, back: `<g transform="scale(-1 1)">${TURN}</g>`,
  spread: '<path d="M-1.4-5V5L-7.5 0zM1.4-5V5L7.5 0z"/>',
  drop: '<path d="M0-7.5C3-3.2 5-.6 5 2A5 5 0 0 1-5 2C-5-.6-3-3.2 0-7.5z"/>',
  wave: '<path d="M-7.5-1.5Q-5-5-2.5-1.5T2.5-1.5 7.5-1.5M-7.5 3.5Q-5 0-2.5 3.5T2.5 3.5 7.5 3.5" style="fill:none;stroke:currentColor;stroke-width:2.2"/>',
  target: '<circle r="6" style="fill:none;stroke:currentColor;stroke-width:2"/><circle r="2.4"/>'};
export const icon = (n, size = 18, cls = '') => `<svg class="ic ${cls}" width="${size}" height="${size}" viewBox="-8.5 -8.5 17 17" aria-hidden="true">${ICON[n]}</svg>`;

// Direction is always the arrow, then the compass point.
export const from = (d, size = 14) => d == null ? '–' : `${arrow(d, size)} ${point(d)}`;
export const amount = kt => signed(conv(kt), x => S.unit === 'ms' ? x.toFixed(1) : Math.round(x));
// The same words, symbols and thresholds wherever a wind is set against its forecast, or a direction moves.
export const BIG = {wind: 4, turn: 20};
export const versus = d => Math.abs(d) < 2 ? ['level', 'Matches', `${amount(d)} ${unit()}`] : [d > 0 ? 'up' : 'down', d > 0 ? 'Stronger' : 'Lighter', `by ${spd(Math.abs(d))} ${unit()}`];

// One question, answered in a word or two. With an id it is a button that opens the detail.
export const tile = ({id, q, word, sub = '', pic = '', extra = '', alert}) => `<${id ? `button type="button" data-k="${id}"` : 'div'} class="tile ${alert ? 'alert' : ''}"><small>${q}${alert ? '<span class="sr">, worth a look</span>' : ''}</small><b>${pic}<span>${word}</span></b><small>${sub}</small>${extra}</${id ? 'button' : 'div'}>`;
export const meter = f => `<span class="mt"><i style="left:${Math.max(0, Math.min(1, f)) * 100}%"></i></span>`;

// Strength bands: fill, and a text colour that reads on it.
export const band = i => `background:${tint(i)};color:var(--${i < 3 ? 'ink' : i === 3 ? 'k3' : 'k4'})`;
export const bandNames = () => ['0', ...BINS].map((b, i) => i < 5 ? `${spd(+b)}–${spd(BINS[i])}` : `${spd(25)}+`);
export const strengthKey = (gaps = false) => legend(bandNames().map((n, i) => [i === 5 ? `${n} ${unit()}` : n, tint(i), 'box'])).replace(/<\/div>$/, gaps ? '<span><i class="gapk"></i>no data</span></div>' : '</div>');

// Winds side by side on one scale: a bar for wind, an orange tick for gust, then the figure and the direction.
// rows: [{name, sub, lo, hi, gust, dir, none, cls, attrs, end}], speeds in knots. A row with attrs is a button.
export const topOf = rows => Math.max(15, ...rows.map(r => Math.max(r.hi ?? 0, r.gust ?? 0))) * 1.04;
export function windRows(rows, {max = topOf(rows), end = ''} = {}) {
  const at = v => `${(v / max * 100).toFixed(1)}%`, text = r => spd(r.lo) === spd(r.hi) ? spd(r.hi) : `${spd(r.lo)}–${spd(r.hi)}`;
  const wide = Math.max(2, ...rows.filter(r => r.hi != null).map(r => text(r).length));
  return `<div class="wrs ${end ? 'five' : ''}" style="--v:${wide * 10 + 6}px"><div class="wh" aria-hidden="true"><span></span><span>Wind and gust, ${unit()}</span><span></span><span>From</span>${end ? `<span>${end}</span>` : ''}</div>${rows.map(r => { const t = r.attrs ? 'button' : 'div';
    return `<${t} ${r.attrs ? `type="button" ${r.attrs}` : ''} class="wr ${r.cls || ''}"><span class="nm">${r.name}<small>${r.sub || ''}</small></span>${r.hi == null ? `<span class="none4">${r.none || 'No reading held'}</span>` : `<span class="trk"><i style="width:${at(r.hi)};background:${tint(strength(r.hi))}"></i>${r.gust == null ? '' : `<u style="left:${at(r.gust)}"></u>`}</span><b class="v">${text(r)}<span class="sr"> ${unit()}${r.gust == null ? '' : `, gust ${spd(r.gust)}`}</span></b><span class="dr">${r.dir == null ? '–' : `${arrow(r.dir, 18)}<small>${point(r.dir)}</small>`}</span>${end ? `<span class="tn">${r.end || '–'}</span>` : ''}`}</${t}>`; }).join('')}</div>`;
}
