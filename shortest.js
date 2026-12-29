// "Shortest route" tab: pick any set of trails and get the shortest route that covers all of them.

const shortest = {
  picked: new Set(), // ids of the picked pieces
  history: [],
  start: null, // junction ids, or null
  finish: null,
  setting: null, // 'start' or 'finish' while waiting for a click on the map
  lasso: null, // 'add' or 'remove' while a lasso button is on
  steps: null,
  error: '',
  joins: [], // pieces that would connect the picks when link trails are off
  segsByType: new Map(),
  segsByName: new Map(),

  // called once the trails have loaded
  init() {
    for (const s of net.segs) {
      for (const t of s.types) addTo(this.segsByType, t, s.id);
      for (const n of s.names) addTo(this.segsByName, n, s.id);
    }
    const order = Object.keys(TYPES);
    const types = [...this.segsByType.keys()].sort((a, b) => order.indexOf(a) - order.indexOf(b));
    $('types').innerHTML = types.map(t => `<label><input type="checkbox" data-type="${escapeHtml(t)}"> <span class="line" style="background:${typeColor(t)}"></span> ${escapeHtml(typeName(t))} <span class="dist"></span></label>`).join('');
    // open with the ski trails picked, as an example
    this.picked = new Set(this.segsByType.get('Ski_trails'));
    this.renderLists();
    this.solve();
  },

  open() {
    this.renderLists();
    this.update();
  },
  close() {
    this.waitFor(null);
    this.setLasso(null);
    joinLines.setLatLngs([]);
  },

  // ---- picking trails ----
  pick(ids, on) {
    this.history.push(new Set(this.picked));
    for (const id of ids) on ? this.picked.add(id) : this.picked.delete(id);
    this.solve();
  },
  toggle(ids) {
    this.pick(ids, !ids.every(id => this.picked.has(id)));
  },
  undo() {
    if (!this.history.length) return;
    this.picked = this.history.pop();
    this.solve();
  },
  clicked(id) {
    if (document.querySelector('[name=clickmode]:checked').value === 'piece') return [id];
    return net.segs.filter(s => s.trails.includes(net.segs[id].trails[0])).map(s => s.id);
  },

  hover(hit) {
    map.getContainer().style.cursor = this.setting || this.lasso ? 'crosshair' : hit ? 'pointer' : '';
    if (!hit || this.setting || lassoing) return '';
    highlightSegs(this.clicked(hit.seg));
    return trailText(hit.seg);
  },
  click(hit, latlng) {
    if (this.setting) {
      // with link trails off the start has to be on a picked trail
      const allowed = $('use-links').checked || !this.picked.size ? null : new Set([...this.picked].flatMap(id => [net.segs[id].a, net.segs[id].b]));
      this[this.setting] = net.nearestNode(latlng.lat, latlng.lng, allowed);
      this.waitFor(null);
      this.solve();
    } else if (hit) {
      this.pick(this.clicked(hit.seg), !this.picked.has(hit.seg));
    }
  },

  // ---- start and finish ----
  waitFor(which) {
    this.setting = which;
    showMessage(which ? `Click the map where you want to ${which}.` : '');
    this.renderEnds();
  },
  renderEnds() {
    $('start-text').textContent = this.start == null ? 'anywhere' : 'set on map';
    $('start-clear').hidden = this.start == null;
    $('finish-set').hidden = finishMode() !== 'point';
  },

  // ---- solving ----
  minLength() {
    return (+$('min-length').value || 0) * (units === UNITS.metric ? 1 : 0.3048);
  },
  solve() {
    this.steps = null;
    this.error = '';
    this.joins = [];
    const min = this.minLength(), required = [...this.picked].filter(id => net.segs[id].len >= min);
    if (this.picked.size && !required.length) this.error = 'Every piece you picked is shorter than the limit under Options.';
    else if (required.length) {
      const finish = finishMode() === 'point' ? this.finish ?? 'anywhere' : finishMode();
      try {
        const network = $('use-links').checked ? net.solver : this.picksOnly(required, finish);
        const result = network && solveRoute(network, required, { start: this.start, end: finish });
        if (result) {
          const used = new Set();
          this.steps = result.steps.map(({ seg, fwd }) => {
            const status = !this.picked.has(seg) ? 'link' : used.has(seg) ? 'repeat' : 'new', len = net.segs[seg].len;
            used.add(seg);
            return { seg, status, from: fwd ? 0 : len, to: fwd ? len : 0 };
          });
        }
      } catch (e) {
        this.error = e.message;
      }
    }
    if (activeTab === this) this.update();
  },

  // The network with every unpicked trail blocked. If the picks don't connect, sets an error and this.joins instead.
  picksOnly(required, finish) {
    const ends = new Set([...this.picked].flatMap(id => [net.segs[id].a, net.segs[id].b]));
    for (const [node, name] of [[this.start, 'start'], [finish, 'finish']])
      if (typeof node === 'number' && !ends.has(node)) {
        this.error = `Your ${name} is not on a trail you picked. Move it, or turn link trails back on.`;
        return null;
      }
    // group the junctions that are connected by picked trails
    const parent = new Map([...ends].map(n => [n, n]));
    const root = n => { while (parent.get(n) !== n) n = parent.get(n); return n; };
    for (const id of this.picked) parent.set(root(net.segs[id].a), root(net.segs[id].b));
    const needed = new Set(required.map(id => root(net.segs[id].a)));
    for (const node of [this.start, finish]) if (typeof node === 'number') needed.add(root(node));
    if (needed.size > 1) {
      const groups = [...needed].map(r => [...ends].filter(n => root(n) === r));
      this.joins = this.findJoins(groups);
      this.error = `The trails you picked are in ${needed.size} separate groups, and link trails are turned off. ` +
        `Adding ${this.joins.length} more piece${this.joins.length === 1 ? '' : 's'} (${distText(sumLength(this.joins))}) would connect them. They are dashed on the map.`;
      return null;
    }
    return { nodes: net.nodes, segs: net.solver.segs.map(s => [...s, !this.picked.has(s[0])]) };
  },
  // shortest set of trails that connects the groups (minimum spanning tree)
  findJoins(groups) {
    const graph = buildGraph(net.solver), paths = groups.map(g => dijkstra(graph, g)), joined = [0], joins = new Set();
    while (joined.length < groups.length) {
      let best = { d: Infinity };
      for (const i of joined)
        groups.forEach((group, j) => {
          if (!joined.includes(j)) for (const n of group) if (paths[i].dist[n] < best.d) best = { d: paths[i].dist[n], i, j, n };
        });
      if (best.d === Infinity) break;
      joined.push(best.j);
      for (const id of tracePath(paths[best.i], best.n)) if (!this.picked.has(id)) joins.add(id);
    }
    return [...joins];
  },

  // ---- drawing ----
  update() {
    const min = this.minLength(), picked = [...this.picked];
    $('picked').textContent = picked.length ? `${distText(sumLength(picked))} picked (${picked.length} piece${picked.length === 1 ? '' : 's'})` : 'Nothing picked yet';
    $('undo').disabled = !this.history.length;
    $('clear').disabled = !picked.length;
    for (const box of document.querySelectorAll('#types input')) setCheck(box, this.segsByType.get(box.dataset.type), this.picked);
    for (const box of document.querySelectorAll('#names input')) setCheck(box, this.segsByName.get(box.dataset.name), this.picked);
    this.renderEnds();
    styleTrails(s => {
      if (!this.picked.has(s.id)) return { weight: 2, opacity: this.steps ? 0.55 : 0.8 };
      return { weight: 5, opacity: this.steps ? 0.5 : 1, dashArray: s.len < min ? '6 8' : null };
    });
    joinLines.setLatLngs(this.joins.map(id => net.segs[id].latlngs));

    const box = $('shortest-route');
    if (this.steps) {
      const route = buildRoute(this.steps), sum = status => route.steps.filter(s => s.status === status).reduce((t, s) => t + s.d1 - s.d0, 0);
      showRoute(box, route, {
        strip: true,
        rows: [['Your trails', distText(sum('new'))], ['Repeated', distText(sum('repeat'))], ['Link trails', distText(sum('link'))]],
        onReverse: () => { this.steps = reverseStatus(this.steps); this.update(); },
      });
      return;
    }
    hideRoute();
    box.innerHTML = this.error ? `<p class="error">${escapeHtml(this.error)}</p>` : '<p>Pick at least one trail to get a route.</p>';
    if (this.joins.length) {
      box.innerHTML += '<p><button id="add-joins">Add them</button> <button id="show-joins">Show me</button></p>';
      $('add-joins').onclick = () => this.pick(this.joins, true);
      $('show-joins').onclick = () => zoomToSegs(this.joins.map(id => net.segs[id]));
    }
  },
  renderLists() {
    for (const box of document.querySelectorAll('#types input')) box.parentNode.querySelector('.dist').textContent = distText(sumLength(this.segsByType.get(box.dataset.type)));
    const find = $('search').value.trim().toLowerCase();
    const names = [...this.segsByName.keys()].filter(n => n.toLowerCase().includes(find)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    $('names').innerHTML = names.map(n => `<label title="${escapeHtml(n)}"><input type="checkbox" data-name="${escapeHtml(n)}"> <span class="name">${escapeHtml(n)}</span> <span class="dist">${distText(sumLength(this.segsByName.get(n)))}</span></label>`).join('') || 'No trails with that name.';
    for (const box of document.querySelectorAll('#names input')) setCheck(box, this.segsByName.get(box.dataset.name), this.picked);
    $('min-unit').textContent = units === UNITS.metric ? 'm' : 'ft';
  },

  // ---- lasso ----
  setLasso(mode) {
    this.lasso = this.lasso === mode ? null : mode;
    $('lasso-add').classList.toggle('on', this.lasso === 'add');
    $('lasso-remove').classList.toggle('on', this.lasso === 'remove');
    map.getContainer().classList.toggle('lasso', !!this.lasso);
  },
};

function addTo(m, key, value) {
  if (!m.has(key)) m.set(key, []);
  m.get(key).push(value);
}
const sumLength = ids => ids.reduce((sum, id) => sum + net.segs[id].len, 0);
const finishMode = () => document.querySelector('[name=finish]:checked').value;

function setCheck(box, ids, picked) {
  const n = ids.filter(id => picked.has(id)).length;
  box.checked = n === ids.length;
  box.indeterminate = n > 0 && n < ids.length;
}
// going the other way, a piece that was new the first time may now be the repeat
function reverseStatus(steps) {
  const used = new Set();
  return reverseSteps(steps).map(s => {
    const status = s.status === 'link' ? 'link' : used.has(s.seg) ? 'repeat' : 'new';
    used.add(s.seg);
    return { ...s, status };
  });
}

const joinLines = L.polyline([], { renderer: routeCanvas, interactive: false, color: ROUTE_COLOR, weight: 5, dashArray: '8 8' }).addTo(map);

// Draw around trails to pick or unpick them: lasso buttons, or shift+drag / alt+drag
let lassoing = null; // { mode, path, line } while drawing
const mapBox = map.getContainer();
mapBox.addEventListener('pointerdown', e => {
  ignoreClick = false;
  if (activeTab !== shortest || shortest.setting || !net) return;
  if (lassoing) return endLasso(false); // second finger down: it's a pinch
  const mode = shortest.lasso || (e.shiftKey && 'add') || (e.altKey && 'remove');
  if (!mode || e.button || e.target.closest('.leaflet-control')) return;
  map.dragging.disable();
  endHover();
  lassoing = { mode, path: [map.mouseEventToLatLng(e)], line: L.polygon([], { interactive: false, color: '#fff', weight: 1.5, dashArray: '5 4', fillOpacity: 0.08 }).addTo(map) };
}, true);
document.addEventListener('pointermove', e => {
  if (!lassoing) return;
  lassoing.path.push(map.mouseEventToLatLng(e));
  lassoing.line.setLatLngs(lassoing.path);
});
document.addEventListener('pointerup', () => lassoing && endLasso(true));
document.addEventListener('pointercancel', () => lassoing && endLasso(false));

function endLasso(finished) {
  const { mode, path, line } = lassoing;
  lassoing = null;
  line.remove();
  map.dragging.enable();
  if (!finished || path.length < 5) return;
  ignoreClick = true;
  // a piece counts if at least half of its points are inside
  const inside = ([lat, lng]) => {
    let odd = false;
    for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
      const a = path[i], b = path[j];
      if (a.lat > lat !== b.lat > lat && lng < ((b.lng - a.lng) * (lat - a.lat)) / (b.lat - a.lat) + a.lng) odd = !odd;
    }
    return odd;
  };
  const ids = net.segs.filter(s => s.latlngs.filter(inside).length >= s.latlngs.length / 2).map(s => s.id);
  if (ids.length) shortest.pick(ids, mode === 'add');
}

// ---- side panel ----
$('undo').onclick = () => shortest.undo();
$('clear').onclick = () => shortest.pick([...shortest.picked], false);
$('invert').onclick = () => {
  shortest.history.push(shortest.picked);
  shortest.picked = new Set(net.segs.map(s => s.id).filter(id => !shortest.picked.has(id)));
  shortest.solve();
};
$('lasso-add').onclick = () => shortest.setLasso('add');
$('lasso-remove').onclick = () => shortest.setLasso('remove');
$('types').onchange = e => shortest.toggle(shortest.segsByType.get(e.target.dataset.type));
$('names').onchange = e => shortest.toggle(shortest.segsByName.get(e.target.dataset.name));
$('names').onmouseover = e => {
  const box = e.target.closest('label')?.querySelector('input');
  highlightSegs(box ? shortest.segsByName.get(box.dataset.name) : []);
};
$('names').onmouseleave = () => highlightSegs([]);
$('search').oninput = () => shortest.renderLists();
$('use-links').onchange = () => shortest.solve();
$('min-length').oninput = () => shortest.solve();
$('start-set').onclick = () => shortest.waitFor('start');
$('start-clear').onclick = () => { shortest.start = null; shortest.solve(); };
$('finish-set').onclick = () => shortest.waitFor('finish');
for (const radio of document.querySelectorAll('[name=finish]')) {
  radio.onchange = () => {
    if (radio.value === 'point' && shortest.finish == null) shortest.waitFor('finish');
    else shortest.waitFor(null);
    shortest.solve();
  };
}
