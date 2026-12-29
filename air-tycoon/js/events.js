// 隨機事件。每個事件：cond 觸發條件、make 產生情境、text 敘述、choices 選項；game 選項會進入手動降落。
(function (root) {
  const src = K => {
    const { AP, TY, addMod, rep, money, scale, rnd, pick, clamp } = K, S = () => K.S;
    const wan = x => Math.round(x / 1e4).toLocaleString() + ' 萬';
    const apRand = f => { const l = [...new Set(S().routes.flatMap(r => [r.a, r.b]))].filter(f || (() => 1)); return l.length ? pick(l) : null; };
    const plRand = f => { const l = S().planes.filter(p => p.route && (!f || f(p))); return l.length ? pick(l) : null; };
    const rtRand = f => { const l = S().routes.filter(f || (() => 1)); return l.length ? pick(l) : null; };
    const pl = id => S().planes.find(p => p.id === id), rt = id => S().routes.find(r => r.id === id);
    const city = id => AP[id].city, rn = r => `${city(r.a)}－${city(r.b)}`;
    const cost = x => Math.round(x * scale() / 1e4) * 1e4;
    const planeCtx = f => { const p = plRand(f); if (!p) return null; const r = K.routeOf(p); return { p: p.id, reg: p.reg, type: p.type, ap: p.leg ? p.leg.to : p.at, r: r.id }; };
    const mon = () => K.date().getUTCMonth() + 1;
    const FIND = [['右翼後樑有一道 8 公分的裂紋', '還在容許值邊緣，但我睡不著', 'air', 620], ['二號發動機第三級葉片缺了一角', '像是吸進了碎石', 'eng', 980], ['主起落架油壓管在滲油', '現在是一滴一滴，哪天就是一整灘', 'gear', 420], ['一條航電線束被磨到露出銅線', '冒煙之前發現算運氣好', 'avi', 460], ['客艙地板下積水腐蝕', '廚房漏水漏了好幾個月', 'cab', 300], ['尾翼蒙皮有雷擊燒痕', '旁邊的鉚釘也鬆了六顆', 'air', 520]];
    const osk = () => { const h = K.RT.homes(), o = new Set(); for (const r of S().routes) { const k = K.RT.pair(r.a, r.b); if (!K.RT.open(k)) o.add(k); } for (const x of ['CN', 'IN', 'ID', 'PH', 'VN']) for (const y of h) { const k = K.RT.key(x, y); if (x !== y && !K.RT.open(k)) o.add(k); } return [...o]; };
    return {
      finding: {
        kind: 'people', title: '檢修發現問題', w: 0, make: () => { const c = planeCtx(); return c && { ...c, f: Math.floor(rnd(6)) }; }, text: c => { const f = FIND[c.f]; return `老秦來電：「${c.reg} 檢查到一半，${f[0]}。${f[1]}」`; },
        choices: c => { const p = pl(c.p), k = Math.round(TY[c.type].seats * FIND[c.f][3] / 1e3) * 1e3; return [
          { label: '一次修到好', hint: `花費 ${wan(k)}，多停 14 小時，零件恢復全新`, cost: k, run() { money(-k); if (p) { if (p.shop) p.shop += 14; const q = FIND[c.f][2]; q === 'air' ? p.cond = 100 : p.w[q] = 100; p.fixed = q; } rep(1); return `${c.reg} 徹底修復，機務士氣大振`; } },
          { label: '先補強，持續觀察', hint: `花費 ${wan(k * .3)}，不影響班表，零件會較快老化`, cost: k * .3, run() { money(-k * .3); if (p) { const q = FIND[c.f][2]; if (q === 'air') p.cond = Math.min(p.cond, 62); else p.w[q] = Math.min(p.w[q], 58); } return `${c.reg} 完成臨時補強`; } },
          { label: '記錄下來，下次再說', hint: '不花錢，兩成機率釀成事故', run() { if (Math.random() < .2) { rep(-5); money(-k * 2.2); if (p) { p.cond = 40; if (p.shop) p.shop += 60; } return `${c.reg} 問題惡化，媒體追查維修紀錄`; } if (p) { const q = FIND[c.f][2]; if (q === 'air') p.cond = Math.min(p.cond, 48); else p.w[q] = Math.min(p.w[q], 44); } return '暫時記錄在案'; } }]; },
      },
      typhoon: {
        kind: 'storm', title: '颱風逼近', w: 2, gap: 50, cond: () => mon() >= 5 && mon() <= 11 && apRand(a => ['東亞', '東南亞'].includes(AP[a].region) && AP[a].sea),
        make: () => ({ ap: apRand(a => ['東亞', '東南亞'].includes(AP[a].region) && AP[a].sea) }),
        text: c => `強烈颱風預計明天登陸${city(c.ap)}，陣風可能超過 50 節。航管要求各航空公司今天回報營運計畫。`,
        choices: c => [
          { label: '提前全面停飛', hint: '停飛 2 天，聲望上升', run() { addMod('close', 1, 2, '颱風停飛', { ap: c.ap }); rep(2.5); return `${city(c.ap)}航班因颱風停飛 2 天`; } },
          { label: '風雨前搶飛', hint: '六成機率只停半天，失敗會大量延誤', run() { if (Math.random() < .6) { addMod('close', 1, .5, '颱風停飛', { ap: c.ap }); rep(1); return '搶在風雨前完成疏運，旅客大讚'; } addMod('close', 1, 3, '颱風滯留', { ap: c.ap }); rep(-5); money(-cost(12e4)); return '班機滯留機場，賠償與安置費用大增'; } },
        ],
      },
      snow: {
        kind: 'storm', title: '暴雪襲擊', w: 1.4, gap: 60, cond: () => [12, 1, 2, 3].includes(mon()) && apRand(a => AP[a].lat > 40), make: () => ({ ap: apRand(a => AP[a].lat > 40) }),
        text: c => `${city(c.ap)}一夜積雪 40 公分，除冰車大排長龍。`,
        choices: c => [
          { label: '加價搶除冰車', hint: `花費 ${wan(cost(9e4))}，班機照飛`, cost: cost(9e4), run() { money(-cost(9e4)); rep(1.5); return '班機準時起飛，旅客印象深刻'; } },
          { label: '等待跑道恢復', hint: '停飛 1.5 天', run() { addMod('close', 1, 1.5, '暴雪關場', { ap: c.ap }); return `${city(c.ap)}因暴雪暫停起降`; } },
        ],
      },
      crosswind: {
        kind: 'plane', title: '強側風進場', w: 2.2, gap: 25, cond: () => plRand(), make: () => planeCtx(),
        text: c => `${c.reg}（${TY[c.type].name}）正在進場${city(c.ap)}，側風 28 節且有陣風。機長詢問是否由你接手示範。`,
        choices: c => [
          { label: '親自接手降落', hint: '落地愈漂亮，獎勵愈高', game: { wind: 14, gust: 5 } },
          { label: '轉降備降場', hint: `花費 ${wan(cost(8e4))}，安全但延誤`, run() { money(-cost(8e4)); rep(-.8); const p = pl(c.p); if (p) p.until = Math.max(p.until, S().t + 8); return `${c.reg} 安全轉降`; } },
          { label: '相信機組', hint: '九成順利', run() { if (Math.random() < .9) { rep(.8); return `${c.reg} 平安降落，乘客鼓掌`; } money(-cost(35e4)); rep(-3); const p = pl(c.p); if (p) p.cond = 30; return `${c.reg} 重落地，需要進廠檢查`; } },
        ],
        landed(c, s) { if (s >= 60) { const m = cost(6e4 + s * 3e3); money(m); rep(3 + s / 25); return `側風降落影片爆紅，贊助收入 ${wan(m)}`; } if (s >= 30) { rep(-1); return '落地有點重，乘客驚魂未定'; } money(-cost(5e5)); rep(-5); const p = pl(c.p); if (p) p.cond = 20; return `${c.reg} 落地受損，進廠大修`; },
      },
      engine: {
        kind: 'plane', title: '單發故障', w: 1.4, gap: 60, cond: () => plRand(p => p.w.eng < 72), make: () => planeCtx(p => p.w.eng < 72),
        text: c => `${c.reg} 巡航途中二號發動機震動值超標，機組已依程序關車，準備以單發降落${city(c.ap)}。`,
        choices: c => [
          { label: '親自操作單發降落', hint: '飛機會持續偏向故障側', game: { wind: 4, gust: 2, engineOut: 1 } },
          { label: '交給機組處理', hint: '安全，但檢修費用高', run() { money(-cost(3e5)); rep(-1.5); const p = pl(c.p); if (p) { p.w.eng = 100; p.until = Math.max(p.until, S().t + 48); } return `${c.reg} 安全落地，更換發動機停飛 2 天`; } },
        ],
        landed(c, s) { const p = pl(c.p); if (p) { p.w.eng = 100; p.until = Math.max(p.until, S().t + 36); } if (s >= 50) { rep(6); money(-cost(12e4)); return '單發降落處置得當，民航局公開表揚'; } money(-cost(6e5)); rep(-4); return '單發落地偏出中線，檢修費用大增'; },
      },
      medical: {
        kind: 'plane', title: '機上緊急醫療', w: 1.6, gap: 45, cond: () => plRand(p => p.leg), make: () => planeCtx(p => p.leg),
        text: c => `${c.reg} 上有一名旅客胸痛昏厥，機上醫師建議盡快落地。`,
        choices: c => [
          { label: '立刻轉降最近機場', hint: `花費 ${wan(cost(7e4))}，聲望大增`, run() { money(-cost(7e4)); rep(4); const p = pl(c.p); if (p) p.until = Math.max(p.until, S().t + 5); return '旅客及時送醫脫險，家屬公開致謝'; } },
          { label: '要求優先進場直飛目的地', hint: '省錢，但有風險', run() { if (Math.random() < .65) { rep(1.5); return '航管讓出航道，旅客平安送醫'; } rep(-6); return '旅客延誤送醫，媒體批評公司決策'; } },
        ],
      },
      bird: {
        kind: 'plane', title: '起飛鳥擊', w: 1.4, gap: 50, cond: () => plRand(), make: () => planeCtx(), text: c => `${c.reg} 從${city(c.ap)}起飛時撞上鳥群，機鼻罩凹陷。`,
        choices: c => [
          { label: '返航檢查', hint: `花費 ${wan(cost(6e4))}，停飛半天`, run() { money(-cost(6e4)); rep(1); const p = pl(c.p); if (p) p.until = Math.max(p.until, S().t + 12); return `${c.reg} 返航檢查後恢復飛行`; } },
          { label: '繼續飛往目的地', hint: '七成沒事', run() { if (Math.random() < .7) return '檢查後僅輕微損傷'; const p = pl(c.p); if (p) p.cond = 30; money(-cost(2e5)); rep(-2.5); return `${c.reg} 損傷擴大，必須進廠`; } },
        ],
      },
      fuelUp: {
        kind: 'market', title: '油價急漲', w: 1.5, gap: 110, text: () => '產油國宣布減產，航空燃油期貨單日大漲。分析師認為高油價會持續約兩個月。',
        choices: () => [
          { label: '以現價鎖定 30 天用油', hint: `避險費 ${wan(S().planes.length * 9e4 + 5e4)}`, cost: S().planes.length * 9e4 + 5e4, run() { money(-(S().planes.length * 9e4 + 5e4)); S().hedge = { price: S().fuel, until: S().t + 720 }; addMod('fuel', 1.6, 60, '油價高漲'); return '已鎖定 30 天燃油價格'; } },
          { label: '加收燃油附加費', hint: '需求下降 8%，漲幅影響較小', run() { addMod('fuel', 1.35, 55, '油價高漲'); addMod('demand', .92, 30, '燃油附加費'); return '全航線加收燃油附加費'; } },
          { label: '自行吸收', hint: '聲望微升', run() { addMod('fuel', 1.6, 60, '油價高漲'); rep(2); return '宣布不漲價，旅客肯定'; } },
        ],
      },
      fuelDown: { kind: 'market', title: '油價下跌', w: 1, gap: 120, text: () => '全球原油供過於求，航空燃油價格走低。', choices: () => [{ label: '太好了', hint: '約 45 天油價偏低', run() { addMod('fuel', .7, 45, '油價走低'); return '燃油成本下降'; } }, { label: '降價回饋旅客', hint: '現金支出換取需求', run() { addMod('fuel', .8, 45, '油價走低'); addMod('demand', 1.12, 30, '回饋促銷'); return '回饋促銷帶動訂位'; } }] },
      festival: {
        kind: 'good', title: '大型盛會', w: 2, gap: 45, cond: () => apRand(), make: () => ({ ap: apRand(), n: pick(['國際馬拉松', '世界博覽會', '電影節', '流行天團巡演', '科技大展', '足球錦標賽', '美食祭']) }),
        text: c => `${city(c.ap)}即將舉辦${c.n}，機位需求大增。`,
        choices: c => [
          { label: '成為官方贊助航空', hint: `花費 ${wan(cost(2e5))}，需求 +60%`, cost: cost(2e5), run() { money(-cost(2e5)); addMod('demand', 1.6, 18, c.n, { ap: c.ap }); rep(2); return `成為${c.n}官方航空`; } },
          { label: '照常營運', hint: '需求 +25%', run() { addMod('demand', 1.25, 14, c.n, { ap: c.ap }); return `${c.n}帶動${city(c.ap)}客流`; } },
        ],
      },
      holiday: { kind: 'good', title: '連假訂位湧入', w: 1.4, gap: 70, text: () => '長假將至，訂位系統流量創新高，客服電話滿線。', choices: () => [{ label: '加開促銷艙位', hint: '全網需求 +20%，10 天', run() { addMod('demand', 1.2, 10, '連假旺季'); return '連假航班幾乎滿座'; } }, { label: '加派客服人力', hint: `花費 ${wan(cost(5e4))}，需求 +12%、聲望上升`, cost: cost(5e4), run() { money(-cost(5e4)); addMod('demand', 1.12, 10, '連假旺季'); rep(2.5); return '客服零等待獲得好評'; } }] },
      pricewar: {
        kind: 'market', title: '對手削價競爭', w: 1.4, gap: 50, cond: () => rtRand(r => K.RV.on(r.a, r.b).length), make: () => { const r = rtRand(r => K.RV.on(r.a, r.b).length); return { r: r.id, ap: r.b, v: K.RV.on(r.a, r.b)[0].v.n }; },
        text: c => { const r = rt(c.r); return `${c.v}在${r ? rn(r) : '你的航線'}推出半價機票，準備搶走你的客人。`; },
        choices: c => [
          { label: '跟進降價', hint: '票價降 15%，保住客源', run() { const r = rt(c.r); if (r) r.fare = +clamp(r.fare * .85, .6, 1.8).toFixed(2); addMod('comp', 1.15, 20, '價格戰', { route: c.r }); return '跟進降價守住市占'; } },
          { label: '主打服務差異', hint: `行銷費 ${wan(cost(8e4))}`, cost: cost(8e4), run() { money(-cost(8e4)); addMod('comp', 1.12, 20, '價格戰', { route: c.r }); rep(1.5); return '高品質形象留住商務客'; } },
          { label: '不予理會', hint: '該航線競爭大增 25 天', run() { addMod('comp', 1.7, 25, '價格戰', { route: c.r }); return '部分旅客轉向對手'; } },
        ],
      },
      rivalExit: { kind: 'good', title: '對手退出航線', w: .6, gap: 80, cond: () => rtRand(r => K.RV.on(r.a, r.b).length), make: () => { const r = rtRand(r => K.RV.on(r.a, r.b).length); return { r: r.id, ap: r.b, v: K.RV.on(r.a, r.b)[0].v.n }; }, text: c => { const r = rt(c.r); return `${c.v}宣布停飛${r ? rn(r) : '一條航線'}，釋出大量客源。`; }, choices: c => [{ label: '接收旅客', hint: '競爭永久降低', run() { const r = rt(c.r); if (r) { r.comp *= .8; for (const x of K.RV.on(r.a, r.b)) if (x.v.n === c.v) x.v.routes = x.v.routes.filter(y => y !== x.r); } return '順利接收對手旅客'; } }] },
      strike: {
        kind: 'people', title: '空服員醞釀罷工', w: 1.3, gap: 120, cond: () => S().planes.length >= 4, text: () => '工會要求提高過夜津貼，否則下週投票罷工。',
        choices: () => [
          { label: '同意加薪', hint: '人事成本 +6%，為期一年', run() { addMod('crew', 1.06, 365, '津貼調整'); rep(2.5); return '勞資達成協議，士氣大振'; } },
          { label: '協商折衷', hint: '六成談成', run() { if (Math.random() < .6) { addMod('crew', 1.025, 365, '津貼調整'); return '折衷方案通過'; } S().planes.forEach(p => { if (p.route) p.until = Math.max(p.until, S().t + 48); }); rep(-5); return '談判破裂，罷工 2 天'; } },
          { label: '強硬拒絕', hint: '罷工機率高', run() { if (Math.random() < .3) return '罷工投票未通過'; S().planes.forEach(p => { if (p.route) p.until = Math.max(p.until, S().t + 72); }); rep(-8); return '全面罷工 3 天'; } },
        ],
      },
      volcano: { kind: 'storm', title: '火山灰雲', w: .8, gap: 200, cond: () => apRand(a => ['CTS', 'HND', 'NRT', 'KIX', 'DPS', 'CGK', 'MNL', 'KEF', 'LHR', 'CPH', 'ANC', 'MEX', 'BOG', 'AKL', 'HNL'].includes(a)), make: () => ({ ap: apRand(a => ['CTS', 'HND', 'NRT', 'KIX', 'DPS', 'CGK', 'MNL', 'KEF', 'LHR', 'CPH', 'ANC', 'MEX', 'BOG', 'AKL', 'HNL'].includes(a)) }), text: c => `${city(c.ap)}附近火山噴發，灰雲升至一萬公尺，會損傷發動機葉片。`, choices: c => [{ label: '暫停該機場航班', hint: '停飛 4 天', run() { addMod('close', 1, 4, '火山灰', { ap: c.ap }); rep(1.5); return `${city(c.ap)}航班因火山灰停飛`; } }, { label: '繞道低空進場', hint: '照飛，但機況快速耗損', run() { S().routes.filter(r => r.a === c.ap || r.b === c.ap).forEach(r => K.fleetOf(r).forEach(p => { p.w.eng = Math.max(20, p.w.eng - 35); })); return '航班維持，但發動機磨損嚴重'; } }] },
      vip: {
        kind: 'good', title: '元首專機包機', w: 1.3, gap: 70, cond: () => S().rep >= 45 && plRand(), make: () => planeCtx(), text: c => `一國代表團想包下 ${c.reg} 出訪，要求落地必須平穩且準時。`,
        choices: c => [
          { label: '親自執飛', hint: '落地 60 分以上獲得全額報酬', game: { wind: 3, gust: 1 } },
          { label: '派資深機長', hint: `固定報酬 ${wan(cost(18e4))}`, run() { money(cost(18e4)); rep(1.5); return `包機任務完成，收入 ${wan(cost(18e4))}`; } },
          { label: '婉拒', hint: '不影響班表', run() { return '已婉拒包機邀請'; } },
        ],
        landed(c, s) { if (s >= 60) { const m = cost(3e5 + s * 5e3); money(m); rep(4); return `落地絲滑，獲得報酬 ${wan(m)}`; } rep(-3); return '落地不夠平穩，對方拒付尾款'; },
      },
      inspect: { kind: 'people', title: '民航局突擊檢查', w: 1.2, gap: 90, text: () => '查核人員抵達維修棚廠，要求調閱全部適航紀錄。', choices: () => [{ label: '全力配合', hint: '結果取決於保養等級', run() { const m = S().policy.maint; if (m === 2 || (m === 1 && Math.random() < .75)) { rep(4); return '檢查全數合格，獲頒飛安獎章'; } const f = cost(m ? 1e5 : 3e5); money(-f); rep(m ? -2 : -6); return `查出缺失，罰款 ${wan(f)}`; } }, { label: '先停飛自查一天', hint: '損失一天營收，保證過關', run() { S().planes.forEach(p => { if (p.route) p.until = Math.max(p.until, S().t + 24); }); rep(2); return '自查後順利通過檢查'; } }] },
      openSky: { kind: 'good', title: '雙邊航權談判', w: 1.1, gap: 70, cond: () => osk().length, make: () => ({ k: pick(osk()) }), text: c => `主管機關即將與對方談判${K.RT.pname(c.k)}航權，想聽聽業者的意見。`, choices: c => [{ label: '出資贊助談判代表團', hint: `花費 ${wan(cost(12e4))}，每日 +8 班`, cost: cost(12e4), run() { money(-cost(12e4)); S().rights[c.k] = (S().rights[c.k] || 0) + 8; return `${K.RT.pname(c.k)}航權每日增加 8 班`; } }, { label: '提供書面建議', hint: '每日 +3 班', run() { S().rights[c.k] = (S().rights[c.k] || 0) + 3; return `${K.RT.pname(c.k)}航權每日增加 3 班`; } }] },
      viral: { kind: 'good', title: '空服員暖心影片爆紅', w: 1.2, gap: 80, text: () => '組員在機上陪迷路的小旅客摺紙飛機，影片一天破千萬觀看。', choices: () => [{ label: '拍成形象廣告', hint: `花費 ${wan(cost(6e4))}，需求 +15%`, cost: cost(6e4), run() { money(-cost(6e4)); addMod('demand', 1.15, 25, '暖心廣告'); rep(3); return '形象廣告引起共鳴'; } }, { label: '低調表揚', hint: '聲望上升', run() { rep(3.5); return '公司內部公開表揚組員'; } }] },
      luggage: { kind: 'people', title: '行李輸送帶當機', w: 1.3, gap: 60, cond: () => apRand(), make: () => ({ ap: apRand(), n: Math.floor(rnd(300, 1400)) }), text: c => `${city(c.ap)}行李系統故障，${c.n} 件行李沒跟上班機。`, choices: () => [{ label: '專車逐件送到府', hint: `花費 ${wan(cost(6e4))}`, cost: cost(6e4), run() { money(-cost(6e4)); rep(2.5); return '行李 24 小時內全數送達'; } }, { label: '請旅客自行領取', hint: '聲望下降', run() { rep(-3.5); return '旅客在社群平台抱怨連連'; } }] },
      bargain: {
        kind: 'market', title: '二手機出清', w: 1.3, gap: 90, cond: () => S().planes.length >= 2, make: () => { const l = K.TYPES.filter(t => t.lv <= S().level); const t = l[Math.max(0, l.length - 1 - Math.floor(rnd(3)))]; return { type: t.id }; },
        text: c => `一家破產航空公司急售一架 ${TY[c.type].name}，機況七成，價格只要新機的 55%。`,
        choices: c => { const p = Math.round(TY[c.type].price * .55) * 1e6; return [{ label: `買下（${wan(p)}）`, hint: '自有飛機，不用付租金', cost: p, run() { S().cash -= p; S().planes.push({ id: S().nid++, type: c.type, own: 'own', cabin: 'std', reg: K.reg(), route: null, at: S().hubs[0], leg: null, until: S().t, cond: 70, born: S().t - 8760 * 6, hrs: 21000, prof: 0, w: { eng: 58, gear: 66, avi: 74, cab: 52 }, aH: 200, cH: 1900 }); return `買下二手 ${TY[c.type].name}`; } }, { label: '跳過', hint: '保留現金', run: () => '' }]; },
      },
      subsidy: { kind: 'good', title: '觀光局開航補助', w: 1, gap: 90, cond: () => apRand(a => AP[a].tour > .7), make: () => ({ ap: apRand(a => AP[a].tour > .7) }), text: c => `${city(c.ap)}觀光局想吸引更多旅客，提供航空公司補助。`, choices: c => [{ label: '領取現金補助', hint: `收入 ${wan(cost(16e4))}`, run() { money(cost(16e4)); return `獲得補助 ${wan(cost(16e4))}`; } }, { label: '換成聯合行銷', hint: '該城市需求 +30%，40 天', run() { addMod('demand', 1.3, 40, '觀光行銷', { ap: c.ap }); return `${city(c.ap)}觀光行銷啟動`; } }] },
      cargo: { kind: 'good', title: '急件貨運訂單', w: 1.2, gap: 60, cond: () => S().planes.some(p => TY[p.type].seats > 250), text: () => '晶片廠需要在 48 小時內把一批設備送到海外，機腹貨艙價格飆漲。', choices: () => [{ label: '全力承接', hint: '貨運收入加倍 12 天', run() { addMod('cargo', 2.2, 12, '急件貨運'); return '機腹貨艙全滿'; } }] },
      virus: { kind: 'storm', title: '區域流感疫情', w: .7, gap: 260, cond: () => apRand(), make: () => ({ region: AP[apRand()].region }), text: c => `${c.region}爆發流感，旅客開始取消行程。`, choices: c => [{ label: '開放免費改票', hint: '需求 -25%，聲望上升', run() { addMod('demand', .75, 30, '流感疫情', { region: c.region }); rep(4); return '免費改票措施獲好評'; } }, { label: '加強客艙消毒', hint: `花費 ${wan(cost(12e4))}，需求僅 -12%`, cost: cost(12e4), run() { money(-cost(12e4)); addMod('demand', .88, 30, '流感疫情', { region: c.region }); return '客艙消毒讓旅客安心'; } }] },
      wedding: { kind: 'people', title: '三萬英尺求婚', w: 1, gap: 100, cond: () => plRand(), make: () => planeCtx(), text: c => `一位旅客想在 ${c.reg} 上用機上廣播求婚，詢問公司能否配合。`, choices: () => [{ label: '全機一起幫忙', hint: `香檳費 1 萬`, run() { money(-1e4); rep(2.5); return '求婚成功，全機掌聲'; } }, { label: '依規定婉拒', hint: '沒有影響', run: () => '婉拒了求婚廣播' }] },
      award: { kind: 'good', title: '入圍年度最佳航空', w: 1, gap: 200, cond: () => S().rep >= 65, text: () => '國際航空評鑑公布入圍名單，你的公司榜上有名。', choices: () => [{ label: '邀評審體驗航班', hint: `花費 ${wan(cost(1e5))}，提高得獎機會`, cost: cost(1e5), run() { money(-cost(1e5)); if (Math.random() < .75) { rep(6); addMod('demand', 1.18, 60, '年度最佳航空'); return '榮獲年度最佳航空！'; } rep(1); return '與大獎擦身而過'; } }, { label: '順其自然', hint: '四成機會', run() { if (Math.random() < .4) { rep(6); addMod('demand', 1.18, 60, '年度最佳航空'); return '榮獲年度最佳航空！'; } return '這次沒有得獎'; } }] },
      runway: { kind: 'people', title: '跑道整修', w: 1, gap: 100, cond: () => apRand(), make: () => ({ ap: apRand() }), text: c => `${city(c.ap)}一條跑道夜間封閉整修，時間帶縮減。`, choices: c => [{ label: '付費保留時間帶', hint: `花費 ${wan(cost(7e4))}`, cost: cost(7e4), run() { money(-cost(7e4)); return '時間帶順利保留'; } }, { label: '接受減班', hint: '該城市需求 -20%，20 天', run() { addMod('demand', .8, 20, '跑道整修', { ap: c.ap }); return `${city(c.ap)}班次受跑道整修影響`; } }] },
    };
  };
  if (typeof module !== 'undefined') module.exports = src; else root.EVENTS_SRC = src;
})(typeof window !== 'undefined' ? window : globalThis);
