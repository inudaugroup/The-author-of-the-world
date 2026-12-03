// money.js - 国のお金（所持金・収入・支払い）
// （読み込み順は index.html を参照。tech.js の後）
//
//   ・お金は countriesData[国].money。始めは config.js の money.start
//   ・収入は1日ごと: 民需都市と工業都市の数 × 単価（放浪混乱中の区画は減る）。国際市場での販売収入は、あとで足す
//   ・都市を建てるとお金がかかる（money.buildCost）。足りないと建てられない

function moneyCfg() { return GAME_CONFIG.money; }

function getMoney(tag) {
    const c = countriesData && countriesData[tag];
    if (!c) return 0;
    if (typeof c.money !== 'number') c.money = moneyCfg().start;
    return c.money;
}

function addMoney(tag, amount) {
    const c = countriesData && countriesData[tag];
    if (!c) return;
    c.money = getMoney(tag) + amount;
}

// お金が足りれば払って true、足りなければ何もせず false
function spendMoney(tag, amount) {
    if (getMoney(tag) < amount) return false;
    countriesData[tag].money -= amount;
    return true;
}

function getCityBuildCost(type) {
    const v = moneyCfg().buildCost[type];
    return typeof v === 'number' ? v : 0;
}

// 1日の収入（税収）
function getIncomeRate(tag) {
    const cfg = moneyCfg().incomePerDay;
    let sum = 0;
    (citys || []).forEach(c => {
        if (c.owner !== tag) return;
        ensureCityModel(c);
        const prod = cityProductivity(c);
        sum += (getCityCount(c, 'civilian') * cfg.civilian + getCityCount(c, 'industrial') * cfg.industrial + getCityCount(c, 'military') * (cfg.military || 0)) * prod;
    });
    return Math.round(sum * 10) / 10;
}

// 1日ごとに、収入を加える
GameClock.onDay(() => {
    if (!countriesData || !citys || !citys.length) return;
    new Set(citys.map(c => c.owner)).forEach(tag => {
        if (!countriesData[tag] || surrenderedCountries.includes(tag)) return;
        addMoney(tag, getIncomeRate(tag) * (typeof cpuBonus === 'function' ? cpuBonus(tag, 'money') : 1));
    });
});
