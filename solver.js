// Shortest route solver (Rural Postman Problem): cover every picked piece at least once,
// using other trails to get between them, with the least total distance.
//   1. join separate groups of picks with the shortest links between them
//   2. pair up the odd junctions with a minimum weight matching
//   3. walk the result as an Euler tour
// The matching is a port of max_weight_matching from networkx (BSD license).

function maxWeightMatching(n, nbrs, W, maxcardinality) {
  // n nodes 0..n-1, nbrs(v) -> array of neighbours, W(v,w) -> integer weight
  const NONODE = -1;
  const isB = x => typeof x === 'object';
  class Blossom {
    constructor() {
      this.childs = null;
      this.edges = null;
      this.mybestedges = null;
    }
  }
  const leaves = b => {
    const out = [],
      st = [...b.childs];
    while (st.length) {
      const t = st.pop();
      if (isB(t)) st.push(...t.childs);
      else out.push(t);
    }
    return out;
  };
  let maxweight = 0;
  for (let v = 0; v < n; v++) for (const w of nbrs(v)) if (v !== w && W(v, w) > maxweight) maxweight = W(v, w);
  const mate = new Map(),
    label = new Map(),
    labeledge = new Map(),
    bestedge = new Map();
  const inblossom = Array.from({ length: n }, (_, i) => i);
  const blossomparent = new Map(),
    blossombase = new Map(),
    blossomdual = new Map(),
    allowedge = new Set();
  for (let v = 0; v < n; v++) {
    blossomparent.set(v, null);
    blossombase.set(v, v);
  }
  const dualvar = new Array(n).fill(maxweight);
  let queue = [];
  const ak = (v, w) => v * n + w;
  const slack = (v, w) => dualvar[v] + dualvar[w] - 2 * W(v, w);
  const lab = x => label.get(x);

  function assignLabel(w, t, v) {
    const b = inblossom[w];
    label.set(w, t);
    label.set(b, t);
    const le = v !== null ? [v, w] : null;
    labeledge.set(w, le);
    labeledge.set(b, le);
    bestedge.set(w, null);
    bestedge.set(b, null);
    if (t === 1) {
      if (isB(b)) queue.push(...leaves(b));
      else queue.push(b);
    } else if (t === 2) {
      const base = blossombase.get(b);
      assignLabel(mate.get(base), 1, base);
    }
  }
  function scanBlossom(v, w) {
    const path = [];
    let base = NONODE;
    while (v !== NONODE) {
      let b = inblossom[v];
      if (lab(b) & 4) {
        base = blossombase.get(b);
        break;
      }
      path.push(b);
      label.set(b, 5);
      if (labeledge.get(b) === null) v = NONODE;
      else {
        v = labeledge.get(b)[0];
        b = inblossom[v];
        v = labeledge.get(b)[0];
      }
      if (w !== NONODE) {
        const t = v;
        v = w;
        w = t;
      }
    }
    for (const b of path) label.set(b, 1);
    return base;
  }
  function addBlossom(base, v, w) {
    const bb = inblossom[base];
    let bv = inblossom[v],
      bw = inblossom[w];
    const b = new Blossom();
    blossombase.set(b, base);
    blossomparent.set(b, null);
    blossomparent.set(bb, b);
    const path = [],
      edgs = [[v, w]];
    b.childs = path;
    b.edges = edgs;
    while (bv !== bb) {
      blossomparent.set(bv, b);
      path.push(bv);
      edgs.push(labeledge.get(bv));
      v = labeledge.get(bv)[0];
      bv = inblossom[v];
    }
    path.push(bb);
    path.reverse();
    edgs.reverse();
    while (bw !== bb) {
      blossomparent.set(bw, b);
      path.push(bw);
      const le = labeledge.get(bw);
      edgs.push([le[1], le[0]]);
      w = le[0];
      bw = inblossom[w];
    }
    label.set(b, 1);
    labeledge.set(b, labeledge.get(bb));
    blossomdual.set(b, 0);
    for (const x of leaves(b)) {
      if (lab(inblossom[x]) === 2) queue.push(x);
      inblossom[x] = b;
    }
    const bestedgeto = new Map();
    for (const c of path) {
      let nblist;
      if (isB(c)) {
        if (c.mybestedges !== null) {
          nblist = c.mybestedges;
          c.mybestedges = null;
        } else {
          nblist = [];
          for (const x of leaves(c)) for (const y of nbrs(x)) if (x !== y) nblist.push([x, y]);
        }
      } else {
        nblist = [];
        for (const y of nbrs(c)) if (c !== y) nblist.push([c, y]);
      }
      for (const k of nblist) {
        let [i, j] = k;
        if (inblossom[j] === b) {
          const t = i;
          i = j;
          j = t;
        }
        const bj = inblossom[j];
        if (bj !== b && lab(bj) === 1 && (!bestedgeto.has(bj) || slack(i, j) < slack(...bestedgeto.get(bj)))) bestedgeto.set(bj, k);
      }
      bestedge.set(c, null);
    }
    b.mybestedges = [...bestedgeto.values()];
    let mybestedge = null,
      mybestslack = 0;
    bestedge.set(b, null);
    for (const k of b.mybestedges) {
      const ks = slack(...k);
      if (mybestedge === null || ks < mybestslack) {
        mybestedge = k;
        mybestslack = ks;
      }
    }
    bestedge.set(b, mybestedge);
  }
  function expandBlossom(b0, endstage) {
    function* rec(b) {
      for (const s of b.childs) {
        blossomparent.set(s, null);
        if (isB(s)) {
          if (endstage && blossomdual.get(s) === 0) yield s;
          else for (const v of leaves(s)) inblossom[v] = s;
        } else inblossom[s] = s;
      }
      if (!endstage && lab(b) === 2) {
        const entrychild = inblossom[labeledge.get(b)[1]];
        let j = b.childs.indexOf(entrychild),
          jstep;
        if (j & 1) {
          j -= b.childs.length;
          jstep = 1;
        } else jstep = -1;
        let [v, w] = labeledge.get(b);
        while (j !== 0) {
          let p, q;
          if (jstep === 1) [p, q] = b.edges.at(j);
          else [q, p] = b.edges.at(j - 1);
          label.delete(w);
          label.delete(q);
          assignLabel(w, 2, v);
          allowedge.add(ak(p, q));
          allowedge.add(ak(q, p));
          j += jstep;
          if (jstep === 1) [v, w] = b.edges.at(j);
          else [w, v] = b.edges.at(j - 1);
          allowedge.add(ak(v, w));
          allowedge.add(ak(w, v));
          j += jstep;
        }
        const bw = b.childs.at(j);
        label.set(w, 2);
        label.set(bw, 2);
        labeledge.set(w, [v, w]);
        labeledge.set(bw, [v, w]);
        bestedge.set(bw, null);
        j += jstep;
        while (b.childs.at(j) !== entrychild) {
          const bv = b.childs.at(j);
          if (lab(bv) === 1) {
            j += jstep;
            continue;
          }
          let vv;
          if (isB(bv)) {
            for (vv of leaves(bv)) if (lab(vv)) break;
          } else vv = bv;
          if (lab(vv)) {
            label.delete(vv);
            label.delete(mate.get(blossombase.get(bv)));
            assignLabel(vv, 2, labeledge.get(vv)[0]);
          }
          j += jstep;
        }
      }
      label.delete(b);
      labeledge.delete(b);
      bestedge.delete(b);
      blossomparent.delete(b);
      blossombase.delete(b);
      blossomdual.delete(b);
    }
    const stack = [rec(b0)];
    while (stack.length) {
      const r = stack[stack.length - 1].next();
      if (!r.done) stack.push(rec(r.value));
      else stack.pop();
    }
  }
  function augmentBlossom(b0, v0) {
    function* rec(b, v) {
      let t = v;
      while (blossomparent.get(t) !== b) t = blossomparent.get(t);
      if (isB(t)) yield [t, v];
      const i = b.childs.indexOf(t);
      let j = i,
        jstep;
      if (i & 1) {
        j -= b.childs.length;
        jstep = 1;
      } else jstep = -1;
      while (j !== 0) {
        j += jstep;
        t = b.childs.at(j);
        let w, x;
        if (jstep === 1) [w, x] = b.edges.at(j);
        else [x, w] = b.edges.at(j - 1);
        if (isB(t)) yield [t, w];
        j += jstep;
        t = b.childs.at(j);
        if (isB(t)) yield [t, x];
        mate.set(w, x);
        mate.set(x, w);
      }
      b.childs = b.childs.slice(i).concat(b.childs.slice(0, i));
      b.edges = b.edges.slice(i).concat(b.edges.slice(0, i));
      blossombase.set(b, blossombase.get(b.childs[0]));
    }
    const stack = [rec(b0, v0)];
    while (stack.length) {
      const r = stack[stack.length - 1].next();
      if (!r.done) stack.push(rec(...r.value));
      else stack.pop();
    }
  }
  function augmentMatching(v, w) {
    for (let [s, j] of [
      [v, w],
      [w, v],
    ]) {
      while (true) {
        const bs = inblossom[s];
        if (isB(bs)) augmentBlossom(bs, s);
        mate.set(s, j);
        if (labeledge.get(bs) === null) break;
        const t = labeledge.get(bs)[0],
          bt = inblossom[t];
        [s, j] = labeledge.get(bt);
        if (isB(bt)) augmentBlossom(bt, j);
        mate.set(j, s);
      }
    }
  }
  while (true) {
    label.clear();
    labeledge.clear();
    bestedge.clear();
    for (const b of blossomdual.keys()) b.mybestedges = null;
    allowedge.clear();
    queue = [];
    for (let v = 0; v < n; v++) if (!mate.has(v) && lab(inblossom[v]) === undefined) assignLabel(v, 1, null);
    let augmented = false;
    while (true) {
      while (queue.length && !augmented) {
        const v = queue.pop();
        for (const w of nbrs(v)) {
          if (w === v) continue;
          const bv = inblossom[v],
            bw = inblossom[w];
          if (bv === bw) continue;
          let kslack;
          if (!allowedge.has(ak(v, w))) {
            kslack = slack(v, w);
            if (kslack <= 0) {
              allowedge.add(ak(v, w));
              allowedge.add(ak(w, v));
            }
          }
          if (allowedge.has(ak(v, w))) {
            if (lab(bw) === undefined) assignLabel(w, 2, v);
            else if (lab(bw) === 1) {
              const base = scanBlossom(v, w);
              if (base !== NONODE) addBlossom(base, v, w);
              else {
                augmentMatching(v, w);
                augmented = true;
                break;
              }
            } else if (lab(w) === undefined) {
              label.set(w, 2);
              labeledge.set(w, [v, w]);
            }
          } else if (lab(bw) === 1) {
            const be = bestedge.get(bv);
            if (be == null || kslack < slack(...be)) bestedge.set(bv, [v, w]);
          } else if (lab(w) === undefined) {
            const be = bestedge.get(w);
            if (be == null || kslack < slack(...be)) bestedge.set(w, [v, w]);
          }
        }
      }
      if (augmented) break;
      let deltatype = -1,
        delta = null,
        deltaedge = null,
        deltablossom = null;
      if (!maxcardinality) {
        deltatype = 1;
        delta = Math.min(...dualvar);
      }
      for (let v = 0; v < n; v++) {
        const be = bestedge.get(v);
        if (lab(inblossom[v]) === undefined && be != null) {
          const d = slack(...be);
          if (deltatype === -1 || d < delta) {
            delta = d;
            deltatype = 2;
            deltaedge = be;
          }
        }
      }
      for (const [b, par] of blossomparent) {
        const be = bestedge.get(b);
        if (par === null && lab(b) === 1 && be != null) {
          const d = slack(...be) / 2;
          if (deltatype === -1 || d < delta) {
            delta = d;
            deltatype = 3;
            deltaedge = be;
          }
        }
      }
      for (const [b, bd] of blossomdual) {
        if (blossomparent.get(b) === null && lab(b) === 2 && (deltatype === -1 || bd < delta)) {
          delta = bd;
          deltatype = 4;
          deltablossom = b;
        }
      }
      if (deltatype === -1) {
        deltatype = 1;
        delta = Math.max(0, Math.min(...dualvar));
      }
      for (let v = 0; v < n; v++) {
        const l = lab(inblossom[v]);
        if (l === 1) dualvar[v] -= delta;
        else if (l === 2) dualvar[v] += delta;
      }
      for (const [b, bd] of blossomdual) {
        if (blossomparent.get(b) === null) {
          const l = lab(b);
          if (l === 1) blossomdual.set(b, bd + delta);
          else if (l === 2) blossomdual.set(b, bd - delta);
        }
      }
      if (deltatype === 1) break;
      else if (deltatype === 2 || deltatype === 3) {
        const [v, w] = deltaedge;
        allowedge.add(ak(v, w));
        allowedge.add(ak(w, v));
        queue.push(v);
      } else if (deltatype === 4) expandBlossom(deltablossom, false);
    }
    if (!augmented) break;
    for (const b of [...blossomdual.keys()]) {
      if (!blossomdual.has(b)) continue;
      if (blossomparent.get(b) === null && lab(b) === 1 && blossomdual.get(b) === 0) expandBlossom(b, true);
    }
  }
  return mate;
}

// min-weight perfect matching on an (almost) complete graph given by cost(i,j); cost=null means no edge
function minWeightPerfectMatching(k, cost) {
  const C = [],
    adj = [];
  let maxc = 0;
  for (let i = 0; i < k; i++) {
    C.push(new Array(k).fill(null));
    adj.push([]);
  }
  for (let i = 0; i < k; i++)
    for (let j = i + 1; j < k; j++) {
      const c = cost(i, j);
      if (c === null) continue;
      const ci = Math.round(c * 10); // decimetres -> integer arithmetic
      C[i][j] = C[j][i] = ci;
      adj[i].push(j);
      adj[j].push(i);
      if (ci > maxc) maxc = ci;
    }
  const M = maxc + 1;
  const mate = maxWeightMatching(
    k,
    v => adj[v],
    (v, w) => M - C[v][w],
    true,
  );
  const pairs = [];
  for (const [a, b] of mate) if (a < b) pairs.push([a, b]);
  return pairs;
}

// graph helpers
class MinHeap {
  constructor() {
    this.a = [];
  }
  push(d, v) {
    const a = this.a;
    a.push([d, v]);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p][0] <= a[i][0]) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop() {
    const a = this.a,
      top = a[0],
      last = a.pop();
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1,
          r = l + 1;
        let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
  get size() {
    return this.a.length;
  }
}

function buildGraph(net) {
  const n = net.nodes.length,
    adj = Array.from({ length: n }, () => []);
  net.segs.forEach((s, i) => {
    if (s[4]) return;
    /* s[4] = off limits */ adj[s[1]].push([i, s[2]]);
    if (s[1] !== s[2]) adj[s[2]].push([i, s[1]]);
  });
  return { n, adj, len: net.segs.map(s => s[3]), ends: net.segs.map(s => [s[1], s[2]]) };
}

// Dijkstra from one or more junctions. startDist (optional) gives each source a head start distance.
function dijkstra(G, sources, startDist) {
  const dist = new Float64Array(G.n).fill(Infinity),
    prevSeg = new Int32Array(G.n).fill(-1),
    prevNode = new Int32Array(G.n).fill(-1);
  const h = new MinHeap();
  sources.forEach((s, i) => {
    const d = startDist ? startDist[i] : 0;
    if (d < dist[s]) {
      dist[s] = d;
      h.push(d, s);
    }
  });
  while (h.size) {
    const [d, u] = h.pop();
    if (d > dist[u]) continue;
    for (const [si, v] of G.adj[u]) {
      const nd = d + G.len[si];
      if (nd < dist[v]) {
        dist[v] = nd;
        prevSeg[v] = si;
        prevNode[v] = u;
        h.push(nd, v);
      }
    }
  }
  return { dist, prevSeg, prevNode };
}
function tracePath(dj, target) {
  // list of segment ids from source set to target
  const out = [];
  let v = target;
  while (dj.prevSeg[v] !== -1) {
    out.push(dj.prevSeg[v]);
    v = dj.prevNode[v];
  }
  return out.reverse();
}

// main solve
// opts: { start: nodeId|null, end: 'loop' | 'anywhere' | nodeId }
function solveRoute(net, selected, opts = {}) {
  const G = buildGraph(net);
  const start = opts.start ?? null,
    endMode = opts.end ?? 'loop';
  const required = [...new Set(selected)];
  if (!required.length) throw new Error('Select at least one trail.');
  const count = new Map(); // segment id -> number of traversals
  const add = s => count.set(s, (count.get(s) || 0) + 1);
  required.forEach(add);

  // 1. connected pieces of the selection (+ start / fixed end as their own piece)
  const par = new Map();
  const fd = x => {
    while (par.get(x) !== x) {
      par.set(x, par.get(par.get(x)));
      x = par.get(x);
    }
    return x;
  };
  const touch = x => {
    if (!par.has(x)) par.set(x, x);
  };
  for (const s of required) {
    const [a, b] = G.ends[s];
    touch(a);
    touch(b);
    par.set(fd(a), fd(b));
  }
  if (start !== null) touch(start);
  if (typeof endMode === 'number') touch(endMode);
  const groups = new Map();
  for (const x of par.keys()) {
    const r = fd(x);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(x);
  }
  const comps = [...groups.values()];
  let connectorLen = 0;
  if (comps.length > 1) {
    // Prim's MST over pieces, edge cost = shortest path between pieces
    const dj = comps.map(c => dijkstra(G, c));
    const compOf = new Int32Array(G.n).fill(-1);
    comps.forEach((c, i) => c.forEach(x => (compOf[x] = i)));
    const best = (i, j) => {
      let bd = Infinity,
        bn = -1;
      for (const x of comps[j])
        if (dj[i].dist[x] < bd) {
          bd = dj[i].dist[x];
          bn = x;
        }
      return [bd, bn];
    };
    const inTree = new Array(comps.length).fill(false);
    inTree[0] = true;
    for (let k = 1; k < comps.length; k++) {
      let bd = Infinity,
        bi = -1,
        bj = -1,
        bn = -1;
      for (let i = 0; i < comps.length; i++)
        if (inTree[i])
          for (let j = 0; j < comps.length; j++)
            if (!inTree[j]) {
              const [d, x] = best(i, j);
              if (d < bd) {
                bd = d;
                bi = i;
                bj = j;
                bn = x;
              }
            }
      if (bi < 0) throw new Error('Some selected trails are not connected to the rest of the network.');
      inTree[bj] = true;
      for (const s of tracePath(dj[bi], bn)) {
        add(s);
        connectorLen += G.len[s];
      }
    }
  }
  // 2. fix odd degrees with min-weight perfect matching
  const deg = new Map();
  const bump = x => deg.set(x, (deg.get(x) || 0) + 1);
  for (const [s, c] of count) {
    const [a, b] = G.ends[s];
    for (let i = 0; i < c; i++) {
      bump(a);
      bump(b);
    }
  }
  const want = x => {
    // desired parity of node x (1 = odd)
    if (typeof endMode === 'number' && start !== null && start !== endMode) return x === start || x === endMode ? 1 : 0;
    return 0;
  };
  let odd = [...deg.keys()].filter(x => ((deg.get(x) % 2) ^ want(x)) === 1);
  if (typeof endMode === 'number' && start !== null && start !== endMode) {
    for (const x of [start, endMode]) if (!deg.has(x)) odd.push(x);
  }
  let nDummy = 0;
  if (endMode === 'anywhere') {
    if (start !== null) {
      // start must be an end of the path: flip its parity, one free end
      odd = odd.includes(start) ? odd.filter(x => x !== start) : [...odd, start];
      nDummy = 1;
    } else nDummy = 2;
  }
  const dists = odd.map(x => dijkstra(G, [x]));
  const K = odd.length + nDummy;
  const pairs = minWeightPerfectMatching(K, (i, j) => {
    if (i >= odd.length && j >= odd.length) return null; // dummy-dummy not allowed
    if (i >= odd.length || j >= odd.length) {
      const real = odd[Math.min(i, j)];
      return start !== null && real === start && nDummy === 1 ? null : 0; // free end can't be the start
    }
    return dists[i].dist[odd[j]];
  });
  let endNode = null,
    endNode2 = null;
  for (const [i, j] of pairs) {
    if (j >= odd.length) {
      if (endNode === null) endNode = odd[i];
      else endNode2 = odd[i];
      continue;
    }
    for (const s of tracePath(dists[i], odd[j])) add(s);
  }
  // 3. Euler tour (Hierholzer) over the multigraph
  let tourStart = start;
  if (tourStart === null) tourStart = endMode === 'anywhere' ? (endNode2 ?? endNode) : G.ends[required[0]][0];
  if (tourStart === null) tourStart = G.ends[required[0]][0];
  const left = new Map(count);
  const ptr = new Map();
  const nextEdge = u => {
    const lst = G.adj[u];
    let p = ptr.get(u) || 0;
    while (p < lst.length && !(left.get(lst[p][0]) > 0)) p++;
    ptr.set(u, p);
    return p < lst.length ? lst[p] : null;
  };
  const stack = [[tourStart, -1]],
    tour = [];
  while (stack.length) {
    const [u] = stack[stack.length - 1];
    const e = nextEdge(u);
    if (e) {
      left.set(e[0], left.get(e[0]) - 1);
      stack.push([e[1], e[0]]);
    } else {
      const [v, s] = stack.pop();
      if (s >= 0) tour.push([s, v]);
    }
  }
  tour.reverse();
  // tour entries: [segment, nodeArrivedAt]
  const steps = [];
  let cur = tourStart;
  for (const [s, v] of tour) {
    const [a, b] = G.ends[s];
    const fwd = a === cur;
    steps.push({ seg: s, fwd });
    cur = v;
  }
  const usedEdges = [...left.values()].every(c => c === 0);
  const total = steps.reduce((t, st) => t + G.len[st.seg], 0);
  const reqLen = required.reduce((t, s) => t + G.len[s], 0);
  return { steps, total, required: reqLen, extra: total - reqLen, start: tourStart, end: cur, ok: usedEdges };
}
