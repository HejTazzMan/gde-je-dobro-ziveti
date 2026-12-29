/* The same answers as address.py and walk.py, worked out in the visitor's own browser: find an address, and the way on foot
   to the nearest place of every kind. Runs as a background worker of the public page; the tests compare it with Python. */
const Okolina = (() => {
  const SPEED = 80, SNAP = 250, SPLIT = 40, BUCKET = 125, TOUCH = 2, WALK_MIN = 30, REACH_MIN = [5, 10, 15], BEARINGS = 72, OFFERED = 8;
  const LAT0 = 44.8, LNG0 = 20.45, rad = d => d * Math.PI / 180;
  const KY = 111132.95 - 559.85 * Math.cos(rad(2 * LAT0)), KX = 111412.84 * Math.cos(rad(LAT0)) - 93.5 * Math.cos(rad(3 * LAT0));
  const toXY = p => [(p[1] - LNG0) * KX, (p[0] - LAT0) * KY], toLL = (x, y) => [LAT0 + y / KY, LNG0 + x / KX];
  const six = p => [Math.round(p[0] * 1e6) / 1e6, Math.round(p[1] * 1e6) / 1e6];

  /* [lat, lng, lat, lng...] as steps of a millionth of a degree from the previous point */
  function points(steps) {
    const out = [];
    let a = LAT0 * 1e6, b = LNG0 * 1e6;
    for (let i = 0; i < steps.length; i += 2) out.push([(a += steps[i]) / 1e6, (b += steps[i + 1]) / 1e6]);
    return out;
  }

  const CYR = Object.fromEntries([...'абвгдђежзијклљмнњопрстћуфхцчџш'].map((c, i) => [c, 'a b v g d dj e z z i j k l lj m n nj o p r s t c u f h c c dz s'.split(' ')[i]]));
  const FOLD = {š: 's', đ: 'dj', č: 'c', ć: 'c', ž: 'z'};
  const plain = s => [...s.toLowerCase()].map(c => CYR[c] ?? FOLD[c] ?? c).join('').split(/\s+/).filter(Boolean).join(' ');
  const words = s => s.match(/[\p{L}\p{N}_]+/gu) ?? [];
  const order = (a, b) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1; return 0; };

  class Book {
    constructor(d) {
      this.areas = d.areas;
      this.city = [...d.areas.map(plain), 'beograd', 'srbija'].sort((a, b) => b.length - a.length);
      this.streets = new Map();
      this.names = [];  // [street, alias or null, words]
      for (const [name, aliases, numbers, steps, areas] of d.streets) {
        const key = plain(name), doors = new Map(), at = points(steps);
        numbers.split(',').forEach((n, i) => {
          if (!doors.has(n)) doors.set(n, []);
          doors.get(n).push([at[i], typeof areas === 'number' ? areas : areas[i]]);
        });
        this.streets.set(key, {name, doors});
        this.names.push([key, null, words(key)]);
        for (const a of aliases) this.names.push([key, a, words(plain(a))]);
      }
    }

    read(text) {
      let q = plain(text.split(',')[0]).replace(/^[ .]+|[ .]+$/g, '');
      for (const c of this.city) if (q.endsWith(' ' + c)) q = q.slice(0, -c.length - 1);
      const m = q.match(/(?<![\p{L}\p{N}_])(\d+)\s*([a-z]?)$/u);
      return [words(m ? q.slice(0, m.index) : q).filter(w => !['ul', 'ulica', 'br', 'broj'].includes(w)), m && [+m[1], m[2]]];
    }

    match(typed) {
      const found = [];
      next: for (const [key, alias, all] of this.names) {
        const left = [...all];
        for (const w of typed) {
          const i = left.includes(w) ? left.indexOf(w) : left.findIndex(x => x.startsWith(w));
          if (i < 0) continue next;
          left.splice(i, 1);
        }
        found.push([typed.filter(w => !all.includes(w)).length, left.length, alias === null ? 0 : 1, key, alias]);
      }
      const best = new Map();
      for (const f of found.sort((a, b) => order(a.slice(0, 4), b.slice(0, 4)))) if (!best.has(f[3])) best.set(f[3], f[4]);
      return [...best];
    }

    offer(key, alias, n, exact) {
      const s = this.streets.get(key);
      return s.doors.get(n).map(([at, area]) => ({label: `${s.name} ${n}${alias ? ` (${alias})` : ''}, ${this.areas[area]}`, at, exact}))
        .sort((a, b) => order([a.label], [b.label]));
    }

    find(text) {
      const [typed, number] = this.read(text), streets = typed.length ? this.match(typed) : [];
      if (!number) return streets.slice(0, OFFERED).map(([k, a]) => ({label: this.streets.get(k).name + (a ? ` (${a})` : ''), street: true}));
      const n = number.join('');
      let out = streets.filter(([k]) => this.streets.get(k).doors.has(n)).flatMap(([k, a]) => this.offer(k, a, n, true));
      if (!out.length && streets.length) {
        const [key, alias] = streets[0];
        out = [...this.streets.get(key).doors.keys()].map(d => [Math.abs(parseInt(d) - number[0]), parseInt(d), d.replace(/^\d+/, ''), d])
          .sort(order).slice(0, 4).flatMap(d => this.offer(key, alias, d[3], false));
      }
      return out.slice(0, OFFERED);
    }
  }

  const cross = (p, q, a, b) => {
    const side = (o, s, t) => (s[0] - o[0]) * (t[1] - o[1]) - (s[1] - o[1]) * (t[0] - o[0]);
    return side(p, q, a) * side(p, q, b) < 0 && side(a, b, p) * side(a, b, q) < 0;
  };

  /* Banks, tracks and motorways nobody crosses between a door and the street */
  class Barriers {
    constructor(lines) {
      this.b = new Map();
      for (const line of lines) {
        const p = points(line).map(toXY);
        for (let i = 1; i < p.length; i++) this.each(p[i - 1], p[i], k => { this.b.has(k) ? this.b.get(k).push([p[i - 1], p[i]]) : this.b.set(k, [[p[i - 1], p[i]]]); });
      }
    }
    each(a, b, f) {
      const c = v => Math.floor(v / BUCKET);
      for (let i = c(Math.min(a[0], b[0])); i <= c(Math.max(a[0], b[0])); i++)
        for (let j = c(Math.min(a[1], b[1])); j <= c(Math.max(a[1], b[1])); j++) if (f(i * 100000 + j)) return true;
      return false;
    }
    between(p, q) {
      const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
      if (!this.b.size || d <= 2 * TOUCH) return false;
      const k = TOUCH / d, step = (a, b) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k], a = step(p, q), b = step(q, p);
      return this.each(a, b, key => this.b.get(key)?.some(s => cross(a, b, s[0], s[1])));
    }
  }

  class Net {
    constructor(d) {
      this.water = new Barriers(d.water);
      this.tracks = new Barriers(d.tracks);
      const X = [], Y = [], from = [], to = [], len = [], fresh = points(d.points), id = [];
      const add = (x, y) => { X.push(x); Y.push(y); return X.length - 1; };
      let r = 0;
      for (const n of d.ways) {
        let prev = -1;
        for (let k = 0; k < n; k++) {
          const back = d.refs[r++];
          let cur;
          if (back) cur = id[id.length - back];
          else { const q = toXY(fresh[id.length]); id.push(cur = add(q[0], q[1])); }
          if (prev >= 0 && prev !== cur) {  // long stretches get points in between, so doors join them where they stand
            const x = X[prev], y = Y[prev], dx = X[cur] - x, dy = Y[cur] - y, w = Math.hypot(dx, dy), parts = Math.max(1, Math.ceil(w / SPLIT));
            for (let i = 1, last = prev; i <= parts; i++) {
              const next = i === parts ? cur : add(x + dx * i / parts, y + dy * i / parts);
              from.push(last); to.push(next); len.push(w / parts);
              last = next;
            }
          }
          prev = cur;
        }
      }
      const n = X.length, m = from.length;
      this.x = Float64Array.from(X); this.y = Float64Array.from(Y);
      this.first = new Int32Array(n + 1);
      for (let i = 0; i < m; i++) { this.first[from[i] + 1]++; this.first[to[i] + 1]++; }
      for (let i = 0; i < n; i++) this.first[i + 1] += this.first[i];
      const free = this.first.slice();
      this.to = new Int32Array(2 * m); this.len = new Float64Array(2 * m);
      for (let i = 0; i < m; i++) for (const [a, b] of [[from[i], to[i]], [to[i], from[i]]]) { this.to[free[a]] = b; this.len[free[a]++] = len[i]; }
      this.largest(n);
      this.dist = new Float64Array(n).fill(Infinity);
      this.came = new Int32Array(n);
      this.kinds = d.kinds.map(([key, label, group, on, rows]) => ({key, label, group, on, at: rows.flatMap(([name, note, steps]) => points(steps).map(p => ({name, note, p, xy: toXY(p)})))}));
    }

    largest(n) {
      const part = new Int32Array(n).fill(-1), stack = new Int32Array(n);
      let best = -1, most = 0, parts = 0;
      for (let s = 0; s < n; s++) {
        if (part[s] >= 0) continue;
        let top = 1, size = 0;
        stack[0] = s; part[s] = parts;
        while (top) {
          const i = stack[--top];
          size++;
          for (let e = this.first[i]; e < this.first[i + 1]; e++) if (part[this.to[e]] < 0) { part[this.to[e]] = parts; stack[top++] = this.to[e]; }
        }
        if (size > most) { most = size; best = parts; }
        parts++;
      }
      this.buckets = new Map();
      for (let i = 0; i < n; i++) if (part[i] === best) {
        const k = Math.floor(this.x[i] / BUCKET) * 100000 + Math.floor(this.y[i] / BUCKET), b = this.buckets.get(k);
        b ? b.push(i) : this.buckets.set(k, [i]);
      }
    }

    /* [network point, metres to it]: the nearest one with no barrier in between */
    join(xy, barriers) {
      const bx = Math.floor(xy[0] / BUCKET), by = Math.floor(xy[1] / BUCKET), rings = Math.ceil(SNAP / BUCKET);
      let found = [];
      for (let reach = 0; reach <= rings; reach++) {
        for (let i = bx - reach; i <= bx + reach; i++) for (let j = by - reach; j <= by + reach; j++)
          if (Math.max(Math.abs(i - bx), Math.abs(j - by)) === reach)
            for (const n of this.buckets.get(i * 100000 + j) ?? []) found.push([Math.hypot(this.x[n] - xy[0], this.y[n] - xy[1]), n]);
        const sure = reach === rings ? SNAP : reach * BUCKET;  // nothing in the next ring can be nearer than this
        found.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
        let k = 0;
        for (; k < found.length && found[k][0] <= sure; k++) {
          const [d, n] = found[k];
          if (!barriers.some(b => b.between(xy, [this.x[n], this.y[n]]))) return [n, d];
        }
        found = found.slice(k);
      }
      return null;
    }

    /* Everything within `far` metres on foot; returns the points reached */
    walk(start, far) {
      const {dist, came} = this, heap = [], reached = [];
      const push = (d, i) => { let k = heap.push([d, i]) - 1; while (k) { const up = (k - 1) >> 1; if (heap[up][0] <= d) break; heap[k] = heap[up]; k = up; } heap[k] = [d, i]; };
      const pop = () => {
        const top = heap[0], x = heap.pop(), n = heap.length;
        if (n) { let k = 0; for (;;) { let c = 2 * k + 1; if (c >= n) break; if (c + 1 < n && heap[c + 1][0] < heap[c][0]) c++; if (heap[c][0] >= x[0]) break; heap[k] = heap[c]; k = c; } heap[k] = x; }
        return top;
      };
      if (!start || start[1] > far) return reached;
      dist[start[0]] = start[1]; came[start[0]] = -1; reached.push(start[0]); push(start[1], start[0]);
      while (heap.length) {
        const [d, i] = pop();
        if (d > dist[i]) continue;
        for (let e = this.first[i]; e < this.first[i + 1]; e++) {
          const j = this.to[e], nd = d + this.len[e];
          if (nd <= far && nd < dist[j]) { if (dist[j] === Infinity) reached.push(j); dist[j] = nd; came[j] = i; push(nd, j); }
        }
      }
      return reached;
    }

    near(p) {
      const far = WALK_MIN * SPEED, xy = toXY(p), reached = this.walk(this.join(xy, [this.water, this.tracks]), far), items = [];
      for (const {key, label, group, on, at} of this.kinds) {
        let best = null;
        for (const c of at) {
          const line = Math.hypot(c.xy[0] - xy[0], c.xy[1] - xy[1]);
          if (line > far || best && line >= best.d) continue;  // the way is never shorter than the straight line
          const j = this.join(c.xy, [this.water]), d = j ? this.dist[j[0]] + j[1] : Infinity;
          if (d <= far && (!best || d < best.d)) best = {d, c, node: j[0]};
        }
        const item = {key, label, group, on, name: '', note: '', min: null, path: []};
        if (best) {
          const way = [];
          for (let n = best.node; n >= 0; n = this.came[n]) way.push(toLL(this.x[n], this.y[n]));
          Object.assign(item, {name: best.c.name, note: best.c.note, min: Math.max(1, Math.round(best.d / SPEED)), path: [p, ...way.reverse(), best.c.p].map(six)});
        }
        items.push(item);
      }
      const reach = this.reach(xy, reached);
      for (const i of reached) this.dist[i] = Infinity;
      return {at: p, items, reach};
    }

    reach([x0, y0], reached) {
      const far = REACH_MIN.map(() => new Array(BEARINGS).fill(0)), full = 2 * Math.PI;
      for (const n of reached) {
        const dx = this.x[n] - x0, dy = this.y[n] - y0, k = Math.round((Math.atan2(dy, dx) / full + 1) % 1 * BEARINGS) % BEARINGS, r = Math.hypot(dx, dy);
        REACH_MIN.forEach((m, i) => { if (this.dist[n] <= m * SPEED && r > far[i][k]) far[i][k] = r; });
      }
      return far.map(ring => {
        const at = k => ring[(k + BEARINGS) % BEARINGS], wide = ring.map((_, k) => Math.max(at(k - 1), at(k), at(k + 1))), w = k => wide[(k + BEARINGS) % BEARINGS];
        return ring.map((_, k) => { const r = (w(k - 1) + w(k) + w(k + 1)) / 3, a = full * k / BEARINGS; return six(toLL(x0 + r * Math.cos(a), y0 + r * Math.sin(a))); });
      });
    }
  }
  return {Book, Net};
})();

if (typeof importScripts === 'function') {
  const version = self.location.search, got = {};
  const load = (file, Type) => got[file] ??= fetch(file + version).then(r => { if (!r.ok) throw Error(r.status); return r.json(); })
    .then(d => new Type(d)).then(x => { postMessage({ready: file}); return x; }).catch(e => { delete got[file]; throw e; });
  const book = () => load('adrese.json', Okolina.Book), net = () => load('mreza.json', Okolina.Net);
  onmessage = async ({data: {id, what, params}}) => {
    try {
      if (what === 'start') { book().then(net).catch(() => {}); return; }
      postMessage({id, body: what === 'adrese' ? (await book()).find(params.q) : (await net()).near([+params.lat, +params.lng])});
    } catch (e) { postMessage({id, error: 'Preuzimanje podataka nije uspelo. Proveri internet i probaj ponovo.'}); }
  };
}
