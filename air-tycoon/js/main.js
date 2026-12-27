// 主程式：渲染迴圈、模式切換、輸入與存檔。
(function () {
  const T = THREE, $ = s => document.querySelector(s), app = $('#app'), stage = $('#stage'), sim = SIM, KEY = 'skyway-save-1';
  const r = new T.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' }); r.toneMapping = T.ACESFilmicToneMapping; r.toneMappingExposure = .94; r.shadowMap.enabled = true; r.shadowMap.type = T.PCFSoftShadowMap; stage.prepend(r.domElement);
  const env = new SKY.Env(r), world = new World($('#labels')); let W = 1, H = 1, dpr = Math.min(devicePixelRatio || 1, 2), sheetT = 0, sheetV = 0, target = null, landCtx = null, after = null, thumbQ = [], thumbC = {}, saveT = 0, cloud = null, lastDay = -1;
  const A = window.APP = {
    mode: 'boot', sub: '', speed: 1, fsp: 1, env, world, cruise: null, airport: null, stud: null, r,
    set(m) { this.mode = m; app.dataset.mode = m; if (m !== 'follow') $('#cabin').className = ''; if (['globe', 'studio', 'start'].includes(m)) SOUND.engine(0); resize(); },
    sheetH(f) { sheetT = innerWidth < 760 ? f : 0; }, cabin() { $('#cabin').className = this.mode === 'follow' && this.sub === 'air' && this.cruise.view === 'wing' ? 'on' : ''; },
    globe() { this.set('globe'); world.sync(); }, start(o) { sim.newGame(o); world.sync(); A.brand(); A.set('globe'); UI.close(); UI.speed(); UI.top(); world.hl = null; const a = DATA.AP[o.hub]; world.fly(a.lat, a.lon, 285); A.save(); setTimeout(() => UI.go.new(), 900); },
    studio(t, lv) { need('stud', 'Studio'); this.stud.show(t, lv); if (this.mode !== 'studio') { this.stud.orb.az = .75; this.stud.orb.el = .12; this.stud.orb.d = 1; this.set('studio'); } },
    brand() { const S = sim.S; $('#co').textContent = S.name; const c = PLANE.canvas(84, 84), x = c.getContext('2d'); x.fillStyle = S.livery.c1; x.fillRect(0, 0, 84, 84); x.translate(42, 42); x.scale(25, 25); PLANE.logo(x, S.livery.logo, PLANE.light(S.livery.c1) ? '#10212c' : '#fff'); $('#logo').replaceChildren(c); },
    follow(id) { fade(() => { target = id; const p = plane(); UI.close(); sim.S.flags.watch = 1; A.set('follow'); if (p.leg) air(p); else park(p); }); },
    leave() { const id = target; fade(() => { A.globe(); target = null; UI.goals(); UI.open('plane', id); }); },
    followAct() { const p = plane(); if (A.sub !== 'air') { let n = 0; while (!p.leg && n++ < 1500 && !sim.S.pending) sim.advance(.1); return; } const left = p.leg.arr - sim.S.t; if (left < .65) return A.landing(p); let k = left - .55; while (k > 0 && p.leg && !sim.S.pending) { sim.advance(Math.min(k, .5)); k -= .5; } A.cruise.t += 3; },
    depart(p, then) { fade(() => { need('airport', 'Airport'); UI.close(); target = p.id; const rt = sim.routeOf(p), ap = p.leg ? p.leg.from : p.at; A.airport.depart(p, ap, sim.date()); A.set('depart'); UI.departHud(p); after = then || null; }); },
    departEnd() { if (A.ending) return; A.ending = 1; fade(() => { A.ending = 0; const p = plane(); if (after) after(p); else { A.set('follow'); sim.S.flags.watch = 1; let n = 0; while (p && !p.leg && n++ < 60 && !sim.S.pending) sim.advance(.05); p.leg ? air(p) : park(p); } }); },
    landing(p, o = {}) { fade(() => { need('airport', 'Airport'); UI.close(); const ap = o.ap || (p.leg ? p.leg.to : p.at), back = A.mode === 'follow'; landCtx = { p, ap, o, back: back || landCtx?.back && A.mode === 'land' }; const g = A.airport.land(p, ap, sim.date(), { wind: o.wind ?? Math.random() * 5, gust: o.gust ?? Math.random() * 1.5, engineOut: o.engineOut }); A.airport.onCall = n => { UI.call(n); SOUND.call(n); }; A.airport.onTouch = d => SOUND.touch(d.vs); A.set('land'); UI.landHud(p, ap, g); }); },
    landEnd(s) {
      const c = landCtx, S = sim.S; let msg = '', again = null; if (!s && c.o.event) s = { total: 0, miss: '你把操縱權交還機組', vs: 0, c: 0, z: 0 }; if (s) { S.landings.n++; S.landings.best = Math.max(S.landings.best, s.miss ? 0 : s.total); }
      const done = () => fade(() => { landCtx = null; UI.goals(); A.save(); if (c.back && c.p.leg && !c.o.event) { c.p.leg.arr = S.t; sim.advance(.01); A.set('follow'); target = c.p.id; park(c.p); } else { A.globe(); if (!c.o.event) UI.open('plane', c.p.id); else UI.top(); } });
      if (!s) return fade(() => { landCtx = null; A.globe(); UI.open('plane', c.p.id); });
      if (c.o.event) msg = sim.finishGame(s.miss ? 35 : s.total); else { if (S.t - S.lastLand >= 24 && s.total >= 50 && !s.miss) { const m = Math.round(s.total * 900 * Math.max(1, S.planes.length) ** .7 / 1e3) * 1e3; sim.book(m, 0); S.rep = Math.min(100, S.rep + s.total / 60); S.lastLand = S.t; msg = `獲得獎金 ${UI.usd(m)}，聲望提升`; } else if (s.total >= 50 && !s.miss) msg = '今天的獎金已領過，這次算練習。'; again = () => A.landing(c.p, c.o); }
      UI.landCard(s, msg, again, done);
    },
    thumbs() { document.querySelectorAll('img[data-th]').forEach(e => { const k = e.dataset.th; if (thumbC[k]) { if (e.src !== thumbC[k]) e.src = thumbC[k]; } else if (!thumbQ.includes(k)) thumbQ.push(k); }); }, thumbReset() { thumbC = {}; thumbQ = []; },
    save(force) { if (!sim.S) return; const o = { at: Date.now(), S: sim.S }; try { localStorage.setItem(KEY, JSON.stringify(o)); } catch { } if (cloud && cloud.ready && (force || Date.now() - cloud.t > 45e3) && !cloud.busy) { cloud.t = Date.now(); cloud.busy = 1; cloud.doc.set({ at: o.at, json: JSON.stringify(o.S) }).catch(() => { }).finally(() => cloud.busy = 0); } },
    reset() { try { localStorage.removeItem(KEY); } catch { } sim.S = null; world.sync(); for (const [, o] of world.routes) world.scene.remove(o.m); world.routes.clear(); world.inst.count = 0; world.net = null; A.set('start'); UI.open('start'); },
  };
  const plane = () => sim.S.planes.find(p => p.id === target);
  function need(k, c) { if (!A[k]) A[k] = new FLIGHT[c](r, env); A[k].size(W, H); }
  function air(p) { need('cruise', 'Cruise'); A.sub = 'air'; A.cruise.show(p); A.cruise.orb.az = Math.random() < .5 ? .8 : 2.5; A.cruise.orb.el = .14; A.cruise.orb.d = 1; UI.followHud(p); A.cabin(); }
  function park(p) { need('airport', 'Airport'); A.sub = 'gnd'; A.airport.park(p, p.at, sim.date()); UI.followHud(p); A.cabin(); }
  let fading = false; function fade(fn) { if (fading) return; fading = true; $('#fade').classList.add('on'); setTimeout(() => { try { fn(); } finally { requestAnimationFrame(() => requestAnimationFrame(() => { $('#fade').classList.remove('on'); fading = false; })); } }, 300); }
  function resize() { W = stage.clientWidth || innerWidth; H = stage.clientHeight || innerHeight; r.setPixelRatio(dpr); r.setSize(W, H, false); world.size(W, H, dpr); for (const k of ['cruise', 'airport', 'stud']) if (A[k]) { A[k].size(W, H); } if (A.airport) A.airport.lu.px.value = dpr; }
  addEventListener('resize', resize); new ResizeObserver(() => { if (Math.abs(stage.clientWidth - W) + Math.abs(stage.clientHeight - H) > 1) resize(); }).observe(stage);

  // 縮圖：借用主畫布一角繪製後複製
  let ts; function thumb(k) { if (!ts) { ts = { s: new T.Scene(), c: new T.PerspectiveCamera(20, 2.3, 1, 900) }; } env.attach(ts.s); env.set(38, 128, '#b4c2cc'); env.dome.visible = false; ts.s.fog = null; ts.s.background = new T.Color('#dfeaf2'); const S = sim.S, m = PLANE.build(k, { ...S.livery, name: S.name }, { q: 1 }), L = m.userData.L; m.userData.gear.visible = false; m.userData.tick(0, .5, .2); ts.s.add(m); env.follow(m.position, L); const D = L * 1.62; ts.c.position.set(Math.sin(1.05) * D, D * .16, Math.cos(1.05) * D); ts.c.lookAt(0, L * .03, 0); const w = 296, h = 128, pr = r.getPixelRatio(), bw = Math.min(W, w), bh = bw / w * h; r.setScissorTest(true); r.setViewport(0, H - bh, bw, bh); r.setScissor(0, H - bh, bw, bh); r.render(ts.s, ts.c); const c = PLANE.canvas(w, h); c.getContext('2d').drawImage(r.domElement, 0, 0, bw * pr, bh * pr, 0, 0, w, h); r.setScissorTest(false); r.setViewport(0, 0, W, H); ts.s.remove(m); m.userData.dispose(); env.dome.visible = true; thumbC[k] = c.toDataURL('image/jpeg', .88); if (A.mode === 'studio') A.stud.show(A.stud.ac.userData.ty.id, JSON.parse(A.stud.pk.slice(4))); document.querySelectorAll(`img[data-th="${k}"]`).forEach(e => e.src = thumbC[k]); }

  // 輸入
  const pt = new Map(); let moved = 0, pinch = 0, tapT = 0; const cv = r.domElement; const tgt = () => A.mode === 'globe' || A.mode === 'start' ? world : A.mode === 'studio' ? A.stud : A.mode === 'follow' ? (A.sub === 'air' ? A.cruise : A.airport) : null;
  cv.addEventListener('pointerdown', e => { try { cv.setPointerCapture(e.pointerId); } catch { } pt.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (pt.size === 1) { moved = 0; tapT = performance.now(); world.held = true; world.vLat = world.vLon = 0; } pinch = 0; });
  cv.addEventListener('pointermove', e => { const p = pt.get(e.pointerId); if (!p) return; const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY; moved += Math.abs(dx) + Math.abs(dy); const t = tgt(); if (!t) return; if (pt.size === 1) { if (moved > 6) t.drag(dx, dy); } else { const [a, b] = [...pt.values()], d = Math.hypot(a.x - b.x, a.y - b.y); if (pinch) t.zoom(pinch / d); pinch = d; moved += 20; } });
  const up = e => { const had = pt.delete(e.pointerId); if (pt.size) return; world.held = false; if (had && e.type === 'pointerup' && moved < 9 && performance.now() - tapT < 450 && A.mode === 'globe') { const k = world.pick(e.clientX - stage.getBoundingClientRect().left, e.clientY); if (!k) { if (UI.cur) UI.close(); return; } SOUND.tap(); if (k.ap) { if (UI.inNew() && !sim.S.hubs.includes(k.ap) && UI.pickDest(k.ap)) return; world.hl = k.ap; UI.open('airport', k.ap); const a = DATA.AP[k.ap]; world.fly(a.lat, a.lon); } else UI.open('plane', k.plane); } };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up); cv.addEventListener('wheel', e => { e.preventDefault(); const t = tgt(); t && t.zoom(Math.exp(e.deltaY * .0011)); }, { passive: false }); document.addEventListener('gesturestart', e => e.preventDefault());
  let gy = null; $('#grab').parentNode.addEventListener('pointerdown', e => { if (e.target.closest('#grab,h2')) gy = e.clientY; }); addEventListener('pointerup', e => { if (gy !== null && e.clientY - gy > 50 && A.mode !== 'start') UI.close(); gy = null; });
  document.querySelectorAll('#nav button').forEach(b => b.onclick = () => { SOUND.tap(); if (A.mode === 'studio') A.globe(); UI.go[b.dataset.tab](); }); $('#brand').onclick = () => UI.go.company(); $('#goal').onclick = () => { const g = sim.goal(); if (!g) return; UI.toast(g.tip); UI.go[g.go](); };
  const keys = {}; addEventListener('keydown', e => { if (e.target.matches('input,select')) return; keys[e.key] = 1; if (A.mode === 'globe' && !e.target.closest('button') && e.key >= '0' && e.key <= '3') { A.speed = +e.key; UI.speed(); } if (e.key.startsWith('Arrow') && A.mode === 'land') e.preventDefault(); }); addEventListener('keyup', e => { keys[e.key] = 0; if (A.mode === 'land' && e.key.startsWith('Arrow')) { A.airport.g.sx = A.airport.g.sy = 0; } });

  // 模擬事件
  let popT = 0; sim.on((k, v) => {
    if (k === 'arrive' && A.mode === 'globe' && performance.now() - popT > 260) { popT = performance.now(); world.pop(v.to, (v.net >= 0 ? '+' : '') + UI.usd(v.net), v.net < 0); }
    if (k === 'level') { UI.modal('good', `<header><h2>升格為「${v.name}」</h2></header><div><p>解鎖機型：${DATA.TYPES.filter(t => t.lv === v.lv).map(t => t.name).join('、') || '更多樞紐'}。樞紐上限提高到 ${v.hubs} 個，貸款額度提高到 ${UI.usd(v.loan)}。</p><button class="btn pri" data-k>繼續</button></div>`, m => m.querySelector('[data-k]').onclick = UI.mclose); SOUND.cash(); }
    if (k === 'broke') { const S = sim.S; S.flags.bail = 1; S.cash = 5e6; S.debt += 8e6; UI.toast('政府紓困 500 萬，但負債增加 800 萬。這是唯一一次。'); }
    if (k === 'news' && v.k === 'bad') UI.toast(v.s);
  });

  // 主迴圈
  let last = performance.now(), acc = 0, slow = 0, frames = 0, hudT = 0, ft = 0;
  function loop(now) {
    requestAnimationFrame(loop); const raw = (now - last) / 1000; last = now; const dt = Math.min(raw, .1), S = sim.S, m = A.mode, busy = $('#modal').classList.contains('open');
    // 依裝置速度調整解析度
    if (raw < .25 && !document.hidden) { ft = ft * .95 + raw * .05; if (++frames > 90) { if (ft > .03 && dpr > 1) { dpr = Math.max(1, dpr - .25); resize(); frames = 0; ft = .02; } else if (ft > .045 && r.shadowMap.enabled && dpr <= 1) { r.shadowMap.enabled = false; env.light.castShadow = false; for (const k of ['cruise', 'airport', 'stud']) A[k] && A[k].scene.traverse(o => { if (o.material) o.material.needsUpdate = true; }); frames = 0; } } }
    let rate = 0; if (S && !busy && !S.pending) rate = m === 'globe' || m === 'studio' ? [0, 2, 6, 18][A.speed] : m === 'follow' && !fading ? [1, 5, 20][A.fsp] / 60 : 0; if (rate) sim.advance(rate * dt);
    if (S && S.pending && !busy && (m === 'globe' || m === 'studio' || m === 'follow') && !fading) UI.event();
    sheetV += (sheetT - sheetV) * (1 - Math.exp(-dt * 9));
    // 縮圖先畫、主畫面後畫，玩家不會看到過程
    if (thumbQ.length && S && !pt.size && (m === 'globe' || m === 'studio')) thumb(thumbQ.shift());
    const wide = innerWidth >= 760 && (UI.cur || m === 'start') ? 420 / W : 0;
    if (m === 'globe' || m === 'start') { world.offset(Math.min(.3, sheetV * .46), wide * .5); world.update(dt, m === 'start' ? 0 : rate, S ? sim.date() : new Date(Date.UTC(2027, 5, 1, 3))); r.render(world.scene, world.cam); }
    else if (m === 'studio') { A.stud.update(dt, sheetV * .43, wide * .5); r.render(A.stud.scene, A.stud.cam); }
    else if (m === 'follow') { const p = plane(); if (!p || !p.route) { A.globe(); } else { if (A.sub === 'air' && !p.leg && !fading) fade(() => park(p)); else if (A.sub === 'gnd' && p.leg && !fading) A.depart(p); if (A.sub === 'air' && p.leg) { A.cruise.update(dt, p, sim.date()); r.render(A.cruise.scene, A.cruise.cam); SOUND.engine(A.cruise.view === 'wing' ? .5 : .34, A.cruise.view === 'wing' ? 330 : 620); } else if (A.sub === 'gnd') { A.airport.parkTick(dt); r.render(A.airport.scene, A.airport.cam); SOUND.engine(.08, 260); } if (now - hudT > 160) { hudT = now; if (A.sub === 'air' ? p.leg : 1) UI.followTick(p); } } }
    else if (m === 'depart') { A.airport.departTick(dt); r.render(A.airport.scene, A.airport.cam); SOUND.engine(.75, 900); if (A.airport.to.done) A.departEnd(); }
    else if (m === 'land') { const g = A.airport.g; if (keys.ArrowLeft || keys.ArrowRight) g.sx = keys.ArrowLeft ? .7 : -.7; if (keys.ArrowUp || keys.ArrowDown) g.sy = keys.ArrowUp ? .7 : -.7; if (!fading) for (let i = 0; i < 2; i++) A.airport.landTick(dt / 2); r.render(A.airport.scene, A.airport.cam); UI.landTick(g); SOUND.engine(g.state === 'roll' ? .8 : .4, g.state === 'roll' ? 1100 : 560); if (g.score && !g.shown) { g.shown = 1; A.landEnd(g.score); } }
    if (S && now - acc > 300 && m !== 'land') { acc = now; UI.top(); if (m === 'globe' || m === 'studio') UI.goals(); const d = Math.floor(S.t / 24); if (d !== lastDay) { lastDay = d; if (m === 'globe') { world.sync(); if (['fleet', 'routes', 'route', 'company'].includes(UI.cur) && now - (A.rd || 0) > 1500) { A.rd = now; UI.redraw(); } } } if (now - saveT > 8000) { saveT = now; A.save(); } }
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) A.save(true); else last = performance.now(); }); addEventListener('pagehide', () => A.save(true));

  // 啟動
  function resume(o) { sim.S = o.S; const gone = (Date.now() - o.at) / 6e4; world.sync(); A.brand(); A.set('globe'); UI.speed(); const a = DATA.AP[sim.S.hubs[0]]; world.lat = a.lat - 6; world.lon = a.lon - 30; world.fly(a.lat, a.lon, 285); if (gone > 10 && sim.S.routes.length && !sim.S.pending) { const d = Math.min(10, gone / 30), g = sim.offline(d); UI.toast(`離線期間營運 ${d.toFixed(0)} 天，損益 ${UI.usd(g)}`); } UI.top(); }
  const valid = o => o && o.S && o.S.v === 1 && Array.isArray(o.S.planes) && o.S.hubs && o.S.hubs.every(h => DATA.AP[h]);
  function boot(hot) {
    resize(); UI.speed(); let sv = null; try { sv = JSON.parse(localStorage.getItem(KEY)); } catch { } if (!valid(sv) && valid(hot)) sv = hot; if (valid(sv)) resume(sv); else { A.set('start'); world.lat = 8; world.lon = 60; world.fly(11, 121, 330); UI.open('start'); }
    requestAnimationFrame(t => { last = t; loop(t); }); const im = SKY.earthTex().day; let n = 0; const w = setInterval(() => { if ((im.image && im.image.complete && im.image.width) || n++ > 80) { clearInterval(w); const l = $('#load'); l.style.opacity = 0; setTimeout(() => l.remove(), 520); } }, 100); link(sv);
  }
  // 雲端存檔：僅本人可見；讀到結果之前不寫入
  async function link(local) {
    try { if (!window.claude?.use) return; const [db, user] = await Promise.all([claude.use('db'), claude.use('user')]); if (!db || !user) return; const id = await user.id(); if (!id) return; const doc = db.doc(`data/users/${id}/save`), sn = await doc.get(); if (sn.metadata?.fromCache && !sn.exists) return; const d = sn.exists ? sn.data() : null; let o = null; if (d && d.json) { try { o = { at: +d.at, S: JSON.parse(d.json) }; } catch { } } cloud = { doc, ready: true, t: Date.now(), busy: 0 };
      if (valid(o) && (!sim.S || o.at > (valid(local) ? local.at : 0) + 6e4)) { cloud.ready = false; const load = () => { cloud.ready = true; if (A.mode !== 'globe' && A.mode !== 'start') A.globe(); UI.close(); for (const [, x] of world.routes) world.scene.remove(x.m); world.routes.clear(); resume(o); }; if (A.mode === 'start') load(); else UI.confirm('載入雲端進度？', '其他裝置上有較新的進度。取消則保留這台裝置的進度。', '載入', load), document.querySelector('#modal [data-n]').addEventListener('click', () => cloud.ready = true); } } catch { }
  }
  const h = window.claude?.hot; h?.snapshot?.(() => sim.S ? { at: Date.now(), S: sim.S } : {}); if (h?.ready) h.ready(d => boot(d)); else boot(h?.data);
})();
