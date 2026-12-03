// economy.js - 軍隊生成・都市回復・経済
// （game.js を分割したファイル。読み込み順は index.html を参照）

// ==========================================
// 0. 実人口と最大軍量
//    - 国ごとの人口は config.js の population.byCountry（または countries.json の "population"）
//    - 人口は区画ごとに均等に割り振る。人口は「持っている区画の合計」なので、
//      新しい土地を取らない限り増えない（占領すれば占領した区画の分だけ増える）
//    - 最大軍量 = 人口 × (1 - nonMilitaryRatio)。総兵力がこれを超える補充・生産はしない
// ==========================================
// config.js の古い版（項目が足りない）でも NaN にならないよう、足りない項目は既定値で補う
function popCfg() {
    return Object.assign({ scale: 0.001, civilianGrowthPerMinute: 0.001, minMaxArmy: 3000, nonMilitaryRatio: 0.24, default: 5000000, byCountry: {} },
        (typeof GAME_CONFIG !== 'undefined' && GAME_CONFIG.population) || {});
}

function getCountryBasePopulation(tag) {
    const c = (initialCountriesData && initialCountriesData[tag]) || {};
    const cfg = popCfg();
    const table = cfg.byCountry || {};
    let base = cfg.default;
    if (typeof c.population === 'number' && c.population > 0) base = c.population;
    else if (typeof table[tag] === 'number') base = table[tag];
    return base * cfg.scale;
}

// 地図の読み込み後に1回だけ呼ぶ：各区画に人口を割り振る
function initDistrictPopulations() {
    const counts = {};
    allWorldLayers.forEach(l => {
        const t = l.feature.properties.originalOwner;
        if (t) counts[t] = (counts[t] || 0) + 1;
    });
    allWorldLayers.forEach(l => {
        const p = l.feature.properties;
        const t = p.originalOwner;
        p.population = t ? getCountryBasePopulation(t) / counts[t] : 0;
    });
    updateCountryPopulations();
    // 診断ログ（「ログを見る」で確認できる）
    Object.keys(counts).forEach(t => {
        console.log(`[pop] ${t}: 実人口=${getCountryBasePopulation(t) / popCfg().scale} ×${popCfg().scale} / 区画数=${counts[t]} → 人口 ${(countriesData[t] && countriesData[t].population) || 0}`);
    });
}

// 各国の人口（持っている区画の合計）と最大軍量を更新する
function updateCountryPopulations() {
    if (!countriesData) return;
    // 区画の人口がまだ割り振られていなければ、ここで割り振る（main.js 側の呼び出しが無い場合の保険）
    if (allWorldLayers.length > 0 && allWorldLayers[0].feature.properties.population === undefined) {
        initDistrictPopulations();
        return;
    }
    const cfg = popCfg();
    const sums = {};
    allWorldLayers.forEach(l => {
        const p = l.feature.properties;
        if (p.owner) sums[p.owner] = (sums[p.owner] || 0) + (p.population || 0);
    });
    Object.keys(countriesData).forEach(tag => {
        const c = countriesData[tag];
        c.population = Math.floor(sums[tag] || 0);
        c.maxArmy = Math.max(cfg.minMaxArmy, Math.floor(c.population * (1 - cfg.nonMilitaryRatio)));
    });
}

// 民需都市による人口増加：民需都市1つあたり毎分 人口の0.1%（civilianGrowthPerMinute）。
// 増えた分は、民需都市のある区画に割り振る（その区画を占領すると、増えた人口ごと手に入る）
function growPopulations() {
    if (!countriesData || allWorldLayers.length === 0) return;
    const ratePerSec = popCfg().civilianGrowthPerMinute / 60;
    const byCountry = {};
    allWorldLayers.forEach(l => {
        const c = l.cityRef, owner = l.feature.properties.owner;
        if (!c || !owner || surrenderedCountries.includes(owner)) return;
        const civ = getCityCount(c, 'civilian') * (typeof cityProductivity === 'function' ? cityProductivity(c) : 1);
        if (civ > 0) (byCountry[owner] = byCountry[owner] || []).push([l, civ]);
    });
    Object.keys(byCountry).forEach(tag => {
        const country = countriesData[tag];
        if (!country) return;
        const list = byCountry[tag];
        const totalCiv = list.reduce((s, x) => s + x[1], 0);
        const growth = (country.population || 0) * ratePerSec * totalCiv;
        list.forEach(([l, civ]) => {
            const p = l.feature.properties;
            p.population = (p.population || 0) + growth * civ / totalCiv;
        });
    });
}
GameClock.every(1000, growPopulations);

// 国ごとの総兵力 = 都市の駐屯兵 + 進軍中の部隊 + 出撃済みの師団
function computeForcesByCountry() {
    const f = {};
    (citys || []).forEach(c => { f[c.owner] = (f[c.owner] || 0) + (c.troops || 0); });
    if (typeof activeAdvances !== 'undefined') {
        activeAdvances.forEach(a => { f[a.attackerTag] = (f[a.attackerTag] || 0) + (a.troops || 0); });
    }
    if (typeof armies !== 'undefined') {
        armies.forEach(a => { f[a.owner] = (f[a.owner] || 0) + (a.manpower || 0); });
    }
    return f;
}

// 国旗の画像パス（countries.json の "flag"。ファイル名だけなら config の flag.dir を前置き）
function getFlagSrc(country, size) {
    // countries.json の "flag" は、ISO 3166 の2文字コード（例 "jp"）かファイル名（"JP.svg"）。コードだけなら .svg を補う
    let f = country && (country.flag || country.iso2);
    if (!f) return '';
    if (f.indexOf('/') >= 0 || /^(https?:|data:)/.test(f)) return f;
    if (f.indexOf('.') < 0) f = f.toLowerCase() + (GAME_CONFIG.flag.ext || '.svg');
    if (size && GAME_CONFIG.flag.sizedDir) return GAME_CONFIG.flag.sizedDir.replace('{size}', size) + f;
    return GAME_CONFIG.flag.dir + f;
}

// ==========================================
// 1. リアルタイム軍隊生成（軍事都市のみから生成）
// ==========================================
const ARMY_COST_MANPOWER = GAME_CONFIG.army.costManpower;
const TRAINING_SPEED = GAME_CONFIG.army.trainingSpeed;

GameClock.every(1000, () => {
    if (!countriesData || Object.keys(countriesData).length === 0) return;

    Object.entries(countriesData).forEach(([tag, country]) => {
        if (surrenderedCountries.includes(tag)) return;

        // ★ type === 'military' または専用軍事都市（isDedicatedMilitary）の都市のみを抽出
        const myMilitaryCities = citys.filter(c => c.owner === tag && (cityHasType(c, 'military') || c.isDedicatedMilitary));
        if (myMilitaryCities.length === 0) return; 

        // ★ 要望対応: 民需都市が無く人口が0の国は、そもそも軍を生成できないようにする
        if ((country.population || 0) <= 0) return;

        if (!country.manpower) country.manpower = 0;
        country.manpower += myMilitaryCities.reduce((sum, c) => sum + Math.max(1, getCityCount(c, 'military')), 0) * GAME_CONFIG.army.manpowerPerMilitaryCity; 

        if (!country.trainingProgress) country.trainingProgress = 0;
        country.trainingProgress += TRAINING_SPEED;

        if (country.manpower >= ARMY_COST_MANPOWER && country.trainingProgress >= 100) {
            country.manpower -= ARMY_COST_MANPOWER;
            country.trainingProgress = 0; 

            const spawnCity = myMilitaryCities[Math.floor(Math.random() * myMilitaryCities.length)];
            
            if (spawnCity.troops >= 1000) {
                spawnCity.troops -= 1000; // 兵力を正しく消費
                if (typeof createArmy === 'function') {
                    createArmy(spawnCity.lat, spawnCity.lng, tag, ARMY_COST_MANPOWER);
                }
            }
        }
    });
});

// ==========================================
// 2. 都市の兵力自動回復（バグ1対応）
//    以前は capacity / rate というデータだけ存在し、実際に兵力を回復させる
//    処理が一切無かったため「一度0になった軍事都市は二度と兵力を持てない」
//    状態になっていた。ここで毎秒 rate(名/分) 分だけ troops を capacity まで回復させる。
// ==========================================
GameClock.every(1000, () => {
    if (!citys || citys.length === 0) return;

    const forces = computeForcesByCountry();

    // ★ 最大軍量を超えた分は、駐屯兵から少しずつ除隊（脱走）して上限に戻す。
    //   占領・併合・初期配置などで一時的に超えても、ずっと分母を超えたままにならない
    Object.keys(forces).forEach(tag => {
        const owner = countriesData[tag];
        if (!owner || typeof owner.maxArmy !== 'number') return;
        const excess = forces[tag] - owner.maxArmy;
        if (excess <= 0) return;
        const mine = citys.filter(c => c.owner === tag && (c.troops || 0) > 0);
        const pool = mine.reduce((s, c) => s + c.troops, 0);
        if (pool <= 0) return;
        let cut = Math.min(excess, pool, Math.max(10, Math.ceil(excess * 0.02)));
        mine.forEach(c => {
            const n = Math.min(c.troops, Math.ceil(cut * c.troops / pool));
            if (n > 0) { takeUnitsFromCity(c, n); forces[tag] -= n; }
        });
    });

    citys.forEach(city => {
        if (surrenderedCountries.includes(city.owner)) return;
        // ★ 最大軍量（人口×(1-非兵士率)）に達している国は補充しない
        const owner = countriesData[city.owner];
        const maxArmy = owner && typeof owner.maxArmy === 'number' ? owner.maxArmy : Infinity;
        if ((forces[city.owner] || 0) >= maxArmy) return;
        if (city._atkAt && GameClock.nowMs() - city._atkAt < 3000) return;   // 戦闘中の都市は回復しない
        const capacity = city.capacity || 1000;
        const ratePerMinute = city.rate || 100;
        const ratePerSecond = ratePerMinute / 60;

        if ((city.troops || 0) < capacity) {
            const before = city.troops || 0;
            const room = Math.max(0, maxArmy - (forces[city.owner] || 0));
            city.troops = Math.min(capacity, Math.floor(before + Math.min(ratePerSecond, room)));
            forces[city.owner] = (forces[city.owner] || 0) + (city.troops - before);
        }
    });
});

// ==========================================
// 3. 人口・物資供給システム（要望対応）
//    - 人口 = 民需都市の数 × 固定値（即時反映、時間経過での自然増加なし）
//    - 物資 = 工業都市1つにつき毎秒+5生産
//    - 必要物資 = 人口 × 1
//    - 供給率(%) = 生産 ÷ 必要量 × 100（上限100%）
//    - 供給率が100%未満だと経済不況：都市HPが減少し、人口の実効値（生産効率）も落ちる
// ==========================================
const POP_PER_CIVILIAN_CITY = GAME_CONFIG.economy.popPerCivilianCity; // 民需都市1つあたりの人口
const SUPPLY_PER_INDUSTRIAL_CITY = GAME_CONFIG.economy.supplyPerIndustrialCity; // 工業都市1つあたりの毎秒物資生産量
const SUPPLY_PER_POPULATION = GAME_CONFIG.economy.supplyPerPopulation; // 人口1人あたりに必要な物資量

GameClock.every(1000, () => {
    if (!countriesData || Object.keys(countriesData).length === 0) return;

    updateCountryPopulations();
    const forcesByCountry = computeForcesByCountry();

    Object.entries(countriesData).forEach(([tag, country]) => {
        if (surrenderedCountries.includes(tag)) return;

        const myCities = citys.filter(c => c.owner === tag);
        // ★ 区画ごとに種類別の都市数を持つので、その合計を数える
        const civilianCount = myCities.reduce((sum, c) => sum + getCityCount(c, 'civilian') * (typeof cityProductivity === 'function' ? cityProductivity(c) : 1), 0);
        const industrialCount = myCities.reduce((sum, c) => sum + (typeof civilianIndustrial === 'function' ? civilianIndustrial(c) : getCityCount(c, 'industrial') * (typeof cityProductivity === 'function' ? cityProductivity(c) : 1)), 0);   // 民需ラインに回っている工業力だけが物資になる

        if (country.populationEfficiency === undefined) country.populationEfficiency = 1.0;

        // 実人口は updateCountryPopulations() で決まる（土地を取らない限り増えない）。
        // 物資の必要量は従来どおり「民需都市の数×固定値」で計算し、工業1:民需1で供給率100%になる
        const economicPopulation = Math.floor(civilianCount * POP_PER_CIVILIAN_CITY * country.populationEfficiency);

        const production = industrialCount * SUPPLY_PER_INDUSTRIAL_CITY;
        const required = economicPopulation * SUPPLY_PER_POPULATION;
        const supplyRatio = required > 0 ? Math.min(100, (production / required) * 100) : 100;

        country.supplyRatio = supplyRatio;
        country.militaryPower = Math.floor(forcesByCountry[tag] || 0);

        if (supplyRatio < 100) {
            // 経済不況：生産効率が徐々に低下（人口の生産が減る）
            country.populationEfficiency = Math.max(0.3, country.populationEfficiency - 0.01);
            // 経済不況：都市HPが徐々に低下（最低10で下げ止まり、都市消滅は起きない）
            myCities.forEach(c => {
                if (typeof c.hp === 'number') {
                    c.hp = Math.min(c.hp, Math.max(10, c.hp - 1)); // ★ 不況では10まで下がるが、戦闘で10未満になったHPを10に戻してしまわない
                }
            });
        } else {
            // 供給が足りていれば徐々に生産効率が回復
            country.populationEfficiency = Math.min(1.0, country.populationEfficiency + 0.02);
        }
    });

    updateStatusHudBar();
});

// 世界の全国家の中での自国の順位を計算し、画面上部のHUDバーを更新する
function updateStatusHudBar() {
    if (!playerCountry || !countriesData[playerCountry]) return;

    const hudBar = document.getElementById("statusHudBar");
    if (!hudBar) return;

    const activeTags = Object.keys(countriesData).filter(t => !surrenderedCountries.includes(t));

    const popRanking = [...activeTags].sort((a, b) => (countriesData[b].population || 0) - (countriesData[a].population || 0));
    const milRanking = [...activeTags].sort((a, b) => (countriesData[b].militaryPower || 0) - (countriesData[a].militaryPower || 0));

    const popRank = popRanking.indexOf(playerCountry) + 1;
    const milRank = milRanking.indexOf(playerCountry) + 1;
    const totalCountries = activeTags.length;

    const myCountry = countriesData[playerCountry];
    const population = myCountry.population || 0;
    const militaryPower = myCountry.militaryPower || 0;
    const supplyRatio = myCountry.supplyRatio !== undefined ? Math.round(myCountry.supplyRatio) : 100;

    // 国旗と国名は国が変わったときだけ作り直す（毎秒作り直すと画像がちらつく）
    if (hudBar.dataset.owner !== playerCountry) {
        hudBar.dataset.owner = playerCountry;
        const flagSrc = getFlagSrc(myCountry, 22);
        const flagHtml = flagSrc
            ? `<img src="${flagSrc}" alt="" onerror="this.style.display='none'" style="height:22px; vertical-align:middle; margin-right:8px; border:1px solid #666; border-radius:2px;">`
            : '';
        hudBar.innerHTML = `${flagHtml}<span style="font-weight:bold; vertical-align:middle;">${myCountry.name}</span><span id="statusHudStats" style="vertical-align:middle;"></span><span id="gameClockBox" style="margin-left:20px; padding:3px 8px; background:rgba(0,0,0,0.35); border:1px solid #666; border-radius:6px; display:inline-flex; align-items:center; gap:8px; vertical-align:middle;">${GameClock.buildHTML()}</span>`;
    }
    ensureSideMenu();
    const stats = document.getElementById("statusHudStats");
    if (!stats) return;
    const maxArmy = myCountry.maxArmy || 0;
    stats.innerHTML = `
        <span style="margin-left:16px;">👥 ${population.toLocaleString()}（世界${popRank}/${totalCountries}位）</span>
        <span style="margin-left:16px;">⚔️ ${militaryPower.toLocaleString()} / ${maxArmy.toLocaleString()}（世界${milRank}/${totalCountries}位）</span>
        <span style="margin-left:16px; color:${supplyRatio < 100 ? '#ff6b6b' : '#7CFC00'};">📦 ${supplyRatio}%</span>
        ${typeof getInfamy === 'function' && getInfamy(playerCountry) >= 1 ? `<span style="margin-left:16px; color:${getInfamy(playerCountry) >= 40 ? '#ff8a65' : '#bbb'};">😠 ${Math.round(getInfamy(playerCountry))}</span>` : ''}
        ${typeof getTrust === 'function' && getTrust(playerCountry) < 99 ? `<span style="margin-left:16px; color:#90caf9;">🏛️ ${Math.round(getTrust(playerCountry))}</span>` : ''}
        <span style="margin-left:16px; color:#ffd54f;">💰 ${Math.floor(getMoney(playerCountry)).toLocaleString()}（+${getIncomeRate(playerCountry)}/日）</span>
        <span style="margin-left:16px; color:#ffcc80;">🪖×${Math.floor(getStock(playerCountry).military)}（+${getProductionRates(playerCountry).military}/日）</span>
    `;
}


// ==========================================
// 左側のメニュー（技術・外交・市場）
// ==========================================
function ensureSideMenu() {
    if (document.getElementById('sideMenu')) return;
    const m = document.createElement('div');
    m.id = 'sideMenu';
    m.style.cssText = 'position:fixed; top:90px; left:12px; z-index:1500; display:flex; flex-direction:column; gap:6px;';
    const mk = (label, fn, bg, border, title) =>
        `<button title="${title || ''}" onclick="${fn}()" style="padding:8px 14px; background:${bg}; color:#fff; border:1px solid ${border}; border-radius:6px; cursor:pointer; font-weight:bold; text-align:left;">${label}</button>`;
    m.innerHTML = mk('🔬 技術', 'openTechPanel', '#1565c0', '#90caf9') + mk('🤝 外交', 'openDiplomacyPanel', '#2e7d32', '#a5d6a7') + mk('🏪 市場', 'openMarketPanel', '#6d4c41', '#ffcc80', '国際市場');
    document.body.appendChild(m);
}
