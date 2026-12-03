// ultimatum.js - 最後通告と嫌われ度
// （読み込み順は index.html を参照。diplomacy.js・market.js・production.js の後）
//
// ■ 嫌われ度（0〜100、国ごと）
//   ・宣戦布告すると上がる。最後通告を断られたあとの開戦（口実あり）は、上がり方が小さい
//   ・時間がたつと少しずつ下がる
//   ・warThreshold 以上: 国境が接するCPU国が、その国に宣戦布告してくることがある
//   ・banThreshold 以上: 国際市場から追い出される（unbanThreshold を下回ると復帰）
// ■ 最後通告（プレイヤーが外交画面から出す。相手が受ける確率は config.js の ultimatum）
//   annex  … 全土併合: 相手の全土を自国に併合
//   tribute… 朝貢: 相手が作る軍需品・市場品の一部（tributeShare）が自国に無料で届く
//   disarm … 武装解除と軍の進駐: 相手の軍が0になり、同盟なしで自国軍が相手の領土に駐屯できる
//   vassal … 政治を軍に任せよ: 属国化。領土の色が自国の色になり、攻守同盟になる。相手はCPUとして動かなくなる
//   断られると「開戦の口実」ができる（一定時間）。口実がある宣戦布告は嫌われ度が少なくて済む

const worldState = { infamy: {}, cb: {}, tribute: {}, occupied: {}, vassal: {}, origColor: {}, cooldown: {}, opinion: {}, trust: {} };

const ULTIMATUMS = {
    annex:   { name: '全土併合',             icon: '🏴', desc: '相手の全土を併合する' },
    tribute: { name: '朝貢',                 icon: '💰', desc: '相手の 🪖・🏪 の一部を無料で受け取る' },
    disarm:  { name: '武装解除と軍の進駐',   icon: '🪖', desc: '相手の軍を0にし、同盟なしで自国軍が駐屯できる' },
    vassal:  { name: '政治を軍に任せよ',     icon: '👑', desc: '属国化。領土の色が自国の色になる' }
};

function ultCfg() { return GAME_CONFIG.ultimatum; }
function infamyCfg() { return GAME_CONFIG.infamy; }

// ---------- 嫌われ度 ----------
function getInfamy(tag) { return worldState.infamy[tag] || 0; }
function addInfamy(tag, v) { worldState.infamy[tag] = Math.max(0, Math.min(100, getInfamy(tag) + v)); }

function hasCasusBelli(a, b) { const t = worldState.cb[a + '|' + b]; return !!t && t > GameClock.nowMs(); }
function giveCasusBelli(a, b) { worldState.cb[a + '|' + b] = GameClock.nowMs() + ultCfg().casusBelliSec * 1000; }

// declareWar から呼ばれる
function onWarDeclared(a, b) {
    const cfg = infamyCfg(), cb = hasCasusBelli(a, b);
    addInfamy(a, cb ? cfg.withCasusBelli : cfg.noCasusBelli);
    delete worldState.cb[a + '|' + b];
    if (a === playerCountry) showBattleToast(`😠 嫌われ度 +${cb ? cfg.withCasusBelli : cfg.noCasusBelli}（現在 ${Math.round(getInfamy(a))}）` + (cb ? '　開戦の口実があったので少なくて済みました' : ''));
}

// その国と国境が接している国のタグ
function bordersOf(tag) {
    const out = new Set(), g = countryMapLayers[tag];
    if (!g) return out;
    g.eachLayer(l => {
        (l._adjacentLayers || []).forEach(n => {
            const o = n.feature && n.feature.properties && n.feature.properties.owner;
            if (o && o !== tag) out.add(o);
        });
    });
    return out;
}

GameClock.onDay(() => {
    const cfg = infamyCfg();
    Object.keys(worldState.infamy).forEach(tag => {
        addInfamy(tag, -cfg.decayPerDay);
        const v = getInfamy(tag);
        if (v >= cfg.banThreshold && !isMarketBanned(tag)) {
            setMarketBanned(tag, true);
            if (tag === playerCountry) showBattleToast('🚫 嫌われ度が高すぎて、🏪 から追い出されました！');
        } else if (v < cfg.unbanThreshold && isMarketBanned(tag)) {
            setMarketBanned(tag, false);
            if (tag === playerCountry) showBattleToast('🏪 に復帰しました');
        }
    });
});

// 嫌われ者には、近くの（CPUの）国が宣戦布告してくる
GameClock.every(infamyCfg().checkSec * 1000, () => {
    const cfg = infamyCfg();
    if (!countriesData || typeof getAiMode !== 'function') return;
    Object.keys(worldState.infamy).forEach(tag => {
        if (getInfamy(tag) < cfg.warThreshold || surrenderedCountries.includes(tag)) return;
        bordersOf(tag).forEach(n => {
            if (getAiMode(n) !== 'on' || surrenderedCountries.includes(n) || isAtWar(n, tag) || isAllied(n, tag)) return;
            if (worldState.vassal[n] || worldState.vassal[tag] === n) return;
            if (getRelation(n, tag).noAiWar) return;
            if (Math.random() >= cfg.neighborWarChance) return;
            declareWar(n, tag, { silent: true, noInfamy: true });
            showBattleToast(`😠 ${countryName(n)} が、嫌われ者の ${countryName(tag)} に宣戦布告しました！`);
        });
    });
});

// ---------- 最後通告 ----------
function isVassal(tag) { return !!worldState.vassal[tag]; }
function vassalMaster(tag) { return worldState.vassal[tag] || null; }
function tributeMaster(tag) { return worldState.tribute[tag] || null; }
function isOccupiedBy(host, guest) { return worldState.occupied[host] === guest; }

function ultimatumBlocked(me, tag) {
    if (!countriesData[tag] || surrenderedCountries.includes(tag)) return '相手の国は存在しません';
    if (isAtWar(me, tag)) return '戦争中の国には出せません';
    if (isVassal(tag)) return 'すでに属国です';
    return null;
}

function ultimatumCooldownLeft(tag) {
    const t = worldState.cooldown[tag];
    return t ? Math.max(0, Math.ceil((t - GameClock.nowMs()) / 1000)) : 0;
}

function recolorCountry(tag, color) {
    countriesData[tag].color = color;
    Object.keys(countryMapLayers).forEach(k => {
        countryMapLayers[k].eachLayer(l => {
            const p = l.feature && l.feature.properties;
            if (!p || p.owner !== tag) return;
            p.ownerColor = color;
            if (l.setStyle) l.setStyle({ fillColor: color, fillOpacity: 0.5 });
            if (typeof refreshCityVisual === 'function') refreshCityVisual(l);
        });
    });
}

function applyUltimatum(me, tag, kind) {
    const name = countryName(tag);
    if (kind === 'annex') {
        surrenderCountry(tag, me, 'annex');
    } else if (kind === 'tribute') {
        worldState.tribute[tag] = me;
        showBattleToast(`💰 ${name} が朝貢を受け入れました。生産物の一部が毎秒届きます`);
    } else if (kind === 'disarm') {
        (citys || []).forEach(c => {
            if (c.owner !== tag) return;
            c.troops = 0;
            SPECIAL_UNITS.forEach(k => { c[k] = 0; });
        });
        worldState.occupied[tag] = me;
        showBattleToast(`🪖 ${name} は武装解除し、軍の進駐を受け入れました。軍は0になりました`);
    } else if (kind === 'vassal') {
        worldState.vassal[tag] = me;
        if (!worldState.origColor[tag]) worldState.origColor[tag] = countriesData[tag].color;
        recolorCountry(tag, countriesData[me].color);
        formAlliance(me, tag, { type: 'full', silent: true });
        showBattleToast(`👑 ${name} は政治を軍に任せ、属国になりました！`);
    }
}

// ==========================================
// 回答待ち（最後通告・同盟の申し込みは、返事が来るまで時間がかかる）
// ==========================================
const diploPendings = [];
const diploModals = [];
function diploWaitMs(kind) { const w = (GAME_CONFIG.diplomacy || {}).responseSec || {}; return (w[kind] || (kind === 'ultimatum' ? 60 : 30)) * 1000; }
function diploIsPending(tag) { return diploPendings.some(p => p.tag === tag); }
function getOpinion(tag) { return worldState.opinion[tag] || 0; }      // その国のプレイヤーへの友好度（-100〜100）
function addOpinion(tag, v) { worldState.opinion[tag] = Math.max(-100, Math.min(100, getOpinion(tag) + v)); }
function getTrust(tag) { return worldState.trust[tag] == null ? 100 : worldState.trust[tag]; }   // 国民の政府への信用度
function addTrust(tag, v) { worldState.trust[tag] = Math.max(0, Math.min(100, getTrust(tag) + v)); }
GameClock.onDay(() => { Object.keys(worldState.trust).forEach(t => addTrust(t, 0.5)); });

function queueDiplo(kind, tag, sub) {
    const me = playerCountry;
    const label = kind === 'ultimatum' ? `${ULTIMATUMS[sub].icon} ${ULTIMATUMS[sub].name}` : `🤝 ${ALLIANCE_TYPES[sub].name}`;
    const wait = diploWaitMs(kind);
    diploPendings.push({ kind: kind, me: me, tag: tag, sub: sub, label: label, start: GameClock.nowMs(), end: GameClock.nowMs() + wait });
    diploRenderQueue();
    if (typeof refreshDiplomacyPanel === 'function') refreshDiplomacyPanel(true);
}

function diploRenderQueue() {
    const m = document.getElementById('sideMenu');
    if (!m) return;
    let box = document.getElementById('diploQueue');
    if (!box) { box = document.createElement('div'); box.id = 'diploQueue'; box.style.cssText = 'display:flex; flex-direction:column; gap:5px; width:150px;'; m.appendChild(box); }
    const now = GameClock.nowMs();
    box.innerHTML = diploPendings.map(p => {
        const r = Math.max(0, Math.min(1, (now - p.start) / (p.end - p.start)));
        return `<div style="background:rgba(20,24,28,0.92); border:1px solid #666; border-radius:6px; padding:4px 6px; color:#eee; font-size:11px;">
            <div style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${p.label} → ${typeof flagImg === 'function' ? flagImg(p.tag, 12) : ''}${countryName(p.tag)}</div>
            <div style="height:6px; background:#333; border-radius:3px; margin-top:3px; overflow:hidden;"><div style="height:100%; width:${(r * 100).toFixed(1)}%; background:${p.kind === 'ultimatum' ? '#ab47bc' : '#66bb6a'};"></div></div>
        </div>`;
    }).join('');
}

GameClock.every(250, () => {
    if (diploPendings.length === 0) { const b = document.getElementById('diploQueue'); if (b && b.innerHTML) b.innerHTML = ''; return; }
    const now = GameClock.nowMs();
    const done = diploPendings.filter(p => p.end <= now);
    done.forEach(p => { diploPendings.splice(diploPendings.indexOf(p), 1); resolveDiplo(p); });
    diploRenderQueue();
});

function resolveDiplo(p) {
    if (!countriesData[p.tag] || surrenderedCountries.includes(p.tag)) return;
    if (p.kind === 'ally') {
        const cfg = diploCfg();
        const chk = canAlly(p.me, p.tag);
        const rel = getRelation(p.me, p.tag).state;
        const prob = Math.max(0, Math.min(1, (cfg[p.sub] || 0) + getOpinion(p.tag) / 500));
        if (chk.ok && rel !== 'tension' && Math.random() < prob) {
            formAlliance(p.me, p.tag, { type: p.sub });
        } else {
            diploUI.cooldown[p.tag + '|ally'] = GameClock.nowMs() + cfg.cooldownSec * 1000;
            showBattleToast(`🙅 ${countryName(p.tag)} は${ALLIANCE_TYPES[p.sub].name}の申し込みを断りました` + (rel === 'tension' ? '（関係が緊張しています）' : ''));
        }
    } else {
        if (ultimatumBlocked(p.me, p.tag)) { showBattleToast('🚫 最後通告は取り下げられました（状況が変わりました）'); return; }
        const prob = Math.max(0, Math.min(1, ultCfg().accept[p.sub] * (1 + getOpinion(p.tag) / 100)));
        worldState.cooldown[p.tag] = GameClock.nowMs() + ultCfg().cooldownSec * 1000;
        showDiploModal(p, Math.random() < prob);
    }
    if (typeof refreshDiplomacyPanel === 'function') refreshDiplomacyPanel(true);
}

// ---- 返事のダイアログ ----
function diploStyle() {
    if (document.getElementById('diploModalCss')) return;
    const s = document.createElement('style'); s.id = 'diploModalCss';
    s.textContent = `.dq-btn{position:relative;padding:9px 16px;margin:4px;border:1px solid #777;border-radius:6px;color:#fff;cursor:pointer;font-weight:bold;text-align:left;max-width:520px;}
    .dq-btn small{display:block;font-weight:normal;opacity:.9;margin-top:3px;}
    .dq-tip{display:none;position:absolute;left:0;right:0;top:100%;margin-top:4px;background:#000;border:1px solid #aaa;border-radius:4px;padding:6px 8px;font-size:12px;font-weight:normal;z-index:5;}
    .dq-btn:hover .dq-tip{display:block;}`;
    document.head.appendChild(s);
}

function showDiploModal(p, accepted) {
    diploModals.push({ p: p, accepted: accepted });
    if (diploModals.length === 1) diploShowNextModal();
}

function diploShowNextModal() {
    const cur = diploModals[0];
    let ov = document.getElementById('diploModal');
    if (!cur) { if (ov) ov.remove(); return; }
    diploStyle();
    if (!ov) { ov = document.createElement('div'); ov.id = 'diploModal'; ov.style.cssText = 'position:fixed; inset:0; background:rgba(0,0,0,.6); z-index:4000; display:flex; align-items:center; justify-content:center;'; document.body.appendChild(ov); }
    const p = cur.p, me = countryName(p.me), foe = countryName(p.tag), U = ULTIMATUMS[p.sub];
    const flag = c => { const s = (typeof getFlagSrc === 'function') ? getFlagSrc(countriesData[c], 22) : ''; return s ? `<img src="${s}" alt="" onerror="this.style.display='none'" style="height:22px; vertical-align:middle; margin-right:6px; border:1px solid #666;">` : ''; };
    const head = `<div style="font-size:13px; color:#bbb; margin-bottom:6px;">${flag(p.me)}${me} → ${flag(p.tag)}${foe}　📜 ${U.icon} ${U.name}</div>`;
    let body;
    if (cur.accepted) {
        body = `${head}<div style="font-size:18px; margin:10px 0 14px;">「最初からそうしておけばいいのだ。」</div>
            <button class="dq-btn" style="background:#2e7d32;" onclick="diploModalChoose('accept')">要求が実行される<small>${U.desc}</small></button>`;
    } else {
        body = `${head}<div style="font-size:18px; margin:10px 0 14px;">彼の国は${me}の要求を受け付けなかった。</div>
            <button class="dq-btn" style="background:#b71c1c; display:block; width:100%;" onclick="diploModalChoose('war')">開戦<small>「満足のいく回答が得られなかったため、我が国と${foe}の間に戦争状態があることを通知する」</small>
                <span class="dq-tip">⚔️ ${me}と${foe}が開戦する。他国との友好度が下がる（開戦の口実があるため下がり幅は小さい）</span></button>
            <button class="dq-btn" style="background:#37474f; display:block; width:100%;" onclick="diploModalChoose('giveup')">あきらめる<small>「そんなときもある」</small>
                <span class="dq-tip">${foe}の友好度が10下がる。国民の政府に対する信用度が下がる</span></button>`;
    }
    ov.innerHTML = `<div style="background:#15191d; border:1px solid #888; border-radius:10px; padding:20px 26px; color:#eee; width:min(560px,92vw);">${body}</div>`;
}

function diploModalChoose(act) {
    const cur = diploModals.shift();
    if (!cur) return;
    const p = cur.p;
    if (act === 'accept') {
        applyUltimatum(p.me, p.tag, p.sub);
    } else if (act === 'war') {
        giveCasusBelli(p.me, p.tag);
        if (getRelation(p.me, p.tag).state === 'peace') { ensureDiplomacy(); diplomacy.rel[relKey(p.me, p.tag)] = { state: 'tension' }; }
        declareWar(p.me, p.tag);
        if (!warDeclaredCountries.includes(p.tag)) warDeclaredCountries.push(p.tag);
        Object.keys(countriesData).forEach(t => { if (t !== p.me && t !== p.tag) addOpinion(t, -3); });
        addOpinion(p.tag, -20);
    } else {
        addOpinion(p.tag, -10);
        addTrust(p.me, -5);
        showBattleToast(`😔 ${countryName(p.tag)} への要求をあきらめた（友好度 -10 / 国民の信用度 ${Math.round(getTrust(p.me))}）`);
    }
    diploShowNextModal();
    if (typeof refreshDiplomacyPanel === 'function') refreshDiplomacyPanel(true);
}

// force=true は、チート用（待たずに、確率を無視して受け入れさせる）
function proposeUltimatum(tag, kind, force) {
    const me = playerCountry;
    if (!ULTIMATUMS[kind]) return;
    const why = ultimatumBlocked(me, tag);
    if (why) { showBattleToast('🚫 ' + why); return; }
    if (force) { applyUltimatum(me, tag, kind); if (typeof refreshDiplomacyPanel === 'function') refreshDiplomacyPanel(true); return; }
    if (ultimatumCooldownLeft(tag) || diploIsPending(tag)) return;
    queueDiplo('ultimatum', tag, kind);
    showBattleToast(`📜 ${countryName(tag)} に「${ULTIMATUMS[kind].name}」を通告しました。返事を待っています…`);
}

// 朝貢の分は、生産のたびに production.js が呼ぶ
function tributeShareOf(tag) { return tributeMaster(tag) ? ultCfg().tributeShare : 0; }

// 戦争になったら、朝貢・進駐は解消
function ultimatumOnWar(a, b) {
    if (worldState.tribute[a] === b) delete worldState.tribute[a];
    if (worldState.tribute[b] === a) delete worldState.tribute[b];
    if (worldState.occupied[a] === b) delete worldState.occupied[a];
    if (worldState.occupied[b] === a) delete worldState.occupied[b];
}


// ==========================================
// 友好度（プレイヤーから見た、その国との仲の良さ -100〜100）と、領土取引
// ==========================================
const FRIEND_BONUS = { partner: 20, defense: 35, full: 50 };
function getFriendship(tag) {
    const me = playerCountry;
    if (!me || !tag || tag === me) return 0;
    let v = getOpinion(tag);
    const at = getAllianceType(me, tag);
    if (at) v += FRIEND_BONUS[at] || 0;
    const st = getRelation(me, tag).state;
    if (st === 'war') v -= 60; else if (st === 'tension') v -= 20;
    v -= getInfamy(me) * 0.3;                       // 嫌われ者とは仲良くしたくない
    return Math.max(-100, Math.min(100, v));
}
function friendshipLabel(v) { return v >= 70 ? '非常に友好' : v >= 30 ? '友好' : v > -30 ? '普通' : v > -70 ? '険悪' : '敵対'; }

// 仲のよい国とは、日がたつほど友好度が上がる（同盟国はよく上がり、平和なだけの国は少しだけ）
GameClock.onDay(() => {
    const me = playerCountry;
    if (!me || !countriesData) return;
    Object.keys(countriesData).forEach(t => {
        if (t === me || surrenderedCountries.includes(t)) return;
        const st = getRelation(me, t).state;
        if (st === 'war') return;
        if (isAllied(me, t)) { if (getOpinion(t) < 40) addOpinion(t, 0.5); }
        else if (st === 'peace' && getOpinion(t) < 15) addOpinion(t, 0.1);
    });
});

function tradeCfg() {
    return Object.assign({ minFriendship: 70, requireAlly: true, pricePerCity: 500, pricePer1000Pop: 40, basePrice: 100, sellRatio: 0.8 },
        (GAME_CONFIG.diplomacy || {}).territoryTrade || {});
}

function districtPrice(layer) {
    const cfg = tradeCfg(), city = layer.cityRef;
    const n = city ? cityTotal(ensureCityModel(city)) : 0;
    const pop = (typeof getDistrictPopulation === 'function') ? getDistrictPopulation(layer) : 0;
    return Math.max(50, Math.round(cfg.basePrice + n * cfg.pricePerCity + pop / 1000 * cfg.pricePer1000Pop));
}

// 取引できない理由（できるなら null）。other = プレイヤーの取引相手
function tradeBlockReason(layer, other) {
    const cfg = tradeCfg(), me = playerCountry;
    if (!layer || !other || other === me) return '取引できません';
    if (layer.feature.properties.isCapitalArea) return '首都は取引できません';
    if (isAtWar(me, other)) return '戦争中の国とは取引できません';
    if (cfg.requireAlly && !isAllied(me, other)) return '同盟国（または協定国）とだけ取引できます';
    const fr = getFriendship(other);
    if (fr < cfg.minFriendship) return `友好度が足りません（現在 ${Math.round(fr)} / 必要 ${cfg.minFriendship}）`;
    return null;
}

// 区画の持ち主を変える。区画にいた兵は、元の持ち主の最寄りの軍事都市へ戻す
function transferDistrict(layer, newOwner) {
    const old = layer.feature.properties.owner, city = layer.cityRef;
    if (city && (city.troops || 0) > 0 && typeof sendMenHome === 'function') {
        sendMenHome(old, { lat: city.lat, lng: city.lng }, takeUnitsFromCity(city, city.troops));
    }
    occupyArea(layer, newOwner);
    if (typeof updateCountryPopulations === 'function') updateCountryPopulations();
}

function buyDistrict(layer) {
    const me = playerCountry, seller = layer.feature.properties.owner;
    const why = tradeBlockReason(layer, seller);
    if (why) { gamePopup(why, { title: '領土取引', flags: [seller] }); return; }
    const price = districtPrice(layer), name = layer.cityRef ? layer.cityRef.name : (layer.feature.properties.name || '行政区画');
    gameConfirm(`${countryName(seller)} の ${name} を 💰${price.toLocaleString()} で買い取りますか？`, () => {
        if (layer.feature.properties.owner !== seller) return;
        if (!spendMoney(me, price)) { gamePopup('お金が足りません', { title: '領土取引' }); return; }
        addMoney(seller, price);
        transferDistrict(layer, me);
        addOpinion(seller, 2);
        gameFeed(`🗺️ ${countryName(seller)} から ${name} を買い取りました（💰${price.toLocaleString()}）`, { flags: [seller] });
        if (typeof openSidePanel === 'function') openSidePanel(layer);
    }, { title: '領土を買う', flags: [seller], yes: '買い取る', color: '#2e7d32' });
}

function sellDistrict(layer, buyer) {
    const me = playerCountry;
    if (!buyer) return;
    const why = tradeBlockReason(layer, buyer) || (layer.feature.properties.owner !== me ? '自国の領土ではありません' : null);
    if (why) { gamePopup(why, { title: '領土取引', flags: [buyer] }); return; }
    const price = Math.round(districtPrice(layer) * tradeCfg().sellRatio), name = layer.cityRef ? layer.cityRef.name : (layer.feature.properties.name || '行政区画');
    gameConfirm(`${name} を ${countryName(buyer)} に 💰${price.toLocaleString()} で売りますか？\n（区画にいる兵は、最寄りの軍事都市へ戻ります）`, () => {
        if (layer.feature.properties.owner !== me) return;
        if (getMoney(buyer) < price) { gamePopup(`${countryName(buyer)} はお金が足りません`, { title: '領土取引', flags: [buyer] }); return; }
        spendMoney(buyer, price); addMoney(me, price);
        transferDistrict(layer, buyer);
        addOpinion(buyer, 2);
        gameFeed(`🗺️ ${name} を ${countryName(buyer)} に売りました（💰${price.toLocaleString()}）`, { flags: [buyer] });
        if (typeof closeSidePanel === 'function') closeSidePanel();
    }, { title: '領土を売る', flags: [buyer], yes: '売る', color: '#1565c0' });
}
