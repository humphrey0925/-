// 航權與時段：市場間的每日往返班次額度，以及繁忙機場的起降時段。
(function (root) {
  const M = { TW: '台灣', HK: '香港', MO: '澳門', CN: '中國', JP: '日本', KR: '韓國', MN: '蒙古', PH: '菲律賓', SG: '新加坡', MY: '馬來西亞', TH: '泰國', VN: '越南', ID: '印尼', IN: '印度', NP: '尼泊爾', LK: '斯里蘭卡', MV: '馬爾地夫', AE: '阿聯', QA: '卡達', SA: '沙烏地阿拉伯', TR: '土耳其', GB: '英國', EU: '歐盟與申根區', US: '美國', CA: '加拿大', MX: '墨西哥', PA: '巴拿馬', CO: '哥倫比亞', PE: '秘魯', BR: '巴西', AR: '阿根廷', CL: '智利', EG: '埃及', ET: '衣索比亞', KE: '肯亞', NG: '奈及利亞', ZA: '南非', AU: '澳洲', NZ: '紐西蘭' };
  const Z = { TW: 'TPE KHH TSA', HK: 'HKG', MO: 'MFM', CN: 'PVG PEK CAN CTU', JP: 'HND NRT KIX CTS FUK OKA', KR: 'ICN PUS', MN: 'UBN', PH: 'MNL', SG: 'SIN', MY: 'KUL', TH: 'BKK HKT', VN: 'SGN HAN', ID: 'CGK DPS', IN: 'DEL BOM BLR', NP: 'KTM', LK: 'CMB', MV: 'MLE', AE: 'DXB', QA: 'DOH', SA: 'RUH', TR: 'IST', GB: 'LHR LCY', EU: 'CDG AMS FRA MUC ZRH VIE MAD BCN FCO ATH CPH HEL KEF', US: 'JFK BOS ATL MIA ORD DFW DEN LAS LAX SFO SEA HNL ANC', CA: 'YVR YYZ', MX: 'MEX CUN', PA: 'PTY', CO: 'BOG', PE: 'LIM', BR: 'GRU', AR: 'EZE', CL: 'SCL', EG: 'CAI', ET: 'ADD', KE: 'NBO', NG: 'LOS', ZA: 'JNB CPT', AU: 'SYD MEL BNE PER', NZ: 'AKL ZQN' };
  const mk = {}; for (const k in Z) for (const a of Z[k].split(' ')) mk[a] = k;
  const OPEN = { US: 3, SG: 3, AE: 3, NZ: 3, CL: 3, JP: 2, KR: 2, TW: 2, HK: 2, MO: 2, TH: 2, MY: 2, GB: 2, EU: 2, AU: 2, QA: 2, TR: 2, MV: 2, PA: 2, CO: 2, CN: 0, IN: 0, NG: 0 };
  const SPEC = { 'JP-TW': 99, 'JP-KR': 99, 'HK-TW': 16, 'CN-TW': 4, 'CN-HK': 20, 'CN-JP': 10, 'CN-KR': 10, 'EU-GB': 99, 'AU-NZ': 99, 'CA-US': 99, 'MY-SG': 24, 'EU-US': 99, 'MO-TW': 10, 'CN-MO': 12 };
  const CURFEW = ['NRT', 'LHR', 'LCY', 'SYD', 'FRA', 'ZRH', 'MUC', 'TSA', 'FUK'], BANDS = { m: { n: '早晨', h: '06–10', c: 2.3, e: 1.04, b: 1.3 }, d: { n: '日間', h: '10–16', c: 1.1, e: 1, b: .92 }, e: { n: '傍晚', h: '16–22', c: 1.9, e: 1.06, b: 1.22 }, n: { n: '深夜', h: '22–06', c: .35, e: .7, b: .42 } }, ORD = ['m', 'e', 'd', 'n'];
  const src = K => {
    const { AP, AIRPORTS, TY, clamp, rnd, pick, book, addNews, emit } = K, S = () => K.S, key = (a, b) => [a, b].sort().join('-');
    const pair = (a, b) => key(mk[a], mk[b]), pname = k => { const h = S() ? S().hubs.map(x => mk[x]) : []; return k.split('-').sort((x, y) => h.includes(y) - h.includes(x)).map(x => M[x]).join('－'); };
    function base(k) { const [a, b] = k.split('-'); if (a === b) return 99; if (SPEC[k]) return SPEC[k]; const s = (OPEN[a] ?? 1) + (OPEN[b] ?? 1); return s >= 5 ? 99 : s === 4 ? 14 : s === 3 ? 7 : s === 2 ? 3 : 0; }
    const quota = k => { const x = S().rights[k]; return Math.max(base(k), 0) + (x || 0); }, open = k => quota(k) >= 99;
    const f = (p, a, b) => 24 / K.cycleH(TY[p.type], a, b) * .95, use = r => K.fleetOf(r).reduce((s, p) => s + f(p, r.a, r.b), 0);
    const used = k => S().routes.reduce((s, r) => s + (pair(r.a, r.b) === k ? use(r) : 0), 0);
    // ---------- 時段 ----------
    const lvl = ap => AP[ap].pax >= 62 || ['TSA', 'LCY', 'KIX', 'DPS'].includes(ap) && AP[ap].pax < 6 ? 3 : AP[ap].pax >= 25 ? 2 : 1;
    const sp = ap => S().slots[ap] || (S().slots[ap] = { m: 0, d: 0, e: 0, n: 0 }), owned = ap => { const x = S().slots[ap]; return !x ? 0 : x.m + x.d + x.e + x.n; };
    function pool(ap) { let p = S().pool[ap]; if (!p) { const l = lvl(ap), n = l === 3 ? AP[ap].pax * .1 : 40; p = S().pool[ap] = { m: Math.round(n * .5), d: Math.round(n * 1.3), e: Math.round(n * .7), n: CURFEW.includes(ap) ? 0 : Math.round(n * 2) }; } return p; }
    const cost = (ap, b, n = 1) => Math.round(AP[ap].pax * (lvl(ap) === 3 ? 5.2e3 : 1.3e3) * BANDS[b].c * n * (K.dominant(ap) ? .85 : 1) / 1e3) * 1e3;
    const usedAt = ap => S().routes.reduce((s, r) => s + (r.a === ap || r.b === ap ? use(r) : 0), 0);
    let memo = null, mt = -1; const dirty = () => { memo = null; };
    function alloc() { // 依優先順序把好時段分給各航線
      if (memo && S().t - mt < 24) return memo; memo = {}; mt = S().t; const byAp = {}; for (const r of S().routes) for (const ap of [r.a, r.b]) if (lvl(ap) > 1) (byAp[ap] = byAp[ap] || []).push(r);
      for (const ap in byAp) { const left = { ...sp(ap) }; for (const r of byAp[ap].sort((x, y) => (y.pri || 0) - (x.pri || 0) || x.born - y.born)) { let u = use(r), e = 0, b = 0, tot = u || 1; const mix = {}; for (const k of ORD) { const x = Math.min(u, left[k]); if (x > .001) { left[k] -= x; u -= x; e += x * BANDS[k].e; b += x * BANDS[k].b; mix[k] = x; } } if (u > .001) { e += u * .62; b += u * .35; mix.x = u; } (memo[r.id] = memo[r.id] || {})[ap] = use(r) ? { e: e / tot, b: b / tot, mix } : { e: 1, b: 1, mix }; } }
      return memo;
    }
    function quality(r) { if (r.q) return r.q; const m = alloc()[r.id]; if (!m) return { e: 1, b: 1 }; let e = 1, b = 1; for (const k in m) { e *= Math.sqrt(m[k].e); b *= Math.sqrt(m[k].b); } return { e, b }; }
    const cheapest = (ap, n) => { const p = pool(ap); let best = null; for (const k of ORD) { if (p[k] < n) continue; const v = (BANDS[k].e * .8 + BANDS[k].b * .2 - .62) / Math.pow(BANDS[k].c, .28); if (!best || v > best.v) best = { k, v }; } return best?.k; };
    // 新增一架飛機到城市對所需的航權與時段；bands 指定各機場要買的時段
    function check(a, b, p, bands = {}) {
      const k = pair(a, b), n = f(p, a, b), u = used(k), q = quota(k); if (q < 99 && u + n > q + .35) return { ok: false, why: q === 0 ? `尚無${pname(k)}航權` : `${pname(k)}航權額度不足（每日 ${q} 班，已用 ${u.toFixed(1)}）`, right: k };
      const need = []; let c = 0; for (const ap of [a, b]) if (lvl(ap) > 1) { const m = Math.max(0, Math.ceil(usedAt(ap) + n - owned(ap) - .3)); if (!m) continue; const band = bands[ap] && pool(ap)[bands[ap]] >= m ? bands[ap] : cheapest(ap, m); if (!band) return { ok: false, why: `${AP[ap].city}沒有足夠的空時段（需要 ${m} 組）`, slot: ap }; const x = cost(ap, band, m); need.push({ ap, n: m, band, c: x }); c += x; }
      let e = 1, bz = 1; for (const x of need) { e *= Math.sqrt(BANDS[x.band].e); bz *= Math.sqrt(BANDS[x.band].b); } return { ok: true, need, cost: c, n, q: { e, b: bz } };
    }
    function buy(ap, band, n = 1, from) { const p = pool(ap), c = cost(ap, band, n) * (from ? 2 : 1); if (!from && p[band] < n) return { err: '這個時段已被搶光' }; if (S().cash < c) return { err: '現金不足' }; S().cash -= c; if (!from) p[band] -= n; sp(ap)[band] += n; dirty(); S().flags.slot = 1; return { c }; }
    function sell(ap, band) { if (sp(ap)[band] < 1 || owned(ap) - 1 < usedAt(ap)) return { err: '這些時段正在使用' }; sp(ap)[band]--; pool(ap)[band]++; const c = cost(ap, band) * .7; S().cash += c; dirty(); return { c }; }
    const settle = need => { for (const x of need) { const r = buy(x.ap, x.band, x.n); if (r.err) return r; } return {}; };
    // ---------- 航權申請與分配會議 ----------
    const applyCost = k => { const [a, b] = k.split('-'), px = AIRPORTS.filter(x => mk[x.id] === a || mk[x.id] === b).reduce((s, x) => s + x.pax, 0); return Math.round((25e4 + px * 1.6e3) / 1e4) * 1e4; };
    const chance = k => clamp(.3 + S().rep / 180 + (S().otp - 80) / 200 + S().level * .03 - (base(k) === 0 ? .15 : 0), .15, .92);
    function apply(k) { if (S().applies.some(x => x.k === k)) return { err: '已在審查中' }; if ((S().rcool[k] || 0) > S().t) return { err: '主管機關要求稍後再申請' }; const c = applyCost(k); if (S().cash < c) return { err: '現金不足' }; book(0, c); S().applies.push({ k, eta: S().t + rnd(8, 15) * 24, p: chance(k) }); return {}; }
    const homes = () => [...new Set(S().hubs.map(h => mk[h]))];
    function newMeeting() { const h = pick(homes()), c = Object.keys(M).filter(x => x !== h && !open(key(h, x)) && !S().meets.some(m => m.k === key(h, x))); if (!c.length) return; const w = c.map(x => ({ x, v: AIRPORTS.filter(a => mk[a.id] === x).reduce((s, a) => s + a.pax, 0) ** .6 * Math.random() })).sort((a, b) => b.v - a.v)[0].x, k = key(h, w), rv = S().rivals.map((v, i) => i).filter(i => !(S().rivals[i].own > 50)).sort(() => Math.random() - .5).slice(0, 2 + Math.floor(rnd(2))); const m = { id: S().nid++, k, q: Math.round(rnd(4, 9)), at: S().t + rnd(8, 14) * 24, rv, bid: null }; S().meets.push(m); emit('meet', m); }
    // 投標：遊說、票價承諾、班次承諾
    const scoreMe = b => S().rep * .34 + S().otp * .14 + 10 * Math.sqrt(b.lobby / 4e5) + b.fare * 60 + b.freq * 14, scoreRv = (m, i) => 40 + ((m.id * 37 + i * 53) % 22) + S().level * 2;
    const estWin = (m, b) => { const s = scoreMe(b); return m.rv.reduce((p, i) => p * clamp(.5 + (s - scoreRv(m, i)) / 26, .04, .97), 1); };
    function bid(m, b) { const c = b.lobby; if (S().cash < c) return { err: '現金不足' }; if (m.bid) book(m.bid.lobby, 0); book(0, c); m.bid = b; return {}; }
    function day() {
      const s = S(), t = s.t, d = Math.floor(t / 24); for (const a of [...s.applies]) if (a.eta <= t) { s.applies = s.applies.filter(x => x !== a); if (Math.random() < a.p) { const n = Math.round(rnd(3, 7)); s.rights[a.k] = (s.rights[a.k] || 0) + n; addNews(`獲准增加${pname(a.k)}航權，每日 +${n} 班`, 'good'); emit('right', { k: a.k, n, ok: 1 }); s.flags.right = 1; } else { addNews(`${pname(a.k)}航權申請遭駁回`, 'bad'); emit('right', { k: a.k, ok: 0 }); } s.rcool[a.k] = t + 18 * 24; }
      for (const m of [...s.meets]) if (m.at <= t) { s.meets = s.meets.filter(x => x !== m); const L = m.rv.map(i => ({ i, n: s.rivals[i].n, c: s.rivals[i].c, s: scoreRv(m, i) + rnd(-7, 7) })); if (m.bid) L.push({ me: 1, n: s.name, s: scoreMe(m.bid) + rnd(-5, 5) }); L.sort((a, b) => b.s - a.s); const w = L[0]; if (w.me) { s.rights[m.k] = (s.rights[m.k] || 0) + m.q; if (m.bid.fare > .01) s.mods.push({ k: 'fareCap', m: 1 - m.bid.fare, until: t + 45 * 24, label: '航權票價承諾', pair: m.k }); s.flags.right = 1; addNews(`贏得${pname(m.k)}航權分配，每日 +${m.q} 班`, 'good'); } else { addNews(`${w.n}奪下${pname(m.k)}航權`, m.bid ? 'bad' : 'info'); K.rivalWin(w.i, m.k); } if (m.bid || Math.random() < .4) emit('award', { m, L }); }
      if (s.routes.length && s.level > 0 && s.meets.length < 2 && d >= (s.nextMeet || 12)) { newMeeting(); s.nextMeet = d + 9 + Math.floor(rnd(8)); }
      if (d % 30 === 0) { for (const ap in s.pool) { const p = s.pool[ap], l = lvl(ap); for (const b of ORD) if (!(b === 'n' && CURFEW.includes(ap))) p[b] += l === 3 ? Math.floor(rnd(0, 3)) : 4; } for (const ap in s.slots) if (lvl(ap) === 3) { const o = owned(ap), u = usedAt(ap), idle = Math.floor(o - u); if (o > 4 && u / o < .8 && idle > 1) { let x = Math.ceil(idle / 2), n = 0; for (const b of ['n', 'd', 'e', 'm']) while (x > 0 && s.slots[ap][b] > 0) { s.slots[ap][b]--; s.pool[ap] && s.pool[ap][b]++; x--; n++; } addNews(`${AP[ap].city}時段使用率不到八成，遭收回 ${n} 組`, 'bad'); } } dirty(); }
    }
    function upgrade(s) { const fresh = !s.slots; s.rights = s.rights || {}; s.slots = s.slots || {}; s.pool = s.pool || {}; s.applies = s.applies || []; s.meets = s.meets || []; s.rcool = s.rcool || {}; if (fresh) { for (const h of s.hubs) if (lvl(h) > 1) s.slots[h] = { m: 5, d: 8, e: 5, n: 2 }; if (s.routes.length) s.fixSlots = 1; } }
    // 舊存檔：既有航線就地合法
    function grandfather() { const s = S(); if (!s.fixSlots) return; delete s.fixSlots; const ks = new Set(s.routes.map(r => pair(r.a, r.b))); for (const k of ks) { const d = Math.ceil(used(k) - base(k)); if (d > 0 && base(k) < 99) s.rights[k] = Math.max(s.rights[k] || 0, d); } for (const ap of new Set(s.routes.flatMap(r => [r.a, r.b]))) if (lvl(ap) > 1) { const n = Math.ceil(usedAt(ap) - owned(ap)); if (n > 0) { const x = sp(ap); x.m += Math.ceil(n * .3); x.d += Math.ceil(n * .45); x.e += Math.ceil(n * .3); } } dirty(); }
    return { M, mk, BANDS, ORD, CURFEW, pair, pname, base, quota, open, used, use, lvl, sp, owned, pool, cost, usedAt, alloc, quality, check, buy, sell, settle, apply, applyCost, chance, homes, bid, estWin, scoreRv, day, dirty, upgrade, grandfather, key, newMeeting };
  };
  if (typeof module !== 'undefined') module.exports = src; else root.RIGHTS_SRC = src;
})(typeof window !== 'undefined' ? window : globalThis);
