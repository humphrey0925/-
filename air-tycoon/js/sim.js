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
    return same * 17.5 * Math.sqrt((p.pax + 14) * (q.pax + 14)) * near / (1 + Math.pow(d / 8200, 1.3)) * (.85 + .3 * hash(a < b ? a + b : b + a));
  }
  function demand(r) {
    const m = date().getUTCMonth(), tour = (AP[r.a].tour + AP[r.b].tour) / 2;
    const net = S.routes.filter(x => x.id !== r.id && (x.a === r.a || x.b === r.a || x.a === r.b || x.b === r.b)).length;
    return baseDemand(r.a, r.b) * (1 + (SEASON[m] - 1) * tour * 1.5) * (1 + Math.min(.4, net * .035)) * [1, 1.1, 1.22][S.policy.ad] * mod('demand', r);
  }
  const rivalry = (a, b) => .7 * (.55 + 1.1 * hash((a < b ? a + b : b + a) + 'c') + Math.min(.7, Math.sqrt(AP[a].pax * AP[b].pax) / 110));
  // 客艙：地板面積固定，商務艙一席約占經濟艙 2.2（窄體）或 3 席（廣體）
  const shareOf = p => p.bz ?? CABINS[p.cabin || 'std'].share;
  const CB = D.CABIN, cbOf = p => p.cb || {}, opt = (p, k) => CB[k].o[cbOf(p)[k] || 0], cabSum = (p, f) => Object.keys(CB).reduce((s, k) => s + (opt(p, k)[f] || 0), 0);
  const layout = p => { const ty = TY[p.type], fl = ty.seats * 1.06, s = ty.id === 'AT76' ? Math.min(shareOf(p), .15) : shareOf(p), b = Math.round(fl * s / (cbOf(p).seatB === 2 ? 3.5 : ty.seats > 250 ? 3 : 2.2) / 2) * 2; return { b, e: Math.max(10, Math.round(fl * (1 - s) * (opt(p, 'seatE').dens || 1)) - (opt(p, 'bar').seats || 0)) }; };
  const satP = p => { const ty = TY[p.type], s = shareOf(p); return 50 + [-14, 0, 13][S.policy.service] + (s - .12) * 34 + (ty.comfort || 0) + (PT.sup('cater').q - 45) * .24 + (S.ops.morale - 62) * .16 + (p.w ? Math.min(0, p.w.cab - 60) * .35 : 0) - (p.dirt || 0) * .04; }, satE = p => satP(p) + cabSum(p, 'e'), satB = p => satP(p) + cabSum(p, 'b');
  const bizFrac = (a, b, d) => (.014 + .05 * (1 - (AP[a].tour + AP[b].tour) / 2)) * Math.min(1.7, .75 + d / 7000), bizX = d => 3.1 + Math.min(1.4, d / 6500);
  // 天氣：以日期與地點決定，全遊戲一致
  function weather(ap, t = S.t) {
    const a = AP[ap], d = Math.floor(t / 12), h = hash(ap + d), w = hash(ap + d + 'w'), m = date(t).getUTCMonth(), win = a.lat > 0 ? m < 2 || m > 10 : m > 4 && m < 9, cl = S.mods.find(x => x.k === 'close' && x.ap === ap), cold = Math.abs(a.lat) > 38 && win, wet = Math.abs(a.lat) < 24 ? 1.35 : 1;
    let k = 'clear'; if (cl) k = cl.label.includes('雪') ? 'snow' : cl.label.includes('火山') ? 'ash' : 'storm'; else if (h < .035 * wet) k = 'storm'; else if (h < .15 * wet) k = cold ? 'snow' : 'rain'; else if (h < .19 && Math.abs(a.lat) > 20) k = 'fog'; else if (h < .42) k = 'cloud';
    return { k, n: { clear: '晴朗', cloud: '多雲', rain: '下雨', storm: '雷雨', fog: '大霧', snow: '降雪', ash: '火山灰' }[k], wind: Math.round(2 + w * 7 + (k === 'storm' ? 9 : k === 'rain' ? 3 : 0)) };
  }

  // 每架飛機單程損益
  function legCost(ty, d, h, pax, seats, r) {
    const wide = ty.seats > 250;
    const fuelKg = ty.burn * (d + 150) * (.78 + .22 * pax / seats);
    return {
      fuel: fuelKg * fuelPrice() * PT.sup('fuel').price, crew: h * (ty.seats * 5.2 + 230) * mod('crew', r),
      maint: h * ty.seats * 1.9 * [.7, 1, 1.4][S.policy.maint],
      port: (ty.seats * 9 + 450) * PT.sup('ground').price, service: pax * (9 + d * .0016) * [.6, 1, 1.7][S.policy.service] * PT.sup('cater').price,
      cargo: wide ? ty.seats / 300 * (ty.cargo || 1) * d * 1.05 * mod('cargo', r) + PT.cargoPay() : 0, fuelKg,
    };
  }
  const fuelPrice = () => S.hedge && S.hedge.until > S.t ? S.hedge.price : S.fuel;
  const fixedDay = ty => 2200 + ty.seats * 20;
  // 廣體機頭等與商務艙比例高，平均票價較好
  const mixOf = ty => ty.seats > 400 ? 1.2 : ty.seats > 250 ? 1.09 : 1;
  const seatsOf = p => { const l = layout(p); return l.e + l.b; };
  const cycleH = (ty, a, b) => blockTime(ty, a, b) + blockTime(ty, b, a) + 2 * (ty.turn + .55) * PT.sup('ground').turn;

  // 班表緩衝：h 為每次過站增減時數，m 為延誤機率倍率，s 為可吸收的前班誤點
  const BUF = [{ n: '緊湊', h: -.25, m: 1.5, s: .1 }, { n: '標準', h: 0, m: 1, s: .4 }, { n: '寬鬆', h: .7, m: .42, s: 1.3 }];
  const loadFactor = x => .965 * x / Math.pow(1 + x ** 6, 1 / 6);
  // 每日單向載客：經濟、商務與旅行社包位三種客群
  function loads(r, ce, cb, fare, freq, sat, mix = 1, sb = sat, by = 1) {
    const d = dist(r.a, r.b), D = demand(r) * PT.mulD(r), bf = Math.min(.45, bizFrac(r.a, r.b, d) * PT.mulB(r)), ref = fareRef(d), base = .45 + S.rep / 90, sq = RT.quality(r), c = (r.comp + RV.press(r.a, r.b)) * mod('comp', r) * Math.pow(.92, S.rivals.filter(v => v.own > 50).length);
    const aE = base * (.5 + sat / 100) * Math.pow(fare, -1.9) * Math.min(1.3, .72 + .13 * freq), aB = base * (.2 + sb / 66) * Math.pow(fare, -1.1) * Math.min(1.45, .62 + .19 * freq) * (.55 + .45 * (r.otp ?? S.otp) / 85);
    const dm = (RV.dominant(r.a) ? 1.05 : 1) * (RV.dominant(r.b) ? 1.05 : 1); let pE = D * dm * sq.e * (1 - bf) * Math.pow(fare, -.7) * aE / (aE + c), pB = D * dm * sq.b * bf * Math.pow(fare, -.35) * aB / (aB + c); const b = cb ? cb * loadFactor(pB / cb) : 0; pE += Math.max(0, pB - b) * .45;
    const bk = PT.block(r), blk = Math.min(bk.n, ce * .45), free = Math.max(1, ce - blk), e = free * loadFactor(pE / free);
    return { e, b, blk, pax: e + b + blk * .9, lf: (e + b + blk) / (ce + cb), lb: cb ? b / cb : 0, rev: (e * fare * mix + b * bizX(d) * by * (1 - PT.disc(r)) * fare + blk * bk.rate) * ref };
  }
  function capOf(fleet, a, b) { let ce = 0, cb = 0, freq = 0, sat = 0, mix = 0, sb = 0, by = 0, anc = 0; const bf = S.routes.find(r => r.a === a && r.b === b)?.buf ?? 1, l = fleet.map(p => { const ty = TY[p.type], f = 24 / (cycleH(ty, a, b) + 2 * BUF[bf].h) * .95, y = layout(p), n = f * (y.e + y.b); ce += f * y.e; cb += f * y.b; freq += f; sat += satE(p) * n; sb += satB(p) * n; by += opt(p, 'seatB').y * n; anc += cabSum(p, 'anc') * n; mix += mixOf(ty) * n; return { ty, f, y, s: y.e + y.b, p }; }), n = ce + cb || 1; return { l, ce, cb, freq, sat: sat / n, mix: mix / n, sb: sb / n, by: by / n, anc: anc / n }; }

  // 一條航線由若干飛機執飛時的預估
  function estimate(a, b, fleet, fare = 1, route, slotQ) {
    const r = route || { a, b, id: '_', comp: rivalry(a, b), q: slotQ }, d = dist(a, b); if (!fleet.length) return { profit: 0, lf: 0, rev: 0, cost: 0, pax: 0, legs: 0, dist: d };
    const c = capOf(fleet, a, b), q = loads(r, c.ce, c.cb, fare, c.freq, c.sat, c.mix, c.sb, c.by); q.rev += q.pax * c.anc; let rev = q.rev * 2, cost = 0; const items = { fuel: 0, crew: 0, maint: 0, port: 0, service: 0, sales: q.rev * 2 * (.2 + PT.com()), lease: 0, staff: 0 };
    for (const x of c.l) { const n = x.f * 2, px = q.pax * x.s / (c.ce + c.cb), k = legCost(x.ty, d, blockTime(x.ty, a, b), px, x.s, r); rev += n * k.cargo; for (const i of ['fuel', 'crew', 'maint', 'port', 'service']) items[i] += n * k[i]; items.maint += x.ty.seats * 95 + 900; items.staff += fixedDay(x.ty) * (1 + S.planes.length * .018); if (x.p.own !== 'own') items.lease += x.ty.lease * 1e3 / 30; }
    for (const k in items) cost += items[k]; return { profit: rev - cost, lf: q.lf, lb: q.lb, biz: q.b, rev, cost, pax: q.pax * 2, legs: c.freq * 2, dist: d, items };
  }
  function bestCabin(p, r) { let b = .12, v = -1e18; for (let s = 0; s <= .46; s += .05) { const f = [{ ...p, bz: s }], e = estimate(r.a, r.b, f, r.fare, r); if (e.profit > v) { v = e.profit; b = s; } } return +b.toFixed(2); }
  function bestFare(a, b, fleet, route, q) {
    let best = 1, bp = -1e18;
    for (let f = .7; f <= 1.61; f += .05) { const e = estimate(a, b, fleet, f, route, q); if (e.profit > bp) { bp = e.profit; best = f; } }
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
      if (canFly(ty, h, q.id)) continue; const ck = RT.check(h, q.id, fleetSpec); if (!ck.ok) continue;
      const f = bestFare(h, q.id, [fleetSpec], null, ck.q), e = estimate(h, q.id, [fleetSpec], f, null, ck.q); e.profit -= ck.cost / 400;
      out.push({ a: h, b: q.id, fare: f, ...e, slot: ck.cost, rv: RV.on(h, q.id).length });
    }
    return out.sort((x, y) => y.profit - x.profit).slice(0, limit);
  }

  // ---------- 狀態 ----------
  const REG = { 東亞: 'B-', 東南亞: '9V-', 南亞: 'VT-', 中東: 'A6-', 歐洲: 'G-', 北美: 'N', 拉丁美洲: 'PR-', 非洲: 'ZS-', 大洋洲: 'VH-' };
  function newGame({ name, hub, livery }) {
    S = upgrade({
      v: 2, name, hubs: [hub], cash: 14e6, debt: 0, t: 6, rep: 50, pax: 0, level: 1, planes: [], routes: [], mods: [],
      fuel: FUEL0, hedge: null, policy: { maint: 1, service: 1, ad: 0 }, livery, goals: [], flags: {}, hist: [], today: { rev: 0, cost: 0, pax: 0 },
      news: [], evNext: 7, seen: {}, pending: null, nid: 1, landings: { n: 0, best: 0 }, lastLand: -99,
      rivals: [['極光聯合航空', '#5b7fd6', 9], ['金翼國際', '#c79a2c', 6], ['赤道快線', '#d1573a', 4], ['南十字航空', '#2f8f83', 3], ['銀河廉航', '#8a5ac2', 2]].map(([n, c, v]) => ({ n, c, v: v * 110e6 })),
    });
    addNews(`${name}在${AP[hub].city}正式成立`);
    return S;
  }
  // 補齊新版欄位；舊存檔也走這裡
  function upgrade(s) {
    s.v = 2; const o = s.ops = s.ops || {}; o.bases = o.bases || {}; o.parts = { eng: 1, gear: 3, avi: 1, cab: 2, ...o.parts }; o.orders = o.orders || []; o.crew = { pilot: 0, cabin: 0, mech: 0, ...o.crew }; o.train = o.train || []; o.auto = { parts: true, maint: true, crew: true, disp: true, ...o.auto }; o.dd = o.dd || {}; o.dh = o.dh || []; o.prep = o.prep || {}; o.morale = o.morale ?? 65;
    s.sup = s.sup || {}; s.deals = s.deals || []; s.offers = s.offers || []; s.rel = s.rel || {}; s.cool = s.cool || {}; s.otp = s.otp ?? 84; s.story = s.story || { ch: 0, seen: -1 };
    for (const p of s.planes) { if (!p.w) { p.w = { eng: p.cond, gear: p.cond, avi: 70 + p.cond * .3, cab: p.cond }; p.aH = p.hrs % 300; p.cH = Math.min(2600, p.hrs % 3200); } }
    if (s.planes.length && !o.crew.pilot && !o.crew.cabin) { const keep = S; S = s; for (const k in o.crew) o.crew[k] = OP.need(k); S = keep; }
    if (!s.slots && s.routes.length) for (const r of s.routes) r.comp *= .7; { const keep = S; S = s; RT.upgrade(s); RV.upgrade(s); LF.upgrade(s); LF.seed(); RT.grandfather(); S = keep; } return s;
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
    const p = { id: S.nid++, type, own, cabin, reg: reg(), route: null, at: S.hubs[0], leg: null, until: S.t, cond: 100, born: S.t, hrs: 0, day: 0, prof: 0, w: { eng: 100, gear: 100, avi: 100, cab: 100 }, aH: 0, cH: 0 };
    S.planes.push(p); OP.autoCrew(); if (ty.prestige) S.rep = clamp(S.rep + ty.prestige, 0, 100);
    addNews(`${ty.name}（${p.reg}）加入機隊`, 'good');
    return { plane: p };
  }
  const resale = p => p.own === 'own' ? Math.round(TY[p.type].price * 1e6 * Math.max(.3, .86 - (S.t - p.born) / 8760 * .06) * (.7 + .3 * p.cond / 100)) : 0;
  function dropPlane(p) { S.cash += resale(p); S.planes = S.planes.filter(x => x !== p); addNews(p.own === 'own' ? `售出 ${p.reg}` : `退租 ${p.reg}`); }
  function openRoute(a, b, fare, spec, bands) {
    if (S.routes.some(r => (r.a === a && r.b === b) || (r.a === b && r.b === a))) return { err: '航線已存在' };
    const ck = spec ? RT.check(a, b, spec, bands) : { ok: true, need: [], cost: 0 }; if (!ck.ok) return { err: ck.why }; const c = openCost(a, b); if (S.cash < c + ck.cost) return { err: '現金不足' };
    S.cash -= c; RT.settle(ck.need);
    const r = { id: 'R' + S.nid++, a, b, fare: fare || 1, comp: rivalry(a, b), born: S.t, no: 100 + S.nid, d: [], cur: { rev: 0, cost: 0, pax: 0, seats: 0 } };
    S.routes.push(r); addNews(`${AP[a].city}－${AP[b].city} 開航`, 'good');
    return { route: r };
  }
  function closeRoute(r) { for (const p of S.planes) if (p.route === r.id) assign(p, null); S.routes = S.routes.filter(x => x !== r); }
  function assign(p, r) {
    RT.dirty(); p.route = r ? r.id : null; p.leg = null; p.dly = null; p.held = ''; if (r) p.spare = 0; if (p.charter && p.charter.st) p.charter = null; p.prof = 0; p.days = 0; p.dayProf = 0;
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
      if (p.shop) { if (p.shop > end) return; p.until = Math.max(p.until, p.shop); p.shop = 0; OP.finish(p); }
      if (p.charter) { const c = LF.next(p); if (c) { if (p.until > end) return; p.leg = { ...c, dep: p.until, arr: p.until + blockTime(TY[p.type], c.from, c.to), ch: 1, late: 0 }; p.dly = null; continue; } if (!p.route) { p.charter = null; return; } }
      if (!p.route) return;
      if (p.until > end) return;
      const r = routeOf(p); if (!r) { p.route = null; return; }
      if (p.ok !== p.until) { const w = OP.release(p); if (w < 0) { p.dly = null; continue; } if (w > 0) { if (!p.dly) p.dly = { c: 'aog', h: 0, s: p.until, ap: p.at }; p.until = w; continue; } p.ok = p.until; const cr = Math.min(OP.ratio('pilot'), OP.ratio('cabin')); if (cr < .97 && Math.random() > cr) { p.until += 5; p.held = '等待機組'; if (!p.dly) p.dly = { c: 'crew', h: 0, s: p.until - 5, ap: p.at }; S.rep = clamp(S.rep - .04, 0, 100); continue; } }
      const from = p.at === r.b ? r.b : r.a, to = from === r.a ? r.b : r.a;
      const closed = S.mods.find(m => m.k === 'close' && (m.ap === from || m.ap === to));
      if (closed) { if (!p.dly) p.dly = { c: 'wx', h: 0, s: p.until, ap: from }; p.until = Math.min(closed.until + rnd(2), p.until + 6); p.held = closed.label; if (p.until > end) return; continue; }
      p.held = '';
      const ty = TY[p.type];
      const lh = p.dly ? Math.max(0, p.until - p.dly.s) : 0; OP.depart(p, r, lh); p.leg = { from, to, dep: p.until, arr: p.until + blockTime(ty, from, to), late: lh, c: p.dly?.c }; p.dly = null;
    }
  }
  function arrive(p) {
    const r = routeOf(p), ty = TY[p.type], L = p.leg; p.leg = null; p.at = L.to; if (L.ch) { p.until = L.arr + ty.turn + .5; LF.arrived(p, L); return; }
    const h = L.arr - L.dep, d = dist(L.from, L.to), c = capOf(fleetOf(r), r.a, r.b), q = loads(r, c.ce, c.cb, r.fare, c.freq, c.sat, c.mix, c.sb, c.by), seats = seatsOf(p), k = seats / (c.ce + c.cb), nz = Math.min(rnd(.9, 1.1), 1 / Math.max(q.lf, .02));
    const pax = Math.round(q.pax * k * nz), C = legCost(ty, d, h, pax, seats, r), tick = q.rev * k * nz + pax * cabSum(p, 'anc'), rev = tick + C.cargo, cost = C.fuel + C.crew + C.maint + C.port + C.service + tick * (.2 + PT.com());
    book(rev, cost, pax); S.pax += pax; r.cur.rev += rev; r.cur.cost += cost; r.cur.pax += pax; r.cur.seats += seats;
    p.dayProf = (p.dayProf || 0) + rev - cost; p.hrs += h; p.lastLf = pax / seats; p.lastLb = q.lb; OP.wear(p, h, pax / seats); if (cbOf(p).seatE === 2) book(C.fuel * .015, 0);
    const B = BUF[r.buf ?? 1], turn = (ty.turn + .55) * PT.sup('ground').turn + B.h, wx = weather(L.to, L.arr).k; p.until = L.arr + turn;
    const dl = OP.delayRoll(p, L, wx, B); if (dl) { p.dly = { c: dl.c, h: dl.h, s: p.until, ap: L.to }; p.until += dl.h; if (S.ops.auto.disp) OP.autoDisp(p); else if (dl.h >= .8) emit('delay', p); }
    emit('arrive', { p, r, to: L.to, net: rev - cost, pax, wx });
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
    for (const r of S.routes) { r.d.push(r.cur); if (r.d.length > 14) r.d.shift(); r.cur = { rev: 0, cost: 0, pax: 0, seats: 0 }; r.comp += (rivalry(r.a, r.b) - r.comp) * .03 + rnd(-.015, .017); r.comp = clamp(r.comp, .3, 3.5); if (r.dc) for (const k in r.dc) r.dc[k] *= .93; }
    S.hist.push({ ...S.today, cash: Math.round(S.cash) }); if (S.hist.length > 180) S.hist.shift();
    S.today = { rev: 0, cost: 0, pax: 0 };
    // 油價：均值回歸隨機漫步
    S.fuel = clamp(S.fuel + (FUEL0 * mod('fuel', {}) - S.fuel) * .06 + rnd(-.018, .018), .45, 1.9);
    // 聲望向目標值靠攏
    let sat = 50; const act = S.planes.filter(p => p.route);
    if (act.length) sat = act.reduce((s, p) => s + satP(p), 0) / act.length;
    const target = clamp(sat + (S.otp - 80) * .55 + [-6, 1, 5][S.policy.maint] + [0, 3, 7][S.policy.ad] + Math.min(12, S.routes.length * .6), 5, 98);
    S.rep = clamp(S.rep + (target - S.rep) * .02, 0, 100);
    S.mods = S.mods.filter(m => m.until > S.t); OP.day(); PT.day(); RT.day(); RV.day(); LF.day(); for (const r of S.routes) { const cp = S.mods.find(m => m.k === 'fareCap' && m.pair === RT.pair(r.a, r.b)); if (cp && r.fare > cp.m + .15) r.fare = +(cp.m + .15).toFixed(2); } for (const v of S.rivals) if (v.own) book(v.v * v.own / 100 * .00016, 0);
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
  const EV = E({ get S() { return S; }, AP, AIRPORTS, TY, TYPES, addMod, rep, money, scale, rnd, pick, clamp, dist, routeOf, fleetOf, addNews, date, resale, reg, get OP() { return OP; }, get RT() { return RT; }, get RV() { return RV; } });
  const RT = (root.RIGHTS_SRC || require('./rights.js'))({ get S() { return S; }, AP, AIRPORTS, TY, clamp, rnd, pick, book, addNews, emit, cycleH, fleetOf, dist, estimate: (...x) => estimate(...x), routeAvg: r => routeAvg(r), dominant: ap => RV.dominant(ap), rivalWin: (i, k) => RV.win(i, k) });
  const RV = (root.RIVALS_SRC || require('./rivals.js'))({ get S() { return S; }, get RT() { return RT; }, AP, AIRPORTS, clamp, rnd, pick, book, addNews, emit, dist, baseDemand, fleetOf, routeAvg: r => routeAvg(r), value: () => value(), muted: () => muted, modComp: r => mod('comp', r), capTo: ap => S.routes.filter(r => r.a === ap || r.b === ap).reduce((s, r) => { const c = capOf(fleetOf(r), r.a, r.b); return s + c.ce + c.cb; }, 0), attr: r => { const c = capOf(fleetOf(r), r.a, r.b); return (.45 + S.rep / 90) * (.5 + c.sat / 100) * Math.pow(r.fare, -1.9) * Math.min(1.3, .72 + .13 * c.freq); } });
  // 加派飛機到既有航線，會檢查航權並補購時段
  function addPlane(p, r, bands) { const ck = RT.check(r.a, r.b, p, bands); if (!ck.ok) return { err: ck.why, right: ck.right, slot: ck.slot }; if (S.cash < ck.cost) return { err: '現金不足以購買時段' }; RT.settle(ck.need); assign(p, r); return { cost: ck.cost }; }
  const PT = (root.PARTNERS_SRC || require('./partners.js'))({ get S() { return S; }, AP, TY, clamp, rnd, pick, book, addNews, emit, otpOf: d => { const l = S.routes.filter(r => (d.ap ? r.a === d.ap || r.b === d.ap : 1) && fleetOf(r).length); return l.length ? l.reduce((s, r) => s + (r.otp ?? S.otp), 0) / l.length : S.otp; }, causeOf: d => { const t = {}; for (const r of S.routes) if (d.ap ? r.a === d.ap || r.b === d.ap : 1) for (const k in r.dc || {}) t[k] = (t[k] || 0) + r.dc[k]; return Object.entries(t).sort((a, b) => b[1] - a[1]); }, day: () => Math.floor(S.t / 24), muted: () => muted, capTo: ap => S.routes.filter(r => r.a === ap || r.b === ap).reduce((s, r) => { const c = capOf(fleetOf(r), r.a, r.b); return s + c.ce + c.cb; }, 0) });
  const OP = (root.OPS_SRC || require('./ops.js'))({ get S() { return S; }, AP, TY, clamp, rnd, book, addNews, emit, weather: (a, t) => weather(a, t), canFly: (...x) => canFly(...x), assign: (...x) => assign(...x), routeOf: p => routeOf(p), fleetOf: r => fleetOf(r), seatsOf: p => seatsOf(p), fareRef, dist, layout: p => layout(p), CABIN: CB, find: c => { if (!S.pending && !muted) { S.pending = { id: 'finding', ctx: c }; emit('event', S.pending); } }, muted: () => muted, sup: k => PT.sup(k), ally: () => PT.act('ally').length > 0 });
  function trigger(day, force) {
    const list = Object.entries(EV).filter(([id, e]) => (!e.cond || e.cond()) && (day - (S.seen[id] ?? -999)) > (e.gap || 60));
    let id = force; if (!id) { let w = list.reduce((s, [, e]) => s + (e.w ?? 1), 0) * Math.random(); for (const [k, e] of list) { w -= e.w ?? 1; if (e.w !== 0 && w <= 0) { id = k; break; } } }
    S.evNext = day + 6 + Math.floor(rnd(7)); if (!id) return;
    const ctx = EV[id].make ? EV[id].make() : {}; if (!ctx) return;
    S.seen[id] = day; S.pending = { id, ctx }; emit('event', S.pending);
  }
  function eventView() { const p = S.pending; if (!p) return null; const e = EV[p.id]; return { id: p.id, kind: e.kind, title: e.title, text: e.text(p.ctx), ap: p.ctx.ap, ctx: p.ctx, choices: e.choices(p.ctx).map(c => ({ label: c.label, hint: c.hint, game: c.game, off: c.cost && S.cash < c.cost })) }; }
  function choose(i) { const p = S.pending, c = EV[p.id].choices(p.ctx)[i]; S.pending = null; const msg = c.run ? c.run() : ''; if (msg) addNews(msg); return msg; }
  function finishGame(score) { const p = S.pending; S.pending = null; const msg = EV[p.id].landed(p.ctx, score); addNews(msg, score >= 50 ? 'good' : 'bad'); return msg; }

  // ---------- 目標 ----------
  const month = () => S.hist.slice(-30).reduce((s, h) => s + h.rev - h.cost, 0);
  const value = () => S.cash - S.debt + S.rivals.reduce((s, v) => s + v.v * (v.own || 0) / 100, 0) + Object.values(S.ops.bases).reduce((s, l) => s + [0, 3e6, 15e6, 55e6][l], 0) + S.planes.reduce((s, p) => s + resale(p), 0) + Math.max(0, month()) * 8;
  const rank = () => [...S.rivals.map(r => ({ n: r.n, c: r.c, v: r.v })), { n: S.name, v: value(), me: true }].sort((a, b) => b.v - a.v);

  const LF = (root.LIFE_SRC || require('./life.js'))({ get S() { return S; }, get OP() { return OP; }, get RV() { return RV; }, get RT() { return RT; }, AP, AIRPORTS, TY, TYPES, clamp, rnd, pick, book, addNews, emit, dist, canFly, fareRef, blockTime, seatsOf, reg, addMod, fuelPrice, muted: () => muted });
  const ST = (root.STORY_SRC || require('./story.js'))({ get S() { return S; }, AP, TY, addNews, emit, addMod, dist, gold: r => { const q = RT.quality(r); return q.full && fleetOf(r).length; }, month: () => month(), rank: () => rank() });
  function buyStake(i, pc = 10) { const v = S.rivals[i], own = v.own || 0, c = Math.round(v.v * pc / 100 * (1.15 + own * .004)); if (S.cash < c) return { err: '現金不足' }; if (own >= 100) return { err: '已完全持有' }; S.cash -= c; v.own = Math.min(100, own + pc); if (own <= 50 && v.own > 50) { addNews(`取得${v.n}經營權，全球競爭壓力下降`, 'good'); S.rep = Math.min(100, S.rep + 6); } return { c }; }
  const stakeCost = (i, pc = 10) => { const v = S.rivals[i]; return v.v * pc / 100 * (1.15 + (v.own || 0) * .004); };

  function progress(p) { return p.leg ? clamp((S.t - p.leg.dep) / (p.leg.arr - p.leg.dep), 0, 1) : 0; }
  function routeAvg(r) {
    const n = r.d.length; if (!n) return null; const s = r.d.slice(-7).reduce((a, x) => ({ rev: a.rev + x.rev, cost: a.cost + x.cost, pax: a.pax + x.pax, seats: a.seats + x.seats }), { rev: 0, cost: 0, pax: 0, seats: 0 }), k = Math.min(7, n);
    return { profit: (s.rev - s.cost) / k, rev: s.rev / k, cost: s.cost / k, pax: s.pax / k, lf: s.seats ? s.pax / s.seats : 0 };
  }
  const api = {
    get S() { return S; }, set S(v) { S = v; }, on: f => listeners.push(f), newGame, advance, offline, dist, bearing, blockTime, fareRef, date, demand, baseDemand, estimate, bestFare, canFly, openCost, hubCost, recommend,
    getPlane, dropPlane, resale, openRoute, closeRoute, assign, routeOf, fleetOf, seatsOf, cycleH, lvInfo, fuelPrice, FUEL0, EV, trigger, eventView, choose, finishGame, goal: () => ST.goal(), checkGoal: () => ST.check(), month, OP, PT, RT, RV, LF, addPlane, ST, upgrade, weather, layout, shareOf, satP, satE, satB, cabSum, BUF, capOf, bestCabin, loads, buyStake, stakeCost, value, rank, progress, routeAvg,  addNews, book, clamp,
    addHub(id) { const c = hubCost(id); if (S.hubs.length >= lvInfo().hubs) return { err: `目前等級最多 ${lvInfo().hubs} 個樞紐` }; if (S.cash < c) return { err: '現金不足' }; S.cash -= c; S.hubs.push(id); if (RT.lvl(id) > 1) { const x = RT.sp(id); x.m += 2; x.d += 4; x.e += 2; RT.dirty(); } addNews(`${AP[id].city}成為新樞紐`, 'good'); return {}; },
    borrow(x) { x = Math.min(x, lvInfo().loan - S.debt); if (x <= 0) return { err: '已達借款上限' }; S.debt += x; S.cash += x; return {}; },
    repay(x) { x = Math.min(x, S.debt, S.cash); if (x <= 0) return { err: '沒有可償還的金額' }; S.debt -= x; S.cash -= x; return {}; },
    hedgeCost: () => Math.round(S.planes.length * 45e3 + 30e3),
    hedge() { const c = api.hedgeCost(); if (S.cash < c) return { err: '現金不足' }; book(0, c); S.hedge = { price: S.fuel, until: S.t + 30 * 24 }; return {}; },
  };
  if (typeof module !== 'undefined') module.exports = api; else root.SIM = api;
})(typeof window !== 'undefined' ? window : globalThis);
