// diplomacy-ui.js - 外交画面（宣戦布告・停戦・同盟の締結と破棄）
// （読み込み順は index.html を参照。diplomacy.js・economy.js の後）
//
//   ・上の 🤝 外交 ボタン（または Esc で閉じる）。国ごとに関係と同盟を見て、ボタンで操作する
//   ・同盟・停戦は申し込み。相手が受けるかは確率（config.js の diplomacy.accept）。断られたら cooldownSec 秒は再申し込みできない
//   ・戦争中の国とは同盟できない / 緊張関係の国は同盟の申し込みを必ず断る

const diploUI = { search: '', cooldown: {}, ult: null, view: 'list' };

function diploSetView(v) {
    diploUI.view = v;
    const p = document.getElementById('diplomacyPanel');
    if (p) p.innerHTML = '';     // 見出しのボタンの強調も変わるので、作り直す
    refreshDiplomacyPanel(true);
}

// 世界の同盟・戦争の一覧（どの国とどの国が結んでいるか）
function buildWorldAllianceHTML(q) {
    ensureDiplomacy();
    const me = playerCountry;
    const nm = t => (countriesData[t] ? countriesData[t].name : t);
    const match = (a, b) => !q || [a, b].some(t => t.toLowerCase().includes(q) || nm(t).toLowerCase().includes(q));
    const pair = (a, b, extra) => `<div style="display:flex; align-items:center; gap:8px; padding:5px 8px; border-bottom:1px solid #2a2f35; ${(a === me || b === me) ? 'background:rgba(76,175,80,0.12);' : ''}">
        <span style="min-width:200px;">${flagImg(a, 16)}${escHtmlUI(nm(a))}</span><span style="color:#888;">${extra || '↔'}</span><span>${flagImg(b, 16)}${escHtmlUI(nm(b))}</span></div>`;
    const groups = { full: [], defense: [], partner: [] };
    Object.keys(diplomacy.alliances).forEach(k => {
        const [a, b] = k.split('|');
        if (!countriesData[a] || !countriesData[b] || surrenderedCountries.includes(a) || surrenderedCountries.includes(b) || !match(a, b)) return;
        (groups[getAllianceType(a, b)] || groups.defense).push([a, b]);
    });
    let html = '';
    ['full', 'defense', 'partner'].forEach(t => {
        html += `<div style="padding:8px 8px 3px; font-weight:bold; color:#a5d6a7;">🤝 ${ALLIANCE_TYPES[t].name}（${groups[t].length}）</div>` + (groups[t].map(p => pair(p[0], p[1])).join('') || '<div style="padding:2px 8px; color:#777; font-size:12px;">なし</div>');
    });
    const wars = [];
    Object.keys(diplomacy.rel).forEach(k => {
        const r = diplomacy.rel[k]; if (r.state !== 'war') return;
        const [a, b] = k.split('|');
        if (countriesData[a] && countriesData[b] && !surrenderedCountries.includes(a) && !surrenderedCountries.includes(b) && match(a, b)) wars.push([a, b, r.frozen]);
    });
    html += `<div style="padding:10px 8px 3px; font-weight:bold; color:#ef9a9a;">⚔ 戦争中（${wars.length}）</div>` + (wars.map(w => pair(w[0], w[1], w[2] ? '⚔（凍結）' : '⚔')).join('') || '<div style="padding:2px 8px; color:#777; font-size:12px;">なし</div>');
    return html;
}
function diploUlt(tag) { diploUI.ult = tag; refreshDiplomacyPanel(true); }

function isDiplomacyPanelOpen() {
    const p = document.getElementById('diplomacyPanel');
    return !!p && p.style.display === 'flex';
}

function openDiplomacyPanel() {
    let p = document.getElementById('diplomacyPanel');
    if (!p) {
        p = document.createElement('div');
        p.id = 'diplomacyPanel';
        p.style.cssText = 'display:none; position:fixed; inset:0; z-index:5500; background:rgba(0,0,0,0.78); align-items:center; justify-content:center;';
        p.addEventListener('click', e => { if (e.target === p) closeDiplomacyPanel(); });
        document.body.appendChild(p);
    }
    p.style.display = 'flex';
    p.innerHTML = '';   // 開くたびに作り直す
    refreshDiplomacyPanel(true);
}

function closeDiplomacyPanel() {
    const p = document.getElementById('diplomacyPanel');
    if (p) p.style.display = 'none';
}

function diploCfg() {
    return Object.assign({ partner: 0.9, defense: 0.6, full: 0.4, peace: 0.5, cooldownSec: 30 }, (GAME_CONFIG.diplomacy || {}).accept || {});
}

function diploCooldownLeft(tag, kind) {
    const t = diploUI.cooldown[tag + '|' + kind];
    return t ? Math.max(0, Math.ceil((t - GameClock.nowMs()) / 1000)) : 0;
}

// 同盟を申し込む
function proposeAlliance(tag, type) {
    const me = playerCountry;
    if (diploCooldownLeft(tag, 'ally')) return;
    const chk = canAlly(me, tag);
    if (!chk.ok) { showBattleToast('🚫 ' + chk.reason); return; }
    if (diploIsPending(tag)) return;
    queueDiplo('ally', tag, type);
    showBattleToast(`🤝 ${countryName(tag)} に${ALLIANCE_TYPES[type].name}を申し込みました。返事を待っています…`);
}

// 停戦を申し込む
function proposePeace(tag) {
    const me = playerCountry;
    if (!isAtWar(me, tag) || diploCooldownLeft(tag, 'peace')) return;
    const cfg = diploCfg();
    if (Math.random() < cfg.peace) {
        makePeace(me, tag);
        warDeclaredCountries = warDeclaredCountries.filter(t => t !== tag);
    } else {
        diploUI.cooldown[tag + '|peace'] = GameClock.nowMs() + cfg.cooldownSec * 1000;
        showBattleToast(`🙅 ${countryName(tag)} は停戦を拒否しました`);
    }
    refreshDiplomacyPanel(true);
}

function diploDeclareWar(tag) {
    gameConfirm(`${countryName(tag)} に宣戦布告しますか？\n（${countryName(tag)} の同盟国が相手側で参戦することがあります）`, () => {
        declareWar(playerCountry, tag);
        if (!warDeclaredCountries.includes(tag)) warDeclaredCountries.push(tag);
        refreshDiplomacyPanel(true);
    }, { title: '宣戦布告', flags: [tag], yes: '宣戦布告する' });
}

function diploBreakAlliance(tag) {
    const t = getAllianceType(playerCountry, tag);
    if (!t) return;
    gameConfirm(`${countryName(tag)} との${ALLIANCE_TYPES[t].name}を破棄しますか？`, () => {
        breakAlliance(playerCountry, tag);
        showBattleToast(`🔓 ${countryName(tag)} との${ALLIANCE_TYPES[t].name}を破棄しました`);
        refreshDiplomacyPanel(true);
    }, { title: '同盟の破棄', flags: [tag], yes: '破棄する' });
}

function diploSetSearch(v) { diploUI.search = v; refreshDiplomacyPanel(true); }

function refreshDiplomacyPanel(force) {
    if (!isDiplomacyPanelOpen()) return;
    const ae = document.activeElement;
    if (!force && ae && ae.id === 'diploSearch') return;   // 入力中は触らない
    const p = document.getElementById('diplomacyPanel');
    const me = playerCountry;
    ensureDiplomacy();

    const q = diploUI.search.trim().toLowerCase();
    const order = { war: 0, ally: 1, tension: 2, peace: 3 };
    const rows = Object.keys(countriesData).filter(t => t !== me && !surrenderedCountries.includes(t))
        .filter(t => !q || t.toLowerCase().includes(q) || (countriesData[t].name || '').toLowerCase().includes(q))
        .map(t => {
            const rel = getRelation(me, t), at = getAllianceType(me, t);
            const kind = rel.state === 'war' ? 'war' : (at ? 'ally' : (rel.state === 'tension' ? 'tension' : 'peace'));
            return { t: t, rel: rel, at: at, kind: kind };
        })
        .sort((a, b) => order[a.kind] - order[b.kind] || countryName(a.t).localeCompare(countryName(b.t)))
        .slice(0, 60);

    const btn = (label, onclick, color, disabled) =>
        `<button ${disabled ? 'disabled' : `onclick="${onclick}"`} style="padding:3px 8px; margin:2px; background:${disabled ? '#333' : color}; color:${disabled ? '#777' : '#fff'}; border:1px solid #555; border-radius:4px; cursor:${disabled ? 'default' : 'pointer'}; font-size:12px;">${label}</button>`;

    const html = rows.map(r => {
        const c = countriesData[r.t];
        const flag = (typeof getFlagSrc === 'function' && getFlagSrc(c, 16)) ? `<img src="${getFlagSrc(c, 16)}" alt="" onerror="this.style.display='none'" style="height:16px; vertical-align:middle; margin-right:6px; border:1px solid #666;">` : '';
        const state = { war: r.rel.frozen ? '⚔ 戦争（戦線凍結）' : '⚔ 戦争中', ally: '🤝 ' + (r.at ? ALLIANCE_TYPES[r.at].name : ''), tension: '⚠ 緊張', peace: '🕊 平和' }[r.kind];
        const tags = [];
        if (isVassal(r.t)) tags.push('👑 属国'); if (tributeMaster(r.t) === me) tags.push('💰 朝貢国'); if (isOccupiedBy(r.t, me)) tags.push('🪖 進駐中');
        if (hasCasusBelli(me, r.t)) tags.push('📜 開戦の口実');
        const inf = Math.round(getInfamy(r.t));
        const color = { war: '#ef5350', ally: '#66bb6a', tension: '#ffb74d', peace: '#aaa' }[r.kind];
        let actions = '';
        if (r.kind === 'war') {
            const cd = diploCooldownLeft(r.t, 'peace');
            actions = btn(cd ? `停戦（${cd}秒後）` : '停戦を申し込む', `proposePeace('${r.t}')`, '#37474f', cd > 0);
        } else {
            const cd = diploCooldownLeft(r.t, 'ally');
            const chk = canAlly(me, r.t);
            ['partner', 'defense', 'full'].forEach(type => {
                const label = (r.at === type ? '✓ ' : '') + ALLIANCE_TYPES[type].name;
                actions += btn(cd && !r.at ? `${label}（${cd}秒）` : label, `proposeAlliance('${r.t}','${type}')`, '#2e7d32', !chk.ok || r.at === type || cd > 0 || diploIsPending(r.t));
            });
            if (r.at) actions += btn('破棄', `diploBreakAlliance('${r.t}')`, '#6d4c41');
            actions += btn('📜 最後通告', `diploUlt('${r.t}')`, '#6a1b9a', isVassal(r.t));
            actions += btn('宣戦布告', `diploDeclareWar('${r.t}')`, '#b71c1c');
            if (diploUI.ult === r.t) {
                const ucd = ultimatumCooldownLeft(r.t);
                actions = Object.keys(ULTIMATUMS).map(k => btn(`${ULTIMATUMS[k].icon} ${ULTIMATUMS[k].name}`, `proposeUltimatum('${r.t}','${k}')`, '#6a1b9a', ucd > 0 || diploIsPending(r.t) || !!ultimatumBlocked(playerCountry, r.t))).join('')
                    + btn('← 戻る', `diploUlt(null)`, '#37474f')
                    + `<div style="font-size:11px; color:#bbb; width:100%;">${ucd ? `再び出せるまで ${ucd} 秒 / ` : ''}${Object.keys(ULTIMATUMS).map(k => ULTIMATUMS[k].name + '＝' + ULTIMATUMS[k].desc).join(' / ')}。断られると開戦の口実ができます。</div>`;
            }
        }
        return `<div style="display:flex; gap:10px; align-items:center; padding:6px 8px; border-bottom:1px solid #2a2f35; flex-wrap:wrap;">
            <div style="width:190px; min-width:140px;">${flag}<b>${c.name}</b> <span style="color:#777; font-size:11px;">${r.t}</span></div>
            <div style="width:170px; color:${color}; font-size:13px;">${state}${tags.length ? `<div style="font-size:11px; color:#ce93d8;">${tags.join(' ')}</div>` : ''}${inf >= 1 ? `<div style="font-size:11px; color:${inf >= 40 ? '#ff8a65' : '#aaa'};">😠 嫌われ度 ${inf}</div>` : ''}</div>
            <div style="flex:1; min-width:200px;">${actions}</div></div>`;
    }).join('') || '<div style="padding:12px; color:#888;">該当する国がありません</div>';

    const finalHtml = diploUI.view === 'world' ? buildWorldAllianceHTML(q) : html;

    // 検索欄がすでにあるときは、国の一覧だけ入れ替える（検索欄を作り直すと、日本語入力が壊れるため）
    const listBox = document.getElementById('diploList');
    if (listBox && document.getElementById('diploSearch')) { listBox.innerHTML = finalHtml; return; }
    p.innerHTML = `
        <div style="background:#15191d; border:1px solid #666; border-radius:10px; padding:18px 22px; color:#eee; width:min(960px, 96vw); max-height:92vh; display:flex; flex-direction:column;">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:16px; margin-bottom:10px;">
                <div style="font-size:20px; font-weight:bold;">🤝 外交</div>
                <div style="display:flex; gap:4px;">
                    <button onclick="diploSetView('list')" style="padding:5px 10px; border:1px solid #666; border-radius:4px; cursor:pointer; color:#fff; background:${diploUI.view === 'world' ? '#333' : '#2e7d32'};">国ごと</button>
                    <button onclick="diploSetView('world')" style="padding:5px 10px; border:1px solid #666; border-radius:4px; cursor:pointer; color:#fff; background:${diploUI.view === 'world' ? '#2e7d32' : '#333'};">🌐 世界の同盟</button>
                </div>
                <input id="diploSearch" value="${diploUI.search.replace(/"/g, '&quot;')}" placeholder="国名・タグで検索" oninput="diploSetSearch(this.value)"
                    style="flex:1; max-width:260px; padding:5px 8px; background:#222; color:#fff; border:1px solid #555; border-radius:4px;">
                <button onclick="closeDiplomacyPanel()" style="background:#444; color:#fff; border:none; border-radius:4px; padding:6px 12px; cursor:pointer;">✕ 閉じる（Esc）</button>
            </div>
            <div style="font-size:11px; color:#999; margin-bottom:8px;">パートナーシップ協定＝支援が届く / 防衛同盟＝攻められたら参戦・互いの領土に駐屯可 / 攻守同盟＝攻めても守っても一緒に参戦。同盟の申し込みは断られることがあります。</div>
            <div id="diploList" style="overflow-y:auto;">${finalHtml}</div>
        </div>`;
}

setInterval(() => refreshDiplomacyPanel(false), 2000);
