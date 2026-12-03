/* NovaList battlefield diagrams – drawn by the app from measurements (inches), in NovaList's own style.
 * Battlefield: 44" wide × 60" tall (x across, y down). The Attacker is red, the Defender blue.
 *
 * Terrain features: c 'g' = Dense terrain (green), c 'y' = Light terrain (yellow).
 * Markers: 'eye' = Single terrain area, 'eyeoff' = Separate terrain areas.
 * A map:  { id, name, kind: 'deployment' | 'layout', note,
 *           zones: [{ side: 'att' | 'def', poly: [[x,y], …] }],
 *           line: [[x1,y1],[x2,y2]]            – the dashed line between the players' territories
 *           objectives: [{ t: 'home' | 'central' | 'expansion', side?, x, y }],
 *           terrain: [{ kind: 'ruin' | 'small' | 'wall', x, y, w, h, rot, mirror }]   – x,y = centre; rot in degrees;
 *                    mirror: true also draws the same piece turned half-way round the centre (most layouts are symmetric)
 *           dims: [{ a:[x,y], b:[x,y], label, side? }] – measurement lines to draw }
 * Objective measurements (distance to the nearest edges) are added automatically.
 */
(function () {
  'use strict';
  const W = 44, H = 60;

  const MAPS = [
    {
      id: 'TippingPoint', name: 'Tipping Point', kind: 'deployment',
      zones: [
        { side: 'att', poly: [[0, 0], [44, 0], [44, 12], [22, 12], [22, 20], [0, 20]] },
        { side: 'def', poly: [[44, 60], [0, 60], [0, 48], [22, 48], [22, 40], [44, 40]] },
      ],
      line: [[0, 34], [44, 26]],
      objectives: [
        { t: 'home', side: 'att', x: 11, y: 14 }, { t: 'home', side: 'def', x: 33, y: 46 },
        { t: 'central', x: 22, y: 30 },
        { t: 'expansion', x: 38, y: 24 }, { t: 'expansion', x: 6, y: 36 },
      ],
      dims: [
        { a: [16, 0], b: [16, 20], label: '20"' }, { a: [30, 0], b: [30, 12], label: '12"' },
        { a: [28, 60], b: [28, 40], label: '20"' }, { a: [14, 60], b: [14, 48], label: '12"' },
      ],
    },
    {
      id: 'HammerAndAnvil', name: 'Hammer and Anvil', kind: 'deployment',
      zones: [
        { side: 'att', poly: [[0, 0], [44, 0], [44, 18], [0, 18]] },
        { side: 'def', poly: [[0, 42], [44, 42], [44, 60], [0, 60]] },
      ],
      line: [[0, 30], [44, 30]],
      objectives: [
        { t: 'home', side: 'att', x: 10, y: 14 }, { t: 'home', side: 'def', x: 34, y: 46 },
        { t: 'central', x: 22, y: 30 },
        { t: 'expansion', x: 36, y: 24 }, { t: 'expansion', x: 8, y: 36 },
      ],
      dims: [{ a: [22, 0], b: [22, 18], label: '18"' }, { a: [22, 60], b: [22, 42], label: '18"' }],
    },
    {
      id: 'L31', name: 'Take and Hold vs Disruption – Layout A', kind: 'layout', symmetric: true,
      note: 'Every layout is the same when turned half-way round the centre, so only one half is described; the other half is drawn by turning it.',
      zones: [
        { side: 'att', poly: [[0, 0], [14, 0], [14, 30], [8, 30], [8, 60], [0, 60]] },
        { side: 'def', poly: [[44, 60], [30, 60], [30, 30], [36, 30], [36, 0], [44, 0]] },
      ],
      line: [[25, 0], [19, 60]],
      centreLines: true,
      objectives: [
        { t: 'home', side: 'att', x: 6.9, y: 9.5 }, { t: 'home', side: 'def', x: 37.1, y: 50.5 },
        { t: 'central', x: 21.35, y: 28.15 },
        { t: 'expansion', x: 30.4, y: 11 }, { t: 'expansion', x: 13.6, y: 49 },
      ],
      markers: [
        { t: 'eye', x: 23.5, y: 32 },
        { t: 'eyeoff', x: 22, y: 12, mirror: true }, { t: 'eyeoff', x: 9.5, y: 27.2, mirror: true },
      ],
      terrain: [
        // Attacker's home ruin (large 11½" × 7" footprint)
        { rect: [7.5, 10.75, 7, 11.5, 0], feat: [
          { c: 'y', pts: [[8.8, 5.5], [10.2, 5.5], [10.2, 7.8]] },
          { c: 'g', pts: [[10.3, 9.4], [10.3, 15.6], [7.7, 15.6]], floor: [7.7, 11.3, 10.3, 15.6] } ] },
        // expansion ruin (large footprint)
        { rect: [30.5, 10.75, 7, 11.5, 0], feat: [
          { c: 'g', pts: [[30.3, 5.5], [33.1, 5.5], [33.1, 11.3]], floor: [31.6, 5.5, 33.1, 9.2] },
          { c: 'g', pts: [[27.6, 11.1], [27.6, 16], [33.3, 16]], floor: [27.6, 14, 30.6, 16] } ] },
        // centre: two large triangle footprints placed together (the other triangle is the turned copy)
        { poly: [[17, 24.25], [19, 24.25], [25, 34.75], [25, 35.75], [17, 35.75]], feat: [
          { c: 'y', pts: [[18.5, 25], [17.4, 25], [17.5, 26.3]] },
          { c: 'g', pts: [[22.6, 24.6], [26.6, 24.6], [26.6, 29]], floor: [22.6, 24.6, 26.6, 26.3] } ] },
        // 6" × 2" footprint with a barricade
        { rect: [19.2, 8.7, 6, 2, 53], local: [
          { c: 'y', pts: [[-2.3, 0], [2.3, 0]] }, { c: 'y', pts: [[-1.5, -0.55], [-1.5, 0.55]] },
          { c: 'y', pts: [[0, -0.55], [0, 0.55]] }, { c: 'y', pts: [[1.5, -0.55], [1.5, 0.55]] } ] },
        // 6" × 4" footprint with machinery
        { rect: [18.5, 14.5, 6, 4, -39.6], feat: [
          { c: 'g', circle: [17.05, 14.9, 1] }, { c: 'g', circle: [19.1, 13.4, 0.85] },
          { c: 'g', pts: [[17.05, 14.9], [19.1, 13.4], [19.9, 15.2]] } ] },
        // 6" × 4" footprint near the Defender's edge
        { rect: [37.97, 14.5, 6, 4, 67.7], feat: [
          { c: 'y', pts: [[36.9, 13], [35.6, 12.8], [36.4, 15.3]] },
          { c: 'y', pts: [[39.3, 13.8], [40.4, 16.4], [38.9, 16.7]] } ] },
        // 6" × 2" footprint with a pipe barricade
        { rect: [10.2, 24.2, 6, 2, 37], local: [
          { c: 'g', pts: [[-3.2, -0.3], [3.2, -0.3]] }, { c: 'g', pts: [[-3.2, 0.3], [3.2, 0.3]] } ] },
        // 10" × 2½" footprint
        { rect: [9.54, 31.46, 10, 2.6, -45], local: [
          { c: 'y', pts: [[1.3, -0.4], [4.6, -0.4]] }, { c: 'y', pts: [[-4.6, 0.3], [-2.3, 0.3]] },
          { c: 'g', pts: [[-1.3, 0], [1.3, 0]], floor: [-1.3, -0.8, 1.3, 0.8] } ] },
      ],
      // measurements as on the recommended layout (each is also drawn turned round)
      dims: [
        { a: [27, 0], b: [27, 5], label: '5"' }, { a: [34, 0], b: [34, 5], label: '5"' }, { a: [34, 5], b: [44, 5], label: '10"' },
        { a: [35, 12.5], b: [44, 12.5], label: '9"' }, { a: [41, 16.6], b: [44, 16.6], label: '3"' },
        { a: [0, 24.25], b: [17, 24.25], label: '17"', t: 0.82 }, { a: [17, 35.75], b: [17, 60], label: '24¼"', t: 0.2 },
        { a: [37, 24], b: [44, 24], label: '7"' }, { a: [0, 23.2], b: [7.2, 23.2], label: '7"' },
        { a: [22, 14.1], b: [0, 14.1], label: '22"', t: 0.15 }, { a: [15, 15.3], b: [0, 15.3], label: '15"', t: 0.15 },
        { a: [18, 6], b: [0, 6], label: '18"', t: 0.18 }, { a: [18, 6], b: [18, 0], label: '6"' },
      ],
      noObjDims: true,
    },
  ];

  // ---------------------------------------------------------------- drawing
  const C = {
    board: '#e9e4d8', grid: 'rgba(60,60,60,.10)', grid6: 'rgba(60,60,60,.22)',
    att: 'rgba(196,52,52,.55)', attEdge: '#b02a2a', def: 'rgba(40,100,176,.55)', defEdge: '#1f5fa8',
    line: '#2a2a2a', obj: '#1d7a5f', foot: '#c4c6cb', footEdge: '#5d6068', green: '#2f8a72', yellow: '#d9a62a', featEdge: '#1c1c1c',
  };
  const f1 = (n) => Math.round(n * 100) / 100;
  const inch = (n) => (Math.round(n * 4) / 4).toString().replace(/\.25$/, '¼').replace(/\.5$/, '½').replace(/\.75$/, '¾') + '"';
  const rot = (x, y) => [W - x, H - y];   // half a turn round the centre

  function objectiveSvg(o) {
    const fill = o.side === 'att' ? C.attEdge : o.side === 'def' ? C.defEdge : C.obj;
    if (o.t === 'home') {   // a shield-ish badge
      return `<g transform="translate(${o.x},${o.y})"><circle r="1.55" fill="#fff"/><circle r="1.3" fill="${fill}"/>
        <path d="M-0.6,-0.55 h1.2 v0.55 q0,0.6 -0.6,0.9 q-0.6,-0.3 -0.6,-0.9 z" fill="#fff"/></g>`;
    }
    if (o.t === 'central') return `<g transform="translate(${o.x},${o.y})"><circle r="1.5" fill="#fff"/><circle r="1.25" fill="${fill}"/><circle r="0.45" fill="#fff"/></g>`;
    return `<g transform="translate(${o.x},${o.y}) rotate(45)"><rect x="-1.15" y="-1.15" width="2.3" height="2.3" fill="#fff"/><rect x="-0.92" y="-0.92" width="1.84" height="1.84" fill="${fill}"/><rect x="-0.3" y="-0.3" width="0.6" height="0.6" fill="#fff"/></g>`;
  }
  const turn = (p) => [W - p[0], H - p[1]];
  function rectPts(r) {   // [cx, cy, w, h, rot] → corners
    const [cx, cy, w, h, a] = r, c = Math.cos(a * Math.PI / 180), s = Math.sin(a * Math.PI / 180);
    return [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]].map(([u, v]) => [cx + u * c - v * s, cy + u * s + v * c]);
  }
  function localFn(r) {
    const [cx, cy, , , a] = r, c = Math.cos(a * Math.PI / 180), s = Math.sin(a * Math.PI / 180);
    return ([u, v]) => [cx + u * c - v * s, cy + u * s + v * c];
  }
  // a terrain piece in board inches: footprint (rect or poly) plus its features, all as plain shapes
  // the terrain footprints from the Battlezone set (inches, centred): L 11½×7, M 6×4, S 6×2, W 10×2½, T/Tm the 11½×8 triangle (and its mirror image)
  const TRI = [[0, 0], [11.5, 0], [11.5, 2], [1, 8], [0, 8]];
  const SHAPES = {
    L: [[-5.75, -3.5], [5.75, -3.5], [5.75, 3.5], [-5.75, 3.5]], M: [[-3, -2], [3, -2], [3, 2], [-3, 2]],
    S: [[-3, -1], [3, -1], [3, 1], [-3, 1]], W: [[-5, -1.25], [5, -1.25], [5, 1.25], [-5, 1.25]],
    T: TRI.map(([l, s]) => [l - 4.6, s - 3]), Tm: TRI.map(([l, s]) => [l - 4.6, 3 - s]),
  };
  const place = (poly, x, y, deg) => { const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); return poly.map(([u, v]) => [x + u * c - v * s, y + u * s + v * c]); };
  function pieceShapes(t) {
    if (t.sh) return { fp: place(SHAPES[t.sh], t.x, t.y, t.a), feats: (t.f || []).map(f => Object.assign({}, f)) };
    if (t.poly && t.f) return { fp: t.poly, feats: t.f.map(f => Object.assign({}, f)) };
    const fp = t.poly || rectPts(t.rect);
    const feats = (t.feat || []).map(f => Object.assign({}, f, f.floor ? { floor: [[f.floor[0], f.floor[1]], [f.floor[2], f.floor[1]], [f.floor[2], f.floor[3]], [f.floor[0], f.floor[3]]] } : {}));
    if (t.local) {
      const L = localFn(t.rect);
      t.local.forEach(f => feats.push({ c: f.c, pts: f.pts && f.pts.map(L), floor: f.floor && [[f.floor[0], f.floor[1]], [f.floor[2], f.floor[1]], [f.floor[2], f.floor[3]], [f.floor[0], f.floor[3]]].map(L) }));
    }
    return { fp, feats };
  }
  function turnShapes(p) {
    return { fp: p.fp.map(turn), feats: p.feats.map(f => ({ c: f.c, w: f.w, pts: f.pts && f.pts.map(turn), box: f.box && f.box.map(turn), floor: f.floor && f.floor.map(turn), circle: f.circle && [W - f.circle[0], H - f.circle[1], f.circle[2]] })) };
  }
  const pts = (a) => a.map(p => f1(p[0]) + ',' + f1(p[1])).join(' ');
  function footprintSvg(p) { return `<polygon points="${pts(p.fp)}" fill="${C.foot}" stroke="${C.footEdge}" stroke-width=".14"/>`; }
  function featureSvg(p) {
    return p.feats.map(f => {
      const col = f.c === 'g' ? C.green : C.yellow, w = f.w || (f.c === 'g' ? 0.6 : 0.42);
      let s = '';
      if (f.box) s += `<polygon points="${pts(f.box)}" fill="${col}" stroke="${C.featEdge}" stroke-width=".1"/>`;
      if (f.floor) s += `<polygon points="${pts(f.floor)}" fill="${col}" fill-opacity=".45"/>`;
      if (f.circle) s += `<circle cx="${f1(f.circle[0])}" cy="${f1(f.circle[1])}" r="${f.circle[2]}" fill="${col}" stroke="${C.featEdge}" stroke-width=".1"/>`;
      if (f.pts) s += `<polyline points="${pts(f.pts)}" fill="none" stroke="${C.featEdge}" stroke-width="${w + 0.2}" stroke-linecap="square" stroke-linejoin="miter"/><polyline points="${pts(f.pts)}" fill="none" stroke="${col}" stroke-width="${w}" stroke-linecap="square" stroke-linejoin="miter"/>`;
      return s;
    }).join('');
  }
  function terrainSvg(m) {
    const all = [];
    (m.terrain || []).forEach(t => { const p = pieceShapes(t); all.push(p); if (m.symmetric || t.mirror || t.m) all.push(turnShapes(p)); });
    return all.map(footprintSvg).join('') + all.map(featureSvg).join('');
  }
  function markerSvg(k) {
    const eye = `<path d="M-0.95,0 Q0,-0.85 0.95,0 Q0,0.85 -0.95,0 Z" fill="none" stroke="#fff" stroke-width=".18"/><circle r=".3" fill="#fff"/>`;
    const one = (x, y) => `<g transform="translate(${f1(x)},${f1(y)})"><title>${k.t === 'eye' ? 'Single terrain area' : 'Separate terrain areas'}</title><circle r="1.25" fill="#7d8088" stroke="#fff" stroke-width=".2"/>${eye}${k.t === 'eyeoff' ? '<line x1="-.8" y1="-.8" x2=".8" y2=".8" stroke="#fff" stroke-width=".2"/>' : ''}</g>`;
    return one(k.x, k.y) + (k.mirror ? one(W - k.x, H - k.y) : '');
  }
  function dimSvg(a, b, label, color, t) {
    t = t == null ? 0.5 : t;
    const [x1, y1] = a, [x2, y2] = b, mx = x1 + (x2 - x1) * t, my = y1 + (y2 - y1) * t;
    const horiz = Math.abs(y2 - y1) < Math.abs(x2 - x1);
    const c = color || '#fff';
    return `<g class="dim"><line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${c}" stroke-width=".14"/>
      <circle cx="${x1}" cy="${y1}" r=".25" fill="${c}"/><circle cx="${x2}" cy="${y2}" r=".25" fill="${c}"/>
      <text x="${f1(mx + (horiz ? 0 : 0.6))}" y="${f1(my + (horiz ? -0.5 : 0.45))}" font-size="1.45" font-weight="700" fill="${c}" stroke="rgba(0,0,0,.55)" stroke-width=".22" paint-order="stroke" text-anchor="${horiz ? 'middle' : 'start'}">${label}</text></g>`;
  }
  // distance from an objective to the nearest short and long edge, drawn as measurement lines
  function objDims(o, z) {
    if (o.t === 'central') return '';
    const toX = o.x <= W / 2 ? 0 : W, toY = o.y <= H / 2 ? 0 : H;
    const inZone = z.some(zz => inside(o.x, o.y, zz.poly));
    const col = inZone ? '#fff' : '#222';
    const dx = Math.abs(o.x - toX), dy = Math.abs(o.y - toY);   // long lines only clutter the picture
    return (dx <= 15 ? dimSvg([o.x, o.y], [toX, o.y], inch(dx), col) : '') + (dy <= 15 ? dimSvg([o.x, o.y], [o.x, toY], inch(dy), col) : '');
  }
  function inside(x, y, poly) {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) c = !c;
    }
    return c;
  }
  function svg(m, opts) {
    opts = opts || {};
    const pad = 3.2;
    let g = '';
    for (let x = 1; x < W; x++) g += `<line x1="${x}" y1="0" x2="${x}" y2="${H}" stroke="${x % 6 === 0 ? C.grid6 : C.grid}" stroke-width=".06"/>`;
    for (let y = 1; y < H; y++) g += `<line x1="0" y1="${y}" x2="${W}" y2="${y}" stroke="${y % 6 === 0 ? C.grid6 : C.grid}" stroke-width=".06"/>`;
    const zones = (m.zones || []).map(z => `<polygon points="${z.poly.map(p => p.join(',')).join(' ')}" fill="${z.side === 'att' ? C.att : C.def}"/>`).join('');
    const line = m.line ? `<polyline points="${pts(m.line)}" fill="none" stroke="${C.line}" stroke-width=".22" stroke-dasharray="1 .6"/>` : '';
    const terr = terrainSvg(m);
    const marks = (m.markers || []).map(markerSvg).join('');
    const centre = m.centreLines ? `<line x1="22" y1="0" x2="22" y2="${H}" stroke="#555" stroke-width=".12" stroke-dasharray=".2 .5"/><line x1="0" y1="30" x2="${W}" y2="30" stroke="#555" stroke-width=".12" stroke-dasharray=".2 .5"/>` : '';
    const objs = (m.objectives || []).map(objectiveSvg).join('');
    const dims = opts.dims === false ? '' : ((m.dims || []).map(d => dimSvg(d.a, d.b, d.label, null, d.t) + (m.symmetric ? dimSvg(turn(d.a), turn(d.b), d.label, null, d.t) : '')).join('') + (m.noObjDims ? '' : (m.objectives || []).map(o => objDims(o, m.zones || [])).join('')));
    // the players' battlefield edges, outside the board
    const attEdge = m.zones && m.zones.find(z => z.side === 'att');
    const attTop = attEdge && attEdge.poly.every(p => p[1] <= H / 2);
    const edges = attTop
      ? `<line x1="0" y1="-1.4" x2="${W}" y2="-1.4" stroke="${C.attEdge}" stroke-width=".5"/><line x1="0" y1="${H + 1.4}" x2="${W}" y2="${H + 1.4}" stroke="${C.defEdge}" stroke-width=".5"/>`
      : `<line x1="-1.4" y1="0" x2="-1.4" y2="${H}" stroke="${C.attEdge}" stroke-width=".5"/><line x1="${W + 1.4}" y1="0" x2="${W + 1.4}" y2="${H}" stroke="${C.defEdge}" stroke-width=".5"/>`;
    return `<svg class="bfmap" viewBox="${-pad} ${-pad} ${W + pad * 2} ${H + pad * 2}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${m.name}">
      <rect x="0" y="0" width="${W}" height="${H}" fill="${C.board}"/>${g}${zones}${centre}${line}${terr}${dims}${marks}${objs}
      <rect x="0" y="0" width="${W}" height="${H}" fill="none" stroke="#222" stroke-width=".3"/>${edges}</svg>`;
  }
  function legend() {
    const sw = (inner) => `<svg viewBox="-2 -2 4 4" width="22" height="22">${inner}</svg>`;
    return `<div class="bf-legend">
      <span>${sw(`<rect x="-1.8" y="-1.2" width="3.6" height="2.4" fill="${C.att}"/>`)} Attacker's deployment zone</span>
      <span>${sw(`<rect x="-1.8" y="-1.2" width="3.6" height="2.4" fill="${C.def}"/>`)} Defender's deployment zone</span>
      <span>${sw(objectiveSvg({ t: 'home', x: 0, y: 0 }))} Home objective</span>
      <span>${sw(objectiveSvg({ t: 'central', x: 0, y: 0 }))} Central objective</span>
      <span>${sw(objectiveSvg({ t: 'expansion', x: 0, y: 0 }))} Expansion objective</span>
      <span>${sw(`<line x1="-1.8" y1="0" x2="1.8" y2="0" stroke="#ccc" stroke-width=".3" stroke-dasharray="1 .6"/>`)} Territory line</span>
      <span>${sw(`<rect x="-1.7" y="-1.2" width="3.4" height="2.4" fill="${C.foot}" stroke="${C.footEdge}" stroke-width=".15"/>`)} Terrain footprint</span>
      <span>${sw(`<polyline points="-1.2,-1 -1.2,1 1.2,1" fill="none" stroke="${C.featEdge}" stroke-width=".8"/><polyline points="-1.2,-1 -1.2,1 1.2,1" fill="none" stroke="${C.green}" stroke-width=".6"/>`)} Dense terrain</span>
      <span>${sw(`<polyline points="-1.2,-1 -1.2,1 1.2,1" fill="none" stroke="${C.featEdge}" stroke-width=".62"/><polyline points="-1.2,-1 -1.2,1 1.2,1" fill="none" stroke="${C.yellow}" stroke-width=".42"/>`)} Light terrain</span>
      <span>${sw(markerSvg({ t: 'eye', x: 0, y: 0 }))} Single terrain area</span>
      <span>${sw(markerSvg({ t: 'eyeoff', x: 0, y: 0 }))} Separate terrain areas</span>
    </div>`;
  }
  // the recommended layouts are stored compactly in js/bflayouts.js (tenths of an inch)
  function fromCompact(id, name, d) {
    const P = (a) => { const o = []; for (let i = 0; i < a.length; i += 2) o.push([a[i] / 10, a[i + 1] / 10]); return o; };
    return {
      id, name, kind: 'layout', centreLines: true, noObjDims: true,
      zones: d.z.map(([s, p]) => ({ side: s === 'a' ? 'att' : 'def', poly: P(p) })),
      line: d.l ? P(d.l) : null,
      objectives: d.o.map(([t, x, y]) => ({ t: t === 'ha' || t === 'hd' ? 'home' : t === 'c' ? 'central' : 'expansion', side: t === 'ha' ? 'att' : t === 'hd' ? 'def' : undefined, x: x / 10, y: y / 10 })),
      markers: d.mk.map(([t, x, y]) => ({ t: t === 'e' ? 'eye' : 'eyeoff', x: x / 10, y: y / 10 })),
      terrain: d.t.map(([sh, x, y, a, m, f]) => Object.assign(sh === 'P' ? { poly: P(x), m } : { sh, x: x / 10, y: y / 10, a, m }, { f: f.map(([c, w, ...p]) => (c === 'G' || c === 'Y') ? { c: c.toLowerCase(), floor: P(p) } : w ? { c, w: w / 10, pts: P(p) } : { c, box: P(p) }) })),
    };
  }
  window.BFMaps = { MAPS, svg, legend, fromCompact, SHAPES, place, W, H };
})();
