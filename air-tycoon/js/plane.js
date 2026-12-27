// 參數化客機模型：機鼻朝 +Z、上方 +Y、左翼 +X，單位為公尺。
(function () {
  const T = THREE, PI = Math.PI, sm = (a, b, x) => { x = Math.min(1, Math.max(0, (x - a) / (b - a))); return x * x * (3 - 2 * x); };
  const lerp = (a, b, t) => a + (b - a) * t, V = (x, y, z) => new T.Vector3(x, y, z);

  // 機鼻剖面：[距機鼻比例, 上緣, 下緣, 半寬]（以半徑為單位）
  const NOSE = {
    airbus: { len: 1.45, win: [.26, .60], t: [[0, -.3, -.3, 0], [.012, -.15, -.44, .14], [.05, .02, -.6, .33], [.11, .15, -.73, .5], [.19, .28, -.83, .65], [.26, .42, -.89, .745], [.34, .62, -.935, .83], [.42, .77, -.96, .89], [.54, .9, -.985, .95], [.7, .975, -1, .985], [.86, .997, -1, .998], [1, 1, -1, 1]] },
    boeing: { len: 1.6, win: [.3, .66], t: [[0, -.24, -.24, 0], [.012, -.12, -.36, .11], [.05, .02, -.51, .28], [.11, .14, -.65, .44], [.19, .27, -.77, .59], [.27, .43, -.85, .71], [.35, .65, -.91, .8], [.43, .81, -.945, .87], [.55, .92, -.98, .94], [.7, .98, -1, .98], [.86, .998, -1, .998], [1, 1, -1, 1]] },
    round: { len: 1.4, win: [.26, .62], t: [[0, -.26, -.26, 0], [.012, -.1, -.42, .15], [.05, .07, -.58, .35], [.11, .2, -.72, .52], [.19, .34, -.83, .67], [.27, .5, -.9, .77], [.35, .67, -.94, .845], [.43, .8, -.965, .9], [.55, .92, -.985, .955], [.7, .98, -1, .985], [.86, .998, -1, .998], [1, 1, -1, 1]] },
    dream: { len: 1.75, win: [.36, .68], t: [[0, -.2, -.2, 0], [.012, -.05, -.34, .13], [.05, .1, -.5, .31], [.11, .25, -.64, .47], [.19, .42, -.76, .61], [.27, .57, -.84, .71], [.35, .69, -.9, .79], [.44, .8, -.945, .86], [.56, .9, -.975, .93], [.7, .965, -.995, .975], [.86, .995, -1, .997], [1, 1, -1, 1]] },
    mask: { len: 1.55, win: [.32, .66], t: [[0, -.26, -.26, 0], [.012, -.1, -.41, .14], [.05, .07, -.57, .34], [.11, .21, -.7, .5], [.19, .38, -.81, .64], [.27, .54, -.88, .745], [.35, .69, -.925, .82], [.44, .81, -.955, .885], [.56, .91, -.98, .945], [.7, .97, -1, .98], [.86, .996, -1, .998], [1, 1, -1, 1]] },
    queen: { len: 1.75, win: [.93, 1.2], t: [[0, -.34, -.34, 0], [.012, -.2, -.48, .13], [.05, -.02, -.62, .33], [.11, .15, -.74, .5], [.19, .36, -.83, .64], [.27, .58, -.89, .74], [.35, .8, -.93, .81], [.43, 1.02, -.96, .87], [.51, 1.23, -.98, .92], [.62, 1.37, -.995, .96], [.78, 1.42, -1, .99], [1, 1.43, -1, 1]] },
    super: { len: 1.28, win: [.1, .33], t: [[0, -.42, -.42, 0], [.012, -.26, -.54, .15], [.05, -.09, -.67, .36], [.11, .06, -.78, .54], [.19, .22, -.86, .69], [.27, .4, -.92, .79], [.36, .6, -.955, .87], [.46, .77, -.975, .925], [.58, .89, -.99, .965], [.72, .965, -1, .987], [.88, .996, -1, .998], [1, 1, -1, 1]] },
  };
  const TAIL = [[0, 1, -1, 1], [.12, 1, -.965, .985], [.28, .985, -.8, .93], [.45, .95, -.53, .81], [.62, .9, -.2, .64], [.78, .83, .12, .44], [.9, .76, .34, .27], [.97, .7, .45, .17], [1, .64, .5, .09]];
  function table(tb, t, k) { // 單調三次內插
    let i = 0; while (i < tb.length - 2 && t > tb[i + 1][0]) i++;
    const s = j => { if (j < 0 || j >= tb.length - 1) return null; return (tb[j + 1][k] - tb[j][k]) / (tb[j + 1][0] - tb[j][0]); };
    const m = j => { const a = s(j - 1), b = s(j); if (a === null) return b; if (b === null) return a; return a * b <= 0 ? 0 : 2 * a * b / (a + b); };
    const h = tb[i + 1][0] - tb[i][0], u = Math.min(1, Math.max(0, (t - tb[i][0]) / h)), u2 = u * u, u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * tb[i][k] + (u3 - 2 * u2 + u) * h * m(i) + (-2 * u3 + 3 * u2) * tb[i + 1][k] + (u3 - u2) * h * m(i + 1);
  }
  function fuselageShape(g) {
    const n = NOSE[g.nose || (g.eng === 'prop' ? 'round' : 'airbus')], R = g.h / 2, W = g.w / 2, Ln = n.len * g.h, Lt = g.h * (g.eng === 'prop' ? 3.1 : 2.95 + (g.w > 5 ? .35 : 0)), hump = g.nose === 'queen';
    const at = s => {
      let top = 1, bot = -1, w = 1, base = 1;
      if (s < Ln) { const t = s / Ln; top = table(n.t, t, 1); bot = table(n.t, t, 2); w = table(n.t, t, 3); base = Math.min(1, top); }
      else if (hump) top = lerp(1.43, 1, sm(g.L * .33, g.L * .45, s));
      if (s > g.L - Lt) { const t = (s - g.L + Lt) / Lt; top *= table(TAIL, t, 1); bot = table(TAIL, t, 2); w = table(TAIL, t, 3); base = top; }
      return { top: top * R, bot: bot * R, w: w * W, c: (Math.min(base, 1) + bot) / 2 * R, hump: Math.max(0, top - 1) / .43 };
    };
    // a：由機頂起算角度（0 頂、PI 底），side：+1 左 -1 右
    const pt = (s, a, side, off = 0) => {
      const p = at(s), ca = Math.cos(a), y = ca > 0 ? p.c + (p.top - p.c) * ca : p.c + (p.c - p.bot) * ca;
      const x = p.w * Math.sin(a) * (1 - p.hump * .2 * sm(.25, 1, ca));
      const v = V(side * x, y, g.L / 2 - s);
      if (off) { const l = Math.hypot(x, y - p.c) || 1; v.x += side * x / l * off; v.y += (y - p.c) / l * off; if (s < Ln) v.z += off * .5; }
      return v;
    };
    const aOf = (s, y) => { const p = at(s); return Math.acos(Math.min(1, Math.max(-1, y > p.c ? (y - p.c) / (p.top - p.c) : (y - p.c) / (p.c - p.bot)))); };
    return { at, pt, aOf, Ln, Lt, R, W, n };
  }
  function grid(rows, uv, closed) { // rows[i][j] = Vector3
    const nr = rows.length, nc = rows[0].length, pos = new Float32Array(nr * nc * 3), uvs = new Float32Array(nr * nc * 2), idx = [];
    for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) { rows[i][j].toArray(pos, (i * nc + j) * 3); const t = uv(i, j); uvs[(i * nc + j) * 2] = t[0]; uvs[(i * nc + j) * 2 + 1] = t[1]; }
    for (let i = 0; i < nr - 1; i++) for (let j = 0; j < nc - 1; j++) { const a = i * nc + j, b = a + 1, c = a + nc, d = c + 1; idx.push(a, c, b, b, c, d); }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(pos, 3)); g.setAttribute('uv', new T.BufferAttribute(uvs, 2)); g.setIndex(idx); g.computeVertexNormals();
    if (closed) { const N = g.attributes.normal; for (let i = 0; i < nr; i++) { const a = i * nc, b = a + nc - 1, v = V(N.getX(a) + N.getX(b), N.getY(a) + N.getY(b), N.getZ(a) + N.getZ(b)).normalize(); N.setXYZ(a, v.x, v.y, v.z); N.setXYZ(b, v.x, v.y, v.z); } }
    return g;
  }
  // 翼剖面：回傳 [弦向 0..1, 厚度方向]，由後緣上表面繞前緣回後緣下表面
  function foil(M, th, camber = .012) {
    const o = []; for (let i = 0; i <= 2 * M; i++) {
      const up = i <= M, k = up ? 1 - i / M : (i - M) / M, x = (1 - Math.cos(k * PI)) / 2;
      const y = 5 * th * (.2969 * Math.sqrt(x) - .126 * x - .3516 * x * x + .2843 * x ** 3 - .1036 * x ** 4), c = camber * 4 * x * (1 - x);
      o.push([x, c + (up ? y : -y)]);
    } return o;
  }
  // secs: {p:Vector3 前緣, c 弦長, th 厚度比, cant 上反/立起角, tw 扭轉}
  function wingLoft(secs, side, M = 14, uvOf) {
    const rows = secs.map(s => foil(M, s.th).map(([x, y]) => {
      const tw = s.tw || 0, cz = x * Math.cos(tw) - y * Math.sin(tw) * 0, dy = (y - x * Math.sin(tw)) * s.c, n = s.cant || 0;
      return V(side * (s.p.x - Math.sin(n) * dy), s.p.y + Math.cos(n) * dy, s.p.z - cz * s.c);
    }));
    const fo = foil(M, .1), nr = rows.length, g = grid(rows, (i, j) => uvOf ? uvOf(rows[i][j], i, j) : [secs[i].u ?? i / (nr - 1), j <= M ? .5 + fo[j][0] * .5 : .5 - fo[j][0] * .5]);
    if (side > 0) flip(g); // 保持法線朝外
    return cap(g, rows[nr - 1], side);
  }
  function flip(g) { const i = g.index.array; for (let k = 0; k < i.length; k += 3) { const t = i[k]; i[k] = i[k + 1]; i[k + 1] = t; } g.computeVertexNormals(); return g; }
  function cap(g, row, side) { return g; }
  const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  const tex = (c, srgb = true) => { const t = new T.CanvasTexture(c); if (srgb) t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8; return t; };
  const shade = (hex, k) => { const c = new T.Color(hex); k < 0 ? c.lerp(new T.Color('#000'), -k) : c.lerp(new T.Color('#fff'), k); return '#' + c.getHexString(); };
  const light = hex => { const c = new T.Color(hex); return .3 * c.r + .59 * c.g + .11 * c.b > .3; };

  // 尾翼標誌：以 (0,0) 為中心、半徑 1
  function logo(x, id, col) {
    x.fillStyle = x.strokeStyle = col; x.beginPath();
    if (id === 'star') { for (let i = 0; i < 10; i++) { const r = i % 2 ? .42 : 1, a = -PI / 2 + i * PI / 5; x.lineTo(Math.cos(a) * r, Math.sin(a) * r); } x.fill(); }
    else if (id === 'sun') { x.arc(0, 0, .5, 0, 7); x.fill(); x.lineWidth = .13; for (let i = 0; i < 12; i++) { const a = i * PI / 6; x.beginPath(); x.moveTo(Math.cos(a) * .66, Math.sin(a) * .66); x.lineTo(Math.cos(a), Math.sin(a)); x.stroke(); } }
    else if (id === 'moon') { x.arc(0, 0, .95, .5, 2 * PI - .5); x.bezierCurveTo(.1, -.6, .1, .6, .83, .455); x.fill(); }
    else if (id === 'peak') { x.moveTo(-1.05, .75); x.lineTo(-.3, -.75); x.lineTo(.08, -.05); x.lineTo(.35, -.4); x.lineTo(1.05, .75); x.fill(); }
    else if (id === 'wave') { x.lineWidth = .24; x.lineCap = 'round'; for (let k = -1; k < 2; k++) { x.beginPath(); x.moveTo(-1, k * .5); x.bezierCurveTo(-.4, k * .5 - .55, .3, k * .5 + .55, 1, k * .5 - .1); x.stroke(); } }
    else if (id === 'leaf') { x.moveTo(-.85, .85); x.bezierCurveTo(-1, -.5, .1, -1, 1, -.95); x.bezierCurveTo(1, .1, .4, 1, -.6, .6); x.fill(); }
    else if (id === 'bolt') { x.moveTo(.3, -1.05); x.lineTo(-.65, .15); x.lineTo(-.08, .15); x.lineTo(-.3, 1.05); x.lineTo(.65, -.2); x.lineTo(.08, -.2); x.closePath(); x.fill(); }
    else { x.moveTo(-1.05, -.55); x.bezierCurveTo(-.5, -.75, -.1, -.4, .05, .05); x.bezierCurveTo(.25, -.55, .65, -.85, 1.1, -.8); x.bezierCurveTo(.75, -.35, .7, .3, .1, .75); x.bezierCurveTo(0, .4, -.45, -.2, -1.05, -.55); x.fill(); }
  }

  function liveryTextures(ty, lv, sh, q) {
    const g = ty.g3, Wd = q > 1 ? 4096 : 2048, Hd = q > 1 ? 1024 : 512, C = PI * (g.w + g.h) / 4, L = g.L;
    const c = canvas(Wd, Hd), x = c.getContext('2d'), e = canvas(Wd / 2, Hd / 2), ex = e.getContext('2d'), rg = canvas(Wd / 2, Hd / 2), rx = rg.getContext('2d');
    const kx = Wd / L, ky = Hd / 2 / C, P = lv.c1, Q = lv.c2, full = lv.scheme === 'full', base = full ? P : '#f4f6f7';
    x.fillStyle = base; x.fillRect(0, 0, Wd, Hd); ex.fillStyle = '#000'; ex.fillRect(0, 0, Wd, Hd); rx.fillStyle = 'rgb(0,74,0)'; rx.fillRect(0, 0, Wd, Hd);
    const Y = y => sh.aOf(L * .5, y * sh.R) / PI * C, wy = g.deck2 ? -.1 : .14; // 高度(半徑)→弧長
    const both = (fn, cx = x, k = 1) => { for (const s of [1, -1]) { cx.save(); cx.beginPath(); cx.rect(0, s > 0 ? cx.canvas.height / 2 : 0, cx.canvas.width, cx.canvas.height / 2); cx.clip(); cx.setTransform(kx * k, 0, 0, ky * k * s, 0, cx.canvas.height / 2); fn(cx, s); cx.restore(); } };
    const bel = full ? shade(P, -.25) : '#cfd5d9';
    both(c => { // 機腹
      if (lv.scheme !== 'belly' && !full) { c.fillStyle = bel; c.fillRect(0, C * .8, L, C); }
      if (lv.scheme === 'belly') { c.fillStyle = Q; c.beginPath(); c.moveTo(0, C * .56); c.bezierCurveTo(L * .2, C * .66, L * .6, C * .62, L, C * .1); c.lineTo(L, C); c.lineTo(0, C); c.fill(); c.fillStyle = P; c.beginPath(); c.moveTo(0, C * .62); c.bezierCurveTo(L * .2, C * .71, L * .62, C * .68, L, C * .2); c.lineTo(L, C); c.lineTo(0, C); c.fill(); }
      if (lv.scheme === 'sweep' || lv.scheme === 'euro') {
        const k = lv.scheme === 'sweep' ? 0 : .13;
        const sw = (o, col) => { c.fillStyle = col; c.beginPath(); c.moveTo(L * (.56 + k + o), C); c.bezierCurveTo(L * (.66 + k + o), C * .8, L * (.74 + k + o), C * .45, L * (.79 + k * .6 + o), 0); c.lineTo(L, 0); c.lineTo(L, C); c.fill(); };
        if (!k) { sw(-.028, shade(Q, .35)); sw(-.014, Q); } sw(0, P);
      }
      if (lv.scheme === 'line') { const y0 = Y(wy); c.fillStyle = P; c.beginPath(); c.moveTo(L * .03, y0 + .1); c.bezierCurveTo(L * .06, y0 - .45, L * .1, y0 - .42, L * .14, y0 - .42); c.lineTo(L * .8, y0 - .42); c.bezierCurveTo(L * .88, y0 - .5, L * .93, y0 - 1.1, L, 0); c.lineTo(L, y0); c.bezierCurveTo(L * .93, y0 + .3, L * .86, y0 + .42, L * .8, y0 + .42); c.lineTo(L * .12, y0 + .42); c.fill(); c.fillStyle = Q; c.fillRect(L * .08, y0 + .55, L * .8, .16); }
      if (lv.scheme === 'wave') {
        const w = (o, a, col) => { c.fillStyle = col; c.beginPath(); c.moveTo(0, C * (.72 + o)); c.bezierCurveTo(L * .22, C * (.5 + o), L * .4, C * (1.02 + o), L * .62, C * (.72 + o)); c.bezierCurveTo(L * .78, C * (.5 + o), L * .86, C * .2, L * .95, 0); c.lineTo(L, 0); c.lineTo(L, C * a); c.bezierCurveTo(L * .84, C * (.75 + o), L * .74, C * (.88 + o), L * .62, C * (.9 + o)); c.bezierCurveTo(L * .42, C * (1.2 + o), L * .22, C * (.66 + o), 0, C * (.8 + o)); c.fill(); };
        w(-.07, .5, shade(Q, .3)); w(0, .8, Q); w(.08, 1, P); c.fillStyle = P; c.beginPath(); c.moveTo(0, C * .86); c.bezierCurveTo(L * .2, C * .72, L * .42, C * 1.05, L * .7, C * .9); c.lineTo(L, C * .3); c.lineTo(L, C); c.lineTo(0, C); c.fill();
      }
    });
    // 蒙皮接縫與門窗
    const s0 = sh.Ln * .82, s1 = L - sh.Lt * .72, dark = full && !light(P);
    const doors = g.L > 70 ? [.1, .24, .42, .62, .82] : g.L > 55 ? [.105, .3, .6, .82] : g.L > 42 ? [.125, .36, .6, .845] : [.125, .85];
    both(c => {
      c.strokeStyle = 'rgba(30,45,60,.10)'; c.lineWidth = .025; for (let s = sh.Ln * .6; s < L * .95; s += 2.6) { c.beginPath(); c.moveTo(s, 0); c.lineTo(s, C); c.stroke(); }
      for (const a of [.2, .52, .74]) { c.beginPath(); c.moveTo(sh.Ln * .6, C * a); c.lineTo(L * .9, C * a); c.stroke(); }
      const y0 = Y(wy), dh = Math.min(1.95, g.h * .42);
      for (const d of doors) { c.strokeStyle = dark ? 'rgba(255,255,255,.55)' : 'rgba(40,55,70,.6)'; c.lineWidth = .05; rr(c, L * d - .45, y0 - dh * .5, .9, dh, .18); c.stroke(); if (g.deck2 && d > .15 && d < .7) { rr(c, L * d - .45, Y(.47) - .95, .9, 1.9, .18); c.stroke(); } }
      c.strokeStyle = 'rgba(40,55,70,.45)'; rr(c, L * .2, C * .68, 2.2, 1.2, .1); c.stroke(); rr(c, L * .68, C * .68, 2, 1.2, .1); c.stroke();
    });
    const rows = [[wy, s0, s1]]; if (g.deck2) rows.push([.47, L * .13, L * .8]); if (g.nose === 'queen') rows[1] = [1.02, L * .1, L * .36];
    const ww = g.nose === 'dream' ? .3 : .25, wh = g.nose === 'dream' ? .48 : .36;
    for (const [hy, a, b] of rows) {
      const yy = g.nose === 'queen' && hy > 1 ? sh.aOf(L * .2, hy * sh.R) / PI * C : Y(hy);
      for (let s = a; s < b; s += .54) {
        if (doors.some(d => Math.abs(L * d - s) < .72)) continue;
        both(c => { c.fillStyle = 'rgba(120,135,150,.55)'; rr(c, s - ww * .68, yy - wh * .64, ww * 1.36, wh * 1.28, .14); c.fill(); c.fillStyle = '#18222c'; rr(c, s - ww / 2, yy - wh / 2, ww, wh, .11); c.fill(); });
        if (Math.random() < .82) both(c => { c.fillStyle = Math.random() < .8 ? '#ffd9a0' : '#bcd8ff'; c.fillRect(s - ww / 2, yy - wh / 2, ww, wh); }, ex, .5);
        both(c => { c.fillStyle = 'rgb(0,18,0)'; c.fillRect(s - ww / 2, yy - wh / 2, ww, wh); }, rx, .5);
      }
    }
    // 公司名稱
    const big = g.deck2 || g.w > 5, th = g.deck2 ? 1.55 : g.nose === 'queen' ? 1.7 : Math.min(g.h * (big ? .3 : .34), 2), nameCol = full ? (light(P) ? '#15202b' : '#fff') : P, ty0 = g.deck2 ? Y(.18) : g.nose === 'queen' ? sh.aOf(L * .22, .52 * sh.R) / PI * C : Y(.56);
    for (const s of [1, -1]) {
      x.save(); x.setTransform(kx * s, 0, 0, ky * s, 0, Hd / 2); x.fillStyle = nameCol; x.font = `800 ${th}px "Barlow","PingFang TC","Noto Sans TC","Microsoft JhengHei",sans-serif`; x.textBaseline = 'middle';
      const nm = lv.name || '', mw = L * .34, w = Math.min(mw, x.measureText(nm).width), st = L * (g.nose === 'queen' ? .17 : .155);
      if (s > 0) { x.textAlign = 'left'; x.fillText(nm, st, ty0, mw); } else { x.textAlign = 'right'; x.fillText(nm, -st, ty0, mw); }
      x.fillStyle = full || lv.scheme === 'sweep' || lv.scheme === 'wave' ? (light(P) ? '#15202b' : '#fff') : '#2a3742'; x.font = `600 ${Math.min(.75, g.h * .15)}px "Barlow",sans-serif`; x.textAlign = 'center'; x.fillText(lv.reg || 'B-18901', s * L * .815, Y(-.1)); x.restore();
    }
    // 髒汙：雨痕、油漬、機腹積垢
    const dt = lv.dirt || 0; if (dt) both(c => { let s = 7; const R = () => (s = (s * 16807) % 2147483647) / 2147483647; for (let i = 0; i < 90 * dt; i++) { const x0 = L * (.05 + R() * .9), y0 = C * (.12 + R() * .75), l = 1 + R() * 5, g = c.createLinearGradient(x0, 0, x0 + l, 0); g.addColorStop(0, `rgba(58,50,40,${.05 + dt * .035})`); g.addColorStop(1, 'rgba(58,50,40,0)'); c.fillStyle = g; c.fillRect(x0, y0, l, .05 + R() * .22); } let g = c.createLinearGradient(0, C * .55, 0, C); g.addColorStop(0, 'rgba(70,60,46,0)'); g.addColorStop(1, `rgba(70,60,46,${.13 * dt})`); c.fillStyle = g; c.fillRect(0, C * .55, L, C * .45); for (let i = 0; i < 26 * dt; i++) { const x0 = L * (.3 + R() * .6), y0 = C * (.6 + R() * .35); g = c.createLinearGradient(x0, 0, x0 + 7, 0); g.addColorStop(0, `rgba(30,24,18,${.09 * dt})`); g.addColorStop(1, 'rgba(30,24,18,0)'); c.fillStyle = g; c.beginPath(); c.ellipse(x0 + 3, y0, 3.6, .1 + R() * .24, 0, 0, 7); c.fill(); } g = c.createLinearGradient(L * .82, 0, L, 0); g.addColorStop(0, 'rgba(40,34,28,0)'); g.addColorStop(1, `rgba(40,34,28,${.14 * dt})`); c.fillStyle = g; c.fillRect(L * .82, 0, L * .18, C); });
    // 垂直尾翼
    const f = canvas(512, 512), fx = f.getContext('2d'); let gr = fx.createLinearGradient(0, 512, 200, 0); gr.addColorStop(0, shade(P, -.12)); gr.addColorStop(1, P); fx.fillStyle = gr; fx.fillRect(0, 0, 512, 512);
    if (lv.scheme === 'wave' || lv.scheme === 'sweep' || lv.scheme === 'belly') { fx.fillStyle = Q; fx.beginPath(); fx.moveTo(0, 512); fx.bezierCurveTo(160, 420, 330, 380, 512, 190); fx.lineTo(512, 262); fx.bezierCurveTo(340, 430, 240, 460, 90, 512); fx.fill(); }
    if (lv.scheme === 'line') { fx.fillStyle = Q; fx.fillRect(0, 430, 512, 26); }
    fx.strokeStyle = 'rgba(0,0,0,.28)'; fx.lineWidth = 2; fx.beginPath(); fx.moveTo(392, 512); fx.lineTo(452, 0); fx.stroke();
    for (const m of [0, 1]) { }
    fx.save(); fx.translate(300, 215); fx.scale(92, 92); logo(fx, lv.logo, light(P) ? '#17212b' : '#fff'); fx.restore();
    // 機翼
    const wg = canvas(1024, 512), w = wg.getContext('2d'); w.fillStyle = '#b9c1c7'; w.fillRect(0, 0, 1024, 512);
    for (let i = 0; i < 500; i++) { w.fillStyle = `rgba(${Math.random() < .5 ? '255,255,255' : '40,60,80'},.03)`; w.fillRect(Math.random() * 1024, Math.random() * 512, 20 + Math.random() * 90, 4 + Math.random() * 30); }
    for (const sd of [1, -1]) { const v = k => 256 + sd * k * 256; // k: 弦向
      w.fillStyle = '#dfe4e8'; w.fillRect(0, Math.min(v(0), v(.09)), 1024, 24); w.strokeStyle = 'rgba(35,50,65,.5)'; w.lineWidth = 1.6; w.beginPath(); w.moveTo(0, v(.1)); w.lineTo(1024, v(.1)); w.moveTo(60, v(.74)); w.lineTo(960, v(.74)); for (const u of [60, 210, 370, 400, 560, 700, 720, 930]) { w.moveTo(u, v(.74)); w.lineTo(u, v(1)); } for (let u = 60; u < 1000; u += 62) { w.moveTo(u, v(.1)); w.lineTo(u, v(.13)); } w.stroke();
      w.strokeStyle = 'rgba(35,50,65,.16)'; for (let u = 30; u < 1000; u += 44) { w.beginPath(); w.moveTo(u, v(.13)); w.lineTo(u, v(.74)); w.stroke(); } w.beginPath(); w.moveTo(0, v(.4)); w.lineTo(1024, v(.4)); w.stroke();
    }
    return { map: tex(c), em: tex(e), rough: tex(rg, false), fin: tex(f), wing: tex(wg) };
  }
  function rr(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }

  let glowT; const glow = () => { if (glowT) return glowT; const c = canvas(128, 128), x = c.getContext('2d'), g = x.createRadialGradient(64, 64, 0, 64, 64, 64); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(.12, 'rgba(255,255,255,.75)'); g.addColorStop(.35, 'rgba(255,255,255,.16)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, 128, 128); return glowT = new T.CanvasTexture(c); };
  const flare = (col, s) => { const m = new T.Sprite(new T.SpriteMaterial({ map: glow(), color: col, blending: T.AdditiveBlending, depthWrite: false, transparent: true, fog: false })); m.scale.setScalar(s); return m; };
  const lathe = (pts, seg = 40) => { const g = new T.LatheGeometry(pts.map(p => new T.Vector2(Math.max(p[0], .0001), p[1])), seg); g.rotateX(PI / 2); return g; }; // 軸朝 +Z

  function build(typeId, livery, opt = {}) {
    const ty = DATA.TY[typeId], g = ty.g3, q = opt.q ?? 2, sh = fuselageShape(g), L = g.L, R = sh.R, W = sh.W, G = new T.Group(), prop = g.eng === 'prop', hi = g.wing === 'high';
    const tx = liveryTextures(ty, livery, sh, q), env = opt.envI ?? 1;
    const std = o => new T.MeshStandardMaterial({ envMapIntensity: env, ...o });
    const paint = new T.MeshPhysicalMaterial({ map: tx.map, roughnessMap: tx.rough, roughness: 1, metalness: .0, clearcoat: .55, clearcoatRoughness: .16, emissive: '#fff', emissiveMap: tx.em, emissiveIntensity: 0, envMapIntensity: env });
    const wingM = std({ map: tx.wing, roughness: .5, metalness: .12 }), finM = new T.MeshPhysicalMaterial({ map: tx.fin, emissive: '#fff', emissiveMap: tx.fin, emissiveIntensity: 0, roughness: .32, clearcoat: .5, clearcoatRoughness: .2, envMapIntensity: env });
    const engC = livery.scheme === 'full' || livery.scheme === 'belly' || livery.scheme === 'sweep' ? livery.c1 : '#eef1f3';
    const cowl = new T.MeshPhysicalMaterial({ color: engC, roughness: .28, clearcoat: .5, clearcoatRoughness: .2, envMapIntensity: env, side: T.DoubleSide });
    const white = std({ color: '#e6eaed', roughness: .4, metalness: .1 }), chrome = std({ color: '#e8edf2', roughness: .14, metalness: 1 }), dark = std({ color: '#1a1f25', roughness: .6, metalness: .3, side: T.DoubleSide }), hot = std({ color: '#7d7468', roughness: .38, metalness: .9, side: T.DoubleSide }), glass = new T.MeshPhysicalMaterial({ color: '#0b1118', roughness: .06, metalness: .4, clearcoat: 1, envMapIntensity: env * 1.4, side: T.DoubleSide }), rubber = std({ color: '#15171a', roughness: .85 }), steel = std({ color: '#b7bec5', roughness: .35, metalness: .7 });
    const add = (geo, mat, par = G) => { const m = new T.Mesh(geo, mat); m.castShadow = true; m.receiveShadow = true; par.add(m); return m; };

    // 機身
    const st = []; for (let i = 0; i <= 34; i++) st.push(sh.Ln * Math.pow(i / 34, 1.8)); const mid = g.nose === 'queen' ? 26 : 10; for (let i = 1; i <= mid; i++) st.push(lerp(sh.Ln, L - sh.Lt, i / mid)); for (let i = 1; i <= 24; i++) st.push(L - sh.Lt + sh.Lt * i / 24);
    const N = q > 1 ? 56 : 36, rows = st.map(s => Array.from({ length: N + 1 }, (_, j) => { const f = j / N * 2 * PI; return f <= PI ? sh.pt(s, PI - f, 1) : sh.pt(s, f - PI, -1); }));
    const fus = add(grid(rows, (i, j) => [st[i] / L, j / N], true), paint); fus.geometry.computeBoundingSphere();
    const apu = add(new T.CircleGeometry(R * .12, 16), dark); apu.position.set(0, R * .57, -L / 2 - .01); apu.rotation.y = PI;

    // 駕駛艙玻璃：貼著機鼻曲面的四邊形
    const [y0, y1] = sh.n.win, sTop = y => { let a = 0, b = sh.Ln; for (let i = 0; i < 40; i++) { const m = (a + b) / 2; sh.at(m).top < y * R ? a = m : b = m; } return a; };
    const patch = (side, q4, mat = glass, off = .012 * R) => { // q4: [前下, 後下, 後上, 前上] 各為 [s, 角度]
      const n = 8, r = []; for (let i = 0; i <= n; i++) { const row = []; for (let j = 0; j <= n; j++) { const u = i / n, v = j / n, s = lerp(lerp(q4[0][0], q4[1][0], u), lerp(q4[3][0], q4[2][0], u), v), a = lerp(lerp(q4[0][1], q4[1][1], u), lerp(q4[3][1], q4[2][1], u), v); row.push(sh.pt(s, a, side, off)); } r.push(row); }
      return add(grid(r, (i, j) => [i / n, j / n]), mat);
    };
    const u = sh.Ln, sb = sTop(y0 + .1), se = sTop(y1 + .08), at = (s, y) => [s, sh.aOf(s, y * R)], gap = .035, hW = y1 - y0;
    for (const sd of [1, -1]) {
      const f = [[sb, .06], at(sb + u * .055, y0), at(se + u * .045, y1), [se, .06]];
      if (g.nose === 'dream') { patch(sd, [[sb, .05], at(sb + u * .1, y0), at(se + u * .085, y1), [se, .05]]); patch(sd, [at(sb + u * .118, y0 + .01), at(sb + u * .27, y0 + .06), at(se + u * .15, y1 - .02), at(se + u * .1, y1)]); }
      else {
        patch(sd, f);
        patch(sd, [at(sb + u * .072, y0 + .005), at(sb + u * .165, y0 + .03), at(se + u * .13, y1 - .01), at(se + u * .062, y1)]);
        patch(sd, [at(sb + u * .182, y0 + .035), at(sb + u * .265, y0 + hW * .38), at(se + u * .185, y1 - hW * .08), at(se + u * .146, y1 - .012)]);
      }
      if (g.nose === 'mask') { const mk = std({ color: '#0c1014', roughness: .35 }); patch(sd, [[sb - u * .012, .0], at(sb + u * .27, y0 - .02), at(se + u * .22, y1 + .035), [se + u * .012, .0]], mk, .006 * R); }
    }

    // 機翼
    const b = g.span / 2, swp = Math.tan(g.sweep * PI / 180), sLE = hi ? L * .39 : L * (g.L > 60 ? .315 : .335), wy = hi ? R * .93 : -R * .62, z0 = L / 2 - sLE, kink = .36, dih = hi ? .02 : .095, fx = (g.flex || 1) * (hi ? 0 : .055) * b;
    const LE = e => z0 - swp * e * b, chord = e => { if (hi) return e < .4 ? g.rootC : lerp(g.rootC, g.tipC, (e - .4) / .6); const kc = Math.max(g.rootC - swp * kink * b, g.rootC * .47); return e < kink ? lerp(g.rootC, kc, e / kink) : lerp(kc, g.tipC, (e - kink) / (1 - kink)); }, wingY = e => wy + dih * e * b + fx * e * e, thk = e => lerp(.15, .095, e);
    const Rw = { flaps: [], spoilers: [], fans: [], tips: [], strobes: [], wheels: [] };
    const tipSecs = (side) => {
      const o = [], P = V(b, wingY(1), LE(1)); let c = g.tipC, can = Math.atan(dih + 2 * fx / b * .9), p = P.clone();
      const go = (n, ds, dcant, sweepT, c1, th = .09) => { const c0 = c; for (let i = 1; i <= n; i++) { can += dcant / n; p = p.clone(); p.x += Math.cos(can) * ds / n; p.y += Math.sin(can) * ds / n; p.z -= sweepT * ds / n; c = lerp(c0, c1, i / n); o.push({ p, c, th, cant: can, u: 1 }); } };
      const h = b * .135;
      if (g.tip === 'shark' || g.tip === 'blend') { go(7, h * .42, 1.18, .75, g.tipC * .78); go(5, h * .6, .05, .85, g.tipC * .3, .08); }
      else if (g.tip === 'split') { go(6, h * .36, 1.05, .8, g.tipC * .75); go(5, h * .6, .1, .95, g.tipC * .25, .08); }
      else if (g.tip === 'curve') { go(10, b * .085, 1.0, .95, g.tipC * .55); go(5, b * .045, .25, 1.4, g.tipC * .15, .07); }
      else if (g.tip === 'raked') { go(5, b * .075, .06, 1.25, g.tipC * .5); go(5, b * .045, .05, 1.9, g.tipC * .12, .06); }
      else go(3, b * .012, .3, 1.2, g.tipC * .6, .05);
      return o;
    };
    for (const sd of [1, -1]) {
      const secs = []; for (const e of [0, .06, .12, .2, .28, .36, .45, .55, .65, .75, .85, .93, 1]) secs.push({ p: V(Math.max(e * b, 0), wingY(e), LE(e)), c: chord(e), th: thk(e), cant: Math.atan(dih + 2 * fx * e / b), tw: lerp(.045, -.01, e), u: e * .98 });
      const tips = tipSecs(sd), W1 = add(wingLoft(secs, sd), wingM); W1.name = 'wing';
      if (tips.length > 5) add(wingLoft([secs[secs.length - 1], ...tips], sd, 12), livery.scheme === 'full' || g.tip === 'shark' || g.tip === 'blend' || g.tip === 'split' ? std({ color: livery.c1, roughness: .32 }) : wingM); else add(wingLoft([secs[secs.length - 1], ...tips], sd, 10), wingM);
      if (g.tip === 'split' || g.tip === 'fence') { const P = secs[secs.length - 1], lo = []; for (let i = 0; i <= 4; i++) { const k = i / 4; lo.push({ p: V(P.p.x + k * .35, P.p.y - k * b * (g.tip === 'fence' ? .032 : .05), P.p.z - P.c * .3 - k * (g.tip === 'fence' ? 1.5 : .9)), c: P.c * lerp(.62, .22, k), th: .07, cant: -1.2 }); } add(wingLoft(lo, sd, 8), white); if (g.tip === 'fence') { const up = lo.map((s, i) => ({ ...s, p: V(s.p.x, P.p.y + (P.p.y - s.p.y), s.p.z), cant: 1.2 })); add(wingLoft(up, sd, 8), white); } }
      // 襟翼
      const pivot = (e0, e1, k, len, th, dy, arr, mat, up) => {
        const A = V(sd * e0 * b, 0, 0), B = V(sd * e1 * b, 0, 0); for (const [v, e] of [[A, e0], [B, e1]]) { v.z = LE(e) - chord(e) * k; v.y = wingY(e) + dy * chord(e) - k * chord(e) * lerp(.045, -.01, e); }
        const o = new T.Group(); o.position.copy(A); const ax = B.clone().sub(A), sec = [0, 1].map(i => { const e = i ? e1 : e0, p = i ? ax.clone() : V(0, 0, 0); p.x *= sd; return { p, c: chord(e) * len, th, cant: Math.atan(dih + 2 * fx * e / b) }; });
        const m = new T.Mesh(wingLoft(sec, sd, 8), mat); m.castShadow = true; o.add(m); o.userData = { ax: ax.clone().normalize().multiplyScalar(sd), base: A.clone(), c: chord((e0 + e1) / 2) }; G.add(o); arr.push(o);
      };
      const fm = std({ color: '#aeb7be', roughness: .45, metalness: .3 });
      pivot(W / b + .02, kink - .012, .74, .255, .1, .008, Rw.flaps, fm); pivot(kink + .012, .73, .74, .255, .1, .008, Rw.flaps, fm);
      if (!hi) { const n = 3; for (let i = 0; i < n; i++) { const e0 = kink + .02 + i * .11; pivot(e0, e0 + .1, .6, .13, .035, .055, Rw.spoilers, fm); } pivot(.2, .33, .62, .12, .035, .05, Rw.spoilers, fm); }
      // 襟翼滑軌整流罩
      if (!prop) for (const e of g.span > 50 ? [.22, .44, .56, .68] : [.25, .47, .64]) { const c = chord(e), l = Math.max(c * .62, 1.8), m = add(lathe([[0, -l * .5], [.045 * l, -l * .36], [.075 * l, -l * .05], [.07 * l, l * .2], [.03 * l, l * .42], [0, l * .5]], 12), wingM); m.position.set(sd * e * b, wingY(e) - c * .075, LE(e) - c * .84); m.scale.y = 1.25; m.rotation.x = .05; }
      // 發動機
      const es = g.eng4 ? [.345, .665] : [prop ? .295 : g.span > 50 ? .305 : .325];
      es.forEach((e, k) => {
        const r = g.fanD / 2, o = new T.Group(), ex = sd * e * b; G.add(o);
        if (prop) {
          const zc = LE(e) - chord(e) * .2, ny = wingY(e) - .28; o.position.set(ex, ny, zc);
          const n1 = add(lathe([[0, -3.4], [.18, -3.1], [.42, -1.6], [.56, .2], [.56, 1.6], [.46, 2.4], [.36, 2.8], [.3, 2.95]], 28), cowl, o); n1.scale.y = 1.25; const inl = add(new T.SphereGeometry(.2, 14, 10), dark, o); inl.scale.set(1.3, .7, .4); inl.position.set(0, -.36, 2.72);
          const fan = new T.Group(); fan.position.z = 3.05; o.add(fan); add(lathe([[.3, -.12], [.28, .15], [.17, .42], [0, .58]], 24), std({ color: livery.c1, roughness: .25 }), fan);
          for (let i = 0; i < 6; i++) { const rs = []; for (let j = 0; j <= 7; j++) { const t = j / 7, rr = lerp(.25, r, t), cw = .19 * (t < .3 ? lerp(.55, 1.15, t / .3) : lerp(1.15, .75, (t - .3) / .7)), a = lerp(1.05, .35, t), bend = t * t * .3; rs.push([-1, 1].map(s => V(s * cw * Math.cos(a) - bend, rr, s * cw * Math.sin(a) + .05))); } const m = add(grid(rs, (a, b) => [b, a / 7]), std({ color: '#23282e', roughness: .5, side: T.DoubleSide }), fan); m.rotation.z = i * PI / 3; }
          const disc = new T.Mesh(new T.RingGeometry(.3, r, 48), new T.MeshBasicMaterial({ color: '#59636d', transparent: true, opacity: 0, side: T.DoubleSide, depthWrite: false })); disc.position.z = 3.1; o.add(disc); fan.userData.disc = disc; fan.userData.blur = .24; Rw.fans.push(fan); return;
        }
        const nl = g.fanD * (g.fanD > 3 ? 1.5 : 1.62), oR = r * 1.17, z = LE(e) + nl * .30; o.position.set(ex, wingY(e) - oR * (g.fanD > 3 ? 1.02 : .98) - chord(e) * .045, z); o.rotation.y = sd * -.02;
        // 罩體：前緣唇口、外罩、內壁
        add(lathe([[r * .995, nl * .36], [r * 1.005, nl * .455], [r * 1.05, nl * .492], [r * 1.09, nl * .485], [r * 1.125, nl * .45], [r * 1.142, nl * .41]], 48), chrome, o);
        const out = [[r * 1.142, nl * .41], [r * 1.17, nl * .3], [r * 1.18, nl * .12], [r * 1.16, -nl * .06], [r * 1.09, -nl * .22], [r * .98, -nl * .36]]; const cw = add(lathe(out, 48), cowl, o); cw.scale.y = 1.02; (Rw.cowls = Rw.cowls || []).push({ m: cw, o, r, nl, sd });
        add(lathe([[r * .95, -nl * .355], [r * 1.0, -nl * .1], [r * 1.0, nl * .2], [r * .995, nl * .36]], 48), dark, o);
        if (g.chevron) { const ch = []; for (let i = 0; i <= 72; i++) { const a = i / 72 * 2 * PI, t = Math.abs((i % 6) / 6 - .5) * 2; ch.push([V(Math.cos(a) * r * .985, Math.sin(a) * r * .985, -nl * .355), V(Math.cos(a) * r * .95, Math.sin(a) * r * .95, -nl * (.44 - .06 * t))]); } add(grid(ch, (i, j) => [i, j]), cowl, o); }
        add(lathe([[r * .72, -nl * .1], [r * .66, -nl * .3], [r * .52, -nl * .5], [r * .42, -nl * .6]], 36), hot, o); add(lathe([[r * .4, -nl * .58], [r * .3, -nl * .5]], 24), dark, o); add(lathe([[r * .3, -nl * .48], [r * .25, -nl * .62], [r * .1, -nl * .76], [0, -nl * .82]], 24), hot, o);
        const back = add(new T.CircleGeometry(r * .99, 40), std({ color: '#0b0d10', roughness: .9 }), o); back.position.z = nl * .1;
        const fan = new T.Group(); fan.position.z = nl * .235; o.add(fan); const nb = g.fanD > 3 ? 20 : 18, bm = std({ color: '#5d666f', roughness: .3, metalness: .85, side: T.DoubleSide }), rs = [];
        for (let j = 0; j <= 7; j++) { const t = j / 7, rr = lerp(r * .28, r * .97, t), a = lerp(.5, 1.08, t), cd = r * lerp(.17, .235, Math.sin(t * PI * .8)), lean = Math.sin(t * PI) * -.05 * r, row = []; for (let k2 = 0; k2 <= 2; k2++) { const s = k2 - 1, th0 = (s * cd * Math.sin(a) + lean) / rr; row.push(V(Math.sin(th0) * rr, Math.cos(th0) * rr, -s * cd * Math.cos(a) + (1 - s * s) * .03 * r)); } rs.push(row); }
        const bg = grid(rs, (i, j) => [j / 2, i / 7]), im = new T.InstancedMesh(bg, bm, nb), M4 = new T.Matrix4(); for (let i = 0; i < nb; i++) im.setMatrixAt(i, M4.makeRotationZ(i / nb * 2 * PI)); fan.add(im); fan.userData.im = im;
        const spc = canvas(256, 128), sx = spc.getContext('2d'); sx.fillStyle = '#1b2026'; sx.fillRect(0, 0, 256, 128); sx.strokeStyle = '#fff'; sx.lineWidth = 12; sx.beginPath(); for (let i = 0; i <= 40; i++) sx.lineTo(i / 40 * 200 + 20, 118 - i / 40 * 104); sx.stroke();
        add(lathe([[r * .29, -r * .05], [r * .27, r * .08], [r * .18, r * .27], [r * .08, r * .37], [0, r * .4]], 28), std({ map: tex(spc), roughness: .35 }), fan);
        const disc = new T.Mesh(new T.RingGeometry(r * .28, r * .97, 48), new T.MeshBasicMaterial({ color: '#3c444c', transparent: true, opacity: 0, depthWrite: false })); disc.position.z = nl * .235 + r * .1; o.add(disc); fan.userData.disc = disc; fan.userData.blur = .55; Rw.fans.push(fan);
        // 派龍
        const ph = wingY(e) - o.position.y, py = []; for (let i = 0; i <= 3; i++) { const t = i / 3; py.push({ p: V(0, lerp(oR * .82, ph + chord(e) * .005, t), lerp(nl * .22, -nl * .3 - .1 * chord(e), t)), c: lerp(nl * .95, chord(e) * .62, t), th: .085, cant: PI / 2 }); } add(wingLoft(py, 1, 8), cowl, o);
      });
      // 航行燈
      const tp = tips[Math.min(g.tip === 'shark' || g.tip === 'split' || g.tip === 'blend' ? 1 : 3, tips.length - 1)], lp = V(sd * tp.p.x, tp.p.y + .05, tp.p.z - .1);
      const nav = flare(sd > 0 ? '#ff2a1c' : '#1cff6a', 2.4); nav.position.copy(lp); G.add(nav); Rw.tips.push(nav); const stb = flare('#ffffff', 9); stb.position.copy(lp).z -= .5; G.add(stb); Rw.strobes.push(stb);
      const ll = flare('#fff4dc', 5); ll.position.set(sd * (W * 1.12), wingY(.1) + .05, LE(.1) + .25); ll.visible = false; G.add(ll); (Rw.land = Rw.land || []).push(ll);
      // 水平尾翼
      const hb = g.span * (prop ? .135 : g.span > 60 ? .155 : .175), hc = hb * (prop ? .58 : .72), tT = g.tail === 'T', hs = L * (prop ? .885 : g.L > 60 ? .865 : .862), fh = finH(g), hy = tT ? R * .9 + fh * .96 : R * .42, hz = L / 2 - (tT ? L * .925 : hs);
      const h = [0, .3, .65, .95, 1].map(e => ({ p: V(e * hb, hy + e * hb * (tT ? 0 : .09), hz - e * hb * (tT ? .12 : .66)), c: lerp(hc, hc * .36, e) * (e === 1 ? .8 : 1), th: e === 1 ? .05 : .1, cant: .09, u: e })); add(wingLoft(h, sd, 10), livery.scheme === 'full' ? std({ color: '#c3cacf', roughness: .4 }) : wingM);
    }
    // 翼身整流罩
    if (!hi) { const n = 22, fl = g.rootC * 1.75, r = []; for (let i = 0; i <= n; i++) { const t = i / n, k = Math.pow(Math.sin(t * PI), .55), s = sLE - g.rootC * .32 + t * fl, row = []; for (let j = 0; j <= 20; j++) { const a = j / 20 * PI - PI / 2; row.push(V(Math.sin(a) * W * (.5 + .62 * k), -R * .42 - Math.cos(a) * R * (.44 + .22 * k), L / 2 - s)); } r.push(row); } add(grid(r, (i, j) => [i / n, j / 20]), std({ color: livery.scheme === 'full' || livery.scheme === 'belly' ? shade(livery.c1, -.12) : '#d4dade', roughness: .38, side: T.DoubleSide })); }
    else { for (const sd of [1, -1]) { const m = add(new T.SphereGeometry(1, 20, 14), white); m.scale.set(.75, .62, 2.6); m.position.set(sd * W * .95, -R * .78, L / 2 - L * .5); } const m = add(new T.SphereGeometry(1, 20, 14), white); m.scale.set(W * .72, .42, 2.5); m.position.set(0, R * .95, z0 - g.rootC * .5); }
    // 垂直尾翼
    const fh = finH(g), fc = prop ? fh * .82 : fh * .98, fsw = prop ? .55 : .82, fz = L / 2 - L * (prop ? .8 : .815), fy = R * .86, fs = []; const zmin = fz - fc - fh * fsw * .4, zr = fc + fh * fsw * .55;
    if (g.dorsal || prop) fs.push({ p: V(0, fy - R * .1, fz + fc * .75), c: fc * 1.75, th: .03, cant: PI / 2 }, { p: V(0, fy + fh * .1, fz + fc * .12), c: fc * 1.08, th: .07, cant: PI / 2 }); else fs.push({ p: V(0, fy - R * .16, fz + fc * .22), c: fc * 1.2, th: .07, cant: PI / 2 }, { p: V(0, fy + fh * .05, fz + fc * .02), c: fc, th: .1, cant: PI / 2 });
    for (const e of [.25, .5, .75, .96, 1]) fs.push({ p: V(0, fy + fh * e, fz - fh * fsw * e), c: lerp(fc, fc * .36, e) * (e === 1 ? .86 : 1), th: e === 1 ? .05 : .1, cant: PI / 2 });
    add(wingLoft(fs, 1, 12, p => [(fz + fc * .1 - p.z) / zr, (p.y - fy) / fh]), finM);
    // 小配件
    for (const [s, h, up] of [[.2, .35, 1], [.42, .4, 1], [.3, .35, -1]]) { const t = sh.at(L * s), m = add(new T.BoxGeometry(.04, h, .35), white); m.position.set(0, up > 0 ? t.top + h * .4 : t.bot - h * .4, L / 2 - L * s); m.rotation.x = up * -.35; }
    if (!prop) { const m = add(new T.SphereGeometry(1, 20, 12), white); m.scale.set(W * .3, .22, 1.9); m.position.set(0, R * .985, L / 2 - L * .6); if (g.nose === 'queen') m.position.y = R; }
    const bt = flare('#ff3524', 5), bb = flare('#ff3524', 5); bt.position.set(0, sh.at(L * .5).top + .2, 0); bb.position.set(0, -R * 1.12, L * .02); G.add(bt, bb); const tl = flare('#fff', 2); tl.position.set(0, R * .6, -L / 2 - .2); G.add(tl);

    // 起落架
    const wr = g.w > 5 ? .66 : prop ? .4 : .56, engBot = prop ? 0 : wingY(g.eng4 ? .345 : .31) - g.fanD * 1.2 - chord(.31) * .045, gy = prop ? -R - .62 : Math.min(-R - L * .034, engBot - .55), gear = new T.Group(); G.add(gear);
    const wheel = (x, y, z, par) => { const w = new T.Group(); w.position.set(x, y, z); par.add(w); const a = add(new T.CylinderGeometry(wr, wr, wr * .62, 22), rubber, w); a.rotation.z = PI / 2; const c = add(new T.CylinderGeometry(wr * .52, wr * .52, wr * .66, 16), steel, w); c.rotation.z = PI / 2; Rw.wheels.push(w); };
    const leg = (x, z, top, n, spread, door) => {
      const o = new T.Group(); o.position.set(x, top, z); gear.add(o); const len = top - gy - wr, s1 = add(new T.CylinderGeometry(wr * .24, wr * .24, len * .7, 12), white, o); s1.position.y = -len * .35; const s2 = add(new T.CylinderGeometry(wr * .15, wr * .15, len, 12), chrome, o); s2.position.y = -len * .5; const br = add(new T.CylinderGeometry(wr * .09, wr * .09, len * .8, 8), white, o); br.position.set(0, -len * .36, len * .2); br.rotation.x = -.5;
      const zs = n === 1 ? [0] : n === 2 ? [-1, 1] : [-2, 0, 2]; if (n > 1) { const bm = add(new T.BoxGeometry(wr * .28, wr * .3, wr * 2.3 * (n - 1) + .3), white, o); bm.position.y = -len; } for (const k of zs) for (const s of [-1, 1]) wheel(s * spread, -len, k * wr * 1.12, o);
      if (door) { const d = add(new T.BoxGeometry(.06, len * .55, wr * 3.2), white, o); d.position.set(Math.sign(x) * wr * .75, -len * .22, 0); d.rotation.z = Math.sign(x) * .12; } return o;
    };
    const nz = L / 2 - L * (g.L > 60 ? .105 : .13), mz = L / 2 - L * (prop ? .52 : g.L > 60 ? .505 : .485); leg(0, nz, -R * .75, 1, wr * .42, 0); for (const s of [-1, 1]) { const d = add(new T.BoxGeometry(.05, wr * 1.3, wr * 3.4), white, gear); d.position.set(s * wr * .85, -R - wr * .4, nz + wr * .9); }
    const gx = prop ? 2.05 : g.w * (g.L > 60 ? .86 : .96); for (const s of [1, -1]) (Rw.legs = Rw.legs || []).push(leg(s * gx, mz, prop ? -R * .7 : wingY(gx / b) - .15, g.bogie || 1, wr * (g.bogie ? .85 : .62), !prop)); Rw.wr = wr; if (g.eng4) for (const s of [1, -1]) leg(s * W * .5, mz - wr * 3, -R * .95, g.bogie, wr * .8, 0);
    const taxi = flare('#fff2d6', 4); taxi.position.set(0, -R - wr * .4, nz + .5); taxi.visible = false; gear.add(taxi);

    const mats = [paint, wingM, finM, cowl, white, chrome, dark, hot, glass, rubber, steel];
    G.userData = {
      ty, groundY: gy, gearPos: V(gx, gy + wr * 1.6, mz), L, R, span: g.span, ...Rw, gear, engines: Rw.fans.map(f => f.parent.position.clone()), surf: sh.pt, mainGear: Rw.legs, wingPos: V(b * .45, wingY(.45), LE(.45)), paint, tx,
      night(k) { paint.emissiveIntensity = k * 1.5; finM.emissiveIntensity = k * .38; const s = .35 + k * .65; for (const n of Rw.tips) n.material.opacity = s; tl.material.opacity = s; },
      set(o) { // flap 0..1、gear 0..1、spoil 0..1、light
        if (o.flap !== undefined) for (const f of Rw.flaps) { const u = f.userData; f.quaternion.setFromAxisAngle(u.ax, -o.flap * .6); f.position.copy(u.base); f.position.z -= o.flap * u.c * .1; f.position.y -= o.flap * u.c * .035; }
        if (o.spoil !== undefined) for (const f of Rw.spoilers) { f.visible = o.spoil > .02; f.quaternion.setFromAxisAngle(f.userData.ax, o.spoil * .85); }
        if (o.gear !== undefined) { gear.visible = o.gear > .02; gear.position.y = (1 - o.gear) * -gy * .55; gear.scale.y = Math.max(.05, .3 + .7 * o.gear); if (o.gear >= 1) { gear.position.y = 0; gear.scale.y = 1; } }
        if (o.light !== undefined) { for (const l of Rw.land) l.visible = o.light; taxi.visible = o.light; }
      },
      tick(dt, t, rpm = 1) { for (const f of Rw.fans) { f.rotation.z += dt * rpm * (prop ? 22 : 31); f.userData.disc.material.opacity = Math.min(1, rpm) * f.userData.blur; } const p = t % 1.3; const on = p < .05 || (p > .12 && p < .17); for (const s of Rw.strobes) s.visible = on; const bc = Math.pow(Math.max(0, Math.sin(t * 5.2)), 12); bt.material.opacity = bb.material.opacity = bc; },
      dispose() { G.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material && !o.isSprite) { o.material.dispose(); } }); Object.values(tx).forEach(t => t.dispose()); },
    };
    G.userData.set({ flap: 0, gear: 1, spoil: 0 }); G.userData.night(0);
    return G;
  }
  // 依材質合併為少量網格，回傳 [{geo, mat}]
  function bake(G) {
    G.updateMatrixWorld(true); const by = new Map();
    G.traverse(o => { if (!o.isMesh || o.isInstancedMesh || !o.visible || (o.material.transparent && !o.material.map)) return; const k = o.material.uuid; if (!by.has(k)) by.set(k, { mat: o.material, l: [] }); by.get(k).l.push(o); });
    return [...by.values()].map(({ mat, l }) => { let n = 0, ni = 0; for (const o of l) { n += o.geometry.attributes.position.count; ni += o.geometry.index ? o.geometry.index.count : 0; } const P = new Float32Array(n * 3), N = new Float32Array(n * 3), U = new Float32Array(n * 2), I = new Uint32Array(ni); let a = 0, b = 0;
      for (const o of l) { const g = o.geometry.clone().applyMatrix4(o.matrixWorld), c = g.attributes.position.count; if (!g.index) continue; P.set(g.attributes.position.array, a * 3); N.set(g.attributes.normal.array, a * 3); if (g.attributes.uv) U.set(g.attributes.uv.array, a * 2); const ix = g.index.array; for (let i = 0; i < ix.length; i++) I[b + i] = ix[i] + a; a += c; b += ix.length; g.dispose(); }
      const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(P, 3)); g.setAttribute('normal', new T.BufferAttribute(N, 3)); g.setAttribute('uv', new T.BufferAttribute(U, 2)); g.setIndex(new T.BufferAttribute(I, 1)); return { geo: g, mat }; });
  }
  const finH = g => g.eng === 'prop' ? 4.3 : g.deck2 ? 13.6 : g.L > 60 ? g.L * .143 : g.L * .152;
  window.PLANE = { build, bake, logo, flare, canvas, tex, shade, light };
})();
