// 經營模擬核心：不依賴畫面，可在 Node 執行。時間單位為小時（從 2027-01-01 00:00 UTC 起算）。
(function (root) {
  const D = typeof module !== 'undefined' ? require('./data.js') : root.DATA;
  const { AP, AIRPORTS, TY, TYPES, CABINS, LEVELS } = D;
  const EPOCH = Date.UTC(2027, 0, 1), RAD = Math.PI / 180;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const rnd = (a = 1, b) => b === undefined ? Math.random() * a : a + Math.random() * (b - a);
  const pick = a => a[Math.floor(Math.random() * a.length)];
  const hash = s => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0) / 4294967296; };
  const FUEL0 = .8;
  let S = null;
  const listeners = [];
  const emit = (k, v) => listeners.forEach(f => f(k, v));

  function dist(a, b) {
    const p = AP[a], q = AP[b], s = Math.sin;
    const h = s((q.lat - p.lat) * RAD / 2) ** 2 + Math.cos(p.lat * RAD) * Math.cos(q.lat * RAD) * s((q.lon - p.lon) * RAD / 2) ** 2;
    return 12742 * Math.asin(Math.sqrt(h));
  }
  function bearing(a, b) {
    const p = AP[a], q = AP[b], dl = (q.lon - p.lon) * RAD;
    return Math.atan2(Math.sin(dl) * Math.cos(q.lat * RAD), Math.cos(p.lat * RAD) * Math.sin(q.lat * RAD) - Math.sin(p.lat * RAD) * Math.cos(q.lat * RAD) * Math.cos(dl));
  }
  // 中緯度噴射氣流：向東順風、向西逆風
  function blockTime(ty, a, b) {
    const lat = Math.abs((AP[a].lat + AP[b].lat) / 2), jet = lat > 18 ? .07 * Math.sin(bearing(a, b)) : 0;
    return dist(a, b) / (ty.kmh * (1 + jet)) + .5;
  }
  const fareRef = d => Math.round(34 + .305 * Math.pow(d, .83));
  const date = t => new Date(EPOCH + (t ?? S.t) * 36e5);

  const SEASON = [1.05, 1.1, .96, 1, .97, 1.02, 1.14, 1.16, .95, 1, .94, 1.1];
  function mod(k, scope) {
    let m = 1;
    for (const x of S.mods) {
      if (x.k !== k) continue;
      if (x.ap && !(scope.a === x.ap || scope.b === x.ap || scope.ap === x.ap)) continue;
      if (x.region && !(AP[scope.a]?.region === x.region || AP[scope.b]?.region === x.region)) continue;
      if (x.route && scope.id !== x.route) continue;
      m *= x.m;
    }
    return m;
  }
  function baseDemand(a, b) {
    const p = AP[a], q = AP[b], d = dist(a, b);
    const same = p.city === q.city ? 0 : 1;
    const near = clamp((d - 120) / 300, .15, 1);
    return same * 19.5 * Math.sqrt((p.pax + 14) * (q.pax + 14)) * near / (1 + Math.pow(d / 8200, 1.3)) * (.85 + .3 * hash(a < b ? a + b : b + a));
  }
  function demand(r) {
    const m = date().getUTCMonth(), tour = (AP[r.a].tour + AP[r.b].tour) / 2;
    const net = S.routes.filter(x => x.id !== r.id && (x.a === r.a || x.b === r.a || x.a === r.b || x.b === r.b)).length;
    return baseDemand(r.a, r.b) * (1 + (SEASON[m] - 1) * tour * 1.5) * (1 + Math.min(.4, net * .035)) * [1, 1.1, 1.22][S.policy.ad] * mod('demand', r);
  }
  const rivalry = (a, b) => .55 + 1.1 * hash((a < b ? a + b : b + a) + 'c') + Math.min(.7, Math.sqrt(AP[a].pax * AP[b].pax) / 110);
  function satOf(ty, cab) { return 50 + [-14, 0, 13][S.policy.service] + CABINS[cab].sat + (ty.comfort || 0); }

  // 每架飛機單程損益
  function legCost(ty, d, h, pax, seats, r) {
    const wide = ty.seats > 250;
    const fuelKg = ty.burn * (d + 150) * (.78 + .22 * pax / seats);
    return {
      fuel: fuelKg * fuelPrice(), crew: h * (ty.seats * 5.5 + 250) * mod('crew', r),
      maint: h * ty.seats * 4.4 * [.72, 1, 1.35][S.policy.maint],
      port: ty.seats * 9 + 450, service: pax * (9 + d * .0016) * [.6, 1, 1.7][S.policy.service],
      cargo: wide ? ty.seats / 300 * (ty.cargo || 1) * d * 1.05 * mod('cargo', r) : 0, fuelKg,
    };
  }
  const fuelPrice = () => S.hedge && S.hedge.until > S.t ? S.hedge.price : S.fuel;
  const fixedDay = ty => 2200 + ty.seats * 20;
  // 廣體機頭等與商務艙比例高，平均票價較好
  const mixOf = ty => ty.seats > 400 ? 1.34 : ty.seats > 250 ? 1.2 : 1;
  const seatsOf = p => Math.round(TY[p.type].seats * CABINS[p.cabin].seat);
  const cycleH = (ty, a, b) => blockTime(ty, a, b) + blockTime(ty, b, a) + 2 * (ty.turn + .55);

  // 需求 → 每日單向可載客數
  function potential(r, fare, freq, sat) {
    const attr = (.45 + S.rep / 90) * (.5 + sat / 100) * Math.pow(fare, -1.9) * Math.min(1.3, .72 + .13 * freq);
    return demand(r) * Math.pow(fare, -.7) * attr / (attr + r.comp * mod('comp', r));
  }
  const loadFactor = x => .965 * x / Math.pow(1 + x ** 6, 1 / 6);

  // 一條航線由若干飛機執飛時的預估
  function estimate(a, b, fleet, fare = 1, route) {
    const r = route || { a, b, id: '_', comp: rivalry(a, b) };
    const d = dist(a, b); let cap = 0, freq = 0, sat = 0;
    const info = fleet.map(p => { const ty = TY[p.type], cyc = cycleH(ty, a, b), f = 24 / cyc * .95, s = seatsOf(p); cap += f * s; freq += f; sat += satOf(ty, p.cabin); return { ty, f, s, p }; });
    if (!fleet.length) return { profit: 0, lf: 0, rev: 0, cost: 0, pax: 0, legs: 0, dist: d };
    const pot = potential(r, fare, freq, sat / fleet.length), lf = loadFactor(pot / cap);
    let rev = 0, cost = 0, pax = 0, items = { fuel: 0, crew: 0, maint: 0, port: 0, service: 0, sales: 0, lease: 0, staff: 0 };
    for (const x of info) {
      const n = x.f * 2, px = x.s * lf, c = legCost(x.ty, d, blockTime(x.ty, a, b), px, x.s, r);
      const tick = px * fareRef(d) * fare * CABINS[x.p.cabin].yield * mixOf(x.ty);
      rev += n * (tick + c.cargo); pax += n * px;
      for (const k of ['fuel', 'crew', 'maint', 'port', 'service']) items[k] += n * c[k];
      items.sales += n * tick * .2; items.staff += fixedDay(x.ty);
      if (x.p.own !== 'own') items.lease += x.ty.lease * 1e3 / 30;
    }
    for (const k in items) cost += items[k];
    return { profit: rev - cost, lf, rev, cost, pax, legs: freq * 2, dist: d, items };
  }
  function bestFare(a, b, fleet, route) {
    let best = 1, bp = -1e18;
    for (let f = .7; f <= 1.61; f += .05) { const e = estimate(a, b, fleet, f, route); if (e.profit > bp) { bp = e.profit; best = f; } }
    return +best.toFixed(2);
  }
  function canFly(ty, a, b) {
    if (a === b || AP[a].city === AP[b].city) return '同一座城市';
    const d = dist(a, b);
    if (d * 1.06 > ty.range) return `航程不足（需 ${Math.round(d * 1.06).toLocaleString()} km）`;
    if (AP[a].rwy < ty.rwy) return `${AP[a].city}跑道太短（${AP[a].rwy} m）`;
    if (AP[b].rwy < ty.rwy) return `${AP[b].city}跑道太短（${AP[b].rwy} m）`;
    return '';
  }
  const openCost = (a, b) => Math.round((250e3 + (AP[a].pax + AP[b].pax) * 9e3) / 1e4) * 1e4;
  const hubCost = id => Math.round((3e6 + AP[id].pax * 18e4) / 1e5) * 1e5;
  const lvInfo = () => LEVELS[S.level - 1];

  function recommend(fleetSpec, limit = 6) {
    const ty = TY[fleetSpec.type], out = [];
    for (const h of S.hubs) for (const q of AIRPORTS) {
      if (S.routes.some(r => (r.a === h && r.b === q.id) || (r.b === h && r.a === q.id))) continue;
      if (canFly(ty, h, q.id)) continue;
      const f = bestFare(h, q.id, [fleetSpec]), e = estimate(h, q.id, [fleetSpec], f);
      out.push({ a: h, b: q.id, fare: f, ...e });
    }
    return out.sort((x, y) => y.profit - x.profit).slice(0, limit);
  }

  // ---------- 狀態 ----------
  const REG = { 東亞: 'B-', 東南亞: '9V-', 南亞: 'VT-', 中東: 'A6-', 歐洲: 'G-', 北美: 'N', 拉丁美洲: 'PR-', 非洲: 'ZS-', 大洋洲: 'VH-' };
  function newGame({ name, hub, livery }) {
    S = {
      v: 1, name, hubs: [hub], cash: 14e6, debt: 0, t: 6, rep: 50, pax: 0, level: 1, planes: [], routes: [], mods: [],
      fuel: FUEL0, hedge: null, policy: { maint: 1, service: 1, ad: 0 }, livery, goals: [], flags: {}, hist: [], today: { rev: 0, cost: 0, pax: 0 },
      news: [], evNext: 7, seen: {}, pending: null, nid: 1, landings: { n: 0, best: 0 }, lastLand: -99,
      rivals: [['極光聯合航空', '#5b7fd6', 9], ['金翼國際', '#c79a2c', 6], ['赤道快線', '#d1573a', 4], ['南十字航空', '#2f8f83', 3], ['銀河廉航', '#8a5ac2', 2]].map(([n, c, v]) => ({ n, c, v: v * 110e6 })),
    };
    addNews(`${name}在${AP[hub].city}正式成立`);
    return S;
  }
  function addNews(s, k = 'info') { S.news.unshift({ t: S.t, s, k }); S.news.length = Math.min(S.news.length, 40); emit('news', { s, k }); }
  function reg() {
    const p = REG[AP[S.hubs[0]].region] || 'B-'; let s;
    do { s = p + (p === 'B-' || p === 'N' ? 10000 + Math.floor(rnd(9e4)) : String.fromCharCode(...[0, 0, 0].map(() => 65 + Math.floor(rnd(26))))); } while (S.planes.some(x => x.reg === s));
    return s;
  }
  function getPlane(type, own, cabin = 'std') {
    const ty = TY[type], cost = own === 'own' ? ty.price * 1e6 : ty.lease * 1e3 * 3;
    if (S.level < ty.lv) return { err: `需要達到「${LEVELS[ty.lv - 1].name}」` };
    if (S.cash < cost) return { err: '現金不足' };
    S.cash -= cost;
    const p = { id: S.nid++, type, own, cabin, reg: reg(), route: null, at: S.hubs[0], leg: null, until: S.t, cond: 100, born: S.t, hrs: 0, day: 0, prof: 0 };
    S.planes.push(p); if (ty.prestige) S.rep = clamp(S.rep + ty.prestige, 0, 100);
    addNews(`${ty.name}（${p.reg}）加入機隊`, 'good');
    return { plane: p };
  }
  const resale = p => p.own === 'own' ? Math.round(TY[p.type].price * 1e6 * Math.max(.3, .86 - (S.t - p.born) / 8760 * .06) * (.7 + .3 * p.cond / 100)) : 0;
  function dropPlane(p) { S.cash += resale(p); S.planes = S.planes.filter(x => x !== p); addNews(p.own === 'own' ? `售出 ${p.reg}` : `退租 ${p.reg}`); }
  function openRoute(a, b, fare) {
    if (S.routes.some(r => (r.a === a && r.b === b) || (r.a === b && r.b === a))) return { err: '航線已存在' };
    const c = openCost(a, b); if (S.cash < c) return { err: '現金不足' };
    S.cash -= c;
    const r = { id: 'R' + S.nid++, a, b, fare: fare || 1, comp: rivalry(a, b), born: S.t, no: 100 + S.nid, d: [], cur: { rev: 0, cost: 0, pax: 0, seats: 0 } };
    S.routes.push(r); addNews(`${AP[a].city}－${AP[b].city} 開航`, 'good');
    return { route: r };
  }
  function closeRoute(r) { for (const p of S.planes) if (p.route === r.id) assign(p, null); S.routes = S.routes.filter(x => x !== r); }
  function assign(p, r) {
    p.route = r ? r.id : null; p.leg = null; p.prof = 0; p.days = 0; p.dayProf = 0;
    if (r) { p.at = r.a; p.until = S.t + .2 + rnd(.8); }
  }
  const routeOf = p => S.routes.find(r => r.id === p.route);
  const fleetOf = r => S.planes.filter(p => p.route === r.id);

  function book(rev, cost, pax = 0) { S.cash += rev - cost; S.today.rev += rev; S.today.cost += cost; S.today.pax += pax; }

  function stepPlane(p, end) {
    let guard = 0;
    while (guard++ < 200) {
      if (p.leg) {
        if (p.leg.arr > end) return;
        arrive(p); continue;
      }
      if (p.shop) { if (p.shop > end) return; p.until = Math.max(p.until, p.shop); p.shop = 0; p.cond = 100; }
      if (!p.route) return;
      if (p.until > end) return;
      const r = routeOf(p); if (!r) { p.route = null; return; }
      if (p.cond < 34) { p.shop = p.until + 36 + TY[p.type].seats * .12; addNews(`${p.reg} 進廠定期維修`); continue; }
      const from = p.at === r.b ? r.b : r.a, to = from === r.a ? r.b : r.a;
      const closed = S.mods.find(m => m.k === 'close' && (m.ap === from || m.ap === to));
      if (closed) { p.until = Math.min(closed.until + rnd(2), p.until + 6); p.held = closed.label; if (p.until > end) return; continue; }
      p.held = '';
      const ty = TY[p.type];
      p.leg = { from, to, dep: p.until, arr: p.until + blockTime(ty, from, to) };
    }
  }
  function arrive(p) {
    const r = routeOf(p), ty = TY[p.type], L = p.leg; p.leg = null; p.at = L.to;
    const h = L.arr - L.dep, d = dist(L.from, L.to), seats = seatsOf(p);
    const fl = fleetOf(r); let cap = 0, freq = 0, sat = 0;
    for (const q of fl) { const f = 24 / cycleH(TY[q.type], r.a, r.b) * .95; cap += f * seatsOf(q); freq += f; sat += satOf(TY[q.type], q.cabin); }
    const lf = clamp(loadFactor(potential(r, r.fare, freq, sat / fl.length) / cap) * rnd(.9, 1.1), .02, 1);
    const pax = Math.round(seats * lf), c = legCost(ty, d, h, pax, seats, r);
    const tick = pax * fareRef(d) * r.fare * CABINS[p.cabin].yield * mixOf(ty), rev = tick + c.cargo;
    const cost = c.fuel + c.crew + c.maint + c.port + c.service + tick * .2;
    book(rev, cost, pax); S.pax += pax;
    r.cur.rev += rev; r.cur.cost += cost; r.cur.pax += pax; r.cur.seats += seats;
    p.dayProf = (p.dayProf || 0) + rev - cost; p.hrs += h; p.lastLf = lf;
    p.cond -= h * .085 * [1.45, 1, .72][S.policy.maint];
    let turn = ty.turn + .55;
    // 延誤：保養愈差愈常發生
    if (Math.random() < .035 * [1.8, 1, .55][S.policy.maint] * (1.6 - p.cond / 100)) { turn += rnd(1, 5); S.rep = clamp(S.rep - .12, 0, 100); p.late = S.t; }
    p.until = L.arr + turn;
    emit('arrive', { p, r, to: L.to, net: rev - cost, pax });
  }

  function dayEnd() {
    let fixed = 9e3 * S.level;
    for (const p of S.planes) {
      const ty = TY[p.type]; let c = fixedDay(ty) * (1 + S.planes.length * .018) + (p.own === 'own' ? 0 : ty.lease * 1e3 / 30); fixed += c;
      const r = routeOf(p); if (r) r.cur.cost += c;
      p.days = (p.days || 0) + 1; p.prof = (p.prof || 0) * .7 + ((p.dayProf || 0) - c) * .3; if (p.days === 1) p.prof = (p.dayProf || 0) - c; p.dayProf = 0;
    }
    fixed += S.debt * .07 / 365;
    fixed += [0, 1, 2.4][S.policy.ad] * (12e3 + S.routes.length * 4e3);
    book(0, fixed);
    for (const r of S.routes) { r.d.push(r.cur); if (r.d.length > 14) r.d.shift(); r.cur = { rev: 0, cost: 0, pax: 0, seats: 0 }; r.comp += (rivalry(r.a, r.b) - r.comp) * .03 + rnd(-.015, .017); r.comp = clamp(r.comp, .3, 3.5); }
    S.hist.push({ ...S.today, cash: Math.round(S.cash) }); if (S.hist.length > 180) S.hist.shift();
    S.today = { rev: 0, cost: 0, pax: 0 };
    // 油價：均值回歸隨機漫步
    S.fuel = clamp(S.fuel + (FUEL0 * mod('fuel', {}) - S.fuel) * .06 + rnd(-.018, .018), .45, 1.9);
    // 聲望向目標值靠攏
    let sat = 50; const act = S.planes.filter(p => p.route);
    if (act.length) sat = act.reduce((s, p) => s + satOf(TY[p.type], p.cabin), 0) / act.length;
    const target = clamp(sat + [-9, 2, 10][S.policy.maint] + [0, 3, 7][S.policy.ad] + Math.min(12, S.routes.length * .6), 5, 98);
    S.rep = clamp(S.rep + (target - S.rep) * .02, 0, 100);
    S.mods = S.mods.filter(m => m.until > S.t);
    for (const v of S.rivals) v.v *= 1 + rnd(-.004, .0085) * (v.v > 6e9 ? .3 : 1);
    const nx = LEVELS[S.level]; if (nx && S.pax >= nx.pax) { S.level++; addNews(`升格為「${nx.name}」`, 'good'); emit('level', nx); }
    if (S.cash < 0) { S.red = (S.red || 0) + 1; if (S.red === 1) addNews('現金見底，請借款或處分飛機', 'bad'); if (S.red > 30 && !S.flags.bail) emit('broke'); } else S.red = 0;
    const day = Math.floor(S.t / 24);
    if (!muted && !S.pending && day >= S.evNext && S.routes.length) trigger(day);
    emit('day', day);
  }
  let muted = false;
  function advance(h) {
    const goal = S.t + h;
    while (S.t < goal - 1e-9) {
      const nd = (Math.floor(S.t / 24 + 1e-9) + 1) * 24, end = Math.min(goal, nd);
      for (const p of S.planes) stepPlane(p, end);
      S.t = end;
      if (end === nd) { dayEnd(); if (S.pending) return; }
    }
  }
  function offline(days) { muted = true; const c = S.cash; advance(days * 24); muted = false; return S.cash - c; }

  // ---------- 事件 ----------
  const addMod = (k, m, days, label, scope = {}) => S.mods.push({ k, m, until: S.t + days * 24, label, ...scope });
  const rep = x => { S.rep = clamp(S.rep + x, 0, 100); };
  const money = x => book(Math.max(0, x), Math.max(0, -x));
  const scale = () => Math.max(1, S.planes.length) ** .8;
  const E = root.EVENTS_SRC || (typeof module !== 'undefined' ? require('./events.js') : null);
  const EV = E({ get S() { return S; }, AP, AIRPORTS, TY, TYPES, addMod, rep, money, scale, rnd, pick, clamp, dist, routeOf, fleetOf, addNews, date, resale, reg });
  function trigger(day, force) {
    const list = Object.entries(EV).filter(([id, e]) => (!e.cond || e.cond()) && (day - (S.seen[id] ?? -999)) > (e.gap || 60));
    let id = force; if (!id) { let w = list.reduce((s, [, e]) => s + (e.w || 1), 0) * Math.random(); for (const [k, e] of list) { w -= e.w || 1; if (w <= 0) { id = k; break; } } }
    S.evNext = day + 6 + Math.floor(rnd(7)); if (!id) return;
    const ctx = EV[id].make ? EV[id].make() : {}; if (!ctx) return;
    S.seen[id] = day; S.pending = { id, ctx }; emit('event', S.pending);
  }
  function eventView() { const p = S.pending; if (!p) return null; const e = EV[p.id]; return { id: p.id, kind: e.kind, title: e.title, text: e.text(p.ctx), ap: p.ctx.ap, ctx: p.ctx, choices: e.choices(p.ctx).map(c => ({ label: c.label, hint: c.hint, game: c.game, off: c.cost && S.cash < c.cost })) }; }
  function choose(i) { const p = S.pending, c = EV[p.id].choices(p.ctx)[i]; S.pending = null; const msg = c.run ? c.run() : ''; if (msg) addNews(msg); return msg; }
  function finishGame(score) { const p = S.pending; S.pending = null; const msg = EV[p.id].landed(p.ctx, score); addNews(msg, score >= 50 ? 'good' : 'bad'); return msg; }

  // ---------- 目標 ----------
  const month = () => S.hist.slice(-30).reduce((s, h) => s + h.rev - h.cost, 0);
  const GOALS = [
    { id: 'route', t: '開闢第一條航線', tip: '點下方「開航線」，選推薦航線即可', r: 5e5, ok: () => S.routes.length > 0, go: 'new' },
    { id: 'watch', t: '跟飛一架自家飛機', tip: '在機隊點選飛機，再按「跟飛」', r: 5e5, ok: () => S.flags.watch, go: 'fleet' },
    { id: 'livery', t: '設計專屬塗裝', tip: '公司頁面 → 塗裝設計', r: 5e5, ok: () => S.flags.livery, go: 'livery' },
    { id: 'three', t: '擁有 3 架飛機', tip: '租機只需 3 個月押金', r: 1e6, ok: () => S.planes.length >= 3, go: 'market' },
    { id: 'land', t: '親手降落一次，拿到 60 分', tip: '飛機頁面 →「手動降落」', r: 1e6, ok: () => S.landings.best >= 60, go: 'land' },
    { id: 'r5', t: '經營 5 條航線', tip: '從同一樞紐出發的航線會互相帶來轉機客', r: 2e6, ok: () => S.routes.length >= 5, go: 'new' },
    { id: 'lv2', t: '升格區域航空', tip: '累計載客 8 萬人次', r: 3e6, ok: () => S.level >= 2, go: 'company' },
    { id: 'm3', t: '30 天獲利達 300 萬', tip: '檢查航線票價與載客率', r: 3e6, ok: () => month() >= 3e6, go: 'routes' },
    { id: 'hub2', t: '設立第二樞紐', tip: '在地圖點選機場 → 設為樞紐', r: 4e6, ok: () => S.hubs.length >= 2, go: 'map' },
    { id: 'rep', t: '聲望達到 70', tip: '提升服務與保養等級', r: 4e6, ok: () => S.rep >= 70, go: 'company' },
    { id: 'wide', t: '引進第一架廣體機', tip: '升到國際航空後解鎖', r: 6e6, ok: () => S.planes.some(p => TY[p.type].seats > 250), go: 'market' },
    { id: 'long', t: '開闢 8,000 公里以上航線', tip: '需要 A321XLR 以上機型', r: 8e6, ok: () => S.routes.some(r => dist(r.a, r.b) >= 8000), go: 'new' },
    { id: 'f15', t: '機隊達到 15 架', tip: '用獲利持續擴張', r: 12e6, ok: () => S.planes.length >= 15, go: 'market' },
    { id: 'queen', t: '引進 747-8 或 A380', tip: '國家旗艦等級解鎖', r: 25e6, ok: () => S.planes.some(p => TY[p.type].lv === 5), go: 'market' },
    { id: 'top', t: '公司估值登上第一', tip: '公司頁面可看排行榜', r: 50e6, ok: () => rank()[0].me, go: 'company' },
  ];
  const goal = () => GOALS.find(g => !S.goals.includes(g.id));
  function checkGoal() { const g = goal(); if (g && g.ok()) { S.goals.push(g.id); S.cash += g.r; addNews(`達成目標：${g.t}`, 'good'); emit('goal', g); return g; } }
  const value = () => S.cash - S.debt + S.planes.reduce((s, p) => s + resale(p), 0) + Math.max(0, month()) * 8;
  const rank = () => [...S.rivals.map(r => ({ n: r.n, c: r.c, v: r.v })), { n: S.name, v: value(), me: true }].sort((a, b) => b.v - a.v);

  function progress(p) { return p.leg ? clamp((S.t - p.leg.dep) / (p.leg.arr - p.leg.dep), 0, 1) : 0; }
  function routeAvg(r) {
    const n = r.d.length; if (!n) return null; const s = r.d.slice(-7).reduce((a, x) => ({ rev: a.rev + x.rev, cost: a.cost + x.cost, pax: a.pax + x.pax, seats: a.seats + x.seats }), { rev: 0, cost: 0, pax: 0, seats: 0 }), k = Math.min(7, n);
    return { profit: (s.rev - s.cost) / k, rev: s.rev / k, cost: s.cost / k, pax: s.pax / k, lf: s.seats ? s.pax / s.seats : 0 };
  }
  const api = {
    get S() { return S; }, set S(v) { S = v; }, on: f => listeners.push(f), newGame, advance, offline, dist, bearing, blockTime, fareRef, date, demand, baseDemand, estimate, bestFare, canFly, openCost, hubCost, recommend,
    getPlane, dropPlane, resale, openRoute, closeRoute, assign, routeOf, fleetOf, seatsOf, cycleH, lvInfo, fuelPrice, FUEL0, EV, trigger, eventView, choose, finishGame, GOALS, goal, checkGoal, month, value, rank, progress, routeAvg, satOf, addNews, book, clamp,
    addHub(id) { const c = hubCost(id); if (S.hubs.length >= lvInfo().hubs) return { err: `目前等級最多 ${lvInfo().hubs} 個樞紐` }; if (S.cash < c) return { err: '現金不足' }; S.cash -= c; S.hubs.push(id); addNews(`${AP[id].city}成為新樞紐`, 'good'); return {}; },
    borrow(x) { x = Math.min(x, lvInfo().loan - S.debt); if (x <= 0) return { err: '已達借款上限' }; S.debt += x; S.cash += x; return {}; },
    repay(x) { x = Math.min(x, S.debt, S.cash); if (x <= 0) return { err: '沒有可償還的金額' }; S.debt -= x; S.cash -= x; return {}; },
    hedgeCost: () => Math.round(S.planes.length * 45e3 + 30e3),
    hedge() { const c = api.hedgeCost(); if (S.cash < c) return { err: '現金不足' }; book(0, c); S.hedge = { price: S.fuel, until: S.t + 30 * 24 }; return {}; },
  };
  if (typeof module !== 'undefined') module.exports = api; else root.SIM = api;
})(typeof window !== 'undefined' ? window : globalThis);
