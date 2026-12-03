// coast.js - 「海に面した区画か（上陸できる海岸か）」の判定
// （game.js を分割したファイル。読み込み順は index.html を参照）
//
// 区画の外周の辺を数十か所サンプリングし、その辺のすぐ外側（約3km）の点が
// どの行政区画にも入っていなければ「海（または地図の無い場所）」とみなす。
// 外側の点の何割かが海なら、その区画は海岸（coastal）。結果は区画ごとに記憶する。
// 判定は上陸作戦のときだけ、必要な区画について行う（ロード時間には影響しない）。
//
// ★ 海のGeoJSON（config.js の ocean.file。例 data/ocean.json）があれば、そちらを優先する。
//    区画の外周の頂点のうち、海の輪郭線（海岸線）から OCEAN_TOLERANCE_KM 以内にあるものが
//    一定数以上あれば「海岸」とみなす。海データが無い・読み込めないときは、上の簡易判定を使う。

const COAST_OFFSET_DEG = 0.03;       // 外側に出す距離（約3km）
const COAST_SAMPLE_EDGES = 60;       // 1区画あたりに調べる辺の数
const COAST_SEA_RATIO = 0.1;         // 外側の点のうち海の割合がこれ以上なら海岸

const _coastCache = new Map();       // layer -> true/false
const _ringCache = new Map();        // layer -> [[ [lat,lng], ... ], ...]
let _coastGrid = null;               // 2度グリッド -> 区画の配列

function getLayerRings(layer) {
    let rings = _ringCache.get(layer);
    if (rings) return rings;
    rings = [];
    const walk = (a) => {
        if (!a || a.length === 0) return;
        if (a[0] && typeof a[0].lat === 'number') {
            rings.push(a.map(p => [p.lat, p.lng]));
        } else {
            a.forEach(walk);
        }
    };
    try { walk(layer.getLatLngs()); } catch (e) { /* 座標が取れない図形は対象外 */ }
    _ringCache.set(layer, rings);
    return rings;
}

// 偶奇規則（穴あき・飛び地つきの区画にも対応）
function pointInRings(lat, lng, rings) {
    let inside = false;
    for (const ring of rings) {
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
            const yi = ring[i][0], xi = ring[i][1], yj = ring[j][0], xj = ring[j][1];
            if (((yi > lat) !== (yj > lat)) && (lng < (xj - xi) * (lat - yi) / (yj - yi) + xi)) inside = !inside;
        }
    }
    return inside;
}

function buildCoastGrid() {
    _coastGrid = new Map();
    allWorldLayers.forEach(l => {
        const b = l.getBounds();
        const la0 = Math.floor(b.getSouth() / 2), la1 = Math.floor(b.getNorth() / 2);
        const lo0 = Math.floor(b.getWest() / 2), lo1 = Math.floor(b.getEast() / 2);
        for (let la = la0; la <= la1; la++) {
            for (let lo = lo0; lo <= lo1; lo++) {
                const k = la * 100000 + lo;
                let a = _coastGrid.get(k);
                if (!a) { a = []; _coastGrid.set(k, a); }
                a.push(l);
            }
        }
    });
}

// その点が、どれかの行政区画の中にあるか
function pointInAnyDistrict(lat, lng) {
    if (!_coastGrid) buildCoastGrid();
    const list = _coastGrid.get(Math.floor(lat / 2) * 100000 + Math.floor(lng / 2));
    if (!list) return false;
    for (const l of list) {
        const b = l.getBounds();
        if (lat < b.getSouth() || lat > b.getNorth() || lng < b.getWest() || lng > b.getEast()) continue;
        if (pointInRings(lat, lng, getLayerRings(l))) return true;
    }
    return false;
}

function coastLayerName(layer) {
    const p = layer.feature.properties;
    return `${p.name || p.NAME || p.shapeName || '?'} (${p.owner || '-'})`;
}

// 区画が海に面しているか
function isCoastalLayer(layer) {
    if (_coastCache.has(layer)) return _coastCache.get(layer);
    if (_oceanIndex) {
        const r = isCoastalByOcean(layer);
        _coastCache.set(layer, r);
        console.log(`[coast] ${coastLayerName(layer)}: ${r ? '海岸' : '内陸'}（海データで判定）`);
        return r;
    }
    const rings = getLayerRings(layer);
    const edges = [];
    rings.forEach(r => { for (let i = 0; i < r.length - 1; i++) edges.push([r[i], r[i + 1]]); });
    let result = false;
    if (edges.length > 0) {
        const step = Math.max(1, Math.floor(edges.length / COAST_SAMPLE_EDGES));
        let sampled = 0, sea = 0;
        for (let k = 0; k < edges.length; k += step) {
            const [p, q] = edges[k];
            const midLat = (p[0] + q[0]) / 2, midLng = (p[1] + q[1]) / 2;
            const c = Math.max(0.1, Math.cos(midLat * Math.PI / 180));
            const dx = (q[1] - p[1]) * c, dy = q[0] - p[0];
            const len = Math.hypot(dx, dy);
            if (len < 1e-5) continue;
            const nx = -dy / len, ny = dx / len;
            const a = [midLat + ny * COAST_OFFSET_DEG, midLng + (nx * COAST_OFFSET_DEG) / c];
            const b = [midLat - ny * COAST_OFFSET_DEG, midLng - (nx * COAST_OFFSET_DEG) / c];
            const aIn = pointInRings(a[0], a[1], rings), bIn = pointInRings(b[0], b[1], rings);
            if (aIn === bIn) continue;                    // 細すぎる区画などで外側が決められない辺は無視
            const out = aIn ? b : a;
            sampled++;
            if (!pointInAnyDistrict(out[0], out[1])) sea++;
        }
        result = sampled > 0 && sea > 0 && (sea / sampled) >= COAST_SEA_RATIO;
    }
    _coastCache.set(layer, result);
    console.log(`[coast] ${coastLayerName(layer)}: ${result ? '海岸' : '内陸'}（簡易判定。data/ocean.json が読み込めていません）`);
    return result;
}

// 出撃元（origin）にいちばん近い、ownerTag の海岸区画（上陸地点の候補）
function pickBeachLayer(ownerTag, originPoint) {
    const cands = allWorldLayers
        .filter(l => l.feature.properties.owner === ownerTag)
        .map(l => {
            const c = l.getBounds().getCenter();
            return { l: l, d: Math.hypot(c.lat - originPoint.lat, c.lng - originPoint.lng) };
        })
        .sort((a, b) => a.d - b.d);
    for (const it of cands) {
        if (isCoastalLayer(it.l)) return it.l;
    }
    return null;
}

// ==========================================
// 海のGeoJSONを使った判定
// ==========================================
const OCEAN_TOLERANCE_KM = 10;       // 区画の頂点と海岸線のズレとして許す距離（データの出どころが違うので少し大きめ）
const OCEAN_CELL_DEG = 0.25;
const OCEAN_MAX_SAMPLE_VERTS = 120;  // 1区画で調べる頂点の最大数
let _oceanIndex = null;              // Map: セル -> 海岸線の線分 [lat1,lng1,lat2,lng2,...]

function buildOceanIndex(geojson) {
    const index = new Map();
    let segCount = 0;
    const addRing = (ring) => {
        for (let i = 0; i < ring.length - 1; i++) {
            const la1 = ring[i][1], lo1 = ring[i][0], la2 = ring[i + 1][1], lo2 = ring[i + 1][0];
            const c0 = Math.floor(Math.min(lo1, lo2) / OCEAN_CELL_DEG), c1 = Math.floor(Math.max(lo1, lo2) / OCEAN_CELL_DEG);
            const r0 = Math.floor(Math.min(la1, la2) / OCEAN_CELL_DEG), r1 = Math.floor(Math.max(la1, la2) / OCEAN_CELL_DEG);
            for (let r = r0; r <= r1; r++) {
                for (let cc = c0; cc <= c1; cc++) {
                    const k = r * 100000 + cc;
                    let a = index.get(k);
                    if (!a) { a = []; index.set(k, a); }
                    a.push(la1, lo1, la2, lo2);
                }
            }
            segCount++;
        }
    };
    const addGeom = (g) => {
        if (!g) return;
        if (g.type === 'Polygon') g.coordinates.forEach(addRing);
        else if (g.type === 'MultiPolygon') g.coordinates.forEach(poly => poly.forEach(addRing));
        else if (g.type === 'GeometryCollection') (g.geometries || []).forEach(addGeom);
    };
    if (geojson.type === 'FeatureCollection') geojson.features.forEach(f => addGeom(f.geometry));
    else if (geojson.type === 'Feature') addGeom(geojson.geometry);
    else addGeom(geojson);
    _oceanIndex = index;
    _coastCache.clear();
    return segCount;
}

// 点 (lat,lng) から tolKm 以内に海岸線があるか
function pointNearOcean(lat, lng, tolKm) {
    const c = Math.max(0.1, Math.cos(lat * Math.PI / 180));
    const tolDeg = tolKm / 111.32;
    const r = Math.floor(lat / OCEAN_CELL_DEG), cc = Math.floor(lng / OCEAN_CELL_DEG);
    const reach = Math.max(1, Math.ceil(tolDeg / OCEAN_CELL_DEG / Math.max(0.1, c)));
    for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -reach; dc <= reach; dc++) {
            const a = _oceanIndex.get((r + dr) * 100000 + (cc + dc));
            if (!a) continue;
            for (let i = 0; i < a.length; i += 4) {
                const ax = a[i + 1] * c, ay = a[i], bx = a[i + 3] * c, by = a[i + 2];
                const px = lng * c, py = lat;
                const vx = bx - ax, vy = by - ay;
                const l2 = vx * vx + vy * vy;
                let t = l2 > 0 ? ((px - ax) * vx + (py - ay) * vy) / l2 : 0;
                t = Math.max(0, Math.min(1, t));
                const dx = px - (ax + t * vx), dy = py - (ay + t * vy);
                if (dx * dx + dy * dy <= tolDeg * tolDeg) return true;
            }
        }
    }
    return false;
}

function isCoastalByOcean(layer) {
    const verts = [];
    getLayerRings(layer).forEach(r => r.forEach(p => verts.push(p)));
    if (verts.length === 0) return false;
    const step = Math.max(1, Math.floor(verts.length / OCEAN_MAX_SAMPLE_VERTS));
    let sampled = 0, near = 0;
    for (let i = 0; i < verts.length; i += step) {
        sampled++;
        if (pointNearOcean(verts[i][0], verts[i][1], OCEAN_TOLERANCE_KM)) near++;
    }
    // 海岸線の近くにある頂点が一定数以上あれば海岸（国境が海に抜ける1点だけ接している区画は除く）
    return near >= Math.min(3, Math.ceil(sampled * 0.5)) && near / sampled >= 0.03;
}

// 起動時に海のデータを読み込む（無くてもゲームは動く。その場合は簡易判定）
function loadOceanData() {
    const cfg = (typeof GAME_CONFIG !== 'undefined' && GAME_CONFIG.ocean) || {};
    if (!cfg.file) return;
    fetch(cfg.file)
        .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
        .then(gj => {
            const t0 = performance.now();
            const n = buildOceanIndex(gj);
            console.log(`[ocean] ${cfg.file} を読み込みました（海岸線の線分 ${n} 本, ${Math.round(performance.now() - t0)} ms）。上陸できる海岸の判定に使います。`);
        })
        .catch(e => console.warn(`[ocean] ${cfg.file} を読み込めませんでした（簡易判定を使います）: ${e.message}`));
}
loadOceanData();
