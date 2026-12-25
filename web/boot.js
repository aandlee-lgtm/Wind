// Runs before first paint so the chosen theme never flashes.
try { document.documentElement.dataset.theme = JSON.parse(localStorage.hrw || '{}').theme || 'auto'; } catch { /* defaults apply */ }
