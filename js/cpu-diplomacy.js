// cpu-diplomacy.js - CPU国の外交（自分から宣戦布告・同盟の申し込み・停戦）
// （読み込み順は index.html を参照。ultimatum.js / diplomacy-ui.js / cpu.js の後）
//   ・ai: "on" の国 … 国境が接する、弱い国に宣戦布告する／同盟を結ぶ／負けていれば停戦する
//   ・ai: "defense" の国 … 自分からは攻めない。同盟と停戦だけ
//   ・プレイヤーに対しては、宣戦布告・同盟の申し込み・停戦の提案が、ゲーム内ポップアップで届く
//   ・全CPU国を、thinkSec ごとに1回ずつ、順番に考えさせる（一度に全部は処理しない）

const cpuDiploState = { player: null, base: 0, cursor: 0, lastWarAt: -1e12, warSince: {}, proposed: {}, popupOpen: false, forces: null, forcesAt: -1e12 };

function cdCfg() {
    return Object.assign({
        enabled: true, thinkSec: 60, protectSec: 900, minGapSec: 120,
        war: { chance: 0.02, minRatio: 2, maxWars: 1, infamyLimit: 30, tensionMult: 2.5, cbMult: 2, playerMult: 0.7 },
        ally: { chance: 0.12, maxAllies: 3, toPlayerChance: 0.25, proposeCooldownSec: 900, types: { partner: 0.5, defense: 0.35, full: 0.15 } },
        peace: { afterSec: 300, chance: 0.2, loseRatio: 0.8 }
    }, (GAME_CONFIG.cpu || {}).diplomacy || {});
}

function cdForces() {
    const now = GameClock.nowMs();
    if (!cpuDiploState.forces || now - cpuDiploState.forcesAt > 2000) {
        cpuDiploState.forces = (typeof computeForcesByCountry === 'function') ? computeForcesByCountry() : {};
        cpuDiploState.forcesAt = now;
    }
    return cpuDiploState.forces;
}

// 国の戦力（同盟国が守りに来るぶんも、半分だけ数える）
function cdPower(tag) {
    const f = cdForces();
    let p = f[tag] || 0;
    getAllies(tag).forEach(a => { if (getAllianceType(tag, a) !== 'partner') p += 0.5 * (f[a] || 0); });
    return p;
}

function cdAlive(t) { return countriesData[t] && !surrenderedCountries.includes(t) && !(typeof isVassal === 'function' && isVassal(t)); }
function cdWars(tag) { return getWarEnemies(tag).filter(e => isActiveWar(tag, e)); }
function cdNeighbors(tag) {
    const s = new Set(typeof bordersOf === 'function' ? bordersOf(tag) : []);
    ((countriesData[tag] || {}).neighbor || []).forEach(n => s.add(n));
    return Array.from(s).filter(n => n !== tag && cdAlive(n));
}

function cdThink(tag) {
    const cfg = cdCfg(), mode = getAiMode(tag);
    if (mode === 'off' || !cdAlive(tag)) return;
    cdPeace(tag, cfg);
    if (mode === 'on') cdWar(tag, cfg);
    cdAlly(tag, cfg);
}

// ---- 停戦 ----
function cdPeace(tag, cfg) {
    const now = GameClock.nowMs();
    cdWars(tag).forEach(e => {
        const k = relKey(tag, e);
        if (cpuDiploState.warSince[k] == null) cpuDiploState.warSince[k] = now;
        if (now - cpuDiploState.warSince[k] < cfg.peace.afterSec * 1000) return;
        const losing = cdPower(tag) < cdPower(e) * cfg.peace.loseRatio;
        if (Math.random() >= cfg.peace.chance * (losing ? 2.5 : 1)) return;
        if (e === playerCountry) { cdOfferPeace(tag); return; }
        if (getAiMode(e) === 'off' || Math.random() < 0.6) {          // 相手のCPUも、だいたい受ける
            makePeace(tag, e, { silent: true });
            delete cpuDiploState.warSince[k];
            gameFeed(`🕊️ ${countryName(tag)} と ${countryName(e)} が停戦しました`, { flags: [tag, e] });
        }
    });
}

function cdOfferPeace(tag) {
    if (cpuDiploState.popupOpen) return;
    const key = 'peace|' + tag;
    if (GameClock.nowMs() < (cpuDiploState.proposed[key] || 0)) return;
    cpuDiploState.proposed[key] = GameClock.nowMs() + 600 * 1000;
    cpuDiploState.popupOpen = true;
    const done = () => { cpuDiploState.popupOpen = false; };
    gamePopup(`${countryName(tag)} が停戦を申し入れてきました。受け入れますか？`, {
        title: '停戦の提案', flags: [tag],
        buttons: [
            { label: '断る', onClick: done },
            { label: '停戦する', color: '#2e7d32', onClick: () => {
                makePeace(tag, playerCountry, { silent: true });
                warDeclaredCountries = warDeclaredCountries.filter(t => t !== tag);
                gameFeed(`🕊️ ${countryName(tag)} と停戦しました`, { flags: [tag] });
                if (typeof refreshDiplomacyPanel === 'function') refreshDiplomacyPanel(true);
                done();
            } }
        ]
    });
}

// ---- 宣戦布告 ----
function cdWar(tag, cfg) {
    const w = cfg.war, now = GameClock.nowMs();
    if (now - cpuDiploState.base < cfg.protectSec * 1000) return;               // ゲーム開始直後は戦争を始めない
    if (now - cpuDiploState.lastWarAt < cfg.minGapSec * 1000) return;           // 世界で立て続けに戦争が始まらないように
    if (cdWars(tag).length >= w.maxWars) return;
    if (typeof getInfamy === 'function' && getInfamy(tag) >= w.infamyLimit) return;   // 嫌われすぎている国は、もう無茶をしない
    const mine = cdPower(tag);
    if (mine <= 0) return;

    let best = null;
    cdNeighbors(tag).forEach(t => {
        if (isAtWar(tag, t) || isAllied(tag, t)) return;
        if (getRelation(tag, t).noAiWar) return;
        if (typeof worldState !== 'undefined' && worldState.vassal[t] === tag) return;
        const ratio = mine / Math.max(cdPower(t), 800);
        if (ratio < w.minRatio) return;
        let weight = ratio;
        if (getRelation(tag, t).state === 'tension') weight *= w.tensionMult;
        if (typeof hasCasusBelli === 'function' && hasCasusBelli(tag, t)) weight *= w.cbMult;
        if (t === playerCountry) weight *= w.playerMult;
        if (!best || weight > best.weight) best = { t: t, weight: weight };
    });
    if (!best) return;
    if (Math.random() >= Math.min(0.5, w.chance * Math.min(best.weight, 6))) return;

    cpuDiploState.lastWarAt = now;
    declareWar(tag, best.t, { silent: true });
    cpuDiploState.warSince[relKey(tag, best.t)] = now;
    if (best.t === playerCountry) {
        gamePopup(`${countryName(tag)} が我が国に宣戦布告しました！`, { title: '宣戦布告される', flags: [tag, playerCountry] });
    } else {
        gameFeed(`⚔️ ${countryName(tag)} が ${countryName(best.t)} に宣戦布告しました`, { flags: [tag, best.t] });
    }
    if (typeof refreshDiplomacyPanel === 'function') refreshDiplomacyPanel(true);
}

// ---- 同盟 ----
function cdPickType(tag, t, cfg) {
    const common = cdWars(tag).some(e => isAtWar(t, e));      // 共通の敵がいれば、攻守同盟の可能性が高い
    const wts = Object.assign({}, cfg.ally.types);
    if (common) wts.full = (wts.full || 0) * 3;
    const sum = Object.values(wts).reduce((a, b) => a + b, 0);
    let r = Math.random() * sum;
    for (const k of Object.keys(wts)) { r -= wts[k]; if (r <= 0) return k; }
    return 'partner';
}

function cdAffinity(tag, t) {
    // 共通の敵が多い国・自分より弱くない国・緊張していない国と組みたい
    let s = 1;
    cdWars(tag).forEach(e => { if (isAtWar(t, e)) s += 3; });
    getAllies(tag).forEach(a => { if (isAllied(a, t)) s += 1; });
    if (getRelation(tag, t).state === 'tension') s = 0;
    if (typeof getInfamy === 'function') s -= getInfamy(t) / 40;
    return s;
}

function cdAlly(tag, cfg) {
    const a = cfg.ally;
    if (getAllies(tag).length >= a.maxAllies || Math.random() >= a.chance) return;
    const cands = Object.keys(countriesData).filter(t => getAiMode(t) !== 'off' || t === playerCountry)
        .filter(t => t !== tag && cdAlive(t) && !isAllied(tag, t) && !isAtWar(tag, t) && canAlly(tag, t).ok)
        .map(t => ({ t: t, s: cdAffinity(tag, t) })).filter(x => x.s > 0.5);
    if (!cands.length) return;
    // 重みつきで1国を選ぶ
    const sum = cands.reduce((x, c) => x + c.s, 0);
    let r = Math.random() * sum, pick = cands[0];
    for (const c of cands) { r -= c.s; if (r <= 0) { pick = c; break; } }
    const t = pick.t, type = cdPickType(tag, t, cfg);

    if (t === playerCountry) { cdOfferAlliance(tag, type, cfg); return; }
    const acc = Object.assign({ partner: 0.9, defense: 0.6, full: 0.4 }, (GAME_CONFIG.diplomacy || {}).accept || {});
    if (Math.random() < (acc[type] || 0.5)) {
        formAlliance(tag, t, { type: type, silent: true });
        gameFeed(`🤝 ${countryName(tag)} と ${countryName(t)} が${ALLIANCE_TYPES[type].name}を結びました`, { flags: [tag, t] });
        if (typeof refreshDiplomacyPanel === 'function') refreshDiplomacyPanel(true);
    }
}

function cdOfferAlliance(tag, type, cfg) {
    if (cpuDiploState.popupOpen || Math.random() >= cfg.ally.toPlayerChance) return;
    const key = 'ally|' + tag, now = GameClock.nowMs();
    if (now < (cpuDiploState.proposed[key] || 0) || getRelation(tag, playerCountry).state === 'tension') return;
    cpuDiploState.proposed[key] = now + cfg.ally.proposeCooldownSec * 1000;
    cpuDiploState.popupOpen = true;
    const done = () => { cpuDiploState.popupOpen = false; };
    gamePopup(`${countryName(tag)} が${ALLIANCE_TYPES[type].name}を申し込んできました。結びますか？`, {
        title: '同盟の申し込み', flags: [tag],
        buttons: [
            { label: '断る', onClick: () => { addOpinion(tag, -3); done(); } },
            { label: '結ぶ', color: '#2e7d32', onClick: () => {
                if (canAlly(tag, playerCountry).ok) {
                    formAlliance(tag, playerCountry, { type: type, silent: true });
                    addOpinion(tag, 5);
                    gameFeed(`🤝 ${countryName(tag)} と${ALLIANCE_TYPES[type].name}を結びました`, { flags: [tag] });
                } else gameFeed('🚫 いまは同盟を結べません');
                if (typeof refreshDiplomacyPanel === 'function') refreshDiplomacyPanel(true);
                done();
            } }
        ]
    });
}

// ---- 全CPU国を順番に考えさせる ----
GameClock.every(250, () => {
    const cfg = cdCfg();
    if (!cfg.enabled || !countriesData || !playerCountry || typeof getAiMode !== 'function') return;
    if (cpuDiploState.player !== playerCountry) {            // 国を選び直したら、状態を作り直す
        cpuDiploState.player = playerCountry;
        cpuDiploState.base = GameClock.nowMs();
        cpuDiploState.warSince = {}; cpuDiploState.proposed = {}; cpuDiploState.lastWarAt = -1e12; cpuDiploState.popupOpen = false;
    }
    const tags = Object.keys(countriesData).filter(t => getAiMode(t) !== 'off' && cdAlive(t));
    if (!tags.length) return;
    const per = Math.max(1, Math.ceil(tags.length * 250 / (cfg.thinkSec * 1000)));
    for (let i = 0; i < per; i++) {
        cpuDiploState.cursor = (cpuDiploState.cursor + 1) % tags.length;
        try { cdThink(tags[cpuDiploState.cursor]); } catch (e) { console.error('[cpu-diplomacy]', e); }
    }
});
