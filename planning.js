// "Trail planning" tab: click a start, then click trails in the order you want to do them.
// Nothing is optimized. If a trail doesn't touch the end of the route, the shortest way to it is added.

// A position is { seg, along }: a piece of trail and the distance from its beginning.
const planning = {
  start: null,
  steps: [], // { seg, from, to }, see buildRoute in route.js
  history: [],

  open() { this.update(); },
  close() { preview.setLatLngs([]); startDot.remove(); },

  // where the route ends so far
  end() {
    const last = this.steps[this.steps.length - 1];
    return last ? { seg: last.seg, along: last.to } : this.start;
  },

  change(start, steps) {
    this.history.push({ start: this.start, steps: this.steps });
    this.start = start;
    this.steps = steps;
    this.update();
  },
  undo() {
    if (!this.history.length) return;
    Object.assign(this, this.history.pop());
    this.update();
  },

  hover(hit) {
    map.getContainer().style.cursor = hit ? 'pointer' : '';
    preview.setLatLngs([]);
    startDot.remove();
    if (!hit) return '';
    if (!this.start) {
      startDot.setLatLng(latLngAt(snapToEnd(hit))).addTo(map);
      return trailText(hit.seg) + '<br>Click to start here';
    }
    const steps = this.stepsToAdd(hit);
    if (!steps) return trailText(hit.seg);
    preview.setLatLngs(steps.map(s => pointsAlong(net.segs[s.seg], s.from, s.to).map(net.toLatLng)));
    return trailText(hit.seg) + `<br>Click to add ${distText(stepsLength(steps))}`;
  },
  endHover() { preview.setLatLngs([]); startDot.remove(); },

  click(hit) {
    if (!hit) return;
    this.endHover();
    if (!this.start) return this.change(snapToEnd(hit), []);
    const steps = this.stepsToAdd(hit);
    if (steps) this.change(this.start, [...this.steps, ...steps]);
    else showMessage("That trail isn't connected to your route.", 4000);
  },

  // the steps that get you from the end of the route to the clicked piece and along it to its other end
  stepsToAdd(hit) {
    const here = this.end(), seg = net.segs[hit.seg];
    if (here.seg === hit.seg && nodeAt(here) == null) return [{ seg: seg.id, from: here.along, to: hit.along > here.along ? seg.len : 0 }];
    const paths = pathsFrom(here), toA = paths.dist[seg.a], toB = paths.dist[seg.b];
    if (toA === Infinity && toB === Infinity) return null;
    const forward = seg.a === seg.b ? hit.along < seg.len / 2 : toA < toB;
    return [...stepsTo(here, paths, forward ? seg.a : seg.b), forward ? { seg: seg.id, from: 0, to: seg.len } : { seg: seg.id, from: seg.len, to: 0 }];
  },

  // shortest way back to where the route started
  backToStart() {
    const here = this.end(), start = this.start, node = nodeAt(start), paths = pathsFrom(here), seg = net.segs[start.seg];
    let back;
    if (node != null) back = stepsTo(here, paths, node);
    else {
      const fromA = paths.dist[seg.a] + start.along <= paths.dist[seg.b] + seg.len - start.along;
      back = [...stepsTo(here, paths, fromA ? seg.a : seg.b), { seg: seg.id, from: fromA ? 0 : seg.len, to: start.along }];
    }
    this.change(start, [...this.steps, ...back]);
  },

  update() {
    const { start, steps } = this, any = steps.length > 0;
    styleTrails(() => ({ weight: 3, opacity: any ? 0.7 : 0.85 }));
    const first = start && latLngAt(start), last = start && latLngAt(this.end());
    $('plan-undo').disabled = !this.history.length;
    $('plan-clear').disabled = !start;
    $('plan-back').disabled = !any || map.distance(first, last) < 1;
    $('plan-outback').disabled = !any;
    if (any) {
      showRoute($('planned-route'), buildRoute(steps), { onReverse: () => this.change(this.end(), reverseSteps(steps)) });
      return;
    }
    hideRoute();
    $('planned-route').innerHTML = `<p>${start ? 'Start set. Now click the first trail.' : 'No route yet. Click a trail on the map to set the start.'}</p>`;
    if (start) endMarker(first, 'S', 'start').addTo(routeLayer);
  },
};

const preview = L.polyline([], { renderer: routeCanvas, interactive: false, color: '#fff', weight: 4, dashArray: '2 7' }).addTo(map);
const startDot = L.circleMarker([0, 0], { renderer: cursorCanvas, interactive: false, radius: 6, color: '#111', weight: 2, fillColor: '#3fae5a', fillOpacity: 1 });

const latLngAt = pos => net.toLatLng(pointAlong(net.segs[pos.seg], pos.along));
const stepsLength = steps => steps.reduce((sum, s) => sum + Math.abs(s.to - s.from), 0);

// junction at this position, or null if it is partway along a piece
function nodeAt(pos) {
  const seg = net.segs[pos.seg];
  return pos.along === 0 ? seg.a : pos.along === seg.len ? seg.b : null;
}
// use the junction if the click was close to one
function snapToEnd({ seg, along }) {
  const len = net.segs[seg].len, near = 14 * metresPerPixel(map.getCenter().lat);
  if (Math.min(along, len - along) > near) return { seg, along };
  return { seg, along: along < len / 2 ? 0 : len };
}

function pathsFrom(pos) {
  const seg = net.segs[pos.seg], node = nodeAt(pos), graph = buildGraph(net.solver);
  return node != null ? dijkstra(graph, [node]) : dijkstra(graph, [seg.a, seg.b], [pos.along, seg.len - pos.along]);
}
function stepsTo(pos, paths, target) {
  const steps = [];
  let node = target;
  while (paths.prevSeg[node] !== -1) {
    const seg = net.segs[paths.prevSeg[node]], forward = seg.b === node;
    steps.unshift({ seg: seg.id, from: forward ? 0 : seg.len, to: forward ? seg.len : 0 });
    node = paths.prevNode[node];
  }
  // starting partway along a piece: first get to the junction where the path begins
  if (nodeAt(pos) == null) {
    const seg = net.segs[pos.seg], toA = seg.a === seg.b ? pos.along < seg.len / 2 : node === seg.a;
    steps.unshift({ seg: seg.id, from: pos.along, to: toA ? 0 : seg.len });
  }
  return steps;
}

$('plan-undo').onclick = () => planning.undo();
$('plan-clear').onclick = () => planning.change(null, []);
$('plan-back').onclick = () => planning.backToStart();
$('plan-outback').onclick = () => planning.change(planning.start, [...planning.steps, ...reverseSteps(planning.steps)]);
