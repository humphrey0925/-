// 自動玩家：驗證模擬不會崩潰，並觀察成長曲線。執行：node test/sim.test.js
const S = require('../js/sim.js'), D = require('../js/data.js'), assert = require('assert');
function play(hub, days, log) {
  S.newGame({ name: '測試航空', hub, livery: {} });
  const seen = {};
  for (let d = 0; d < days; d++) {
    S.advance(24);
    while (S.S.pending) {
      const v = S.eventView(); assert(v.text && !/undefined|NaN/.test(v.text + JSON.stringify(v.choices)), v.id); seen[v.id] = (seen[v.id] || 0) + 1;
      const ok = v.choices.map((c, i) => i).filter(i => !v.choices[i].off); const i = ok[Math.floor(Math.random() * ok.length)];
      if (v.choices[i].game) S.finishGame(Math.random() * 100); else S.choose(i);
    }
    S.checkGoal();
    if (d % 3 === 0) {
      for (const r of [...S.S.routes]) { const a = S.routeAvg(r), fl = S.fleetOf(r); r.fare = S.bestFare(r.a, r.b, fl, r); if (a && r.d.length > 10 && a.profit < 0) { const p = fl[0]; S.closeRoute(r); } }
      const idle = S.S.planes.find(p => !p.route);
      const types = D.TYPES.filter(t => t.lv <= S.S.level); let best = null;
      for (const t of idle ? [D.TY[idle.type]] : types) { if (!idle && S.S.cash < t.lease * 2e3 + 3e6 + S.S.planes.length * 3e5) continue; const x = S.recommend({ type: t.id, cabin: 'std' }, 1)[0]; if (x && (!best || x.profit > best.x.profit)) best = { t, x }; }
      if (best && best.x.profit > 5e3) { const p = idle || S.getPlane(best.t.id, 'lease').plane; const o = S.openRoute(best.x.a, best.x.b, best.x.fare); if (o.route) S.assign(p, o.route); }
      else if (idle) S.dropPlane(idle);
    }
    assert(Number.isFinite(S.S.cash) && Number.isFinite(S.S.rep));
    if (log && (d % 30 === 29)) console.log(hub, 'day', d + 1, 'cash', (S.S.cash / 1e6).toFixed(1) + 'M', 'fleet', S.S.planes.length, 'lv', S.S.level, 'pax', Math.round(S.S.pax / 1e3) + 'k', 'month', (S.month() / 1e6).toFixed(1) + 'M', 'rep', S.S.rep.toFixed(0), 'goal', S.goal()?.id, 'rank', S.rank().findIndex(x => x.me) + 1);
  }
  return seen;
}
const all = {};
for (const h of (process.argv[2] || 'TPE,LHR,KHH,SYD').split(',')) Object.entries(play(h, 360, true)).forEach(([k, v]) => all[k] = (all[k] || 0) + v);
console.log('事件觸發', all); 
const miss = Object.keys(S.EV).filter(k => !all[k]); console.log('未觸發', miss);
// 每個事件的每個選項都要能執行
S.S.hubs.push('HND'); for (const id in S.EV) for (let i = 0; i < 3; i++) { S.S.pending = null; let g = 0; do { S.trigger(1e4 + i, id); } while (!S.S.pending && g++ < 30); const v = S.eventView(); if (!v || !v.choices[i]) { S.S.pending = null; continue; } const c = v.choices[i]; c.game ? S.finishGame([20, 45, 90][i]) : S.choose(i); }
console.log('OK');
