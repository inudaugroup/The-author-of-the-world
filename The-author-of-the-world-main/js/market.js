// market.js - 国際市場（軍需品・市場品を売ってお金にする / お金で軍需品を買う）
// （読み込み順は index.html を参照。production.js・money.js の後）
//
//   ・民需品（物資）は個数にしない。売り買いできるのは「軍需品」と「市場品」
//   ・売る: 軍需品・市場品 → お金。買う: お金 → 軍需品
//   ・値段は世界で1つ。たくさん売ると下がり、買うと上がる。時間がたつと基準の値段に戻る
//   ・国際市場から追い出された国（marketBanned）は、売り買いできない（追い出しは最後通告・嫌われ度で使う）

const MARKET_GOODS = {
    military: { name: '', icon: '🪖' },   // 名前は出さず、ロゴだけで表す
    market:   { name: '', icon: '🏪' }
};

const intlMarket = { mult: { military: 1, market: 1 }, banned: {}, lastTrade: {} };

function marketCfg() { return GAME_CONFIG.market; }

function isMarketBanned(tag) { return !!intlMarket.banned[tag]; }
function setMarketBanned(tag, v) { intlMarket.banned[tag] = !!v; }

// 1個あたりの今の値段（売値 = 買い取ってもらえる額 / 買値 = 買うのに払う額）
function marketSellPrice(good) { return marketCfg().sellBase[good] * intlMarket.mult[good]; }
function marketBuyPrice(good) { return marketCfg().buyBase[good] * intlMarket.mult[good]; }

// 売る。売れた個数と得たお金を返す
function sellGoods(tag, good, qty) {
    if (!MARKET_GOODS[good] || isMarketBanned(tag)) return { qty: 0, money: 0 };
    const s = getStock(tag);
    qty = Math.max(0, Math.min(Math.floor(qty), Math.floor(s[good] || 0)));
    if (qty <= 0) return { qty: 0, money: 0 };
    const i = marketCfg().impact, m = intlMarket.mult[good], base = marketCfg().sellBase[good];
    const earned = base * m * (1 - Math.pow(1 - i, qty)) / i;
    s[good] -= qty;
    addMoney(tag, earned);
    intlMarket.mult[good] = Math.max(marketCfg().minMult, m * Math.pow(1 - i, qty));
    return { qty: qty, money: earned };
}

// 買う（軍需品だけ）。お金が足りないときは買える分だけ。買えた個数と払ったお金を返す
function buyGoods(tag, good, qty) {
    if (good !== 'military' || isMarketBanned(tag)) return { qty: 0, money: 0 };
    const i = marketCfg().impact, base = marketCfg().buyBase[good];
    let m = intlMarket.mult[good], paid = 0, n = 0;
    const have = getMoney(tag);
    qty = Math.max(0, Math.floor(qty));
    while (n < qty) {
        const p = base * m;
        if (paid + p > have) break;
        paid += p; m *= (1 + i); n++;
    }
    if (n <= 0) return { qty: 0, money: 0 };
    spendMoney(tag, paid);
    getStock(tag)[good] += n;
    intlMarket.mult[good] = Math.min(marketCfg().maxMult, m);
    return { qty: n, money: paid };
}

// 値段は、1日ごとに基準に戻る
GameClock.onDay(() => {
    const r = marketCfg().recoverPerDay;
    Object.keys(intlMarket.mult).forEach(g => { intlMarket.mult[g] += (1 - intlMarket.mult[g]) * r; });
});

// CPU: 市場品は全部売る。戦車を解放していて軍需品が足りず、お金に余裕があれば軍需品を買う
function cpuTrade(tag) {
    if (isMarketBanned(tag)) return;
    const cfg = GAME_CONFIG.cpu.trade;
    const s = getStock(tag);
    if (s.market >= 1) sellGoods(tag, 'market', s.market);
    if (typeof hasTech === 'function' && hasTech(tag, 'tank') && s.military < cfg.wantMilitary && getMoney(tag) > cfg.keepMoney) {
        buyGoods(tag, 'military', Math.min(cfg.buyBatch, cfg.wantMilitary - s.military));
    }
}

// ==========================================
// 国際市場の画面
// ==========================================
function isMarketPanelOpen() {
    const p = document.getElementById('marketPanel');
    return !!p && p.style.display === 'flex';
}

function openMarketPanel() {
    let p = document.getElementById('marketPanel');
    if (!p) {
        p = document.createElement('div');
        p.id = 'marketPanel';
        p.style.cssText = 'display:none; position:fixed; inset:0; z-index:5500; background:rgba(0,0,0,0.78); align-items:center; justify-content:center;';
        p.addEventListener('click', e => { if (e.target === p) closeMarketPanel(); });
        document.body.appendChild(p);
    }
    p.style.display = 'flex';
    refreshMarketPanel();
}

function closeMarketPanel() {
    const p = document.getElementById('marketPanel');
    if (p) p.style.display = 'none';
}

function marketSellUI(good, qty) {
    const r = sellGoods(playerCountry, good, qty === 'all' ? 1e9 : qty);
    if (r.qty > 0) showBattleToast(`💰 ${MARKET_GOODS[good].icon}×${r.qty} を売って ${Math.round(r.money).toLocaleString()} 獲得`);
    refreshMarketPanel();
}

function marketBuyUI(good, qty) {
    const r = buyGoods(playerCountry, good, qty);
    if (r.qty > 0) showBattleToast(`🪖×${r.qty} を ${Math.round(r.money).toLocaleString()} で購入`);
    else showBattleToast('💰 お金が足りません');
    refreshMarketPanel();
}

function refreshMarketPanel() {
    if (!isMarketPanelOpen()) return;
    const p = document.getElementById('marketPanel');
    const tag = playerCountry, s = getStock(tag), r = getProductionRates(tag);
    const banned = isMarketBanned(tag);
    const btn = (label, onclick, color, disabled) =>
        `<button ${disabled ? 'disabled' : `onclick="${onclick}"`} style="padding:5px 10px; margin:2px; background:${disabled ? '#333' : color}; color:${disabled ? '#777' : '#fff'}; border:1px solid #555; border-radius:4px; cursor:${disabled ? 'default' : 'pointer'};">${label}</button>`;
    const pct = g => Math.round(intlMarket.mult[g] * 100);

    const sellRows = Object.keys(MARKET_GOODS).map(g => {
        const have = Math.floor(s[g]), d = banned || have < 1;
        return `<div style="padding:8px; border-bottom:1px solid #2a2f35;">
            <div><b style="font-size:16px;">${MARKET_GOODS[g].icon}</b> ×<b style="color:#ffd54f;">${have.toLocaleString()}</b>（+${r[g]}/日）
                <span style="color:#aaa; font-size:12px;"> 　売値 💰${marketSellPrice(g).toFixed(1)}/個（相場 ${pct(g)}%）</span></div>
            <div>${btn('10個売る', `marketSellUI('${g}',10)`, '#2e7d32', d || have < 10)}${btn('100個売る', `marketSellUI('${g}',100)`, '#2e7d32', d || have < 100)}${btn('全部売る', `marketSellUI('${g}','all')`, '#1b5e20', d)}</div></div>`;
    }).join('');

    const buyRow = `<div style="padding:8px;">
            <div><b style="font-size:16px;">🪖</b> を買う <span style="color:#aaa; font-size:12px;"> 　買値 💰${marketBuyPrice('military').toFixed(1)}/個（相場 ${pct('military')}%）</span></div>
            <div>${btn('10個買う', `marketBuyUI('military',10)`, '#1565c0', banned)}${btn('100個買う', `marketBuyUI('military',100)`, '#1565c0', banned)}${btn('500個買う', `marketBuyUI('military',500)`, '#0d47a1', banned)}</div></div>`;

    p.innerHTML = `
        <div style="background:#15191d; border:1px solid #666; border-radius:10px; padding:18px 22px; color:#eee; width:min(640px, 96vw); max-height:92vh; overflow-y:auto;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
                <div style="font-size:20px; font-weight:bold;" title="国際市場">🏪</div>
                <button onclick="closeMarketPanel()" style="background:#444; color:#fff; border:none; border-radius:4px; padding:6px 12px; cursor:pointer;">✕ 閉じる（Esc）</button>
            </div>
            <div style="margin-bottom:6px;">所持金 <b style="color:#ffd54f; font-size:18px;">💰 ${Math.floor(getMoney(tag)).toLocaleString()}</b></div>
            ${banned ? '<div style="padding:8px; background:#4a1a1a; border:1px solid #b71c1c; border-radius:4px; margin-bottom:8px;">🚫 あなたの国は 🏪 から追い出されています。売り買いできません。</div>' : ''}
            <div style="font-size:11px; color:#999; margin-bottom:8px;">工業都市の生産ラインを 🏪 / 🪖 にすると在庫が貯まります。たくさん売ると相場が下がり、買うと上がります（日がたつと戻ります）。</div>
            <div style="color:#9f9; font-weight:bold; margin-top:6px;">売る</div>${sellRows}
            <div style="color:#90caf9; font-weight:bold; margin-top:10px;">買う</div>${buyRow}
        </div>`;
}

setInterval(refreshMarketPanel, 1500);
