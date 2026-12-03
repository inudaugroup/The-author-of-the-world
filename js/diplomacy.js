// diplomacy.js - 国と国の関係（平和 / 緊張 / 戦争）
// （読み込み順は index.html を参照。cpu.js より前）
//
//   ・戦争中の国どうしだけが、CPU の攻撃・防衛の対象になる
//   ・初期関係は data/diplomacy.json（読めなければ config.js の diplomacy.initial）
//   ・同盟は今後ここに追加する

// 同盟の種類
//   partner … パートナーシップ協定: 参戦しない。戦争中の相手に支援が届く。軍の駐屯はできない
//   defense … 防衛同盟: 相手が攻められたら参戦して守る。互いの領土に軍が入れる（放浪混乱にならない）
//   full    … 攻守同盟: 相手が攻められても、相手が攻めても、一緒に参戦する。互いの領土に軍が入れる
const ALLIANCE_TYPES = {
    partner: { name: 'パートナーシップ協定', basing: false, joinDefence: false, joinAttack: false },
    defense: { name: '防衛同盟',             basing: true,  joinDefence: true,  joinAttack: false },
    full:    { name: '攻守同盟',             basing: true,  joinDefence: true,  joinAttack: true }
};

const diplomacy = { rel: {}, alliances: {}, applied: false, loaded: null, loadedAlliances: null };

function relKey(a, b) { return a < b ? a + '|' + b : b + '|' + a; }

function loadDiplomacyData() {
    const cfg = GAME_CONFIG.diplomacy || {};
    if (!cfg.file) return;
    fetch(cfg.file)
        .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
        .then(j => {
            if (Array.isArray(j.relations)) {
                diplomacy.loaded = j.relations;
                if (Array.isArray(j.alliances)) diplomacy.loadedAlliances = j.alliances;
                if (diplomacy.applied) applyInitialRelations();   // すでに始まっていたら入れ直す
                console.log(`[diplomacy] ${cfg.file} を読み込みました（初期関係 ${j.relations.length} 件）`);
            }
        })
        .catch(e => console.warn(`[diplomacy] ${cfg.file} を読み込めませんでした（config.js の初期値を使います）: ${e.message}`));
}
loadDiplomacyData();

function applyInitialRelations() {
    diplomacy.rel = {};
    diplomacy.alliances = {};
    (diplomacy.loaded || GAME_CONFIG.diplomacy.initial || []).forEach(r => {
        if (!countriesData[r.a] || !countriesData[r.b]) return;   // ゲームにない国は無視
        diplomacy.rel[relKey(r.a, r.b)] = { state: r.state, noAiWar: !!r.noAiWar, frozen: !!r.frozen };
    });
    (diplomacy.loadedAlliances || GAME_CONFIG.diplomacy.alliances || []).forEach(r => {
        if (!countriesData[r.a] || !countriesData[r.b]) return;
        const type = ALLIANCE_TYPES[r.type] ? r.type : 'defense';   // 種類を書いていない同盟は防衛同盟
        diplomacy.alliances[relKey(r.a, r.b)] = { type: type, basing: ALLIANCE_TYPES[type].basing };
    });
    diplomacy.applied = true;
}

function ensureDiplomacy() {
    if (!diplomacy.applied && countriesData && Object.keys(countriesData).length) applyInitialRelations();
}

function resetDiplomacy() {
    diplomacy.rel = {};
    diplomacy.alliances = {};
    diplomacy.applied = false;
}

function getRelation(a, b) {
    ensureDiplomacy();
    return diplomacy.rel[relKey(a, b)] || { state: 'peace' };
}

function isAtWar(a, b) {
    return !!a && !!b && a !== b && getRelation(a, b).state === 'war';
}

// 戦線が凍結されている戦争か（プレイヤーが手を出すまで、CPUどうしは攻め合わない）
function isFrozenWar(a, b) {
    return isAtWar(a, b) && !!getRelation(a, b).frozen;
}

// 実際に戦闘が動く戦争か
function isActiveWar(a, b) {
    return isAtWar(a, b) && !getRelation(a, b).frozen;
}

// プレイヤーが target（または、その同盟国）に手を出したら、関係する凍結を解く
function thawRelatedWars(target) {
    ensureDiplomacy();
    let thawed = false;
    Object.keys(diplomacy.rel).forEach(k => {
        const r = diplomacy.rel[k];
        if (r.state !== 'war' || !r.frozen) return;
        const [x, y] = k.split('|');
        if (target === x || target === y || isAllied(target, x) || isAllied(target, y)) {
            r.frozen = false; thawed = true;
            console.log(`[diplomacy] ${x} ↔ ${y} の戦線が動き出しました`);
            showBattleToast(`🔥 ${countryName(x)} と ${countryName(y)} の戦線が動き出しました！`);
        }
    });
    return thawed;
}

// ---- 同盟 ----
function isAllied(a, b) {
    ensureDiplomacy();
    return !!a && !!b && a !== b && !!diplomacy.alliances[relKey(a, b)];
}

function getAllies(tag) {
    ensureDiplomacy();
    const out = [];
    Object.keys(diplomacy.alliances).forEach(k => {
        const [x, y] = k.split('|');
        if (x === tag) out.push(y); else if (y === tag) out.push(x);
    });
    return out;
}

// 同盟を結べるか。countries.json の noAlliance:true の国は、allianceExceptions に書いた国としか結べない
function canAlly(a, b) {
    if (!countriesData[a] || !countriesData[b] || a === b) return { ok: false, reason: '国が不正です' };
    if (isAtWar(a, b)) return { ok: false, reason: '戦争中の国とは同盟できません' };
    for (const [x, y] of [[a, b], [b, a]]) {
        const c = countriesData[x];
        if (c.noAlliance && !(c.allianceExceptions || []).includes(y)) {
            return { ok: false, reason: `${countryName(x)} は同盟を結べない国です（例外: ${(c.allianceExceptions || []).join(',') || 'なし'}）` };
        }
    }
    return { ok: true };
}

function formAlliance(a, b, opts) {
    opts = opts || {};
    const chk = canAlly(a, b);
    if (!chk.ok) return chk;
    const type = ALLIANCE_TYPES[opts.type] ? opts.type : 'defense';
    diplomacy.alliances[relKey(a, b)] = { type: type, basing: ALLIANCE_TYPES[type].basing };
    if (!opts.silent) showBattleToast(`🤝 ${countryName(a)} と ${countryName(b)} が${ALLIANCE_TYPES[type].name}を結びました`);
    return { ok: true };
}

function getAllianceType(a, b) {
    ensureDiplomacy();
    const al = diplomacy.alliances[relKey(a, b)];
    return al ? (al.type || 'defense') : null;
}

function breakAlliance(a, b) {
    if (!isAllied(a, b)) return false;
    delete diplomacy.alliances[relKey(a, b)];
    return true;
}

// host の領土に guest の軍が駐屯できるか（自国、または基地権のある同盟国）
function hasBasing(host, guest) {
    if (!host || !guest) return false;
    if (host === guest) return true;
    ensureDiplomacy();
    const al = diplomacy.alliances[relKey(host, guest)];
    if (typeof isOccupiedBy === 'function' && isOccupiedBy(host, guest)) return true;   // 武装解除・進駐を受け入れた国
    return !!al && ALLIANCE_TYPES[al.type || 'defense'].basing;
}

// ---- 同盟国の参戦 ----
//   victim が攻められたら、victim の防衛同盟・攻守同盟の国が（確率で）aggressor に参戦する。
//   aggressor が攻めたときは、aggressor の攻守同盟の国が（確率で）victim に参戦する。
function allianceJoinWars(aggressor, victim) {
    const cfg = GAME_CONFIG.diplomacy.join || { defense: 0.8, full: 0.95 };
    const tryJoin = (ally, enemy, owner, why) => {
        if (ally === enemy || ally === owner || isAtWar(ally, enemy) || surrenderedCountries.includes(ally)) return;
        if (isAllied(ally, enemy)) return;   // 敵ともつながっている国は参戦しない
        const type = getAllianceType(ally, owner);
        if (Math.random() >= (cfg[type] || 0)) {
            console.log(`[diplomacy] ${ally} は ${owner} の${why}に参戦しませんでした`);
            return;
        }
        declareWar(ally, enemy, { silent: true, noJoin: true });
        console.log(`[diplomacy] ${ally} が ${owner} との${ALLIANCE_TYPES[type].name}で ${enemy} に参戦`);
        if (ally === playerCountry || enemy === playerCountry || owner === playerCountry) {
            showBattleToast(`🤝 ${countryName(ally)} が ${countryName(owner)} の${why}で ${countryName(enemy)} に参戦しました！`);
        }
    };
    getAllies(victim).forEach(ally => {
        if (ALLIANCE_TYPES[getAllianceType(ally, victim)].joinDefence) tryJoin(ally, aggressor, victim, '防衛');
    });
    getAllies(aggressor).forEach(ally => {
        if (ALLIANCE_TYPES[getAllianceType(ally, aggressor)].joinAttack) tryJoin(ally, victim, aggressor, '攻撃');
    });
}

// ---- パートナーシップ協定の支援 ----
//   戦争中の国に、協定国から一定間隔で研究ポイントと兵力が届く
GameClock.every((GAME_CONFIG.diplomacy.partnerSupport && GAME_CONFIG.diplomacy.partnerSupport.intervalSec || 60) * 1000, () => {
    if (!countriesData || !diplomacy.applied) return;
    const cfg = GAME_CONFIG.diplomacy.partnerSupport || { researchPoints: 2, troops: 100 };
    Object.keys(diplomacy.alliances).forEach(k => {
        if (diplomacy.alliances[k].type !== 'partner') return;
        const [x, y] = k.split('|');
        [[x, y], [y, x]].forEach(([receiver, giver]) => {
            if (surrenderedCountries.includes(giver) || surrenderedCountries.includes(receiver)) return;
            if (!getWarEnemies(receiver).some(e => isActiveWar(receiver, e))) return;
            const t = getTechState(receiver);
            if (t) t.points += cfg.researchPoints;
            const base = (citys || []).filter(c => c.owner === receiver && typeof isDispatchCity === 'function' && isDispatchCity(c))
                .sort((p, q) => (p.troops || 0) - (q.troops || 0))[0];
            if (base) base.troops = (base.troops || 0) + cfg.troops;
        });
    });
});

function getWarEnemies(tag) {
    ensureDiplomacy();
    const out = [];
    Object.keys(diplomacy.rel).forEach(k => {
        const r = diplomacy.rel[k];
        if (r.state !== 'war') return;
        const [x, y] = k.split('|');
        if (x === tag) out.push(y); else if (y === tag) out.push(x);
    });
    return out.filter(t => countriesData[t] && !surrenderedCountries.includes(t));
}

function countryName(tag) { return (countriesData[tag] && countriesData[tag].name) || tag; }

// 宣戦布告（戦争状態にする）。すでに戦争なら false
function declareWar(a, b, opts) {
    opts = opts || {};
    if (!countriesData[a] || !countriesData[b] || a === b) return false;
    if (isAtWar(a, b)) return false;
    const old = getRelation(a, b);
    breakAlliance(a, b);   // 宣戦布告すると同盟は解消
    diplomacy.rel[relKey(a, b)] = { state: 'war', noAiWar: !!old.noAiWar, aggressor: a, frozen: false };
    if (a === playerCountry) thawRelatedWars(b);   // プレイヤーが手を出した相手に関わる凍結戦線は動き出す
    if (typeof ultimatumOnWar === 'function') ultimatumOnWar(a, b);
    if (!opts.noInfamy && !opts.noJoin && typeof onWarDeclared === 'function') onWarDeclared(a, b);   // 嫌われ度（参戦した国は上がらない）
    if (!opts.noJoin) allianceJoinWars(a, b);       // 同盟国の参戦（参戦した国の同盟国は、さらには参戦しない）
    console.log(`[diplomacy] ${a} が ${b} に宣戦布告（戦争）`);
    if (!opts.silent) showBattleToast(`⚔️ ${countryName(a)} が ${countryName(b)} に宣戦布告しました！`);
    return true;
}

function makePeace(a, b, opts) {
    opts = opts || {};
    if (!isAtWar(a, b)) return false;
    diplomacy.rel[relKey(a, b)] = { state: 'peace' };
    if (typeof cancelAdvancesBetween === 'function') cancelAdvancesBetween(a, b);   // 進軍中の部隊は、すぐ引き揚げる
    console.log(`[diplomacy] ${a} と ${b} が停戦（平和）`);
    if (!opts.silent) showBattleToast(`🕊️ ${countryName(a)} と ${countryName(b)} が停戦しました`);
    return true;
}

// 国タグ、または国名（一部でも可）から国タグを探す
function resolveCountryTag(s) {
    if (!s) return null;
    const up = String(s).toUpperCase();
    if (countriesData[up]) return up;
    const low = String(s).toLowerCase();
    const hit = Object.keys(countriesData).filter(t => (countriesData[t].name || '').toLowerCase().includes(low));
    return hit.length === 1 ? hit[0] : null;
}

function cpuDiploText(tag) {
    ensureDiplomacy();
    const war = getWarEnemies(tag), ten = [];
    Object.keys(diplomacy.rel).forEach(k => {
        const r = diplomacy.rel[k]; if (r.state !== 'tension') return;
        const [x, y] = k.split('|'); if (x === tag) ten.push(y); else if (y === tag) ten.push(x);
    });
    const parts = [];
    const al = getAllies(tag);
    if (al.length) parts.push('同盟:' + al.join(','));
    if (war.length) parts.push('戦争:' + war.join(','));
    if (ten.length) parts.push('緊張:' + ten.join(','));
    return parts.join(' ');
}
