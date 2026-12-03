// adjacency.js - 隣接グラフ構築
// （game.js を分割したファイル。読み込み順は index.html を参照）

// ==========================================
// 隣接グラフの構築（HOI4風：隣接ベースの占領・経路自動攻撃の土台）
//    境界が近い（3km以内）区画同士を隣接とみなし、layer._adjacentLayers に相互参照を持たせる。
//    バウンディングボックス(bbox)で候補を絞ってから、重なる範囲の頂点だけを比べる。
// ==========================================
let allWorldLayers = [];

function yieldToBrowser() {
    return new Promise(resolve => setTimeout(resolve, 0));
}

// 前回の yield から一定時間（ms）経った時だけブラウザへ制御を返す。
// 以前は10区画ごとに必ず setTimeout を挟んでおり、setTimeout の最小待ち時間(約4ms)が
// 区画数ぶん積み重なって、計算以外の「待ち」だけで数秒かかっていた。
let _lastYieldAt = 0;
async function yieldIfNeeded(maxMs = 30) {
    const now = performance.now();
    if (now - _lastYieldAt < maxMs) return;
    await yieldToBrowser();
    _lastYieldAt = performance.now();
}

async function buildAdjacencyGraph() {
    console.time("隣接グラフ構築");
    allWorldLayers = [];
    _lastYieldAt = performance.now();

    Object.values(countryMapLayers).forEach(rootLayer => {
        const collect = (layer) => {
            if (!layer) return;
            if (layer.feature) allWorldLayers.push(layer);
            if (layer.eachLayer && typeof layer.eachLayer === 'function') {
                layer.eachLayer(inner => collect(inner));
            }
        };
        collect(rootLayer);
    });

    const N = allWorldLayers.length;
    allWorldLayers.forEach(layer => { layer._adjacentLayers = []; });

    // ==========================================
    // バウンディングボックス（bbox）方式
    //   1) 各区画の頂点を平らな配列に取り出し、bbox を自前で求める（getBounds より軽い）
    //   2) bbox を 2度グリッドに振り分け、同じセルにいる区画だけを候補ペアにする
    //   3) 候補ペアのうち bbox（BUFFER分だけ広げたもの）が重ならないペアは即除外
    //   4) 残ったペアも、「お互いの bbox が重なる範囲の中にある頂点」だけを比べる
    //      （全頂点同士を総当たりしない／小さな格子ハッシュで近傍だけ調べる）
    //   以前の「頂点を周囲9マスに文字列キーで登録する」処理と Haversine の
    //   総当たりを無くし、計算量を大きく減らした。
    // ==========================================
    const BUFFER_KM = 3;                       // 境界のズレとして許容する距離
    const BUF_DEG = BUFFER_KM / 111.32;        // 約 0.027度
    const BUF2 = BUF_DEG * BUF_DEG;

    const verts = new Array(N);                // [lat0,lng0,lat1,lng1,...]
    const bbox = new Float64Array(N * 4);      // minLat,minLng,maxLat,maxLng
    const valid = new Uint8Array(N);

    for (let i = 0; i < N; i++) {
        const layer = allWorldLayers[i];
        const arr = [];
        let minLa = Infinity, minLo = Infinity, maxLa = -Infinity, maxLo = -Infinity;
        const walk = (latlngs) => {
            for (let k = 0; k < latlngs.length; k++) {
                const p = latlngs[k];
                if (Array.isArray(p)) {
                    walk(p);
                } else if (p && typeof p.lat === 'number') {
                    arr.push(p.lat, p.lng);
                    if (p.lat < minLa) minLa = p.lat;
                    if (p.lat > maxLa) maxLa = p.lat;
                    if (p.lng < minLo) minLo = p.lng;
                    if (p.lng > maxLo) maxLo = p.lng;
                }
            }
        };
        if (typeof layer.getLatLngs === 'function') {
            try { walk(layer.getLatLngs()); } catch (e) { /* 座標が取れない図形は対象外 */ }
        }
        verts[i] = arr;
        if (arr.length > 0) {
            valid[i] = 1;
            bbox[i * 4] = minLa; bbox[i * 4 + 1] = minLo;
            bbox[i * 4 + 2] = maxLa; bbox[i * 4 + 3] = maxLo;
        }
        if (i % 50 === 49) {
            graphProgress(0.30 * i / N, `隣接関係を調べています… ${i + 1}/${N}`);
            await yieldIfNeeded();
        }
    }
    console.log(`[graph] vertices collected for ${N} districts (${loadElapsedMs()} ms since start)`);

    // --- 2) 空間グリッドで候補ペアを絞る ---
    graphProgress(0.30, '近くの区画を探しています…');
    const CELL_DEG = 2;
    const grid = new Map();
    for (let i = 0; i < N; i++) {
        if (!valid[i]) continue;
        const la0 = Math.floor((bbox[i * 4] - BUF_DEG) / CELL_DEG);
        const la1 = Math.floor((bbox[i * 4 + 2] + BUF_DEG) / CELL_DEG);
        const lo0 = Math.floor((bbox[i * 4 + 1] - BUF_DEG) / CELL_DEG);
        const lo1 = Math.floor((bbox[i * 4 + 3] + BUF_DEG) / CELL_DEG);
        for (let la = la0; la <= la1; la++) {
            for (let lo = lo0; lo <= lo1; lo++) {
                const key = la * 100000 + lo;
                let a = grid.get(key);
                if (!a) { a = []; grid.set(key, a); }
                a.push(i);
            }
        }
    }

    // 緯度が高いほど経度1度が短いので、経度側の許容は 1/cos(lat) 倍に広げて判定する
    const bboxTouch = (i, j) => {
        const midLat = (bbox[i * 4] + bbox[i * 4 + 2]) / 2;
        const padLng = BUF_DEG / Math.max(0.1, Math.cos(midLat * Math.PI / 180));
        return !(bbox[i * 4 + 2] + BUF_DEG < bbox[j * 4] ||
                 bbox[j * 4 + 2] + BUF_DEG < bbox[i * 4] ||
                 bbox[i * 4 + 3] + padLng < bbox[j * 4 + 1] ||
                 bbox[j * 4 + 3] + padLng < bbox[i * 4 + 1]);
    };

    // --- 3) bbox が触れているペアだけに絞る ---
    const seen = new Set();
    const pairs = [];
    let cellCount = 0;
    for (const indices of grid.values()) {
        for (let a = 0; a < indices.length; a++) {
            for (let b = a + 1; b < indices.length; b++) {
                const i = indices[a], j = indices[b];
                const key = i < j ? i * N + j : j * N + i;
                if (seen.has(key)) continue;
                seen.add(key);
                if (bboxTouch(i, j)) pairs.push(i < j ? [i, j] : [j, i]);
            }
        }
        if (++cellCount % 100 === 0) await yieldIfNeeded();
    }
    seen.clear();
    console.log(`[graph] bbox filter: ${pairs.length} candidate pairs (${loadElapsedMs()} ms since start)`);

    // --- 4) 重なり範囲内の頂点だけを格子ハッシュで比べる ---
    const cosCache = (lat) => Math.cos(lat * Math.PI / 180);
    const isNear = (i, j) => {
        // 2つの bbox が重なる範囲（BUFFER分広げる）
        const midLat = (Math.max(bbox[i * 4], bbox[j * 4]) + Math.min(bbox[i * 4 + 2], bbox[j * 4 + 2])) / 2;
        const c = Math.max(0.1, cosCache(midLat));
        const padLng = BUF_DEG / c;
        const loLa = Math.max(bbox[i * 4], bbox[j * 4]) - BUF_DEG;
        const hiLa = Math.min(bbox[i * 4 + 2], bbox[j * 4 + 2]) + BUF_DEG;
        const loLo = Math.max(bbox[i * 4 + 1], bbox[j * 4 + 1]) - padLng;
        const hiLo = Math.min(bbox[i * 4 + 3], bbox[j * 4 + 3]) + padLng;

        // 頂点が少ない方の「範囲内の頂点」を格子に入れ、多い方の頂点で照合する
        let A = verts[i], B = verts[j];
        if (A.length > B.length) { const t = A; A = B; B = t; }
        const cell = new Map();
        let any = false;
        for (let k = 0; k < A.length; k += 2) {
            const la = A[k], lo = A[k + 1];
            if (la < loLa || la > hiLa || lo < loLo || lo > hiLo) continue;
            const key = Math.floor(la / BUF_DEG) * 1000003 + Math.floor((lo * c) / BUF_DEG);
            let a = cell.get(key);
            if (!a) { a = []; cell.set(key, a); }
            a.push(la, lo);
            any = true;
        }
        if (!any) return false;
        for (let k = 0; k < B.length; k += 2) {
            const la = B[k], lo = B[k + 1];
            if (la < loLa || la > hiLa || lo < loLo || lo > hiLo) continue;
            const cy = Math.floor(la / BUF_DEG), cx = Math.floor((lo * c) / BUF_DEG);
            for (let dy = -1; dy <= 1; dy++) {
                for (let dx = -1; dx <= 1; dx++) {
                    const a = cell.get((cy + dy) * 1000003 + (cx + dx));
                    if (!a) continue;
                    for (let m = 0; m < a.length; m += 2) {
                        const ddy = a[m] - la;
                        const ddx = (a[m + 1] - lo) * c;
                        if (ddy * ddy + ddx * ddx <= BUF2) return true;
                    }
                }
            }
        }
        return false;
    };

    let linkedCount = 0;
    for (let p = 0; p < pairs.length; p++) {
        const i = pairs[p][0], j = pairs[p][1];
        if (isNear(i, j)) {
            allWorldLayers[i]._adjacentLayers.push(allWorldLayers[j]);
            allWorldLayers[j]._adjacentLayers.push(allWorldLayers[i]);
            linkedCount++;
        }
        if (p % 20 === 19) {
            graphProgress(0.40 + 0.60 * p / pairs.length, `国境を照合しています… ${p + 1}/${pairs.length}`);
            await yieldIfNeeded();
        }
    }
    graphProgress(1, '隣接グラフの仕上げ中…');

    console.log(`隣接グラフの構築が完了しました（区画数: ${N}, 候補ペア: ${pairs.length}, 隣接ペア: ${linkedCount}）`);
    console.timeEnd("隣接グラフ構築");
}
