// 維修後勤：零件磨耗、定期檢查、機庫、航材、停機待料（AOG）與人力。
(function (root) {
  const src = K => {
    const { weather, canFly, AP, TY, clamp, rnd, book, addNews, emit } = K, S = () => K.S, O = () => K.S.ops;
    const COMP = { eng: '發動機', gear: '起落架', avi: '航電', cab: '客艙', air: '機體' };
    const PARTS = { eng: { n: '發動機組件', p: 420e3 }, gear: { n: '輪胎與煞車', p: 85e3 }, avi: { n: '航電模組', p: 130e3 }, cab: { n: '客艙備品', p: 38e3 } };
    const BASE = [null, { n: '線上維修站', cost: 4e6, bays: 1, up: 9e3, d: '可自行執行 A 檢與換件' }, { n: '維修機庫', cost: 18e6, bays: 2, up: 26e3, d: '可執行 C 檢，機位 2 個' }, { n: '大修中心', cost: 60e6, bays: 4, up: 70e3, d: '機位 4 個，空位承接外部訂單賺錢' }];
    const CREW = { pilot: { n: '飛行員', cost: 45e3, days: 12, pay: 420 }, cabin: { n: '空服員', cost: 6e3, days: 6, pay: 130 }, mech: { n: '機務員', cost: 9e3, days: 7, pay: 170 } };
    const A_H = 380, C_H = 3200, wide = p => TY[p.type].seats > 250, big = p => wide(p) ? 2 : 1;
    const get = (p, k) => k === 'air' ? p.cond : p.w[k], set = (p, k, v) => { v = clamp(v, 0, 100); if (k === 'air') p.cond = v; else p.w[k] = v; };
    const health = p => Math.min(...Object.keys(COMP).map(k => get(p, k)));
    const base = ap => O().bases[ap] || 0, jobsAt = ap => S().planes.filter(p => p.job && p.job.base === ap && p.shop > S().t), freeBays = ap => base(ap) ? BASE[base(ap)].bays - jobsAt(ap).length : 0;
    const sup = k => K.sup(k), price = (k, n = 1) => PARTS[k].p * n * sup('parts').price * (1 - Math.min(.14, (n - 1) * .012)), lead = () => sup('parts').lead;
    const cap = () => 8 + Object.values(O().bases).reduce((s, l) => s + [0, 10, 24, 60][l], 0), stock = () => Object.values(O().parts).reduce((a, b) => a + b, 0) + O().orders.reduce((a, b) => a + b.n, 0);
    const need = k => { let n = 0; for (const p of S().planes) { const t = TY[p.type]; n += k === 'pilot' ? wide(p) ? 16 : 10 : k === 'cabin' ? Math.ceil(t.seats / 45) * 5 : wide(p) ? 8 : 5; } if (k === 'mech') for (const l of Object.values(O().bases)) n += [0, 8, 24, 60][l]; return n; };
    const ratio = k => { const n = need(k); return n ? O().crew[k] / n : 1; }, training = k => O().train.filter(x => x.k === k).reduce((a, b) => a + b.n, 0);

    function hire(k, n, fast) { const c = CREW[k].cost * n * (fast ? 1.5 : 1); if (!fast && S().cash < c) return { err: '現金不足' }; book(0, c); if (fast) O().crew[k] += n; else O().train.push({ k, n, eta: S().t + CREW[k].days * 24 }); return {}; }
    function autoCrew() { if (!O().auto.crew) return; for (const k in CREW) { const d = need(k) - O().crew[k] - training(k); if (d > 0) hire(k, d, true); } }
    function order(k, n, fast) { if (stock() + n > cap()) return { err: `倉庫只剩 ${Math.max(0, cap() - stock())} 格，先擴建維修基地` }; const c = price(k, n) * (fast ? 1.8 : 1); if (S().cash < c) return { err: '現金不足' }; book(0, c); O().orders.push({ k, n, eta: S().t + (fast ? 14 : lead() * 24) }); return {}; }
    function upgrade(ap) { const l = base(ap); if (l >= 3) return { err: '已是最高等級' }; const c = BASE[l + 1].cost; if (S().cash < c) return { err: '現金不足' }; S().cash -= c; O().bases[ap] = l + 1; addNews(`${AP[ap].city}${l ? '升級為' : '設立'}${BASE[l + 1].n}`, 'good'); autoCrew(); return {}; }

    const NEED = { A: { gear: 1 }, C: { eng: 1, gear: 2, avi: 2, cab: 2 } };
    const useA = p => p.aH / A_H, useC = p => p.cH / C_H;
    // 檢查或換件的報價：where 為執行地點
    function quote(p, k, ap = p.at) {
      const t = TY[p.type], lv = base(ap), own = lv >= (k === 'C' ? 2 : 1) && freeBays(ap) > 0, m = big(p), lab = k === 'A' ? t.seats * 210 : k === 'C' ? t.seats * 5200 : k === 'R' ? 0 : k === 'W' ? t.seats * 22 : t.seats * 160, hrs = k === 'A' ? 12 : k === 'C' ? 120 : k === 'R' ? 44 : k === 'W' ? 5 : 9, spd = clamp(ratio('mech'), .5, 1.15), nd = k === 'A' || k === 'C' ? NEED[k] : k === 'air' || k === 'R' || k === 'W' ? {} : { [k]: 1 };
      let pc = 0, miss = 0; for (const x in nd) { const n = nd[x] * m, have = Math.min(n, O().parts[x]); miss += n - have; pc += price(x, 1) * (n - have) * (own ? 1.6 : 1.35); }
      return { own, hrs: own ? hrs / spd : hrs * 2, cost: lab * (own ? 1 : 2.1) + pc + (k === 'R' ? refitCost(p, p.nc || {}) * (own ? 1 : 1.2) : 0), miss, nd, m };
    }
    function start(p, k, why) {
      const q = quote(p, k); for (const x in q.nd) O().parts[x] -= Math.min(q.nd[x] * q.m, O().parts[x]); book(0, q.cost); p.job = { k, base: p.at, own: q.own, from: S().t, cost: q.cost }; p.shop = Math.max(S().t, p.until) + q.hrs; p.plan = null; p.aog = null; S().ops.log = (S().ops.log || 0) + 1;
      if (k === 'C') addNews(`${p.reg} 在${AP[p.at].city}${q.own ? '自家機庫' : '外包廠'}進行 C 檢`); emit('job', p); if ((k === 'C' || k === 'A' && Math.random() < .3) && K.S.t - (O().lastF ?? -999) > 24 * 5 && !K.muted()) { O().lastF = K.S.t; K.find({ p: p.id, reg: p.reg, type: p.type, ap: p.at, f: Math.floor(Math.random() * 6) }); } return q;
    }
    function finish(p) { const k = p.job?.k; if (k === 'A' || k === 'C' || k === 'W') p.dirt = 0; if (k === 'R') { p.cb = p.nc || p.cb; if (p.nbz !== undefined) p.bz = p.nbz; p.nc = null; delete p.nbz; p.w.cab = 100; addNews(`${p.reg} 客艙改裝完工`, 'good'); } else if (k === 'W') { } else if (k === 'A') { p.aH = 0; for (const c in COMP) set(p, c, get(p, c) + 22); } else if (k === 'C' || !k) { p.aH = p.cH = 0; for (const c in COMP) set(p, c, 100); } else set(p, k, 100); p.job = null; }
    // 起飛前放行：回傳需等待到的時間，0 為放行
    function release(p) {
      const t = S().t, hub = S().hubs.includes(p.at), auto = O().auto.maint, a = useA(p), c = useC(p);
      if (p.aog) { if (p.aog.eta) { if (p.aog.eta > p.until) return p.aog.eta; const k = p.aog.k; set(p, k, 88); p.aog = null; return 0; } if (auto || p.until - p.aog.t > 30) { aogFix(p, auto ? 'air' : 'std'); return p.aog.eta; } return p.until + 2; }
      const own = base(p.at) > 0;
      if (p.plan && (hub || own) && (freeBays(p.at) > 0 || !own || p.plan === 'C' && base(p.at) < 2)) { start(p, p.plan); return -1; }
      if (auto) { if ((hub || c > 1.02) && c > .95 && (!own || base(p.at) < 2 || freeBays(p.at) || c > 1.02)) { start(p, 'C'); return -1; } if ((hub || a > 1.06) && a > .9 && (!own || freeBays(p.at) || a > 1.05)) { start(p, 'A'); return -1; } if (hub) for (const k in COMP) if (get(p, k) < 42) { start(p, k); return -1; } }
      if (c > 1.1 || a > 1.15) { S().rep = clamp(S().rep - .7, 0, 100); addNews(`${p.reg} 檢查逾期，民航局勒令停飛並強制送修`, 'bad'); const q = start(p, c > 1.1 ? 'C' : 'A'); book(0, q.cost * .5); return -1; }
      for (const k in COMP) { const x = get(p, k); if (x < 45 && Math.random() < (45 - x) / 45 * .075) { if (k === 'air') { start(p, 'air'); return -1; } p.aog = { k, t: p.until, ap: p.at }; addNews(`${p.reg} 在${AP[p.at].city}停機待料：${COMP[k]}故障`, auto ? 'info' : 'bad'); emit('aog', p); return p.until + .5; } }
      return 0;
    }
    const aogOpts = p => { const k = p.aog.k, n = big(p), hub = S().hubs.includes(p.aog.ap), has = O().parts[k] >= n; return [{ id: 'own', n: '調用庫存', c: 0, h: hub ? 6 : 16, off: !has, d: has ? `庫存 ${O().parts[k]} 件` : '庫存不足' }, { id: 'air', n: '急件空運', c: price(k) * n * 1.8, h: 14, d: '原廠連夜送達' }, { id: 'loan', n: '向同業借料', c: price(k) * n * 1.3, h: 8, off: !K.ally(), d: K.ally() ? '聯盟夥伴支援' : '需加入聯盟' }, { id: 'std', n: '一般訂購', c: price(k) * n, h: lead() * 24, d: `${sup('parts').name}正常交期` }]; };
    function aogFix(p, id) { const os = aogOpts(p), o = os[0].off || id === 'loan' ? os.find(x => x.id === id && !x.off) || os[3] : os[0]; if (o.id === 'own') O().parts[p.aog.k] -= big(p); else book(0, o.c); p.aog.eta = Math.max(p.until, S().t) + o.h; p.aog.how = o.n; return o; }
    function wear(p, h, lf) { const m = [1.35, 1, .78][S().policy.maint] * (p.qual && p.qual.till > p.hrs ? 1 - .28 * p.qual.v / 100 : 1); p.dirt = Math.min(100, (p.dirt || 0) + h * .16); p.aH += h; p.cH += h; set(p, 'eng', p.w.eng - h * .058 * m); set(p, 'gear', p.w.gear - (.34 + (wide(p) ? .12 : 0)) * m); set(p, 'avi', p.w.avi - h * .032 * m); set(p, 'cab', p.w.cab - h * .045 * lf * m); set(p, 'air', p.cond - h * .03 * m); }
    // ---------- 調度 ----------
    const CAUSE = { wx: '天候', maint: '機務', aog: '停機待料', ground: '地勤', crew: '機組', slot: '航管流量', chain: '前班晚到' }, TIP = { wx: '看天氣預警，提前整備或改寬鬆班表', maint: '零件狀態差，安排檢查或提高保養標準', aog: '備足航材，或在換件前先更換老舊零件', ground: '洽談更好的地勤供應商', crew: '招募組員並提升士氣', slot: '大機場尖峰擁擠，改寬鬆班表最有效', chain: '前一班延誤連鎖，設置備援機或改寬鬆班表' };
    const slotKey = (ap, t) => ap + Math.floor(t / 12);
    function delayRoll(p, L, wx, B) {
      const g = sup('ground').q, hp = health(p), cr = Math.min(ratio('pilot'), ratio('cabin'), 1), prep = O().prep[slotKey(L.to, L.arr)] ? .3 : 1;
      const ch = ((L.late || 0) - B.s) * .42; if (ch > .3) return { c: 'chain', h: ch };
      const W = [['wx', ({ storm: .55, fog: .34, snow: .3, rain: .05, ash: .6 }[wx] || 0) * prep, 1, 5], ['maint', .02 + Math.max(0, 68 - hp) * .0042 + (1 - Math.min(1, ratio('mech'))) * .15, .8, 4], ['ground', .052 * (1.45 - g / 80), .5, 1.8], ['crew', (1 - cr) * .3 + Math.max(0, 58 - O().morale) * .003, .7, 3], ['slot', .012 + AP[L.to].pax * .00032, .4, 1.3]];
      for (const [c, q, a, b] of W) if (Math.random() < q * B.m) return { c, h: rnd(a, b) }; return null;
    }
    function depart(p, r, h) {
      const late = h > .25, o = O(), k = p.dly?.c; r.otp = r.otp ?? S().otp; r.otp += ((late ? 0 : 100) - r.otp) / 22; S().otp += ((late ? 0 : 100) - S().otp) / (24 + S().planes.length * 9); o.dd.n = (o.dd.n || 0) + 1;
      if (late) { o.dd[k] = (o.dd[k] || 0) + 1; o.dd.late = (o.dd.late || 0) + 1; r.dc = r.dc || {}; r.dc[k] = (r.dc[k] || 0) + 1; S().rep = clamp(S().rep - Math.min(.12, .03 + h * .012) / Math.max(1, Math.sqrt(S().planes.length) / 1.4), 0, 100); }
    }
    const spareFor = p => { const r = K.routeOf(p); return r && S().planes.find(x => x.spare && !x.route && !(x.shop > S().t) && x.at === p.at && !canFly(TY[x.type], r.a, r.b)); };
    function dispOpts(p) { const t = TY[p.type], c = p.dly?.c, r = K.routeOf(p), left = p.until - S().t, nm = { wx: '申請優先放行', maint: '機務連夜搶修', ground: '加派地勤趕工', crew: '調派待命組員', slot: '購買優先時間帶', chain: '壓縮過站作業' }[c], e = c === 'wx' ? .65 : .35, s = spareFor(p); return [nm && { id: 'rush', n: nm, c: Math.round(t.seats * (c === 'maint' ? 55 : c === 'wx' ? 20 : 32)), d: `剩餘延誤縮短到 ${Math.max(5, Math.round(left * e * 60))} 分`, off: p.dly.r, e }, { id: 'swap', n: s ? `換備援機 ${s.reg}` : '換備援機', c: 0, d: s ? '30 分鐘內起飛，原機留在樞紐當備援' : `${AP[p.at].city}沒有可用的備援機`, off: !s }, { id: 'cancel', n: '取消這一班', c: Math.round(K.seatsOf(p) * .8 * K.fareRef(K.dist(r.a, r.b)) * .3), d: '退票改簽，不計入延誤，聲望小跌' }].filter(Boolean); }
    function disp(p, id, k = 1) { const o = dispOpts(p).find(x => x.id === id); if (!o || o.off) return { err: '目前無法執行' }; if (S().cash < o.c * k) return { err: '現金不足' }; book(0, o.c * k); if (id === 'rush') { p.until = S().t + (p.until - S().t) * o.e; p.dly.r = 1; } else if (id === 'cancel') { p.dly = null; S().rep = clamp(S().rep - .12, 0, 100); } else { const s = spareFor(p), r = K.routeOf(p), at = p.at; K.assign(s, r); s.at = at; s.until = S().t + .5; K.assign(p, null); p.spare = 1; p.at = at; return { s }; } return {}; }
    function autoDisp(p) { if (Math.random() > .5) return; const h = p.until - p.dly.s; if (h > 1 && spareFor(p)) return disp(p, 'swap'); if (h > .7 && p.dly.c !== 'aog') return disp(p, 'rush', 1.3); }
    const delayed = () => S().planes.filter(p => p.dly && !p.leg && p.route && p.until > S().t);
    // 未來 48 小時惡劣天氣
    function forecast() { const s = S(), net = [...new Set(s.routes.flatMap(r => [r.a, r.b]))], out = []; for (const ap of net) for (let i = 0; i < 4; i++) { const t = (Math.floor(s.t / 12) + i) * 12 + 6, w = weather(ap, t); if (['storm', 'fog', 'snow'].includes(w.k)) out.push({ ap, t, w, key: slotKey(ap, t), n: s.routes.filter(r => r.a === ap || r.b === ap).reduce((a, r) => a + K.fleetOf(r).length, 0) }); } return out.sort((a, b) => a.t - b.t); }
    function prep(f) { const c = 4e3 + f.n * 5e3; if (S().cash < c) return { err: '現金不足' }; book(0, c); O().prep[f.key] = 1; return { c }; }
    // ---------- 客艙改裝與親手維修 ----------
    function refitCost(p, n) { const C = K.CABIN, l = K.layout({ ...p, cb: n, bz: p.nbz ?? p.bz }), o = p.cb || {}; let c = TY[p.type].seats * 260; for (const k in C) if ((n[k] || 0) !== (o[k] || 0)) { const x = C[k].o[n[k] || 0]; c += (x.c || 0) * (k === 'seatB' ? l.b : l.e + l.b) + (x.p || 0); } if ((n.theme || 'brand') !== (o.theme || 'brand')) c += TY[p.type].seats * 620; if (p.nbz !== undefined && p.nbz !== p.bz) c += TY[p.type].seats * 900; return Math.round(c / 1e3) * 1e3; }
    function boost(p, v) { if (!p.job) return null; const left = p.shop - S().t, cut = left * .45 * v / 100, back = p.job.cost * .2 * v / 100; p.shop -= cut; p.job.hand = v; if (back) book(back, 0); p.qual = { v, till: p.hrs + 700 }; return { cut, back }; }
    const STEPS = { A: ['拖進機位，架設工作平台', '洗去機身油汙與除冰液', '繞機外觀檢查', '更換機油與濾心', '測試飛控與煞車', '簽署放行文件'], C: ['頂升機身，拆除客艙座椅', '拆開發動機整流罩', '超音波探傷機翼大樑', '更換航電與起落架組件', '重新封裝與補漆', '發動機試車', '簽署適航放行'], eng: ['打開整流罩', '內視鏡檢查葉片', '更換受損組件', '試車'], gear: ['千斤頂升起機身', '拆下輪胎與煞車', '依扭力鎖緊螺栓', '收放測試'], avi: ['斷電並拆下模組', '接回線束', '系統自檢'], cab: ['拆下磨損備品', '更換座椅套與地毯', '深層清潔'], air: ['標記裂紋與凹痕', '補強蒙皮', '補漆'], R: ['拆除舊座椅與內裝', '鋪設地板與側壁', '安裝座椅與螢幕', '燈光與網路測試', '客艙驗收'], W: ['高壓水柱沖洗', '手工擦拭與打蠟'] };
    const steps = p => { const s = STEPS[p.job.k] || STEPS.air, f = clamp((S().t - p.job.from) / Math.max(.1, p.shop - p.job.from), 0, 1); return s.map((n, i) => ({ n, s: f >= (i + 1) / s.length ? 2 : f >= i / s.length ? 1 : 0 })); };
    function day() {
      if (O().auto.disp && Math.floor(S().t / 24) % 5 === 0) for (const r of S().routes) if ((r.otp ?? 90) < 74 && (r.buf ?? 1) < 2 && K.fleetOf(r).length) { r.buf = 2; addNews(`調度主管將${AP[r.a].city}－${AP[r.b].city}改為寬鬆班表，減少延誤`); break; }
      { const o = O(); o.dh.push(o.dd); if (o.dh.length > 14) o.dh.shift(); o.dd = {}; const n = Math.floor(S().t / 12); for (const k in o.prep) if (+k.slice(3) < n - 1) delete o.prep[k]; }
      const o = O(), t = S().t; o.orders = o.orders.filter(x => { if (x.eta > t) return true; o.parts[x.k] += x.n; return false; }); o.train = o.train.filter(x => { if (x.eta > t) return true; o.crew[x.k] += x.n; return false; });
      autoCrew(); if (o.auto.parts) for (const k in PARTS) { const want = Math.min(minStock(k), Math.floor(cap() / 4)), have = o.parts[k] + o.orders.filter(x => x.k === k).reduce((a, b) => a + b.n, 0); if (have < want && stock() + want - have <= cap() && S().cash > price(k, want - have) * 6) { book(0, price(k, want - have) * 1.15); o.orders.push({ k, n: want - have, eta: t + lead() * 24 }); } }
      let up = 0; for (const [ap, l] of Object.entries(o.bases)) { up += BASE[l].up; if (l === 3) { const f = freeBays(ap); o.mro = f * 26e3; book(o.mro, 0); } } up += Object.values(o.parts).reduce((a, b) => a + b, 0) * 90;
      for (const k in CREW) up += Math.max(0, o.crew[k] - need(k)) * CREW[k].pay; up += o.crew.mech * CREW.mech.pay * .5; if (o.auto.disp) up += S().planes.length * 350; if (o.auto.maint) up += S().planes.length * 900; book(0, up); o.upkeep = up;
      const load = Math.min(ratio('pilot'), ratio('cabin'), 1.15), tgt = clamp(62 + (load - 1) * 120 + (S().policy.service - 1) * 6 + (o.bonus > t ? 18 : 0), 10, 96); o.morale += (tgt - o.morale) * .06;
    }
    const minStock = k => Math.max(1, Math.ceil(S().planes.length * { eng: .12, gear: .4, avi: .22, cab: .3 }[k]));
    const alerts = () => { const s = S(); return { aog: s.planes.filter(p => p.aog && !p.aog.eta).length, due: O().auto.maint ? 0 : s.planes.filter(p => !p.job && !p.plan && (useA(p) > .9 || useC(p) > .92)).length, dly: O().auto.disp ? 0 : delayed().filter(p => p.until - S().t > .4).length, crew: Object.keys(CREW).filter(k => ratio(k) < .97 && !O().auto.crew).length }; };
    return { CAUSE, TIP, delayRoll, depart, spareFor, dispOpts, disp, autoDisp, delayed, forecast, prep, refitCost, boost, steps, COMP, PARTS, BASE, CREW, A_H, C_H, get, set, health, base, jobsAt, freeBays, price, lead, cap, stock, need, ratio, training, hire, autoCrew, order, upgrade, quote, start, finish, release, aogOpts, aogFix, wear, day, useA, useC, alerts, wide, minStock,
      party() { const c = 2e4 + S().planes.length * 15e3; if (S().cash < c) return { err: '現金不足' }; book(0, c); O().bonus = S().t + 20 * 24; O().morale = Math.min(96, O().morale + 10); return { c }; } };
  };
  if (typeof module !== 'undefined') module.exports = src; else root.OPS_SRC = src;
})(typeof window !== 'undefined' ? window : globalThis);
