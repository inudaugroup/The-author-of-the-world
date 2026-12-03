// city-model.js - 都市モデルと表示
// （game.js を分割したファイル。読み込み順は index.html を参照）

// ==========================================
// 区画ごとの都市モデル
//   1つの行政区画に最大 GAME_CONFIG.cities.maxPerArea 個まで都市を置ける。
//   city.counts = { military, industrial, civilian } で種類ごとの数を持つ。
//   HP は「都市1つのHP × 都市の数」（20個なら20倍の硬さ）。
// ==========================================
const CITY_TYPES = ['military', 'industrial', 'civilian'];

function cityTotal(c) {
    if (!c || !c.counts) return 0;
    return CITY_TYPES.reduce((sum, t) => sum + (c.counts[t] || 0), 0);
}

// 古い形式の都市データ（counts を持たないもの）も、ここで種類別カウント方式に揃える
function ensureCityModel(c) {
    if (!c) return c;
    if (!c.counts) {
        c.counts = { military: 0, industrial: 0, civilian: 0 };
        const t = CITY_TYPES.includes(c.type) ? c.type : 'civilian';
        c.counts[t] = 1;
    }
    if (!c.maxHp) c.maxHp = GAME_CONFIG.cities.hpPerCity * Math.max(1, cityTotal(c));
    return c;
}

function getCityCount(c, type) {
    ensureCityModel(c);
    return c.counts[type] || 0;
}

function cityHasType(c, type) {
    return getCityCount(c, type) > 0;
}

function cityMaxHp(c) {
    ensureCityModel(c);
    return c.maxHp;
}

// 兵を出撃・移動させられる都市か（軍事都市を含む区画、または初期設置都市）
function isDispatchCity(c) {
    return !!c && (cityHasType(c, 'military') || !!c.isInitialCity);
}

// 数が変わったあとに、合計・HP上限・代表タイプ・軍事拠点フラグを計算し直す
function recomputeCity(city) {
    ensureCityModel(city);
    const total = Math.max(1, cityTotal(city));
    const prevMax = city.maxHp || 0;
    const newMax = GAME_CONFIG.cities.hpPerCity * total;
    // 増えた分は満タンで加わり、減った分は上限に丸める
    if (newMax > prevMax) city.hp = (typeof city.hp === 'number' ? city.hp : prevMax) + (newMax - prevMax);
    city.maxHp = newMax;
    city.hp = Math.min(typeof city.hp === 'number' ? city.hp : newMax, newMax);
    // 代表タイプ = いちばん数が多い種類（同数なら 軍事 > 工業 > 民需）
    city.type = CITY_TYPES.slice().sort((a, b) =>
        ((city.counts[b] || 0) - (city.counts[a] || 0)) || (CITY_TYPES.indexOf(a) - CITY_TYPES.indexOf(b)))[0];
    city.isMilitaryBase = (city.counts.military || 0) > 0;
}

// 構成を丸ごと指定する（首都の初期構成用）。上限を超える分は切り捨て、HPは満タンにする
function applyCityComposition(city, comp) {
    city.counts = { military: 0, industrial: 0, civilian: 0 };
    let left = GAME_CONFIG.cities.maxPerArea;
    CITY_TYPES.forEach(t => {
        const n = Math.min(left, Math.max(0, parseInt(comp && comp[t], 10) || 0));
        city.counts[t] = n;
        left -= n;
    });
    if (cityTotal(city) === 0) city.counts.civilian = 1;
    city.maxHp = 0;
    city.hp = 0;
    recomputeCity(city);
    city.hp = city.maxHp;
}

// 初期都市の種類（config.js の initialCityPattern を順番に割り当てる）
function pickInitialCityType(index) {
    const pattern = GAME_CONFIG.cities.initialCityPattern;
    if (!Array.isArray(pattern) || pattern.length === 0) return 'civilian';
    const t = pattern[index % pattern.length];
    return CITY_TYPES.includes(t) ? t : 'civilian';
}

// 区画の人口（民需都市の数 × 1つあたりの人口 × その国の生産効率）
function getDistrictPopulation(layer) {
    // 実人口：区画ごとに割り振った値（initDistrictPopulations）
    if (!layer || !layer.feature) return 0;
    return Math.floor(layer.feature.properties.population || 0);
}

// 都市データ生成関数（type: 'military' | 'industrial' | 'civilian'。1つ目の都市として作る）
function createCityData(areaName, lat, lng, ownerTag, isDedicatedMilitary = false, type = 'civilian') {
    if (isDedicatedMilitary) type = 'military';
    if (!CITY_TYPES.includes(type)) type = 'civilian';
    const base = GAME_CONFIG.cities[type];
    const city = {
        name: isDedicatedMilitary ? areaName + " [軍事要塞]" : areaName,
        lat: lat,
        lng: lng,
        hp: GAME_CONFIG.cities.hpPerCity,
        maxHp: GAME_CONFIG.cities.hpPerCity,
        owner: ownerTag,
        type: type,
        isDedicatedMilitary: !!isDedicatedMilitary,
        isMilitaryBase: type === 'military',
        troops: base.troops,
        capacity: base.capacity,
        rate: base.rate,
        counts: { military: 0, industrial: 0, civilian: 0 }
    };
    city.counts[type] = 1;
    return city;
}

// ==========================================
// 地図上の都市表示（円マーカー＋「種類アイコンと数」のラベル）
// ==========================================
function buildCityLabelHTML(layer) {
    const city = ensureCityModel(layer.cityRef);
    const owner = layer.feature.properties.owner;
    const color = countriesData[owner] ? countriesData[owner].color : "#888";
    const icons = CITY_TYPES.filter(t => (city.counts[t] || 0) > 0)
        .map(t => `<span class="cl-item">${getCitySymbol(t)}<b>${city.counts[t]}</b></span>`).join("");
    const pop = getDistrictPopulation(layer);
    const sub = `兵 ${Math.floor(city.troops || 0).toLocaleString()}` + (pop > 0 ? ` / 人 ${pop.toLocaleString()}` : "");
    return `<div class="city-label-inner" style="border-color:${color};">
        <div class="cl-icons">${icons}</div>
        <div class="cl-sub">${sub}</div>
    </div>`;
}

// 区画の円マーカーとラベルを、今の都市データに合わせて作成・更新する（毎秒呼ばれても軽い作りにしてある）
function refreshCityVisual(layer) {
    if (!layer || !layer.feature) return;
    const city = layer.cityRef;

    if (!city) {
        if (layer.cityMarker) { map.removeLayer(layer.cityMarker); layer.cityMarker = null; }
        if (layer.cityLabel) { map.removeLayer(layer.cityLabel); layer.cityLabel = null; }
        if (layer.capitalMarker) { map.removeLayer(layer.capitalMarker); layer.capitalMarker = null; }
        layer._labelHtml = null;
        layer._popupHtml = null;
        cityVisualLayers.delete(layer);
        return;
    }

    ensureCityModel(city);
    const owner = layer.feature.properties.owner;

    // 選んだ国以外の都市アイコン・ラベル・首都マークは出さない（占領して自国になったら出る）
    if ((GAME_CONFIG.ui || {}).iconsOwnOnly !== false && playerCountry && owner !== playerCountry) {
        if (layer.cityMarker) { map.removeLayer(layer.cityMarker); layer.cityMarker = null; }
        if (layer.cityLabel) { map.removeLayer(layer.cityLabel); layer.cityLabel = null; }
        if (layer.capitalMarker) { map.removeLayer(layer.capitalMarker); layer.capitalMarker = null; }
        layer._labelHtml = null; layer._popupHtml = null;
        cityVisualLayers.add(layer);
        return;
    }
    const color = countriesData[owner] ? countriesData[owner].color : "blue";
    const radius = city.type === 'military' ? 600 : (city.type === 'industrial' ? 450 : 350);

    if (!layer.cityMarker) {
        layer.cityMarker = L.circle([city.lat, city.lng], {
            color: color, radius: radius, weight: 2,
            fillOpacity: city.type === 'civilian' ? 0.5 : 0.8
        }).addTo(map);
    } else {
        layer.cityMarker.setStyle({ color: color });
        layer.cityMarker.setRadius(radius);
    }

    const ownerName = countriesData[owner] ? countriesData[owner].name : owner;
    const popupHtml = `<b>${city.name}</b><br>` +
        CITY_TYPES.filter(t => (city.counts[t] || 0) > 0).map(t => `${getCitySymbol(t)} ${getCityTypeName(t)} ×${city.counts[t]}`).join("<br>") +
        `<br><span>所有国: ${ownerName}</span>`;
    if (layer._popupHtml !== popupHtml) {
        layer.cityMarker.bindPopup(popupHtml);
        layer._popupHtml = popupHtml;
    }

    const labelHtml = buildCityLabelHTML(layer);
    const icon = () => L.divIcon({ className: 'city-label', html: labelHtml, iconSize: null, iconAnchor: [-8, 14] });
    if (!layer.cityLabel) {
        layer.cityLabel = L.marker([city.lat, city.lng], {
            icon: icon(), interactive: false, keyboard: false, zIndexOffset: -500
        }).addTo(map);
        layer._labelHtml = labelHtml;
    } else if (layer._labelHtml !== labelHtml) {
        layer.cityLabel.setIcon(icon());
        layer._labelHtml = labelHtml;
    }
    // ★ 首都は、金色の縁の🏛アイコンで目立たせる
    const isCapital = !!layer.feature.properties.isCapitalArea;
    if (isCapital) {
        const capKey = color;
        if (!layer.capitalMarker) {
            layer.capitalMarker = L.marker([city.lat, city.lng], {
                icon: capitalIcon(color), interactive: false, keyboard: false, zIndexOffset: 800
            }).addTo(map);
            layer._capKey = capKey;
        } else if (layer._capKey !== capKey) {
            layer.capitalMarker.setIcon(capitalIcon(color));
            layer._capKey = capKey;
        }
    } else if (layer.capitalMarker) {
        map.removeLayer(layer.capitalMarker);
        layer.capitalMarker = null;
    }
    cityVisualLayers.add(layer);
}

function capitalIcon(color) {
    return L.divIcon({
        className: 'capital-marker',
        html: `<div style="width:30px; height:30px; border-radius:50%; background:${color}; border:3px solid #ffd700;
            box-shadow:0 0 0 2px rgba(0,0,0,0.65), 0 2px 8px rgba(0,0,0,0.7); display:flex; align-items:center; justify-content:center;
            font-size:17px; line-height:1;">🏛</div>`,
        iconSize: [30, 30],
        iconAnchor: [15, 15]
    });
}

function refreshAllCityVisuals() {
    if (cityVisualLayers.size === 0) return;
    cityVisualLayers.forEach(layer => refreshCityVisual(layer));
}

// 初期都市を区画に登録し、データ(citys)とマーカーを作る共通処理
//   ランダム選出・固定都市リストのどちらからも使う
function registerInitialCity(layer, tag, country, areaName, lat, lng, typeIndex = 0) {
    const props = layer.feature.properties;

    // ★ 要望対応: 初期都市は 工業→民需→軍事 の順に種類を割り当てる（工業 ≧ 民需 なので物資供給率100%で始まる）
    const cityData = createCityData(areaName, lat, lng, tag, false, pickInitialCityType(typeIndex));
    cityData.isInitialCity = true; // ★ FIX(バグ6対応): 初期設置都市の目印。軍事都市指定なしでも部隊運用可能にする
    citys.push(cityData);

    layer.cityRef = cityData;
    layer.hasCity = true;
    props.hasCity = true;

    // 地図上のマーカーとラベル（種類アイコン＋数）を作る
    if (layer.cityMarker) {
        map.removeLayer(layer.cityMarker);
        layer.cityMarker = null;
    }
    refreshCityVisual(layer);

    return cityData;
}

// 指定座標に最も近い「まだ都市のない」区画を探す（maxDist は度単位）
function findNearestFreeLayer(lat, lng, rootLayer, maxDist) {
    let best = null;
    let bestDist = Infinity;
    const visit = (layer) => {
        if (!layer) return;
        if (layer.feature && typeof layer.getBounds === 'function' && !layer.cityRef) {
            const c = layer.getBounds().getCenter();
            const d = Math.hypot(c.lat - lat, c.lng - lng);
            if (d < bestDist) { bestDist = d; best = layer; }
        }
        if (layer.eachLayer && typeof layer.eachLayer === 'function') {
            layer.eachLayer(inner => visit(inner));
        }
    };
    visit(rootLayer);
    return (best && bestDist <= maxDist) ? best : null;
}
