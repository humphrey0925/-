// 商務合作：旅行社、企業、平台、貨運、飯店、聯盟與供應商，全部透過談判取得條件。
(function (root) {
  const P = [
    { id: 'sunway', kind: 'block', n: '晴遊旅行社', who: '周曉彤', role: '產品經理', reg: ['東亞', '東南亞'], look: { hair: 'bob', hc: '#3a241c', sk: '#f3cfb3', suit: '#e2793a', f: 1 }, d: '主打日韓與東南亞親子團，量大但很會殺價。' },
    { id: 'grand', kind: 'block', n: '環宇假期', who: '韓振邦', role: '總經理', reg: ['歐洲', '北美', '大洋洲'], look: { hair: 'side', hc: '#5c5f66', sk: '#e8bd98', suit: '#274b6d', glasses: 1 }, d: '高單價長程團，重視服務品質。' },
    { id: 'pilgrim', kind: 'block', n: '遠方旅行社', who: '阿米娜', role: '創辦人', reg: ['中東', '非洲', '南亞', '拉丁美洲'], look: { hair: 'scarf', hc: '#1d6f73', sk: '#c98f65', suit: '#184b50', f: 1 }, d: '冷門路線專家，願意簽長約。' },
    { id: 'chip', kind: 'corp', n: '晶海半導體', who: '林冠宇', role: '差旅主管', look: { hair: 'short', hc: '#1c1a1b', sk: '#f0c8a6', suit: '#3b4148', glasses: 1 }, d: '工程師全球出差，準點比價格重要。' },
    { id: 'law', kind: 'corp', n: '博睿顧問集團', who: 'Elena Fischer', role: '採購總監', look: { hair: 'long', hc: '#a8763e', sk: '#f6d6bf', suit: '#6d2438', f: 1 }, d: '全員搭商務艙，合約金額最高。' },
    { id: 'tripgo', kind: 'ota', n: 'TripGo 訂票網', who: '宋子凡', role: '航空合作負責人', look: { hair: 'messy', hc: '#6e4327', sk: '#f1c9a9', suit: '#1a9c8b' }, d: '流量龐大的訂票平台，抽成是重點。' },
    { id: 'farebee', kind: 'ota', n: '票蜂比價', who: 'Maya Lin', role: '業務開發', look: { hair: 'pony', hc: '#241a18', sk: '#edc29c', suit: '#f0b429', f: 1 }, d: '年輕族群愛用，能快速填滿空位。' },
    { id: 'swift', kind: 'cargo', n: '迅達物流', who: '高志強', role: '航空貨運處長', look: { hair: 'bald', hc: '#333', sk: '#dba97f', suit: '#a83226', beard: 1 }, d: '急件與電商包裹，需要廣體機腹艙。' },
    { id: 'azure', kind: 'hotel', n: '蔚藍度假酒店', who: 'Kai Nakamura', role: '集團行銷長', look: { hair: 'side', hc: '#201b1d', sk: '#e6b78d', suit: '#2c7fb0' }, d: '推機加酒套裝，帶動觀光航線。' },
    { id: 'star', kind: 'ally', n: '蒼穹聯盟', who: 'Sofia Almeida', role: '聯盟秘書長', look: { hair: 'long', hc: '#4a2b20', sk: '#dfae86', suit: '#1c2f66', f: 1 }, d: '全球航空聯盟。共掛班號、共享轉機旅客與航材。' },
  ];
  const SUP = [
    { id: 'f0', cat: 'fuel', n: '現貨市場', price: 1, q: 50, lead: 4, free: 1, d: '不簽約，隨行就市。' },
    { id: 'f1', cat: 'fuel', n: '北極星能源', price: .94, q: 60, who: 'Lars Holm', look: { hair: 'short', hc: '#cbb27a', sk: '#f6d9c4', suit: '#2b3f57', beard: 1 }, d: '大型油商，長約折扣明顯。' },
    { id: 'f2', cat: 'fuel', n: '綠翼永續燃油', price: 1.05, q: 90, rep: 5, who: '江雨柔', look: { hair: 'bob', hc: '#2a2320', sk: '#f2cdae', suit: '#2f8052', f: 1 }, d: '較貴，但聲望持續提升。' },
    { id: 'c0', cat: 'cater', n: '機場福利社', price: 1, q: 45, free: 1, d: '基本餐盒。' },
    { id: 'c1', cat: 'cater', n: '好膳空廚', price: 1.02, q: 66, who: '廖阿發', look: { hair: 'chef', hc: '#fff', sk: '#e9ba93', suit: '#f1f3f4' }, d: '家常熱食，物美價廉。' },
    { id: 'c2', cat: 'cater', n: '米其林主廚工坊', price: 1.32, q: 92, who: 'Chef Moreau', look: { hair: 'chef', hc: '#fff', sk: '#f3cdb2', suit: '#1e2328', beard: 1 }, d: '商務艙殺手鐧，滿意度大增。' },
    { id: 'g0', cat: 'ground', n: '機場代理', price: 1, q: 50, turn: 1, free: 1, d: '標準地勤服務。' },
    { id: 'g1', cat: 'ground', n: '快捷地勤', price: 1.06, q: 72, turn: .84, who: '蔡孟哲', look: { hair: 'cap', hc: '#e2572b', sk: '#e3b189', suit: '#e2572b' }, d: '過站時間縮短，班次變多。' },
    { id: 'g2', cat: 'ground', n: '皇家地服', price: 1.2, q: 90, turn: .92, who: 'Grace Owusu', look: { hair: 'afro', hc: '#1c1412', sk: '#8a5a3c', suit: '#4a2c6b', f: 1 }, d: '行李零失誤，延誤大幅減少。' },
    { id: 'p0', cat: 'parts', n: '零星採購', price: 1, q: 50, lead: 5, free: 1, d: '交期五天，沒有優惠。' },
    { id: 'p1', cat: 'parts', n: '天工航材', price: .88, q: 60, lead: 4, who: '杜文山', look: { hair: 'side', hc: '#77797d', sk: '#e2b38b', suit: '#5a4632', glasses: 1 }, d: '副廠件價格漂亮，庫存充足。' },
    { id: 'p2', cat: 'parts', n: '原廠直供中心', price: 1.04, q: 95, lead: 1.5, who: 'Ingrid Berg', look: { hair: 'pony', hc: '#d9b36c', sk: '#f8ddc9', suit: '#1f5c94', f: 1 }, d: '一天半到貨，停機損失最低。' },
  ];
  const CAT = { fuel: '燃油', cater: '空廚', ground: '地勤', parts: '航材' }, KIND = { block: '團體包位', corp: '企業差旅', ota: '訂票平台', cargo: '貨運承攬', hotel: '機加酒', ally: '航空聯盟' };
  const pct = x => Math.round(x * 100) + '%', dd = x => Math.round(x) + ' 天';
  // 談判槓桿：lo 為對方理想、hi 為我方理想
  const LEV = {
    block: o => [{ k: 'rate', n: '團體票價（占票價）', lo: .5, hi: .92, st: .01, w: .5, f: pct }, { k: 'gua', n: '空位保證付款', lo: .4, hi: 1, st: .05, w: .3, f: pct }, { k: 'days', n: '合約期間', lo: 20, hi: 120, st: 5, w: .2, f: dd }],
    corp: o => [{ k: 'disc', n: '商務艙折扣', lo: .3, hi: .02, st: .01, w: .45, f: pct }, { k: 'vol', n: '商務客增幅', lo: .15, hi: .7, st: .05, w: .4, f: pct }, { k: 'days', n: '合約期間', lo: 30, hi: 150, st: 10, w: .15, f: dd }],
    ota: o => [{ k: 'com', n: '平台抽成', lo: .09, hi: .015, st: .005, w: .5, f: x => (x * 100).toFixed(1) + '%' }, { k: 'vol', n: '曝光帶來需求', lo: .08, hi: .3, st: .01, w: .35, f: pct }, { k: 'days', n: '合約期間', lo: 30, hi: 120, st: 10, w: .15, f: dd }],
    cargo: o => [{ k: 'pay', n: '每班運費', lo: o.pay * .7, hi: o.pay * 1.5, st: 500, w: .65, f: x => '$' + Math.round(x).toLocaleString('en-US') }, { k: 'days', n: '合約期間', lo: 20, hi: 120, st: 5, w: .35, f: dd }],
    hotel: o => [{ k: 'vol', n: '觀光客增幅', lo: .1, hi: .5, st: .02, w: .55, f: pct }, { k: 'fee', n: '每日行銷分攤', lo: 14e3, hi: 1e3, st: 500, w: .3, f: x => '$' + Math.round(x).toLocaleString('en-US') }, { k: 'days', n: '合約期間', lo: 30, hi: 120, st: 10, w: .15, f: dd }],
    ally: o => [{ k: 'fee', n: '每日會費', lo: 60e3, hi: 12e3, st: 2e3, w: .5, f: x => '$' + Math.round(x).toLocaleString('en-US') }, { k: 'vol', n: '聯盟轉機客流', lo: .06, hi: .22, st: .01, w: .5, f: pct }],
    sup: o => [{ k: 'price', n: '價格（對比市價）', lo: o.p * 1.06, hi: o.p * .84, st: .01, w: .7, f: pct }, { k: 'days', n: '合約期間', lo: 30, hi: 240, st: 10, w: .3, f: dd }],
  };
  const src = K => {
    const { AP, TY, clamp, rnd, pick, book, addNews, emit } = K, S = () => K.S, by = id => P.find(p => p.id === id) || SUP.find(p => p.id === id);
    const act = k => S().deals.filter(d => d.kind === k), rel = id => S().rel[id] ?? 30, addRel = (id, x) => S().rel[id] = clamp(rel(id) + x, 0, 100);
    const sup = c => { const s = S().sup[c], b = SUP.find(x => x.id === (s ? s.id : c[0] + '0')) || SUP.find(x => x.cat === c); return { ...b, name: b.n, price: s ? s.price : b.price, until: s?.until, turn: b.turn || 1, lead: b.lead || 5 }; };
    const hits = (d, r) => d.ap ? r.a === d.ap || r.b === d.ap : d.region ? AP[r.a].region === d.region || AP[r.b].region === d.region : true;
    function block(r) { let n = 0, rev = 0; for (const d of act('block')) if (hits(d, r)) { const k = S().routes.filter(x => hits(d, x) && S().planes.some(p => p.route === x.id)).length || 1; n += d.seats / k; rev += d.seats / k * Math.max(.86, d.gua) * d.rate; } return { n, rate: n ? rev / n : 0 }; }
    const mulD = r => { let m = 1; for (const d of S().deals) { if (d.kind === 'ota') m += d.vol; if (d.kind === 'ally') m += d.vol; if (d.kind === 'hotel' && hits(d, r)) m += d.vol; } return m; };
    const mulB = r => act('corp').reduce((m, d) => m + (hits(d, r) ? d.vol : 0), 1), disc = r => Math.max(0, ...act('corp').filter(d => hits(d, r)).map(d => d.disc * .5)), com = () => act('ota').reduce((m, d) => m + d.com, 0);
    const cargoPay = () => act('cargo').reduce((m, d) => m + d.pay, 0);
    function lever(o) { return LEV[o.sup ? 'sup' : o.kind](o); }
    function make(p) { // 產生一份邀約
      const net = [...new Set(S().routes.flatMap(r => [r.a, r.b]))].filter(a => !S().hubs.includes(a)), o = { id: S().nid++, pid: p.id, kind: p.kind, exp: S().t + rnd(12, 24) * 24, round: 0, mood: 70 + rel(p.id) * .25, T: .3 + rel(p.id) / 100 * .24 + S().rep / 100 * .14 + rnd(.14) };
      if (p.kind === 'block') { const c = net.filter(a => p.reg.includes(AP[a].region)); if (!c.length) return null; o.ap = pick(c); const cap = K.capTo(o.ap); if (cap < 60) return null; o.seats = Math.max(20, Math.round(cap * rnd(.12, .3) / 5) * 5); }
      else if (p.kind === 'corp') { if (S().routes.length < 3) return null; o.ap = pick([...S().hubs, ...net.filter(a => AP[a].tour < .65)]); o.otp = p.id === 'chip' ? 82 : 76; if (p.id === 'law' && S().rep < 55) return null; }
      else if (p.kind === 'ota') { if (act('ota').length > 1) return null; }
      else if (p.kind === 'cargo') { if (!S().planes.some(x => TY[x.type].seats > 250 && x.route)) return null; o.pay = Math.round(rnd(7e3, 13e3) / 500) * 500; }
      else if (p.kind === 'hotel') { const c = net.filter(a => AP[a].tour >= .7); if (!c.length) return null; o.ap = pick(c); }
      else if (p.kind === 'ally') { if (S().level < 3 || S().rep < 55) return null; o.exp = S().t + 60 * 24; }
      o.terms = Object.fromEntries(lever(o).map(l => [l.k, l.lo + (l.hi - l.lo) * .12])); return o;
    }
    const supOffer = id => { const p = by(id); return { id: 'S' + id, pid: id, sup: 1, cat: p.cat, p: p.price, round: 0, mood: 80, T: .34 + rel(id) / 100 * .22 + Math.min(.16, S().planes.length * .008) + rnd(.12), terms: Object.fromEntries(LEV.sup({ p: p.price }).map(l => [l.k, l.lo + (l.hi - l.lo) * .15])) }; };
    const gain = (o, t) => lever(o).reduce((s, l) => s + l.w * clamp((t[l.k] - l.lo) / (l.hi - l.lo), 0, 1), 0);
    function propose(o, t) { // 我方提案 → 對方回應
      const g = gain(o, t), d = g - o.T; o.round++; if (d <= .005) { sign(o, t); return { ok: 1, d }; }
      o.mood -= 14 + d * 95; if (o.mood <= 0 || o.round >= 4) { addRel(o.pid, -6); drop(o); return { walk: 1, d }; }
      const cf = clamp((o.T - .03) / Math.max(g, .01), .2, 1) * (.86 + o.round * .035); o.terms = Object.fromEntries(lever(o).map(l => { const x = clamp((t[l.k] - l.lo) / (l.hi - l.lo), 0, 1) * cf; return [l.k, l.lo + (l.hi - l.lo) * x]; })); return { counter: 1, d };
    }
    const drop = o => { S().offers = S().offers.filter(x => x.id !== o.id); if (!o.sup) S().cool[o.pid] = S().t + 20 * 24; else S().cool[o.pid] = S().t + 10 * 24; };
    function sign(o, t) {
      S().flags['deal_' + (o.sup ? 'sup' : o.kind)] = 1; addRel(o.pid, 6); const p = by(o.pid), until = S().t + (t.days || 180) * 24; if (o.sup) { S().sup[o.cat] = { id: o.pid, price: t.price, until }; addNews(`與${p.n}簽下${CAT[o.cat]}供應合約`, 'good'); }
      else { S().deals.push({ id: o.id, pid: o.pid, kind: o.kind, ap: o.ap, seats: o.seats, otp: o.otp, ...t, until, start: S().t, fail: 0 }); S().offers = S().offers.filter(x => x.id !== o.id); addNews(`與${p.n}簽約：${KIND[o.kind]}`, 'good'); if (o.kind === 'ally') S().rep = Math.min(100, S().rep + 5); } emit('deal', o);
    }
    function end(d, why, r = 0) { S().deals = S().deals.filter(x => x !== d); addRel(d.pid, r); S().cool[d.pid] = S().t + 6 * 24; addNews(`${by(d.pid).n}合約${why}`, r < 0 ? 'bad' : 'info'); }
    // 合約考核：每 7 天一次，只看合約涵蓋的航線
    function check(d) { if (d.kind === 'block') { const have = K.capTo(d.ap) * 2, need = Math.round(d.seats * 1.3 * 2); return { ok: have >= need, have, need, label: `${AP[d.ap].city}航線每日機位`, txt: x => Math.round(x) + ' 席', cause: [] }; } if (d.kind === 'corp' || d.kind === 'ally') { const have = d.kind === 'corp' ? K.otpOf(d) : S().otp, need = d.kind === 'corp' ? d.otp : 65; return { ok: have >= need, have, need, label: d.kind === 'corp' ? `${AP[d.ap].city}航線準點率` : '全公司準點率', txt: x => Math.round(x) + '%', cause: K.causeOf(d.kind === 'corp' ? d : {}).slice(0, 3) }; } return null; }
    const nextCheck = () => 7 - (K.day() % 7);
    function day() {
      const s = S(), t = s.t, _ = 0; for (const c in s.sup) { const x = s.sup[c]; if (x && x.until < t) { addNews(`${by(x.id).n}供應合約到期，恢復現貨採購`, 'bad'); delete s.sup[c]; } else if (x && by(x.id).rep) s.rep = Math.min(100, s.rep + .02 * by(x.id).rep / 5); }
      let fee = 0; for (const d of [...s.deals]) { if (d.fee) fee += d.fee; if (d.until < t) { end(d, '期滿，合作愉快', 5); continue; }
        const age = (t - d.start) / 24, dy = K.day() % 7, k = age > 7 && check(d); if (!k) continue;
        if (dy === 5 && !k.ok) emit('risk', { d, k });
        if (dy === 0) { if (!k.ok) { d.fail++; const f = d.kind === 'block' ? d.seats * 900 : 4e4; book(0, f); (d.hist = d.hist || []).unshift({ t, have: k.have, need: k.need, f, c: k.cause }); d.hist.length = Math.min(4, d.hist.length); addNews(`${by(d.pid).n}考核未過：${k.label} ${k.txt(k.have)}，要求 ${k.txt(k.need)}`, 'bad'); const over = d.fail >= 3; if (over) end(d, '遭對方終止', -14); if (!K.muted()) emit('breach', { d, k, f, over }); } else { addRel(d.pid, 1.2); if (d.fail && k.have > k.need * 1.04) d.fail--; } } }
      book(0, fee); s.offers = s.offers.filter(o => o.exp > t && (!o.ap || s.routes.some(r => r.a === o.ap || r.b === o.ap)));
      if (s.routes.length && s.offers.length < 4 && Math.random() < .3) { const c = P.filter(p => !(s.cool[p.id] > t) && !s.offers.some(o => o.pid === p.id) && !s.deals.some(d => d.pid === p.id)), o = c.length && make(pick(c)); if (o) { s.offers.push(o); emit('offer', o); } }
    }
    return { check, nextCheck, P, SUP, CAT, KIND, by, act, rel, addRel, sup, block, mulD, mulB, disc, com, cargoPay, lever, make, supOffer, gain, propose, drop, day, end, hits };
  };
  if (typeof module !== 'undefined') module.exports = src; else root.PARTNERS_SRC = src;
})(typeof window !== 'undefined' ? window : globalThis);
