// Turns the trail GeoJSON into a network: junctions (nodes) joined by pieces of trail (segs).
// Coordinates are converted to metres on a flat grid, which is accurate enough for one park.

const SNAP = 1; // vertices closer than this (m) count as the same point

function readTrails(geojson) {
  const field = (props, name) => {
    const key = Object.keys(props).find(k => k.toLowerCase() === name.toLowerCase());
    const value = key ? props[key] : null;
    return value == null ? '' : String(value).trim();
  };
  const trails = [];
  for (const f of geojson.features || []) {
    if (!f.geometry) continue;
    let lines;
    if (f.geometry.type === 'LineString') lines = [f.geometry.coordinates];
    else if (f.geometry.type === 'MultiLineString') lines = f.geometry.coordinates;
    else continue;
    const props = f.properties || {};
    trails.push({
      id: trails.length,
      name: field(props, 'Label') || field(props, 'Name') || 'Unnamed trail',
      type: field(props, 'Trail_Type'),
      lines,
    });
  }
  if (!trails.length) throw new Error('no trails in the file');
  return thinVertices(trails);
}

// If Interpolate Shape was run without "Interpolate Vertices Only" there is a vertex every metre or so.
// Drop the ones that sit on a straight line, but keep line ends and anything another trail also touches.
function thinVertices(trails) {
  const lines = trails.flatMap(t => t.lines);
  const [kx, ky] = metresPerDegree(lines[0][0][1]);
  const spacing = [];
  for (const line of lines)
    for (let i = 7; i < line.length; i += 7)
      spacing.push(Math.hypot((line[i][0] - line[i - 1][0]) * kx, (line[i][1] - line[i - 1][1]) * ky));
  spacing.sort((a, b) => a - b);
  if (!spacing.length || spacing[spacing.length >> 1] >= 2) return trails;

  const key = p => p[0].toFixed(7) + ',' + p[1].toFixed(7);
  const uses = new Map();
  for (const line of lines)
    for (const k of new Set(line.map(key))) uses.set(k, (uses.get(k) || 0) + 1);

  const thin = line => {
    const kept = [line[0]];
    for (let i = 1; i < line.length - 1; i++) {
      const a = kept[kept.length - 1], b = line[i], c = line[i + 1];
      const p = distToLine(b[0] * kx, b[1] * ky, a[0] * kx, a[1] * ky, c[0] * kx, c[1] * ky);
      if (uses.get(key(b)) > 1 || p.d > 0.02) kept.push(b);
    }
    kept.push(line[line.length - 1]);
    return kept;
  };
  for (const t of trails) t.lines = t.lines.map(thin);
  return trails;
}

function metresPerDegree(lat) {
  const r = lat * Math.PI / 180;
  return [
    111412.84 * Math.cos(r) - 93.5 * Math.cos(3 * r) + 0.118 * Math.cos(5 * r),
    111132.92 - 559.82 * Math.cos(2 * r) + 1.175 * Math.cos(4 * r),
  ];
}

// nearest point to (x, y) on the line from 1 to 2
function distToLine(x, y, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1, len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / len2)) : 0;
  return { t, d: Math.hypot(x - x1 - t * dx, y - y1 - t * dy) };
}

function buildNetwork(trails) {
  const lats = trails.flatMap(t => t.lines.map(line => line[0][1]));
  const [kx, ky] = metresPerDegree(lats.reduce((a, b) => a + b) / lats.length);

  // snap vertices together
  const points = [], cells = new Map();
  const cellKey = (cx, cy) => cx + ',' + cy;
  function pointAt(c) {
    const x = c[0] * kx, y = c[1] * ky, cx = Math.floor(x / SNAP), cy = Math.floor(y / SNAP);
    let best = -1, bestDist = SNAP;
    for (let i = cx - 1; i <= cx + 1; i++)
      for (let j = cy - 1; j <= cy + 1; j++)
        for (const id of cells.get(cellKey(i, j)) || []) {
          const d = Math.hypot(x - points[id].x, y - points[id].y);
          if (d <= bestDist) { best = id; bestDist = d; }
        }
    if (best >= 0) return best;
    points.push({ x, y, z: c.length > 2 && c[2] != null ? c[2] : null });
    const k = cellKey(cx, cy);
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(points.length - 1);
    return points.length - 1;
  }

  // edges between neighbouring vertices; trails drawn on the same vertices share the edge
  const edges = [], edgeIds = new Map();
  for (const t of trails)
    for (const line of t.lines) {
      const ids = line.map(pointAt);
      for (let i = 1; i < ids.length; i++) {
        const a = ids[i - 1], b = ids[i];
        if (a === b) continue;
        const k = Math.min(a, b) + ':' + Math.max(a, b);
        if (edgeIds.has(k)) {
          const e = edges[edgeIds.get(k)];
          if (!e.trails.includes(t.id)) e.trails.push(t.id);
        } else {
          edgeIds.set(k, edges.length);
          edges.push({ a, b, trails: [t.id] });
        }
      }
    }
  for (const e of edges) e.key = e.trails.sort((a, b) => a - b).join();
  const edgesAt = points.map(() => []);
  edges.forEach((e, i) => { edgesAt[e.a].push(i); edgesAt[e.b].push(i); });

  // a junction is a dead end, a crossing, or a spot where one trail turns into another
  const isJunction = p => edgesAt[p].length !== 2 || edges[edgesAt[p][0]].key !== edges[edgesAt[p][1]].key;

  // follow edges from junction to junction to get the pieces
  const nodes = [], nodeIds = new Map(), segs = [], done = new Set();
  const nodeAt = p => {
    if (!nodeIds.has(p)) { nodeIds.set(p, nodes.length); nodes.push({ x: points[p].x, y: points[p].y }); }
    return nodeIds.get(p);
  };
  function follow(p, ei) {
    const path = [p], ids = edges[ei].trails;
    while (ei !== undefined) {
      done.add(ei);
      p = edges[ei].a === p ? edges[ei].b : edges[ei].a;
      path.push(p);
      ei = isJunction(p) ? undefined : edgesAt[p].find(i => !done.has(i));
    }
    const pts = path.map(i => points[i]), cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
    segs.push({
      id: segs.length,
      a: nodeAt(path[0]),
      b: nodeAt(path[path.length - 1]),
      trails: ids,
      names: [...new Set(ids.map(i => trails[i].name))],
      types: [...new Set(ids.map(i => trails[i].type))],
      pts,
      cum,
      len: cum[cum.length - 1],
      latlngs: pts.map(q => [q.y / ky, q.x / kx]),
    });
  }
  edgesAt.forEach((list, p) => { if (list.length && isJunction(p)) for (const ei of list) if (!done.has(ei)) follow(p, ei); });
  edges.forEach((e, ei) => { if (!done.has(ei)) follow(e.a, ei); }); // closed loops with no junction

  // grid of the line pieces so finding the nearest trail is quick
  const CELL = 40, grid = new Map();
  for (const s of segs)
    for (let i = 1; i < s.pts.length; i++) {
      const p = s.pts[i - 1], q = s.pts[i];
      for (let cx = Math.floor(Math.min(p.x, q.x) / CELL); cx <= Math.floor(Math.max(p.x, q.x) / CELL); cx++)
        for (let cy = Math.floor(Math.min(p.y, q.y) / CELL); cy <= Math.floor(Math.max(p.y, q.y) / CELL); cy++) {
          const k = cellKey(cx, cy);
          if (!grid.has(k)) grid.set(k, []);
          grid.get(k).push([s, i]);
        }
    }
  // closest trail within r metres: { seg, along, d } where along is the distance from the start of the piece
  function nearestTrail(lat, lng, r) {
    const x = lng * kx, y = lat * ky;
    let best = null;
    for (let cx = Math.floor((x - r) / CELL); cx <= Math.floor((x + r) / CELL); cx++)
      for (let cy = Math.floor((y - r) / CELL); cy <= Math.floor((y + r) / CELL); cy++)
        for (const [s, i] of grid.get(cellKey(cx, cy)) || []) {
          const p = s.pts[i - 1], q = s.pts[i], hit = distToLine(x, y, p.x, p.y, q.x, q.y);
          if (hit.d <= r && (!best || hit.d < best.d))
            best = { seg: s.id, d: hit.d, along: s.cum[i - 1] + hit.t * (s.cum[i] - s.cum[i - 1]) };
        }
    return best;
  }
  function nearestNode(lat, lng, allowed) {
    const x = lng * kx, y = lat * ky;
    let best = null, bestDist = Infinity;
    nodes.forEach((n, i) => {
      if (allowed && !allowed.has(i)) return;
      const d = Math.hypot(n.x - x, n.y - y);
      if (d < bestDist) { best = i; bestDist = d; }
    });
    return best;
  }

  return {
    trails, segs, nodes, nearestTrail, nearestNode,
    hasElevation: points.every(p => p.z != null),
    toLatLng: p => [p.y / ky, p.x / kx],
    // the format solver.js wants: [id, end junction, other end junction, length]
    solver: { nodes, segs: segs.map(s => [s.id, s.a, s.b, s.len]) },
  };
}
