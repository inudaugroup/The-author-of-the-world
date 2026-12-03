// cpu.js - CPU（AI）国の行動
// （読み込み順は index.html を参照。tech.js / units.js の後、main.js の前）
//
//   countries.json の "ai" で国ごとに決まる:  "on" | "defence" | "off"（未指定・プレイヤーの国は off）
//   ・defence … 建設・研究・精鋭歩兵の割り振り・国境への兵の集結・奪われた土地の奪還
//   ・on      … defence に加えて、戦争中の相手への攻撃（cpu-war.js）。宣戦布告・同盟は今後追加
//   CPU も プレイヤーと同じルール（建築上限・兵力・技術）で動く。ズルはしない（難易度 hard のときの倍率だけ別）。

const cpuState = {};   // 国タグ → { last: 最後にやったこと, lastBuild: 時刻 }

function getAiMode(tag) {
    if (!tag || tag === playerCountry) return 'off';
    const c = countriesData && countriesData[tag];
    if (!c) return 'off';
    if (typeof isVassal === 'function' && isVassal(tag)) return 'off';   // 属国は自分では動かない
    const v = String(c.ai || 'off').toLowerCase();
    if (v === 'on') return 'on';
    if (v === 'defence' || v === 'defense' || v === 'defensive') return 'defence';
    return 'off';
}

function cpuBonus(tag, key) {
    if (getAiMode(tag) === 'off') return 1;
    const b = GAME_CONFIG.cpu.bonus[GAME_CONFIG.cpu.difficulty] || {};
    return b[key] || 1;
}

// 2国が敵対しているか（戦争中か）。平和・緊張のままの国の国境には、守りを固めない
function cpuHostile(tag, other) {
    return isAtWar(tag, other);
}

function resetCpu() { Object.keys(cpuState).forEach(k => delete cpuState[k]); }

function cpuSt(tag) { return cpuState[tag] || (cpuState[tag] = { last: '（まだ何もしていない）', lastBuild: 0 }); }

function cpuAiCountries() {
    return Object.keys(countriesData || {}).filter(t => getAiMode(t) !== 'off' && !surrenderedCountries.includes(t));
}

function cpuDist(a, b) { return Math.hypot(a.lat - b.lat, a.lng - b.lng); }

function cpuIsBorder(layer, tag) {
    return (layer._adjacentLayers || []).some(n => {
        const o = n.feature.properties.owner;
        return o && o !== tag && cpuHostile(tag, o);
    });
}

// ---- 研究 ----
function cpuResearch(tag) {
    const order = ['infantry_1', 'elite_infantry', 'infantry_2', 'tank', 'auto_rifle', 'fw_' + GAME_CONFIG.cpu.firearm, 'infantry_3', 'infantry_4', 'scout'];
    for (const id of order) {
        const node = getTechNodes().find(n => n.id === id);
        if (node && techStatus(tag, node) === 'ready') { researchTech(id, tag); return `研究: ${node.name}`; }
    }
    return null;
}

// ---- 建設（1回に1つ。比率が目標より足りない種類を建てる） ----
function cpuBuild(tag, own) {
    const cfg = GAME_CONFIG.cpu.build, st = cpuSt(tag), now = GameClock.nowMs();
    if (now - st.lastBuild < cfg.intervalSec * 1000) return null;
    const types = ['military', 'industrial', 'civilian'];
    const cnt = { military: 0, industrial: 0, civilian: 0 };
    let total = 0;
    own.forEach(l => { if (l.cityRef) { ensureCityModel(l.cityRef); types.forEach(t => { const n = getCityCount(l.cityRef, t); cnt[t] += n; total += n; }); } });
    if (total >= own.length * cfg.cityPerDistrict) return null;
    const max = GAME_CONFIG.cities.maxPerArea;
    let type = types[0], worst = 1e9;
    types.forEach(t => { const gap = (total ? cnt[t] / total : 0) - cfg.ratio[t]; if (gap < worst) { worst = gap; type = t; } });

    const free = own.filter(l => !l.cityRef || cityTotal(ensureCityModel(l.cityRef)) < max);
    if (!free.length) return null;
    let pool;
    if (type === 'military') {
        pool = free.filter(l => cpuIsBorder(l, tag));
        if (!pool.length) pool = free;
    } else {
        pool = free.filter(l => !l.cityRef && !cpuIsBorder(l, tag));
        if (!pool.length) pool = free.filter(l => !l.cityRef);
        if (!pool.length) pool = free;
    }
    const layer = pool[Math.floor(Math.random() * pool.length)];
    if (getMoney(tag) < getCityBuildCost(type)) return null;   // お金が足りないときは建てない
    if (!buildCityAt(layer, type, tag)) return null;
    spendMoney(tag, getCityBuildCost(type));
    st.lastBuild = now;
    return `建設: ${getCityTypeName(type)}（${layer.feature.properties.name || ''}）`;
}

// ---- 精鋭歩兵の割り振り ----
function cpuAllocUnits(tag) {
    cpuSetLines(tag);
    cpuTrade(tag);
    const c0 = GAME_CONFIG.cpu, cfg = GAME_CONFIG.units;
    const main = hasTech(tag, 'auto_rifle') ? 'rifle' : (hasTech(tag, 'elite_infantry') ? 'elite' : null);
    const plan = [];   // [兵種, 割合]
    if (hasTech(tag, 'tank')) plan.push(['tank', c0.tankRatio]);
    if (main) plan.push([main, c0.eliteRatio]);
    if (hasTech(tag, 'scout')) plan.push(['scout', c0.scoutRatio]);
    if (!plan.length) return;
    citys.forEach(c => {
        if (c.owner !== tag || !isDispatchCity(c)) return;
        SPECIAL_UNITS.forEach(k => { if (k !== 'tank') c[k] = 0; });   // 戦車は軍需品を使って作ったものなので、ここで消さない
        plan.forEach(([k, r]) => {
            const want = Math.floor((c.troops || 0) * r / cfg[k].cost);
            if (k === 'tank') setCityTanks(tag, c, want); else c[k] = want;   // 戦車は軍需品を使う
        });
    });
}

// ---- 兵を同じ国の都市へ動かす（地図に行軍表示は出さず、距離に応じた時間で到着） ----
function cpuMoveTroops(tag, fromCity, toCity, count) {
    const men = takeUnitsFromCity(fromCity, count);
    const total = menTotal(men);
    if (total <= 0) return 0;
    const ms = Math.min(20000, 3000 + cpuDist(fromCity, toCity) * 4000);
    GameClock.after(ms, () => {
        const dest = (toCity.owner === tag) ? toCity : (fromCity.owner === tag ? fromCity : null);
        if (dest) addUnitsToCity(dest, men);
    });
    return total;
}

function cpuLayerOfCity(city) { return allWorldLayers.find(l => l.cityRef === city) || null; }

// ---- 駐屯軍の帰還: 猶予の半分を過ぎた自国の駐屯軍は、最寄りの軍事都市へ戻す ----
function cpuRecallGarrisons(tag) {
    let n = 0;
    [...garrisonLayers].forEach(layer => {
        const g = layer.garrisons && layer.garrisons[tag];
        if (!g || isGarrisonSafe(layer, g) || g.age < GAME_CONFIG.garrison.graceSec * 0.3) return;
        n += returnGarrisonHome(layer, tag);
    });
    return n > 0 ? `駐屯軍 ${n} 名を帰還` : null;
}

// ---- 防衛: 国境の軍事都市に兵を集める ----
function cpuDefend(tag, own) {
    const cfg = GAME_CONFIG.cpu.defence;
    const borders = own.filter(l => cpuIsBorder(l, tag));
    if (!borders.length) return null;
    const dcities = own.map(l => l.cityRef).filter(c => c && isDispatchCity(c));
    if (dcities.length < 2) return null;
    const bpts = borders.map(l => l.getBounds().getCenter());
    const frontDist = c => Math.min(...bpts.map(p => cpuDist(c, p)));
    const sorted = dcities.slice().sort((a, b) => frontDist(a) - frontDist(b));
    const fronts = sorted.slice(0, cfg.frontGarrisons);
    let moved = 0, n = 0;
    sorted.slice(cfg.frontGarrisons).forEach(c => {
        if (n >= 3 || (c.troops || 0) < cfg.minTroopsToMove) return;
        const dest = fronts.slice().sort((a, b) => cpuDist(c, a) - cpuDist(c, b))[0];
        const sent = cpuMoveTroops(tag, c, dest, Math.floor(c.troops * cfg.moveRatio));
        if (sent > 0) { moved += sent; n++; }
    });
    return moved > 0 ? `防衛: 国境へ ${moved} 名を移動` : null;
}

// 都市から出撃（攻撃）する。targets は敵の区画の配列、count は出す兵力
function cpuAttack(tag, srcCity, targets, count) {
    const srcLayer = cpuLayerOfCity(srcCity);
    const men = takeUnitsFromCity(srcCity, count);
    const total = menTotal(men);
    if (total <= 0 || !targets.length) return 0;
    const per = Math.floor(total / targets.length);
    const totals = targets.map((t, i) => i === 0 ? total - per * (targets.length - 1) : per);
    const mix = mixFromMen(men);
    launchMultiTargetAttack(targets, totals, tag, { lat: srcCity.lat, lng: srcCity.lng }, srcLayer ? [srcLayer] : [], false, targets.map(() => mix));
    return total;
}

// ---- 奪還: 元は自国だった区画を取られたら、隣の軍事都市から取り返しに行く ----
function cpuRetake(tag, own) {
    const cfg = GAME_CONFIG.cpu.defence;
    const lost = allWorldLayers.filter(l => {
        const p = l.feature.properties;
        return p.originalOwner === tag && p.owner !== tag && p.owner && isActiveWar(tag, p.owner) &&
            (l._adjacentLayers || []).some(n => n.feature.properties.owner === tag);
    });
    if (!lost.length) return null;
    const target = lost[Math.floor(Math.random() * lost.length)];
    const tc = target.getBounds().getCenter();
    const cand = own.map(l => l.cityRef).filter(c => c && isDispatchCity(c) && (c.troops || 0) >= cfg.minTroopsToMove)
        .sort((a, b) => cpuDist(a, tc) - cpuDist(b, tc))[0];
    if (!cand) return null;
    const defenders = (target.cityRef ? target.cityRef.troops || 0 : 0);
    const send = Math.floor(cand.troops * cfg.retakeSendRatio);
    if (send < defenders * cfg.retakeMinRatio) return null;   // 勝てそうにないときは待つ
    cpuAttack(tag, cand, [target], send);
    return `奪還: ${target.feature.properties.name || ''} へ ${send} 名`;
}

// ---- 1国ぶんの思考 ----
function cpuThink(tag) {
    const own = allWorldLayers.filter(l => l.feature.properties.owner === tag);
    if (!own.length) return;
    const st = cpuSt(tag);
    const did = [];
    const add = r => { if (r) did.push(r); };
    add(cpuResearch(tag));
    add(cpuBuild(tag, own));
    cpuAllocUnits(tag);
    add(cpuRecallGarrisons(tag));
    add(cpuDefend(tag, own));
    add(cpuRetake(tag, own));
    if (getAiMode(tag) === 'on' && typeof cpuWarThink === 'function') add(cpuWarThink(tag, own));
    if (did.length) st.last = did.join(' / ');
}

let cpuCursor = 0;
function cpuTick() {
    if (!GAME_CONFIG.cpu.enabled || !playerCountry || !adjacencyGraphReady || allWorldLayers.length === 0) return;
    const list = cpuAiCountries();
    if (!list.length) return;
    const perTick = Math.max(1, Math.ceil(list.length / GAME_CONFIG.cpu.thinkCycleSec));
    for (let i = 0; i < perTick; i++) {
        cpuCursor = (cpuCursor + 1) % list.length;
        try { cpuThink(list[cpuCursor]); } catch (e) { console.error('[cpu] ' + list[cpuCursor], e); }
    }
}
GameClock.every(1000, cpuTick);

// ---- チートコマンド debug 用: 国の状況 ----
function cpuDebugLine(tag, detail) {
    const c = countriesData[tag];
    const st = cpuSt(tag);
    let m = 0, ind = 0, civ = 0, ct = 0, troops = 0;
    citys.forEach(x => { if (x.owner === tag) { ensureCityModel(x); m += getCityCount(x, 'military'); ind += getCityCount(x, 'industrial'); civ += getCityCount(x, 'civilian'); troops += x.troops || 0; ct++; } });
    const land = allWorldLayers.filter(l => l.feature.properties.owner === tag).length;
    const t = getTechState(tag);
    const head = `${tag} ${c.name} [ai:${getAiMode(tag)}${surrenderedCountries.includes(tag) ? '/降伏' : ''}] 領土${land} 人口${Math.floor(c.population || 0).toLocaleString()} 兵力${Math.floor(troops).toLocaleString()}/${(c.maxArmy || 0).toLocaleString()} 都市${ct}(⚔${m}/🏭${ind}/🏙${civ}) 研究${Math.floor(t.points)}P 歩兵×${getInfantryMult(tag)}${hasTech(tag, 'elite_infantry') ? ' 精鋭○' : ''}`;
    let diplo = '';
    if (typeof cpuDiploText === 'function') diplo = cpuDiploText(tag);
    return head + (diplo ? ' ' + diplo : '') + (detail ? `\n    最後の行動: ${st.last}` : '');
}
