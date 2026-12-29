// 主線劇情：角色、章節與目標。
(function (root) {
  const CAST = {
    shen: { n: '沈若嵐', role: '營運長', look: { hair: 'bob', hc: '#1f1a1c', sk: '#f4d0b5', suit: '#17346b', f: 1, wings: 1 } },
    qin: { n: '秦守義', role: '機務長', look: { hair: 'short', hc: '#8b8f94', sk: '#d9a67c', suit: '#c8541f', beard: 1, vest: 1 } },
    fang: { n: '方以晴', role: '商務總監', look: { hair: 'long', hc: '#4b2a1e', sk: '#f6d5bd', suit: '#8d2349', f: 1 } },
    luo: { n: '羅致遠', role: '極光聯合航空 執行長', look: { hair: 'side', hc: '#2b2b30', sk: '#ecc4a1', suit: '#20242b', glasses: 1 } },
  };
  const src = K => {
    const { AP, TY } = K, S = () => K.S;
    const G = (id, t, tip, r, go, ok) => ({ id, t, tip, r, go, ok });
    const CH = [
      { id: 1, n: '初航', scene: 'gate', intro: [['shen', `歡迎加入，總裁。我是營運長沈若嵐。公司現在有的，是一筆資金、一個時間帶，還有很多質疑的聲音。`], ['shen', '先挑一架飛機，選條航線飛起來。維修、人員和航材我請各部門主管先代管，等你站穩了再親自接手。'], ['luo', '又一家新航空公司？天空很擠，祝你們撐得過第一個冬天。']],
        goals: [G('route', '開闢第一條航線', '點下方「開航線」，選推薦航線即可', 5e5, 'new', () => S().routes.length > 0), G('watch', '跟飛一架自家飛機', '在機隊點選飛機，再按「跟飛」', 5e5, 'fleet', () => S().flags.watch), G('livery', '設計專屬塗裝', '點左上角公司，進入塗裝設計', 5e5, 'livery', () => S().flags.livery), G('hall', '到機場大廳走走', '地圖右下角「機場大廳」', 5e5, 'hall', () => S().flags.hall), G('three', '擁有 3 架飛機', '租機需 3 個月押金', 1e6, 'market', () => S().planes.length >= 3), G('land', '親手降落一次，拿到 60 分', '飛機頁面，按「手動降落」', 1e6, 'land', () => S().landings.best >= 60)] },
      { id: 2, n: '落地生根', scene: 'hangar', intro: [['qin', '我是機務長老秦。總裁，飛機是會老的。發動機、起落架、航電，每飛一趟就磨掉一點。'], ['qin', '現在檢查全靠外包，貴一倍、慢一倍。蓋我們自己的維修基地吧，順便進機庫親眼看看飛機。'], ['fang', '商務這邊也有好消息，旅行社開始打電話來了。包位能保證載客率，但價格要自己談，別急著答應第一口價。']],
        goals: [G('inspect', '進機庫檢查一架飛機', '飛機頁面，按「進機庫」', 5e5, 'fleet', () => S().flags.inspect), G('base1', '設立第一座維修基地', '後勤頁面，選擇樞紐後興建', 1.5e6, 'ops', () => Object.keys(S().ops.bases).length > 0), G('agency', '簽下一份旅行社包位合約', '合作頁面，回應旅行社的邀約', 1.5e6, 'biz', () => S().flags.deal_block), G('job', '準時完成一張急單', '大廳的旅行社櫃台接單', 2e6, 'hall', () => S().flags.job), G('r5', '經營 5 條航線', '同一樞紐的航線會互相帶來轉機客', 2e6, 'new', () => S().routes.length >= 5), G('lv2', '升格區域航空', '累計載客 8 萬人次', 3e6, 'company', () => S().level >= 2)] },
      { id: 3, n: '跨越海洋', scene: 'sky', intro: [['shen', '區域市場已經坐穩。下一步是海的另一邊，那裡是廣體機和商務艙的戰場。'], ['fang', '長程線的利潤在前艙。調整客艙配置，再談一家好的空廚，商務客才會留下來。'], ['qin', '廣體機一次 C 檢要停好幾天，用掉的航材也是兩倍。先把供應商談好，別等停機待料才來找我。']],
        goals: [G('supply', '和一家供應商簽約', '合作頁面，供應商分頁', 2e6, 'biz', () => S().flags.deal_sup), G('m3', '30 天獲利達 300 萬', '檢查航線票價與載客率', 3e6, 'routes', () => K.month() >= 3e6), G('right', '取得一項新航權', '商務頁面，航權時段分頁', 3e6, 'rights', () => S().flags.right), G('gold', '讓一條航線達成黃金班表', '商務 → 航權，依建議換購時段', 3e6, 'rights', () => S().routes.some(r => K.gold(r))), G('hub2', '設立第二樞紐', '在地圖點機場，設為樞紐', 4e6, 'map', () => S().hubs.length >= 2), G('wide', '引進第一架廣體機', '升到國際航空後解鎖', 6e6, 'market', () => S().planes.some(p => TY[p.type].seats > 250)), G('long', '開闢 8,000 公里以上航線', '需要 A321XLR 以上機型', 8e6, 'new', () => S().routes.some(r => K.dist(r.a, r.b) >= 8000))] },
      { id: 4, n: '風暴', scene: 'storm', start: 'storm', intro: [['luo', '你們飛得比我想的遠。可惜，天氣要變了。從今天起，你的每一條主力航線，極光都會用半價跟你飛。'], ['fang', '他不是開玩笑，極光的促銷已經上架了。單靠票價贏不了，我們得綁住企業客戶。'], ['qin', '還有更糟的。原廠剛發布適航指令，全球同型發動機都要加檢。撐過去，靠的是平時的底子。'], ['shen', '準點、安全、信任。這三樣他砸錢也買不到。']],
        goals: [G('beat', '逼退一家對手', '在交戰航線用票價、廣告或加班次取勝', 5e6, 'rivals', () => S().flags.beat), G('corp', '簽下一份企業差旅合約', '準點率夠高，企業才會上門', 5e6, 'biz', () => S().flags.deal_corp), G('otp', '準點率達到 88%', '改善保養、地勤與人力', 5e6, 'ops', () => S().otp >= 88 && S().routes.length > 3), G('base2', '擁有一座維修機庫', '升級維修基地到第 2 級', 6e6, 'ops', () => Object.values(S().ops.bases).some(l => l >= 2)), G('rep', '聲望達到 70', '服務、空廚與準點都會影響', 6e6, 'company', () => S().rep >= 70), G('f15', '機隊達到 15 架', '用獲利持續擴張', 12e6, 'market', () => S().planes.length >= 15)] },
      { id: 5, n: '天空之巔', scene: 'sky', intro: [['luo', '我承認看走眼了。董事會要我提合併案，條件是你的品牌消失。'], ['shen', '總裁，我的建議是反過來。我們買下他。'], ['fang', '蒼穹聯盟也願意見面了。站上這張桌子，我們就不再是挑戰者。'], ['qin', '不管飛多高，每一架飛機回家時，機庫的燈都亮著。去吧。']],
        goals: [G('ally', '加入航空聯盟', '聲望 55 以上會收到邀請', 15e6, 'biz', () => S().flags.deal_ally), G('queen', '引進 747-8 或 A380', '國家旗艦等級解鎖', 25e6, 'market', () => S().planes.some(p => TY[p.type].lv === 5)), G('base3', '建成大修中心', '維修基地升到第 3 級', 20e6, 'ops', () => Object.values(S().ops.bases).some(l => l >= 3)), G('stake', '取得一家對手過半股權', '公司頁面，全球排名', 30e6, 'company', () => S().rivals.some(r => (r.own || 0) > 50)), G('top', '公司估值登上第一', '公司頁面可看排行榜', 50e6, 'company', () => K.rank()[0].me)] },
    ], END = [['luo', '從今天起，天空的第一名換人了。恭喜。'], ['qin', '老秦修了一輩子飛機，沒想過能看到這一天。'], ['shen', '總裁，下一班飛機十分鐘後起飛。我們一起去看吧。']];
    const ch = () => CH[S().story.ch], goal = () => ch()?.goals.find(g => !S().goals.includes(g.id));
    function check() { const c = ch(); if (!c) return null; const g = c.goals.find(g => !S().goals.includes(g.id) && g.ok()); if (!g) return null; S().goals.push(g.id); S().cash += g.r; K.addNews(`達成目標：${g.t}`, 'good'); K.emit('goal', g); return g; }
    function next() { const c = ch(); if (!c || c.goals.some(g => !S().goals.includes(g.id))) return null; S().story.ch++; const n = ch(); if (n?.start === 'storm') { K.addMod('comp', 1.5, 40, '極光價格戰'); for (const p of S().planes) p.w.eng = Math.max(20, p.w.eng - 25); } return n || 'end'; }
    return { CAST, CH, END, ch, goal, check, next };
  };
  if (typeof module !== 'undefined') module.exports = src; else root.STORY_SRC = src;
})(typeof window !== 'undefined' ? window : globalThis);
