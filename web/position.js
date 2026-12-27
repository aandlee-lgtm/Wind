// Reads a mark's position as people write it, and writes it back in degrees and minutes.
// Every club here is Australian, so a latitude without a letter is south.
const value = part => {
  const n = (part.match(/\d+(?:\.\d+)?/g) || []).map(Number);
  if (!n.length || n.length > 3 || n.slice(1).some(x => x >= 60) || n.slice(0, -1).some(x => x % 1)) return null;
  return n[0] + (n[1] || 0) / 60 + (n[2] || 0) / 3600;
};
export function readPos(text) {
  const t = text.toUpperCase().replace(/SOUTH/g, 'S').replace(/EAST/g, 'E').replace(/(LATITUDE|LONGITUDE|LAT|LONG|LON)\b[.:]?/g, ' ').trim();
  if (/[^\d\s.,;:\/NSEW°º'’′"”″+-]/.test(t)) return null;
  let a, b, south = true, west = false;
  const after = t.match(/^([^NSEW]+)([NS])([^NSEW]+)([EW])$/), before = t.match(/^([NS])([^NSEW]+)([EW])([^NSEW]+)$/);
  if (after) [, a, south, b, west] = after;
  else if (before) [, south, a, west, b] = before;
  else if (/[NSEW]/.test(t)) return null;
  else {
    const n = t.match(/\d+(?:\.\d+)?/g) || [], h = n.length / 2;
    if (h % 1 || !h) return null;
    a = n.slice(0, h).join(' '); b = n.slice(h).join(' ');
  }
  const lat = value(a), lon = value(b);
  if (lat == null || lon == null || lat > 90 || lon > 180) return null;
  return [+(south === 'N' ? lat : -lat).toFixed(5), +(west === 'W' ? -lon : lon).toFixed(5)];
}
const dm = (v, w, pos, neg) => { const t = Math.round(Math.abs(v) * 60000), d = Math.floor(t / 60000); return `${String(d).padStart(w, '0')}°${((t % 60000) / 1000).toFixed(3).padStart(6, '0')}'${v < 0 ? neg : pos}`; };
export const showPos = ([lat, lon]) => `${dm(lat, 2, 'N', 'S')} ${dm(lon, 3, 'E', 'W')}`;
