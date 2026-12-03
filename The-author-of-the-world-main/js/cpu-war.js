// cpu-war.js - ai: "on" の国の攻撃（戦争中の相手を攻める）
// （読み込み順は index.html を参照。cpu.js の後）
//   戦争中の国の領土を、勝てそうなときだけ攻める。まず陸続きの区画、無ければ海を渡って上陸する。
//   （宣戦布告・同盟の判断は、この次の段階で追加する）

function cpuWarThink(tag, own) {
    const enemies = getWarEnemies(tag).filter(e => isActiveWar(tag, e));   // 凍結中の戦線は動かさない
    if (!enemies.length) return null;
    const cfg = GAME_CONFIG.cpu.attack;
    const dcities = own.map(l => l.cityRef).filter(c => c && isDispatchCity(c) && (c.troops || 0) >= cfg.minTroops);
    if (!dcities.length) return null;

    const enemyTroops = l => (l.cityRef ? l.cityRef.troops || 0 : 0);

    // 1) 陸続きの敵区画
    const cand = [], seen = new Set();
    own.forEach(l => (l._adjacentLayers || []).forEach(n => {
        const o = n.feature.properties.owner;
        if (o && o !== tag && enemies.includes(o) && !seen.has(n)) { seen.add(n); cand.push(n); }
    }));
    let best = null;
    cand.forEach(t => {
        const tc = t.getBounds().getCenter(), def = enemyTroops(t);
        dcities.forEach(c => {
            const avail = Math.floor(c.troops * cfg.sendRatio), d = cpuDist(c, tc);
            if (d > cfg.landRange || avail < def * cfg.minRatio) return;
            const score = (avail / Math.max(def, 50)) / (1 + d * 0.1);
            if (!best || score > best.score) best = { score: score, t: t, c: c, avail: avail };
        });
    });
    if (best) {
        cpuAttack(tag, best.c, [best.t], best.avail);
        return `攻撃: ${countryName(best.t.feature.properties.owner)} の ${best.t.feature.properties.name || ''} へ ${best.avail} 名`;
    }
    if (cand.length) return null;   // 陸続きの敵はいるが、勝てそうにない。兵が増えるのを待つ

    // 2) 陸続きの敵がいない → 海を渡る（敵の海岸区画のうち、自軍に近いものへ）
    const near = l => { const c = l.getBounds().getCenter(); return Math.min(...dcities.map(x => cpuDist(x, c))); };
    const eLayers = allWorldLayers.filter(l => enemies.includes(l.feature.properties.owner))
        .map(l => ({ l: l, d: near(l) })).filter(x => x.d <= cfg.seaRange).sort((a, b) => a.d - b.d).slice(0, 25);
    // 上陸には「防衛兵力 × combat.amphibiousTroopMultiplier」が要る。足りないと全滅するので、余裕を見て送る。
    const need = Math.max(cfg.seaMinRatio, GAME_CONFIG.combat.amphibiousTroopMultiplier * 1.15);
    let pick = null;
    for (const x of eLayers) {
        if (!isCoastalLayer(x.l)) continue;
        const tc = x.l.getBounds().getCenter(), def = enemyTroops(x.l);
        const src = dcities.slice().sort((a, b) => cpuDist(a, tc) - cpuDist(b, tc))[0];
        const avail = Math.floor(src.troops * cfg.sendRatio);
        if (avail < Math.max(def, 100) * need) continue;
        // 守りが薄く、近い海岸ほど良い
        const score = (Math.max(def, 100)) * (1 + x.d * 0.05);
        if (!pick || score < pick.score) pick = { score: score, l: x.l, src: src, avail: avail };
    }
    if (pick) {
        cpuAttack(tag, pick.src, [pick.l], pick.avail);
        return `上陸攻撃: ${countryName(pick.l.feature.properties.owner)} の ${pick.l.feature.properties.name || ''} へ ${pick.avail} 名`;
    }
    return null;
}
