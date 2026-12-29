// The map, the trail lines on it, and small helpers the other files use.

const $ = id => document.getElementById(id);
const escapeHtml = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const TYPES = {
  Winter_singletracks: ['Winter singletrack', '#5b9bff'],
  Summer_single_tracks: ['Summer singletrack', '#b07cff'],
  Summer_double_tracks: ['Summer double track', '#ff6b5e'],
  Summer_only: ['Summer only', '#ffa94d'],
  Ski_trails: ['Ski trail', '#4fc764'],
  Summer_Dog: ['Summer dog trail', '#f783ac'],
  Dog_mushing: ['Dog mushing', '#a3acb5'],
};
const typeName = t => (TYPES[t] ? TYPES[t][0] : t.replace(/_/g, ' ') || 'Other');
const typeColor = t => (TYPES[t] ? TYPES[t][1] : '#999');

// ---- units ----
// everything is stored in metres and converted when shown
const UNITS = {
  imperial: { dist: 1609.344, distName: 'mi', elev: 0.3048, elevName: 'ft' },
  metric: { dist: 1000, distName: 'km', elev: 1, elevName: 'm' },
};
let units = UNITS[load('units')] || UNITS.imperial;

function load(key) {
  try { return localStorage.getItem('planner-' + key); } catch (e) { return null; }
}
function save(key, value) {
  try { localStorage.setItem('planner-' + key, value); } catch (e) { /* private browsing */ }
}
function distNumber(m) {
  const d = m / units.dist;
  return d.toFixed(d < 100 ? 2 : 1);
}
const distText = m => distNumber(m) + ' ' + units.distName;
const elevText = m => Math.round(m / units.elev).toLocaleString('en-US') + ' ' + units.elevName;

// ---- map ----
let net = null; // the trail network, set in app.js once trails.geojson has loaded

const map = L.map('map', { boxZoom: false }).setView([61.16, -149.77], 13);
L.control.scale().addTo(map);

const esri = 'https://server.arcgisonline.com/ArcGIS/rest/services/';
// 'darken' is in style.css, it turns the light topo maps dark
const basemaps = {
  Topo: L.tileLayer(esri + 'World_Topo_Map/MapServer/tile/{z}/{y}/{x}', {
    maxNativeZoom: 16, maxZoom: 19, className: 'darken', attribution: 'Esri, USGS, OpenStreetMap contributors',
  }),
  'USGS topo': L.tileLayer('https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}', {
    maxNativeZoom: 16, maxZoom: 19, className: 'darken', attribution: 'USGS The National Map',
  }),
  Satellite: L.tileLayer(esri + 'World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    maxNativeZoom: 18, maxZoom: 19, attribution: 'Esri, Maxar, Earthstar Geographics',
  }),
  None: L.layerGroup(),
};
(basemaps[load('basemap')] || basemaps.Topo).addTo(map);
L.control.layers(basemaps).addTo(map);
map.on('baselayerchange', e => save('basemap', e.name));

// panes, so the route is always drawn over the trails and the position marker over the route
function makePane(name, zIndex) {
  const pane = map.createPane(name);
  pane.style.zIndex = zIndex;
  pane.style.pointerEvents = 'none';
  return L.canvas({ pane, padding: 0.3 });
}
const trailCanvas = makePane('trails', 410);
const routeCanvas = makePane('route', 420);
const cursorCanvas = makePane('cursor', 430);

const allLatLngs = segs => segs.flatMap(s => s.latlngs);
const zoomToSegs = segs => map.fitBounds(allLatLngs(segs), { padding: [40, 40], maxZoom: 17 });

const FitButton = L.Control.extend({
  onAdd() {
    const div = L.DomUtil.create('div', 'leaflet-bar');
    div.innerHTML = '<a href="#" role="button" title="Zoom to all trails" class="fit">All</a>';
    L.DomEvent.disableClickPropagation(div);
    div.firstChild.onclick = e => { e.preventDefault(); if (net) zoomToSegs(net.segs); };
    return div;
  },
});
new FitButton({ position: 'topleft' }).addTo(map);

// ---- trails ----
const trailLines = [], trailStyles = [];
function drawTrails() {
  for (const s of net.segs) {
    trailLines[s.id] = L.polyline(s.latlngs, { renderer: trailCanvas, interactive: false, color: typeColor(s.types[0]) }).addTo(map);
  }
}
// styleFor(seg) returns { weight, opacity, dashArray }
function styleTrails(styleFor) {
  for (const s of net.segs) {
    const style = { dashArray: null, ...styleFor(s) }, key = JSON.stringify(style);
    if (key === trailStyles[s.id]) continue;
    if (style.weight > 3) trailLines[s.id].bringToFront();
    trailLines[s.id].setStyle(style);
    trailStyles[s.id] = key;
  }
}

const highlight = L.polyline([], { renderer: routeCanvas, interactive: false, color: '#fff', opacity: 0.35, weight: 10 }).addTo(map);
const highlightSegs = ids => highlight.setLatLngs(ids.map(i => net.segs[i].latlngs));

// ---- mouse ----
// The open tab gets the mouse events. It has hover(hit, latlng), which returns the tooltip text, and click(hit, latlng).
// hit is the nearest trail (see nearestTrail in network.js) or null.
let activeTab = null;
let ignoreClick = false; // set after a lasso, which also ends in a click
const noHover = matchMedia('(hover: none)').matches;
const tooltip = L.tooltip({ offset: [12, 0], direction: 'auto', className: 'trail-tip' });

const metresPerPixel = lat => 40075016.7 * Math.cos(lat * Math.PI / 180) / 2 ** (map.getZoom() + 8);
const findTrail = (latlng, pixels) => net.nearestTrail(latlng.lat, latlng.lng, pixels * metresPerPixel(latlng.lat));

function endHover() {
  if (!net) return;
  tooltip.remove();
  highlightSegs([]);
  if (activeTab && activeTab.endHover) activeTab.endHover();
}
map.on('mousemove', e => {
  if (!net || !activeTab || noHover) return;
  if (e.originalEvent.buttons) return endHover();
  const hit = findTrail(e.latlng, 9), text = activeTab.hover(hit, e.latlng);
  if (!text) return endHover();
  tooltip.setLatLng(e.latlng).setContent(text);
  if (!map.hasLayer(tooltip)) tooltip.addTo(map);
});
map.on('mouseout zoomstart', endHover);
map.on('click', e => {
  if (ignoreClick) { ignoreClick = false; return; }
  if (!net || !activeTab || e.originalEvent.detail > 1) return; // detail > 1: second half of a double click
  activeTab.click(findTrail(e.latlng, noHover ? 18 : 9), e.latlng);
});

// tooltip text for a piece of trail
function trailText(id) {
  const s = net.segs[id];
  let text = `<b>${escapeHtml(s.names.join(' / '))}</b><br>${s.types.map(typeName).map(escapeHtml).join(', ')}<br>${distText(s.len)}`;
  if (s.trails.length === 1) {
    const whole = net.segs.filter(q => q.trails.includes(s.trails[0])).reduce((sum, q) => sum + q.len, 0);
    if (whole > s.len + 1) text += ` of ${distText(whole)}`;
  }
  return text;
}
