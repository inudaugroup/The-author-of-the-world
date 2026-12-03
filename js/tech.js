// tech.js - 技術ツリー（研究ポイント・歩兵強化・精鋭歩兵・戦車）
// （game.js を分割したファイル。読み込み順は index.html を参照）
//
//   ・研究ポイントは、工業都市の数に応じて1日ごとにたまる（config.js の tech.pointsPerIndustrialCityPerDay）
//   ・歩兵強化 Ⅰ〜Ⅳ：歩兵・精鋭歩兵の攻撃力と体力が上がる。最後まで進めると ×2（＝最初の精鋭歩兵と同じ強さ。消費は変わらない）
//   ・精鋭歩兵：軍事都市で精鋭歩兵を割り振れるようになる
//   ・戦車：未実装（枠だけ）

function getTechNodes() {
    const cfg = GAME_CONFIG.tech;
    const nodes = [];
    cfg.infantryLevels.forEach((lv, i) => {
        nodes.push({
            id: 'infantry_' + (i + 1), row: '歩兵', name: lv.name, cost: lv.cost, mult: lv.mult,
            requires: i > 0 ? ['infantry_' + i] : [],
            desc: `歩兵・精鋭歩兵の攻撃力と体力が ×${lv.mult}` + (i === cfg.infantryLevels.length - 1 ? '（＝最初の精鋭歩兵と同じ強さ。消費は変わらない）' : '')
        });
    });
    nodes.push({ id: 'elite_infantry', row: '精鋭歩兵', name: '精鋭歩兵', cost: cfg.eliteCost, requires: ['infantry_1'],
        desc: '軍事都市で精鋭歩兵を割り振れる（消費＝歩兵2人分、強さ・体力も2人分）' });
    const u = GAME_CONFIG.units, rf = u.rifle.firearms;
    nodes.push({ id: 'auto_rifle', row: '精鋭歩兵', name: '自動小銃歩兵', cost: cfg.autoRifleCost, requires: ['elite_infantry'],
        desc: `精鋭歩兵の発展。消費${u.rifle.cost}・攻撃${u.rifle.attack}・体力${u.rifle.hp}。次に火器を選ぶ` });
    Object.keys(rf).forEach(id => {
        const other = Object.keys(rf).find(x => x !== id);
        const d = Object.assign({}, u.rifle, rf[id]);
        nodes.push({ id: 'fw_' + id, row: '精鋭歩兵', name: d.name, cost: cfg.firearmCost, requires: ['auto_rifle'], exclusive: 'fw_' + other,
            desc: `火器（どちらか1つ）。攻撃${d.attack}・体力${d.hp}` + (d.hp > u.rifle.hp ? '（体力が上がる）' : '（体力は選択前と同じ）') });
    });
    nodes.push({ id: 'scout', row: '精鋭歩兵', name: '斥候', cost: cfg.scoutCost, requires: ['elite_infantry'],
        desc: `精鋭歩兵の別ルート。消費${u.scout.cost}・攻撃${u.scout.attack}・体力${u.scout.hp}` });
    nodes.push({ id: 'tank', row: '戦車', name: '戦車', cost: cfg.tankCost, requires: ['infantry_2'],
        desc: `軍事都市で戦車を割り振れる（消費${u.tank.cost}・攻撃${u.tank.attack}・体力${u.tank.hp}。歩兵強化は効かない）` });
    return nodes;
}

function getTechState(tag) {
    const c = countriesData && countriesData[tag];
    if (!c) return null;
    if (!c.tech) c.tech = { points: 0, done: {} };
    return c.tech;
}

function hasTech(tag, id) {
    const t = getTechState(tag);
    return !!(t && t.done[id]);
}

// 歩兵・精鋭歩兵の強さの倍率（歩兵強化の進み具合）
function getInfantryMult(tag) {
    let m = 1;
    getTechNodes().forEach(n => { if (n.mult && hasTech(tag, n.id)) m = Math.max(m, n.mult); });
    return m;
}

// 1日の研究ポイント
function getResearchRate(tag) {
    let ind = 0;
    (citys || []).forEach(c => { if (c.owner === tag) ind += getCityCount(c, 'industrial') * cityProductivity(c); });
    return ind * GAME_CONFIG.tech.pointsPerIndustrialCityPerDay;
}

function techStatus(tag, node) {
    if (hasTech(tag, node.id)) return 'done';
    if (node.implemented === false) return 'wip';
    if (node.exclusive && hasTech(tag, node.exclusive)) return 'closed';
    if (!node.requires.every(r => hasTech(tag, r))) return 'locked';
    const t = getTechState(tag);
    return t && t.points >= node.cost ? 'ready' : 'poor';
}

function researchTech(id, tag) {
    tag = tag || playerCountry;
    const node = getTechNodes().find(n => n.id === id);
    const t = getTechState(tag);
    if (!node || !t) return;
    const st = techStatus(tag, node);
    if (st !== 'ready') return;
    t.points -= node.cost;
    t.done[id] = true;
    if (tag === playerCountry) { showBattleToast(`🔬 技術「${node.name}」を研究しました！`); refreshTechPanel(); }
}

// 1日ごとに、研究ポイントを貯める
GameClock.onDay(() => {
    if (!countriesData || !citys) return;
    const ind = {};
    citys.forEach(c => { ind[c.owner] = (ind[c.owner] || 0) + getCityCount(c, 'industrial') * cityProductivity(c); });
    Object.keys(ind).forEach(tag => {
        if (surrenderedCountries.includes(tag)) return;
        const t = getTechState(tag);
        if (t) t.points += ind[tag] * GAME_CONFIG.tech.pointsPerIndustrialCityPerDay * (typeof cpuBonus === 'function' ? cpuBonus(tag, 'research') : 1);
    });
});

// ==========================================
// 技術ツリーの画面
// ==========================================
function isTechPanelOpen() {
    const p = document.getElementById('techPanel');
    return !!p && p.style.display === 'flex';
}

function openTechPanel() {
    let p = document.getElementById('techPanel');
    if (!p) {
        p = document.createElement('div');
        p.id = 'techPanel';
        p.style.cssText = 'display:none; position:fixed; inset:0; z-index:5500; background:rgba(0,0,0,0.78); ' +
            'align-items:center; justify-content:center; overflow:auto;';
        p.addEventListener('click', e => { if (e.target === p) closeTechPanel(); });
        document.body.appendChild(p);
    }
    p.style.display = 'flex';
    refreshTechPanel();
}

function closeTechPanel() {
    const p = document.getElementById('techPanel');
    if (p) p.style.display = 'none';
}

function refreshTechPanel() {
    if (!isTechPanelOpen()) return;
    const p = document.getElementById('techPanel');
    const tag = playerCountry;
    const t = getTechState(tag);
    if (!t) return;
    const nodes = getTechNodes();
    const rows = [...new Set(nodes.map(n => n.row))];
    const colors = { done: '#2e7d32', ready: '#1565c0', poor: '#37474f', locked: '#263238', wip: '#3e2723', closed: '#212121' };

    const cardHtml = (n) => {
        const st = techStatus(tag, n);
        const label = { done: '✅ 研究済み', ready: '研究する', poor: 'ポイント不足', locked: '🔒 前提の技術が必要', wip: '🚧 開発中', closed: '✖ もう一方を選択済み' }[st];
        const reqNames = n.requires.map(id => (nodes.find(x => x.id === id) || {}).name).join('・');
        const btn = st === 'ready'
            ? `<button onclick="researchTech('${n.id}')" style="width:100%; margin-top:6px; padding:6px; background:#42a5f5; color:#000; font-weight:bold; border:none; border-radius:4px; cursor:pointer;">${label}（${n.cost}P）</button>`
            : `<div style="margin-top:6px; font-size:12px; color:${st === 'done' ? '#9f9' : '#aaa'};">${label}${st === 'done' ? '' : `（${n.cost}P）`}</div>`;
        return `
            <div style="width:190px; flex:none; padding:10px; background:${colors[st]}; border:1px solid ${st === 'ready' ? '#90caf9' : '#555'}; border-radius:6px; ${st === 'locked' || st === 'wip' || st === 'closed' ? 'opacity:0.6;' : ''}">
                <div style="font-weight:bold; color:#fff; font-size:14px;">${n.name}</div>
                <div style="font-size:11px; color:#ccc; margin-top:4px; min-height:48px;">${n.desc}</div>
                ${reqNames ? `<div style="font-size:10px; color:#999; margin-top:2px;">前提: ${reqNames}</div>` : ''}
                ${btn}
            </div>`;
    };
    const arrow = (t) => `<div style="color:#888; font-size:22px; align-self:center; flex:none;">${t || '→'}</div>`;
    const chain = (list) => list.map(cardHtml).join(arrow());
    const byId = id => nodes.find(x => x.id === id);

    const rowHtml = rows.map(r => {
        let body;
        if (r === '精鋭歩兵') {
            // 精鋭歩兵 → ①自動小銃歩兵 →（AK-47 ／ M4A1） ②斥候
            const rifle = [byId('auto_rifle')].map(cardHtml).join('') + arrow() +
                `<div style="display:flex; gap:8px; align-items:stretch;">${cardHtml(byId('fw_ak47'))}${arrow('／')}${cardHtml(byId('fw_m4a1'))}</div>`;
            body = `<div style="display:flex; gap:8px; align-items:center;">
                ${cardHtml(byId('elite_infantry'))}${arrow('→')}
                <div style="display:flex; flex-direction:column; gap:8px;">
                    <div style="display:flex; gap:8px; align-items:stretch;">${rifle}</div>
                    <div style="display:flex; gap:8px; align-items:stretch;">${cardHtml(byId('scout'))}</div>
                </div></div>`;
        } else {
            body = `<div style="display:flex; gap:8px; align-items:stretch;">${chain(nodes.filter(n => n.row === r))}</div>`;
        }
        return `<div style="margin-bottom:14px; overflow-x:auto;"><div style="color:#ffd54f; font-weight:bold; margin-bottom:6px;">${r}</div>${body}</div>`;
    }).join('');

    const m = getInfantryMult(tag);
    // 作り直すとスクロール位置が消えるので、覚えておいて戻す
    const oldBox = p.firstElementChild;
    const keepTop = oldBox ? oldBox.scrollTop : 0;
    const keepLeft = oldBox ? Array.from(oldBox.querySelectorAll('div[style*="overflow-x"]')).map(e => e.scrollLeft) : [];
    p.innerHTML = `
        <div style="background:#15191d; border:1px solid #666; border-radius:10px; padding:20px 24px; color:#eee; max-width:96vw; max-height:92vh; overflow-y:auto; box-sizing:border-box;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px; gap:24px;">
                <div style="font-size:20px; font-weight:bold;">🔬 技術ツリー</div>
                <button onclick="closeTechPanel()" style="background:#444; color:#fff; border:none; border-radius:4px; padding:6px 12px; cursor:pointer;">✕ 閉じる（Esc）</button>
            </div>
            <div style="margin-bottom:14px; font-size:14px;">
                研究ポイント: <b style="color:#00ffcc; font-size:18px;">${Math.floor(t.points)}</b> P
                <span style="color:#aaa;">（+${getResearchRate(tag)} /日 ← 工業都市の数で増える）</span>
                　歩兵の強さ: <b style="color:#ffd54f;">×${m}</b>
            </div>
            ${rowHtml}
        </div>`;
    if (p.firstElementChild) {
        p.firstElementChild.scrollTop = keepTop;
        p.firstElementChild.querySelectorAll('div[style*="overflow-x"]').forEach((e, k) => { e.scrollLeft = keepLeft[k] || 0; });
    }
}

// 開いている間は、ポイントの増えが見えるよう1秒ごとに更新
setInterval(refreshTechPanel, 1000);
