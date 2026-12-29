// 自動玩家：驗證模擬不會崩潰，並觀察成長曲線。執行：node test/sim.test.js
const S = require('../js/sim.js'), D = require('../js/data.js'), assert = require('assert');
function play(hub, days, log, manual) {
  S.newGame({ name: '測試航空', hub, livery: {} });
  const seen = {}, st = { deals: 0, walk: 0, aog: 0, ch: [] }; if (manual) S.S.ops.auto = { parts: false, maint: false, crew: false, disp: false };
  for (let d = 0; d < days; d++) {
    S.advance(24);
    while (S.S.pending) {
      const v = S.eventView(); assert(v.text && !/undefined|NaN/.test(v.text + JSON.stringify(v.choices)), v.id); seen[v.id] = (seen[v.id] || 0) + 1;
      const ok = v.choices.map((c, i) => i).filter(i => !v.choices[i].off); const i = ok[Math.floor(Math.random() * ok.length)];
      if (v.choices[i].game) S.finishGame(Math.random() * 100); else S.choose(i);
    }
    while (S.checkGoal()); const nx = S.ST.next(); if (nx) st.ch.push(`${nx.id || nx}@${d}`); S.S.flags.watch = S.S.flags.livery = S.S.flags.inspect = S.S.flags.hall = 1; S.S.landings.best = 70;
    for (const o of [...S.S.offers]) { for (let i = 0; i < 4; i++) { const f = .75 - i * .15, r = S.PT.propose(o, Object.fromEntries(S.PT.lever(o).map(l => [l.k, l.lo + (l.hi - l.lo) * f]))); if (r.ok) { st.deals++; break; } if (r.walk) { st.walk++; break; } } }
    for (const j of [...S.S.jobs]) { const f = S.LF.fits(j)[0]; if (f && f.ok) { S.LF.take(j, f.p); st.jobs = (st.jobs || 0) + 1; } } if (d % 20 === 3) { S.LF.gossip(); S.LF.buyItem('chili'); S.LF.use(d % 5, 'chili', false); S.LF.snoop(d % 5, false); S.LF.campaign(d % 4); } if (d % 35 === 9 && S.S.used[0] && S.S.cash > S.S.used[0].ask * 2) { const u = S.S.used[0]; for (let i = 0; i < 3; i++) { const r = S.LF.offer(u, u.ask * .85); if (r.ok) { st.used = (st.used || 0) + 1; } if (r.ok || r.gone) break; } }
    for (const m of S.S.meets) if (!m.bid && S.S.cash > 5e6) S.RT.bid(m, { lobby: 6e5, fare: .05, freq: .5 }); if (d % 12 === 5) { const h = S.RT.homes()[0], ks = Object.keys(S.RT.M).map(x => S.RT.key(h, x)).filter(k => !S.RT.open(k)); if (S.S.cash > 4e6) S.RT.apply(ks[d % ks.length]); } if (d % 6 === 2) { S.RT.autoPri(); const x = S.RT.advise()[0]; if (x && x.days < 60 && S.S.cash > x.c * 3) { S.RT.swap(x); st.gold = (st.gold || 0) + 1; } } if (d % 15 === 8) S.RV.doAct(d % 5, ['spy', 'poach', 'leak', 'truce'][d % 4]);
    if (d % 60 === 40) for (const id of ['f1', 'c1', 'g2', 'p2']) if (!S.S.sup[S.PT.by(id).cat]) { const o = S.PT.supOffer(id); for (let i = 0; i < 4; i++) { const r = S.PT.propose(o, Object.fromEntries(S.PT.lever(o).map(l => [l.k, l.lo + (l.hi - l.lo) * (.6 - i * .15)]))); if (r.ok || r.walk) break; } }
    { const h = S.S.hubs[0], b = S.OP.base(h), c = b < 3 && S.OP.BASE[b + 1].cost; if (c && S.S.cash > c * 1.6 + 4e6 && S.S.planes.length > 3) S.OP.upgrade(h); }
    st.aog += S.S.planes.filter(p => p.aog).length;
    if (S.S.planes.length > 6 && !S.S.planes.some(p => p.spare) && S.S.cash > 8e6) { const r = S.getPlane('A20N', 'lease'); if (r.plane) r.plane.spare = 1; }
    if (d % 9 === 0) { const q = S.S.planes[d % Math.max(1, S.S.planes.length)]; if (q && !q.nc && !q.job && S.S.cash > 2e7) { q.nc = { seatB: 1, seatE: d % 3, ife: 1 + d % 2, wifi: 1, light: 1, theme: 'mist' }; q.plan = 'R'; } }
    if (manual) { for (const r of S.S.routes) if ((r.otp ?? 90) < 76) r.buf = 2; for (const f of S.OP.forecast()) if (!S.S.ops.prep[f.key]) S.OP.prep(f); for (const q of S.OP.delayed()) { const o = S.OP.dispOpts(q).filter(x => !x.off)[0]; if (o) S.OP.disp(q, o.id); } for (const k in S.OP.CREW) { const n = S.OP.need(k) * 1.03 - S.S.ops.crew[k] - S.OP.training(k); if (n > 0) S.OP.hire(k, Math.ceil(n)); } for (const k in S.OP.PARTS) if (S.S.ops.parts[k] + S.S.ops.orders.filter(x => x.k === k).length < S.OP.minStock(k)) S.OP.order(k, 2); for (const p of S.S.planes) { if (!p.job && !p.plan && S.OP.useC(p) > .88) p.plan = 'C'; else if (!p.job && !p.plan && S.OP.useA(p) > .85) p.plan = 'A'; if (p.aog && !p.aog.eta) S.OP.aogFix(p, 'own'); } }
    if (S.S.level >= 5 && d % 20 === 0 && S.S.cash > S.stakeCost(4) * 2) S.buyStake(4);
    if (d % 3 === 0) { const R = S.S.routes[d % Math.max(1, S.S.routes.length)]; if (R) for (const p of S.fleetOf(R)) p.bz = S.bestCabin(p, R);
      for (const r of [...S.S.routes]) { const a = S.routeAvg(r), fl = S.fleetOf(r); r.fare = S.bestFare(r.a, r.b, fl, r); if (a && r.d.length > 10 && a.profit < 0) { const p = fl[0]; S.closeRoute(r); } }
      const idle = S.S.planes.find(p => !p.route && !p.spare);
      const types = D.TYPES.filter(t => t.lv <= S.S.level); let best = null;
      for (const t of idle ? [D.TY[idle.type]] : types) { if (!idle && S.S.cash < t.lease * 2e3 + 3e6 + S.S.planes.length * 3e5) continue; const x = S.recommend({ type: t.id, cabin: 'std' }, 1)[0]; if (x && (!best || x.profit > best.x.profit)) best = { t, x }; }
      if (best && best.x.profit > 5e3) { const p = idle || S.getPlane(best.t.id, 'lease').plane; if (p) { const o = S.openRoute(best.x.a, best.x.b, best.x.fare, p); if (o.route) S.assign(p, o.route); } }
      else if (idle) S.dropPlane(idle);
    }
    assert(Number.isFinite(S.S.cash) && Number.isFinite(S.S.rep));
    if (log && (d % 30 === 29)) console.log(hub, 'day', d + 1, 'cash', (S.S.cash / 1e6).toFixed(1) + 'M', 'fleet', S.S.planes.length, 'lv', S.S.level, 'pax', Math.round(S.S.pax / 1e3) + 'k', 'month', (S.month() / 1e6).toFixed(1) + 'M', 'rep', S.S.rep.toFixed(0), 'goal', S.goal()?.id, 'rank', S.rank().findIndex(x => x.me) + 1, 'otp', S.S.otp.toFixed(0), 'mor', S.S.ops.morale.toFixed(0), 'ch', S.S.story.ch + 1, 'base', S.OP.base(hub));
  }
  if (log) { const t = {}; for (const x of S.S.ops.dh) for (const k in x) t[k] = (t[k] || 0) + x[k]; console.log(hub, '延誤', JSON.stringify(t), 'refit', S.S.planes.filter(p => p.cb).length, 'breach', br, 'rival', JSON.stringify(rv), 'slots', Object.keys(S.S.slots).length, 'rights', Object.keys(S.S.rights).length, 'contested', S.S.routes.filter(r => S.RV.on(r.a, r.b).length).length + '/' + S.S.routes.length, 'gold', S.S.routes.filter(r => S.RT.quality(r).full).length, 'riv', S.S.rivals.map(v => (v.v / 1e6 | 0) + 'M/' + v.routes.length).join(' ')); }
  if (log) console.log(hub, manual ? '手動' : '代管', JSON.stringify(st));
  return seen;
}
let br = 0; const rv = {}; S.on((k, v) => { if (k === 'breach') br++; if (k === 'rival') rv[v.k] = (rv[v.k] || 0) + 1; if (k === 'award') rv[v.L[0].me ? 'bidWin' : 'bidLose'] = (rv[v.L[0].me ? 'bidWin' : 'bidLose'] || 0) + 1; if (k === 'prank') rv.prank = (rv.prank || 0) + 1; if (k === 'job done') rv[v.late ? 'jobLate' : 'jobOk'] = (rv[v.late ? 'jobLate' : 'jobOk'] || 0) + 1; if (k === 'month') rv.month = (rv.month || 0) + 1; });
const all = {};
for (const h of (process.argv[2] || 'TPE,LHR,KHH,SYD').split(',')) Object.entries(play(h, 360, true, process.argv[3] === 'manual')).forEach(([k, v]) => all[k] = (all[k] || 0) + v);
console.log('事件觸發', all); 
const miss = Object.keys(S.EV).filter(k => !all[k]); console.log('未觸發', miss);
// 每個事件的每個選項都要能執行
S.S.hubs.push('HND'); for (const id in S.EV) for (let i = 0; i < 3; i++) { if (S.EV[id].cond && !S.EV[id].cond()) continue; S.S.pending = null; let g = 0; do { S.trigger(1e4 + i, id); } while (!S.S.pending && g++ < 30); const v = S.eventView(); if (!v || !v.choices[i]) { S.S.pending = null; continue; } const c = v.choices[i]; c.game ? S.finishGame([20, 45, 90][i]) : S.choose(i); }
// 舊版存檔要能升級
{ S.newGame({ name: '舊檔', hub: 'TPE', livery: {} }); const o = S.S; for (const k of ['ops', 'sup', 'deals', 'offers', 'rel', 'cool', 'otp', 'story', 'slots', 'rights', 'pool', 'applies', 'meets', 'rcool', 'jobs', 'items', 'used']) delete o[k]; o.v = 1; o.rivals = o.rivals.map(v => ({ n: v.n, c: v.c, v: v.v })); o.planes = [{ id: 1, type: 'A20N', own: 'lease', cabin: 'lux', reg: 'B-1', route: null, at: 'TPE', leg: null, until: 0, cond: 60, born: 0, hrs: 900, prof: 0, shop: 50 }]; o.nid = 5; S.S = S.upgrade(JSON.parse(JSON.stringify(o))); const r = S.openRoute('TPE', 'HND').route; S.assign(S.S.planes[0], r); S.S.planes[0].shop = 50; S.advance(24 * 40); assert(Number.isFinite(S.S.cash) && S.S.planes[0].hrs > 900 && S.S.ops.crew.pilot > 0, '舊存檔升級'); }
console.log('OK');
