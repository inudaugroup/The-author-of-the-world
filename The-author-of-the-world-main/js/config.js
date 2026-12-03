// ==========================================
// ゲーム設定（config.js）
//   ゲームバランスに関わる数値をここにまとめています。数値を書き換えるだけで調整できます。
//   index.html で army.js / game.js より先に読み込まれます。
// ==========================================
const GAME_CONFIG = {

    // ---- デバッグ ----
    debug: {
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

    // ---- 実人口・軍量の上限 ----
    population: {
        scale: 0.001,               // 実人口にかける倍率（1/1000）
        civilianGrowthPerMinute: 0.001, // 民需都市1つあたり、毎分 人口の0.1% 増える（都市が多いほど速い）
        minMaxArmy: 3000,           // 小国でも最低これだけは軍を持てる（最大軍量の下限）
        nonMilitaryRatio: 0.24,     // 人口のうち兵になれない割合（子供・高齢者など。23〜25%前後）。最大軍量 = 人口 × (1 - この値)
        default: 5000000,           // 下の表に無い国の人口
        // 人口は新しい土地を取らない限り増えない（区画ごとに均等に割り振り、占領した区画の分だけ増える）
        // countries.json に "population": 数値 を書くと、そちらが優先されます
        byCountry: {
            SNL: 5000000,       // 架空国
            JPN: 120000000,
            CHN: 1410000000,
            RUS: 146000000,
            KOR: 51700000,
            DPRK: 26000000,
            KAZ: 20000000,
            ITA: 59000000,
            AFG: 42000000,
            AND: 80000,
            EST: 1370000,
            IND: 1430000000,
            IRL: 5300000,
            LAO: 7600000,
            MLT: 540000,
            MNE: 620000,
            NOR: 5500000,
            SVN: 2100000,
            TZA: 67000000
        }
    },

    // ---- 兵種（軍事都市で、駐屯兵をこの兵種に割り振る） ----
    //   cost: 消費する兵力（歩兵何人分か） / attack・hp: 部隊1つあたりの強さ（歩兵=1）
    units: {
        infantry: { cost: 1, attack: 1, hp: 1 },
        elite:    { cost: 2, attack: 2, hp: 2 },     // 精鋭歩兵：消費は歩兵2人分、強さも体力も2人分。技術「精鋭歩兵」で解放
        // 精鋭歩兵の分岐 ①自動小銃歩兵（火器を AK-47 / M4A1 から1つ選ぶ） ②斥候
        rifle: {                                          // 自動小銃歩兵：火器を選ぶ前の数値
            name: '自動小銃歩兵', cost: 2, attack: 3, hp: 3,
            firearms: {
                ak47: { name: 'AK-47', attack: 4.5 },     // 攻撃が大きい。体力は選ぶ前と同じ（hp を書かない＝そのまま）
                m4a1: { name: 'M4A1',  attack: 3.5, hp: 4.5 }   // 攻撃は AK-47 より弱いが、体力が高い
            }
        },
        scout:    { name: '斥候', cost: 1, attack: 1.2, hp: 0.7 },   // 安くて速攻向き。体力は低い
        tank:     { name: '戦車', cost: 5, attack: 10, hp: 8 }       // 戦車：歩兵強化は効かない。1部隊=兵力5名分
    },

    // ---- CPU（AI）国 ----
    //   countries.json の各国に "ai": "on" | "defence" | "off" を書く（書いていない国・プレイヤーの国は off）
    //     on      … 建設・研究・防衛 + 攻撃・宣戦布告・同盟
    //     defence … 建設・研究・防衛だけ（自分からは攻めない。奪われた土地は取り返す）
    //     off     … 動かない
    cpu: {
        enabled: true,
        thinkCycleSec: 15,          // 1国が行動を考える間隔（秒）。全CPU国を順番に回す
        difficulty: 'normal',       // いまは normal のみ（チートなし）。ホーム画面ができたら 'hard' で下の倍率が効く
        bonus: { normal: { research: 1 }, hard: { research: 1.5 } },
        build: { intervalSec: 20, cityPerDistrict: 0.6, ratio: { military: 0.35, industrial: 0.35, civilian: 0.30 } },
        diplomacy: {                // CPUの外交（cpu-diplomacy.js）
            enabled: true,
            thinkSec: 60,           // 1国が外交を考える間隔（ゲーム内の秒）
            protectSec: 900,        // ゲーム開始から、この間はCPUが宣戦布告しない
            minGapSec: 120,         // 世界で次のCPU宣戦布告までに空ける時間
            war:   { chance: 0.02, minRatio: 2, maxWars: 1, infamyLimit: 30, tensionMult: 2.5, cbMult: 2, playerMult: 0.7 },   // 隣国のうち、戦力が minRatio 倍以上の弱い国を狙う。playerMult: プレイヤーを狙う重み
            ally:  { chance: 0.12, maxAllies: 3, toPlayerChance: 0.25, proposeCooldownSec: 900, types: { partner: 0.5, defense: 0.35, full: 0.15 } },
            peace: { afterSec: 300, chance: 0.2, loseRatio: 0.8 }   // 戦争が afterSec 続き、負けていると停戦を持ちかける
        },
        eliteRatio: 0.5,            // 精鋭歩兵（自動小銃を解放したら自動小銃歩兵）にする割合（駐屯兵力に対して）
        militaryLines: 2,           // 戦車を解放したCPUが、工業の生産ラインのうち軍事にする本数
        marketLines: 1,             // 市場にする本数（市場品を国際市場で売ってお金にする）
        trade: { wantMilitary: 60, keepMoney: 1500, buyBatch: 20 },   // 国際市場での売買: 欲しい軍需品の数 / これ以上お金があれば買う / 一度に買う数
        scoutRatio: 0.1,            // 斥候の割合
        tankRatio: 0.25,            // 戦車の割合（戦車を解放したら）
        firearm: 'm4a1',            // CPUが選ぶ火器: 'ak47' | 'm4a1'
        attack: { sendRatio: 0.7, minRatio: 1.3, minTroops: 400, landRange: 25, seaRange: 30, seaMinRatio: 2.0 },   // 攻撃: 出す兵力の割合 / 守備兵の何倍いれば攻める / 距離（度）
        defence: { minTroopsToMove: 300, moveRatio: 0.6, frontGarrisons: 3, retakeSendRatio: 0.7, retakeMinRatio: 1.3 }
    },

    // ---- 駐屯（都市のない区画に置いた軍）と放浪混乱 ----
    //   猶予時間を過ぎると、軍が市民を襲いはじめ（放浪混乱）その区画の工業・民需の生産量が落ちる。
    //   さらに放置すると、軍が餓死して一定間隔ごとに減っていく。
    //   同盟国の軍事都市の区画に置いた同盟国軍は、自国の軍と同じ扱い（放浪混乱なし）。
    garrison: {
        graceSec: 300,            // 猶予（秒）。この間は問題なく駐屯できる
        starveAfterSec: 300,      // 放浪混乱が始まってから、餓死が始まるまで（秒）
        starveIntervalSec: 20,    // 餓死で減る間隔（秒）
        starveLoss: 1,            // 1回に減る兵力（名）
        chaosProductionMult: 0.5  // 放浪混乱中の、その区画の工業・民需の生産量の倍率
    },

    // ---- 開始時の戦線（実際の戦線に合わせた領土の入れ替え） ----
    frontline: { file: 'data/frontline.json' },

    // ---- 外交（国と国の関係） ----
    diplomacy: {
        // type: 'partner'=パートナーシップ協定（支援が届く・参戦なし・駐屯不可） / 'defense'=防衛同盟（守りに参戦・互いの領土に駐屯可） / 'full'=攻守同盟（攻めても守っても一緒に参戦）
        alliances: [ { a: 'JPN', b: 'USA', type: 'defense' } ],
        territoryTrade: { minFriendship: 70, requireAlly: true, pricePerCity: 500, pricePer1000Pop: 40, basePrice: 100, sellRatio: 0.8 },   // 領土取引: 必要な友好度 / 同盟国だけか / 価格（都市1つ・人口1000あたり） / 売るときの割合
        accept: { partner: 0.9, defense: 0.6, full: 0.4, peace: 0.5, cooldownSec: 30 },   // 相手が申し込みを受ける確率 / 断られたあとの待ち時間
        responseSec: { ally: 30, ultimatum: 60 },           // 申し込み・最後通告の返事が来るまでの時間（ゲーム内の秒。ゲームスピードで短くなる）
        join: { defense: 0.8, full: 0.95 },                   // 参戦する確率（同盟の種類ごと）
        partnerSupport: { intervalSec: 60, researchPoints: 2, troops: 100 },   // 協定国が戦争中のとき、毎回届く支援
        file: 'data/diplomacy.json',      // 初期の戦争・緊張（読み込めなければ下の initial を使う）
        initial: [
            { a: 'RUS', b: 'UKR', state: 'war', frozen: true },   // frozen: プレイヤーが手を出すまで戦線は動かない
            { a: 'ISR', b: 'PSE', state: 'war' },
            { a: 'KOR', b: 'DPRK', state: 'tension', noAiWar: true },
            { a: 'USA', b: 'IRN', state: 'tension' },
            { a: 'ISR', b: 'IRN', state: 'tension' },
            { a: 'IND', b: 'PAK', state: 'tension' }
        ]
    },

    // ---- 技術ツリー ----
    tech: {
        pointsPerIndustrialCityPerDay: 10,      // 工業都市1つあたり、1日にたまる研究ポイント
        // 歩兵強化：歩兵・精鋭歩兵の攻撃力と体力の倍率。最後まで進めると ×2（＝最初の精鋭歩兵と同じ強さ。消費は変わらない）
        infantryLevels: [
            { name: '歩兵強化 Ⅰ',  cost: 30,  mult: 1.25 },
            { name: '歩兵強化 Ⅱ',  cost: 60,  mult: 1.5  },
            { name: '歩兵強化 Ⅲ',  cost: 100, mult: 1.75 },
            { name: '歩兵強化 Ⅳ',  cost: 150, mult: 2.0  }
        ],
        eliteCost: 40,                           // 精鋭歩兵の解放（歩兵強化 Ⅰ が必要）
        autoRifleCost: 60,                       // 自動小銃歩兵（精鋭歩兵が必要）
        firearmCost: 80,                         // 火器 AK-47 / M4A1（どちらか1つ。自動小銃歩兵が必要）
        scoutCost: 40,                           // 斥候（精鋭歩兵が必要）
        tankCost: 120                            // 戦車の解放（歩兵強化 Ⅱ が必要）
    },

    // ---- 地図の見た目（Leaflet をやめて canvas で描画） ----
    //   海は ocean.json のポリゴンを seaColor で描き、ゲームに出ない陸地は landColor のまま。
    //   seaImage に画像（メルカトルの世界全体を正方形に収めたもの）を指定すると、それを地図の背景にする。
    render: {
        seaColor: '#0b2a45',
        landColor: '#3a3a35',
        seaImage: null            // 例: 'img/world.png'
    },

    // ---- 海のデータ（上陸できる海岸の判定用） ----
    ocean: {
        file: 'data/ocean.json'     // 海を表す GeoJSON（Polygon / MultiPolygon）。無ければ簡易判定で動く
    },

    // ---- 国旗 ----
    flag: {
        dir: 'flags/',               // 国旗フォルダ（ファイル名は ISO 3166 の2文字コード。例 flags/jp.svg）
        ext: '.svg'                  // "flag": "JP" のように拡張子なしで書いたとき補う拡張子                // countries.json の "flag" がファイル名だけ（例 "JPN.png"）のとき、この前置きを付けて読み込む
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

    // ---- 時間（日） ----
    time: {
        dayLengthSec: [48, 12, 3, 0.75, 0.1875], // 速度1〜5のとき、1日が進むのにかかる実時間（秒）。ゲームの時間はすべてこれで進む
        start: { year: 2026, month: 1, day: 1 }  // 開始日
    },

    // ---- 最後通告・嫌われ度 ----
    ultimatum: {
        accept: { annex: 0.0001, tribute: 0.005, disarm: 0.00001, vassal: 0.000005 },   // 相手が受ける確率（0.0001=0.01%）
        casusBelliSec: 600,          // 断られたあと、開戦の口実が残る時間（秒）
        cooldownSec: 60,             // 同じ国に続けて出せるまでの待ち時間（秒）
        tributeShare: 0.5            // 朝貢: 相手の軍需品・市場品のうち、こちらに届く割合
    },
    infamy: {
        noCasusBelli: 30,            // 口実なしで宣戦布告したときに上がる嫌われ度
        withCasusBelli: 8,           // 口実ありのとき
        decayPerDay: 1,              // 1日に下がる量
        warThreshold: 40,            // これ以上だと、近くのCPU国が宣戦布告してくる
        neighborWarChance: 0.1,      // その確率（確認のたびに）
        checkSec: 30,                // 確認の間隔（秒）
        banThreshold: 70,            // これ以上だと国際市場から追い出される
        unbanThreshold: 40           // これを下回ると市場に復帰
    },

    // ---- 国際市場 ----
    market: {
        sellBase: { military: 6, market: 4 },     // 基準の売値（1個あたりのお金）
        buyBase:  { military: 12 },               // 基準の買値（軍需品。売値より高い）
        impact: 0.003,                            // 1個売る/買うごとの相場の動き（0.3%）
        recoverPerDay: 0.3,                       // 1日に、基準の相場へ戻る割合
        minMult: 0.3, maxMult: 3                  // 相場の下限・上限
    },

    // ---- 生産ライン ----
    production: {
        lines: 5,                       // 工業都市のある区画ごとの生産ライン数
        perIndustrialPerDay: 10,        // 工業都市1つが全ライン軍事（または市場）のとき、1日に作れる量
        tankMilitaryCost: 20            // 戦車1部隊を作るのに要る軍需品
    },

    // ---- お金 ----
    money: {
        start: 1000,                                              // 開始時の所持金
        incomePerDay: { civilian: 30, industrial: 15, military: 0 },   // 都市1つあたりの1日の収入
        buildCost: { industrial: 300, civilian: 200, military: 400 }      // 都市を1つ建てる費用
    },

    // ---- 操作 ----
    ui: {
        iconsOwnOnly: true,         // true: 選んだ国の都市アイコン・ラベルだけ表示（他国は出さない）。false で全部表示
        dragSelectThresholdPx: 5    // ドラッグ範囲選択とみなす最小の移動量(px)
    }
};
