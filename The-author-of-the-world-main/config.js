// ==========================================
// ゲーム設定（config.js）
//   ゲームバランスに関わる数値をここにまとめています。数値を書き換えるだけで調整できます。
//   index.html で army.js / game.js より先に読み込まれます。
// ==========================================
const GAME_CONFIG = {

    // ---- デバッグ ----
    debug: {
        /*コマンド	内容
help	コマンド一覧
tags	国タグの一覧（降伏済みも表示）
troops [数]	自国の全都市の兵力を +数（既定 5000）
fill	自国の全都市の兵力を上限まで満タン
heal	自国の全都市のHPを全回復
manpower [数]	人的資源を +数（既定 10000）
train	訓練度を100%に
war <タグ>	指定国と交戦状態にする
peace <タグ>	交戦状態を解除
surrender <タグ>	指定国を即降伏させ、全土を自国領に*/
        cheatEnabled: true,         // チートコンソール(F2)。完成版では false
        logViewer: true             // ログ画面（黒い画面）のボタンと F9 キー。完成版では false（ロード中のボタンは残る）
    },

    // ---- 軍の生産 ----
    army: {
        costManpower: 1000,         // 師団1つあたりの人的資源コスト（兵力もこの数）
        trainingSpeed: 10,          // 毎秒の訓練度の増加量（100で1師団ぶん）
        manpowerPerMilitaryCity: 20, // 軍事都市1つあたりの毎秒の人的資源（game.js 側の生産）
        manpowerPerBase: 30         // 軍事拠点1つあたりの毎秒の人的資源（army.js 側の生産）
    },

    // ---- 人口・物資 ----
    economy: {
        popPerCivilianCity: 1000,   // 民需都市1つあたりの人口
        supplyPerIndustrialCity: 1000, // 工業都市1つあたりの毎秒の物資生産量（民需1つの人口1000×必要量1 = 1000 なので、工業1:民需1で供給率100%）
        supplyPerPopulation: 1      // 人口1人あたりに必要な物資量
    },

    // ---- 戦闘 ----
    combat: {
        attackerLossRate: 0.12,     // 毎秒、攻撃側が受ける損害の係数（小さいほど戦闘が長引く）
        defenderLossRate: 0.15,     // 毎秒、防衛側が受ける損害の係数
        hpDamagePerTick: 8,         // 防衛兵力が尽きた後、毎秒削る都市HP量
        amphibiousTroopMultiplier: 3, // 上陸作戦に必要な兵力（防衛兵力の何倍か）
        landingGarrisonRatio: 0.2   // 上陸成功時に現地へ残す兵力の割合
    },

    // ---- 進軍ルート（敵領の通過コストを大きくすると遠回りでも自国領を優先する） ----
    route: {
        costOwn: 1,
        costEnemy: 100000
    },

    // ---- 都市 ----
    cities: {
        hpPerCity: 100,             // 都市1つあたりのHP。区画のHP = これ × 区画内の都市の数（20個なら20倍の硬さ）
        maxPerArea: 20,             // 1つの行政区画に置ける都市の最大数
        extraCityRatio: 0.06,       // 初期都市数 = 行政区画数 × この割合
        minExtraCities: 2,          // 首都以外の初期都市の最小数
        maxExtraCities: 15,         // 首都以外の初期都市の最大数
        // 首都の区画の初期構成。軍事・工業・民需を1つずつ置くと、小国でも開始時から人口と物資供給が成り立つ
        // （元の「軍事1つだけ」に戻すなら { military: 1 }）
        capitalStart: { military: 1, industrial: 1, civilian: 1 },
        // 首都以外の初期都市の種類を、この並びで順番に割り当てる（工業 ≧ 民需 になるので供給率100%で始まる）
        initialCityPattern: ["industrial", "civilian", "military"],
        // capacity=兵力の上限 / rate=毎分の兵力回復（都市1つの初期値）
        capital:    { troops: 1000, capacity: 20000, rate: 500 },
        military:   { troops: 1000, capacity: 20000, rate: 500 },
        industrial: { troops: 500,  capacity: 1000,  rate: 100 },
        civilian:   { troops: 500,  capacity: 1000,  rate: 100 }
    },

    // ---- 操作 ----
    ui: {
        dragSelectThresholdPx: 5    // ドラッグ範囲選択とみなす最小の移動量(px)
    }
};