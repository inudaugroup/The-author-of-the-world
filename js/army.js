// 全軍隊データを管理する配列
let armies = [];

// 軍隊 ID を自動採番するためのカウンター
let nextArmyId = 1;

/**
 * 指定した座標（都市など）に軍隊を生成してマップに表示する関数
 * @param {number} lat - 緯度
 * @param {number} lng - 経度
 * @param {string} ownerTag - 所有国のタグ (例: "JPN", "RUS")
 * @param {number} manpower - 兵力 (例: 1000)
 */
function createArmy(lat, lng, ownerTag, manpower = 1000) {
    // 国ごとのカラーを取得（設定がなければ黒）
    const country = countriesData[ownerTag];
    const armyColor = country ? country.color : "black";
    const countryName = country ? country.name : ownerTag;

    const armyId = `army_${nextArmyId++}`;

    // Leafletの DivIcon を使って、テキスト入りの丸型アイコンを作成
    const armyIcon = L.divIcon({
        className: 'custom-army-icon',
        html: `
            <div class="army-marker" style="background-color: ${armyColor};">
                <span class="army-symbol">⚔️</span>
            </div>
        `,
        iconSize: [28, 28],
        iconAnchor: [14, 14] // 中心を座標に合わせる
    });

    // マップ上にマーカーを配置
    const marker = L.marker([lat, lng], { icon: armyIcon }).addTo(map);

    // ポップアップの設定
    marker.bindPopup(`
        <div style="text-align: center;">
            <b>${countryName} 師団 (${armyId})</b><br>
            <span>兵力: ${manpower.toLocaleString()} 人</span>
        </div>
    `);

    // 軍隊データオブジェクト
    const newArmy = {
        id: armyId,
        owner: ownerTag,
        lat: lat,
        lng: lng,
        manpower: manpower,
        marker: marker
    };

    armies.push(newArmy);
    console.log(`[軍隊配備] ${countryName} (${ownerTag}) の部隊が生成されました。 ID: ${armyId}`);

    return newArmy;
}
GameClock.every(1000, () => {
    if (!countriesData || Object.keys(countriesData).length === 0) return;

    Object.entries(countriesData).forEach(([tag, country]) => {
        if (surrenderedCountries.includes(tag)) return;

        // ★ 変更点：所有している都市のうち「軍事拠点」だけを抽出！
        const myBases = citys.filter(c => c.owner === tag && c.isMilitaryBase);
        if (myBases.length === 0) return; // 軍事拠点が全滅していたら兵士は作れない

        // 人的資源の蓄積（軍事拠点の数に応じる）
        if (!country.manpower) country.manpower = 0;
        country.manpower += myBases.reduce((sum, c) => sum + Math.max(1, getCityCount(c, 'military')), 0) * GAME_CONFIG.army.manpowerPerBase; 

        if (!country.trainingProgress) country.trainingProgress = 0;
        country.trainingProgress += TRAINING_SPEED;

        // 人的資源・訓練度が溜まったら軍事拠点からランダムで出撃！
        if (country.manpower >= ARMY_COST_MANPOWER && country.trainingProgress >= 100) {
            country.manpower -= ARMY_COST_MANPOWER;
            country.trainingProgress = 0; 

            // 軍事拠点の中からランダムでスポーン場所を選択
            const spawnBase = myBases[Math.floor(Math.random() * myBases.length)];

            if (typeof createArmy === 'function') {
                createArmy(
                    spawnBase.lat, 
                    spawnBase.lng, 
                    tag, 
                    ARMY_COST_MANPOWER
                );
                console.log(`【配備報告】${country.name} (${tag}) が 軍事拠点 [${spawnBase.name}] に師団を配置！`);
            }
        }
    });
});