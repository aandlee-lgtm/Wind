// The course map without its colours: two tones, water and land, with names, roads and other markings in one muted ink.
// OpenStreetMap's own tiles, recoloured on the device.
const WATER = [190, 217, 228], LAND = [240, 236, 226], INK = [74, 92, 101], N = 256, W = N + 1;

// OpenStreetMap's water is pale blue: more blue than green, more green than red. Railways and stations are nearer purple.
// Lettering, its white edge and thin dark lines lie over both, so they count as neither.
const kind = (r, g, b) => b - r > 8 && b >= g && g - r > (b - r) / 2 && g > 175 ? 1 : r + g + b < 520 || Math.min(r, g, b) > 243 || b > g + 6 && b > r + 6 ? 0 : 2;

// Each pixel takes the majority of what is certain around it, looking further where the map is written on.
export function recolour(px) {
  const wet = new Uint32Array(W * W), dry = new Uint32Array(W * W), known = new Uint8Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0, a = 0, b = 0; x < N; x++) {
    const i = (y * N + x) * 4, k = known[y * N + x] = kind(px[i], px[i + 1], px[i + 2]), o = (y + 1) * W + x + 1;
    a += k === 1; b += k === 2;
    wet[o] = wet[o - W] + a; dry[o] = dry[o - W] + b;
  }
  const around = (s, x, y, r) => { const a = Math.max(0, x - r), b = Math.min(N, x + r + 1), c = Math.max(0, y - r) * W, d = Math.min(N, y + r + 1) * W; return s[d + b] - s[c + b] - s[d + a] + s[c + a]; };
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let share = 0;
    for (const r of known[y * N + x] ? [2, 5] : [5, 10, 20]) {
      const w = around(wet, x, y, r), d = around(dry, x, y, r);
      if (w + d) share = w / (w + d);
      if (w + d > r * r) break;
    }
    const i = (y * N + x) * 4, k = Math.min(1, Math.max(0, (share - 0.4) * 5));
    // Fills are flattened to the tone. Whatever is darker than a fill is a marking; white roads stay just lighter than the land.
    const light = px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11, t = Math.min(1, Math.max(0, (light - 70) / 125)), road = (1 - k) * Math.max(0, light - 238) / 17;
    for (let n = 0; n < 3; n++) { const tone = LAND[n] + (WATER[n] - LAND[n]) * k; px[i + n] = INK[n] + (tone + (255 - tone) * road - INK[n]) * t; }
    px[i + 3] = 255;
  }
}

export const twoTone = (L, url, options) => new (L.GridLayer.extend({
  createTile(at, done) {
    const c = Object.assign(document.createElement('canvas'), {width: N, height: N}), im = new Image();
    im.crossOrigin = 'anonymous';
    im.onload = () => {
      const g = c.getContext('2d', {willReadFrequently: true});
      g.drawImage(im, 0, 0, N, N);
      try { const d = g.getImageData(0, 0, N, N); recolour(d.data); g.putImageData(d, 0, 0); } catch { /* the plain tile still shows */ }
      done(null, c);
    };
    im.onerror = () => done(new Error('tile'), c);
    im.src = L.Util.template(url, at);
    return c;
  },
}))(options);
