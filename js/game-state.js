// game-state.js - ゲーム全体の状態変数
// （game.js を分割したファイル。読み込み順は index.html を参照）

let selectedLayer = null;
let selectedLat = null;
let selectedLng = null;
let countriesData = {};
let initialCountriesData = {};
let countryMapLayers = {};
let surrenderedCountries = [];
let playerCountry = null;
let allMapsLoaded = false;
let adjacencyGraphReady = false; // ★ 隣接グラフ構築（分割実行）の完了フラグ
let pendingCapitalSpawn = false;
let capitalsSpawned = false;
let capitalRelocationLock = false;
let industrialCityCounts = {}; // 工業都市カウント用
let isAttackSelecting = false; // 攻撃モードフラグ
let attackTargetLayer = null;  // 攻撃対象の区画
let warDeclaredCountries = []; // すでに宣戦布告（戦争中）の国リスト
let activeArmies = [];
let isMoveSelecting = false; // 移動選択フラグ
let moveSourceCity = null;   // 移動元の都市
let attackSourceCities = []; // ★ FIX(要望③): 攻撃に使う複数の軍事都市を保持するリスト
let moveTroopCount = 0; // ★ 要望対応: 移動時にスライダーで指定した兵力数を保持
let activeAdvances = []; // ★ Phase2: 進軍中の部隊リスト
let advanceIdCounter = 0;
let isChoosingTarget = false;   // ★ 都市を先に選んだあと、攻撃先の敵領土を選んでいる状態
let ctrlHeld = false;           // ★ Ctrl(Cmd)キーが押されている間は範囲選択モード
let draggingDisabledByCtrl = false;
const cityVisualLayers = new Set(); // ★ 地図上に「アイコン＋数」のラベルを出している区画
let infoPanelLayer = null;      // ★ サイドパネルに都市情報を表示中の区画（1秒ごとに更新）
let straightAdvanceMode = false; // ★ 要望対応: Sキーで切り替える「直進モード」（OFF=自国領優先ルート）
