// Everything about a finished route, used by both tabs: distances, climb, drawing it on the map,
// the stats, the elevation profile, the trail list, playback and the GPX file.

const ROUTE_COLOR = '#ffd21f';

// steps is a list of { seg, from, to, status }. from and to are distances along the piece (from > to means going
// backwards). status is 'new', 'repeat' or 'link' on the shortest route tab and is left out on the planning tab.
function buildRoute(steps) {
  const pts = [], legs = [], done = [];
  let d = 0;
  steps.forEach((step, i) => {
    const d0 = d, seg = net.segs[step.seg];
    for (const p of pointsAlong(seg, step.from, step.to)) {
      const last = pts[pts.length - 1];
      if (last) d += Math.hypot(p.x - last.x, p.y - last.y);
      if (last && i && p.x === last.x && p.y === last.y) continue;
      pts.push({ x: p.x, y: p.y, z: p.z, d, step: i });
    }
    done.push({ ...step, d0, d1: d });
    // steps on the same trail make one line in the list
    const leg = legs[legs.length - 1];
    if (leg && leg.status === step.status && seg.names.includes(leg.name)) { leg.d1 = d; leg.segs.push(step.seg); }
    else legs.push({ name: seg.names.length > 1 ? seg.names.join(' / ') : seg.names[0], status: step.status, d0, d1: d, segs: [step.seg] });
  });
  const route = { pts, legs, steps: done, total: d, latlngs: pts.map(net.toLatLng) };
  if (net.hasElevation) {
    const zs = pts.map(p => p.z);
    [route.climb, route.descent] = climb(zs);
    route.high = zs.reduce((a, b) => Math.max(a, b));
    route.low = zs.reduce((a, b) => Math.min(a, b));
  }
  return route;
}

function pointsAlong(seg, from, to) {
  const lo = Math.min(from, to), hi = Math.max(from, to);
  const pts = [pointAlong(seg, lo), ...seg.pts.filter((p, i) => seg.cum[i] > lo && seg.cum[i] < hi), pointAlong(seg, hi)];
  return from <= to ? pts : pts.reverse();
}
function pointAlong(seg, d) {
  if (d <= 0) return seg.pts[0];
  if (d >= seg.len) return seg.pts[seg.pts.length - 1];
  const i = seg.cum.findIndex(c => c >= d), p = seg.pts[i - 1], q = seg.pts[i];
  const t = (d - seg.cum[i - 1]) / (seg.cum[i] - seg.cum[i - 1]);
  return { x: p.x + t * (q.x - p.x), y: p.y + t * (q.y - p.y), z: p.z == null || q.z == null ? null : p.z + t * (q.z - p.z) };
}

// total up and down, ignoring wiggles under 1 m
function climb(zs) {
  let up = 0, down = 0, ref = zs[0];
  for (const z of zs) {
    if (z - ref >= 1) { up += z - ref; ref = z; }
    else if (ref - z >= 1) { down += ref - z; ref = z; }
  }
  return [up, down];
}

const reverseSteps = steps => steps.slice().reverse().map(s => ({ ...s, from: s.to, to: s.from }));

// position d metres into the route, and the index of the point just after it
function routeAt(route, d) {
  let lo = 1, hi = route.pts.length - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (route.pts[mid].d < d) lo = mid + 1; else hi = mid; }
  const p = route.pts[lo - 1], q = route.pts[lo], t = q.d > p.d ? Math.max(0, Math.min(1, (d - p.d) / (q.d - p.d))) : 0;
  const at = { x: p.x + t * (q.x - p.x), y: p.y + t * (q.y - p.y) };
  return { index: lo, latlng: net.toLatLng(at), z: p.z == null ? null : p.z + t * (q.z - p.z), step: route.steps[q.step] };
}

// ---- drawing on the map ----
let shown = null; // the route on the map right now: { route, box, options, cursor }

const routeLayer = L.layerGroup().addTo(map);
const markLayer = L.layerGroup().addTo(map);
const doneLine = L.polyline([], { renderer: cursorCanvas, interactive: false, color: ROUTE_COLOR, weight: 5 }).addTo(map);
const cursorDot = L.circleMarker([0, 0], { renderer: cursorCanvas, interactive: false, radius: 7, color: '#000', weight: 2, fillColor: '#fff', fillOpacity: 1 });

function endMarker(latlng, text, className) {
  return L.marker(latlng, { interactive: false, icon: L.divIcon({ className: 'end-marker ' + className, html: text, iconSize: [22, 22] }) });
}

function drawRoute() {
  routeLayer.clearLayers();
  markLayer.clearLayers();
  if (!shown) return;
  const { route, cursor } = shown, faded = cursor != null, line = { renderer: routeCanvas, interactive: false };
  L.polyline(route.latlngs, { ...line, color: '#111', weight: 8, opacity: faded ? 0.5 : 0.85 }).addTo(routeLayer);
  // links are dashed, everything else is solid
  const solid = [], dashed = [];
  let prev = null;
  route.pts.forEach((p, i) => {
    if (!i) return;
    const list = route.steps[p.step].status === 'link' ? dashed : solid;
    if (list !== prev) list.push([route.latlngs[i - 1]]);
    list[list.length - 1].push(route.latlngs[i]);
    prev = list;
  });
  const style = { ...line, color: ROUTE_COLOR, weight: 4.5, opacity: faded ? 0.4 : 1 };
  L.polyline(solid, style).addTo(routeLayer);
  L.polyline(dashed, { ...style, dashArray: '3 8' }).addTo(routeLayer);

  const first = route.latlngs[0], last = route.latlngs[route.latlngs.length - 1];
  if (map.distance(first, last) < 2) endMarker(first, 'S/F', 'start').addTo(routeLayer);
  else { endMarker(last, 'F', 'finish').addTo(routeLayer); endMarker(first, 'S', 'start').addTo(routeLayer); }
  drawArrows();
}

// direction arrows and mile numbers depend on the zoom, and only the visible ones are drawn
function drawArrows() {
  markLayer.clearLayers();
  if (!shown) return;
  const { route } = shown, view = map.getBounds().pad(0.1), mpp = metresPerPixel(map.getCenter().lat), zoom = map.getZoom();
  const arrows = [], gap = Math.max(110 * mpp, 60);
  for (let d = gap / 2; d < route.total; d += gap) {
    const at = routeAt(route, d);
    if (!view.contains(at.latlng)) continue;
    const c = map.project(at.latlng, zoom), a = map.project(route.latlngs[at.index - 1], zoom), b = map.project(route.latlngs[at.index], zoom);
    const len = a.distanceTo(b);
    if (!len) continue;
    const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
    const corner = (f, s) => map.unproject([c.x + f * ux - s * uy, c.y + f * uy + s * ux], zoom);
    arrows.push([[corner(7, 0), corner(-5, 5.5), corner(-5, -5.5)]]);
  }
  L.polygon(arrows, { renderer: routeCanvas, interactive: false, color: '#111', weight: 1.5, fillColor: '#fff', fillOpacity: 1 }).addTo(markLayer);

  const px = units.dist / mpp, every = [1, 2, 5, 10].find(n => n * px > 60) || 20;
  for (let n = every; n * units.dist < route.total; n += every) {
    const { latlng } = routeAt(route, n * units.dist);
    if (view.contains(latlng)) L.marker(latlng, { interactive: false, icon: L.divIcon({ className: 'mile', html: n, iconSize: null }) }).addTo(markLayer);
  }
}
map.on('moveend', drawArrows);

// ---- the route section of the side panel ----
// options: rows (extra stats rows), strip (color bar under the profile), onReverse
function showRoute(box, route, options = {}) {
  stopPlaying();
  shown = { route, box, options, cursor: null };
  const stats = [...(options.rows || [])];
  if (net.hasElevation) stats.push(['Climb', elevText(route.climb)], ['Descent', elevText(route.descent)], ['Highest', elevText(route.high)], ['Lowest', elevText(route.low)]);
  const notes = { repeat: ' <i>(repeat)</i>', link: ' <i>(link)</i>' };
  box.innerHTML = `
    <div class="total">${distText(route.total)}</div>
    <div class="stats">${stats.map(([name, value]) => `<div>${name} <span>${value}</span></div>`).join('')}</div>
    <div class="readout"></div>
    <svg class="profile" height="140"></svg>
    ${options.strip ? '<div class="small"><span class="key new"></span> your trails <span class="key repeat"></span> repeat <span class="key link"></span> link</div>' : ''}
    <div class="player"><button class="play">Play</button><input type="range" min="0" max="${Math.round(route.total)}" value="0" aria-label="Position along the route"></div>
    <p><button class="gpx">Download GPX</button> <button class="reverse">Reverse</button> <button class="zoom">Zoom to route</button></p>
    <table class="legs">
      <tr><th>At</th><th>Trail</th><th>Distance</th></tr>
      ${route.legs.map((l, i) => `<tr data-leg="${i}"><td>${distNumber(l.d0)}</td><td>${escapeHtml(l.name)}${notes[l.status] || ''}</td><td>${distText(l.d1 - l.d0)}</td></tr>`).join('')}
    </table>`;
  drawProfile();
  drawRoute();
  box.querySelector('.play').onclick = () => (playing ? stopPlaying() : startPlaying());
  box.querySelector('.player input').oninput = e => { stopPlaying(); setCursor(+e.target.value); };
  box.querySelector('.gpx').onclick = () => downloadGpx(route);
  box.querySelector('.reverse').onclick = options.onReverse;
  box.querySelector('.zoom').onclick = () => map.fitBounds(route.latlngs, { padding: [40, 40] });
  box.querySelector('.legs').onclick = e => {
    const tr = e.target.closest('tr[data-leg]');
    if (!tr) return;
    const leg = route.legs[tr.dataset.leg];
    stopPlaying();
    setCursor(leg.d0 + 1);
    zoomToSegs(leg.segs.map(i => net.segs[i]));
  };
}
function hideRoute() {
  stopPlaying();
  setCursor(null);
  shown = null;
  drawRoute();
}

// ---- elevation profile ----
function drawProfile() {
  if (!shown) return;
  const { route, box, options } = shown, svg = box.querySelector('.profile');
  const W = svg.clientWidth || 320, H = 140, left = net.hasElevation ? 38 : 6, right = W - 8, top = 8, bottom = H - (options.strip ? 30 : 20);
  const X = d => left + (d / route.total) * (right - left);
  let html = '', Y = null;
  if (net.hasElevation) {
    const e = units.elev, range = Math.max((route.high - route.low) / e, 10);
    const step = [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000].find(s => range / s <= 4) || 2000;
    const min = Math.floor(route.low / e / step) * step, max = Math.max(min + step, Math.ceil(route.high / e / step) * step);
    Y = z => bottom - ((z / e - min) / (max - min)) * (bottom - top);
    for (let v = min; v <= max; v += step)
      html += `<line x1="${left}" x2="${right}" y1="${Y(v * e)}" y2="${Y(v * e)}" stroke="#3a3a3a"/><text x="${left - 4}" y="${Y(v * e) + 4}" text-anchor="end">${v}</text>`;
    const skip = Math.max(1, Math.floor(route.pts.length / (W * 2)));
    const line = route.pts.filter((p, i) => i % skip === 0 || i === route.pts.length - 1).map(p => X(p.d).toFixed(1) + ',' + Y(p.z).toFixed(1)).join(' ');
    html += `<polygon points="${left},${bottom} ${line} ${right},${bottom}" fill="#33452f"/><polyline points="${line}" fill="none" stroke="#86b877" stroke-width="1.5"/>`;
  }
  if (options.strip) {
    const colors = { new: '#86b877', repeat: '#e08a2e', link: '#777' };
    for (const s of route.steps) html += `<rect x="${X(s.d0)}" y="${bottom + 3}" width="${Math.max(0.5, X(s.d1) - X(s.d0))}" height="6" fill="${colors[s.status]}"/>`;
  }
  const length = route.total / units.dist, tick = [0.1, 0.25, 0.5, 1, 2, 5, 10, 20].find(t => length / t <= 7) || 50;
  for (let t = 0; t <= length; t += tick) html += `<text x="${X(t * units.dist)}" y="${H - 5}" text-anchor="middle">${+t.toFixed(2)}</text>`;
  html += `<line class="cursor" y1="${top}" y2="${bottom}" stroke="#fff" visibility="hidden"/>`;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.innerHTML = html;
  shown.profileX = X;
  const distAt = e => {
    const r = svg.getBoundingClientRect();
    return Math.max(0, Math.min(route.total, ((e.clientX - r.left) - left) / (right - left) * route.total));
  };
  svg.onpointerdown = e => { stopPlaying(); setCursor(distAt(e)); };
  svg.onpointermove = e => { if (!playing) setCursor(distAt(e)); };
  svg.onpointerleave = () => { if (!playing) setCursor(null); };
  setCursor(shown.cursor);
}

// ---- position along the route (profile hover, slider, playback) ----
function setCursor(d) {
  if (!shown) return;
  const { route, box } = shown, wasOn = shown.cursor != null;
  shown.cursor = d;
  const line = box.querySelector('.profile .cursor'), readout = box.querySelector('.readout'), slider = box.querySelector('.player input');
  if (line) line.setAttribute('visibility', d == null ? 'hidden' : 'visible');
  if (d == null) {
    cursorDot.remove();
    doneLine.setLatLngs([]);
    readout.textContent = net.hasElevation ? `Elevation (${units.elevName})` : 'Distance';
    if (wasOn) drawRoute();
    return;
  }
  const at = routeAt(route, d);
  line.setAttribute('x1', shown.profileX(d));
  line.setAttribute('x2', shown.profileX(d));
  slider.value = d;
  const name = net.segs[at.step.seg].names.join(' / ');
  readout.textContent = `${distText(d)}${at.z == null ? '' : ', ' + elevText(at.z)}, ${name}`;
  cursorDot.setLatLng(at.latlng).addTo(map);
  doneLine.setLatLngs([...route.latlngs.slice(0, at.index), at.latlng]);
  if (!wasOn) drawRoute();
}

let playing = null; // requestAnimationFrame id
function startPlaying() {
  if (!shown) return;
  const { route, box } = shown, seconds = Math.max(12, Math.min(50, route.total / 1200));
  if (shown.cursor == null || shown.cursor >= route.total - 1) setCursor(0);
  box.querySelector('.play').textContent = 'Pause';
  let last = performance.now();
  const frame = now => {
    const d = Math.min(route.total, shown.cursor + (route.total * (now - last)) / 1000 / seconds);
    last = now;
    setCursor(d);
    if (d < route.total) playing = requestAnimationFrame(frame);
    else stopPlaying();
  };
  playing = requestAnimationFrame(frame);
}
function stopPlaying() {
  cancelAnimationFrame(playing);
  playing = null;
  const button = shown && shown.box.querySelector('.play');
  if (button) button.textContent = 'Play';
}

// ---- GPX ----
function gpxText(route) {
  const name = 'Bicentennial Park ' + distText(route.total);
  const points = route.pts.map((p, i) => {
    const [lat, lng] = route.latlngs[i], ele = p.z == null ? '' : `<ele>${p.z.toFixed(1)}</ele>`;
    return `<trkpt lat="${lat.toFixed(6)}" lon="${lng.toFixed(6)}">${ele}</trkpt>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Bicentennial Trail Planner" xmlns="http://www.topografix.com/GPX/1/1">
<trk><name>${name}</name><trkseg>
${points.join('\n')}
</trkseg></trk>
</gpx>
`;
}
function downloadGpx(route) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([gpxText(route)], { type: 'application/gpx+xml' }));
  a.download = `bicentennial-${distNumber(route.total)}${units.distName}.gpx`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
