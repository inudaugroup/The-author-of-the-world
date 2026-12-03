// cheat.js - チートコンソール
// （game.js を分割したファイル。読み込み順は index.html を参照）

// ==========================================
// チートコード（プレイテスト用コンソール）
//   F2 キー（または半角/全角キー）で開閉。Enter で実行、↑↓ で履歴、Esc で閉じる。
//   完成版では config.js の debug.cheatEnabled を false にすると無効になる。
// ==========================================
// チートモードは、タイトル画面の「チートモード」で始めるときにオン/オフする（ui-popup.js の setCheatMode）。config の debug.cheatEnabled が false なら、選択肢ごと出さない
const CHEAT_ENABLED = GAME_CONFIG.debug.cheatEnabled;
function cheatOn() { return CHEAT_ENABLED && window.cheatMode === true; }
let cheatHistory = [];
let cheatHistoryIndex = -1;

// プレイヤー国の都市一覧（ここだけを対象にするコマンドが多い）
function cheatMyCities() {
    return citys.filter(c => c.owner === playerCountry);
}

const CHEAT_COMMANDS = {
    help: {
        usage: "help",
        desc: "コマンド一覧を表示",
        run: () => Object.values(CHEAT_COMMANDS).map(c => `${c.usage} … ${c.desc}`).join("\n")
    },
    tags: {
        usage: "tags",
        desc: "国タグの一覧を表示",
        run: () => Object.entries(countriesData).map(([t, c]) =>
            `${t}: ${c.name}${surrenderedCountries.includes(t) ? "（降伏済）" : ""}`).join("\n")
    },
    troops: {
        usage: "troops [数]",
        desc: "自国の全都市の兵力を +数 する（既定 5000）",
        run: (args) => {
            const n = parseInt(args[0], 10) || 5000;
            const mine = cheatMyCities();
            mine.forEach(c => { c.troops = (c.troops || 0) + n; });
            return `自国の ${mine.length} 都市に兵力 +${n} しました。`;
        }
    },
    fill: {
        usage: "fill",
        desc: "自国の全都市の兵力を上限まで満タンにする",
        run: () => {
            const mine = cheatMyCities();
            mine.forEach(c => { c.troops = Math.max(c.troops || 0, c.capacity || 1000); });
            return `自国の ${mine.length} 都市の兵力を満タンにしました。`;
        }
    },
    heal: {
        usage: "heal",
        desc: "自国の全都市のHPを最大値（都市1つ100 × 区画内の都市数）に回復",
        run: () => {
            const mine = cheatMyCities();
            mine.forEach(c => { c.hp = cityMaxHp(c); });
            return `自国の ${mine.length} 都市のHPを回復しました。`;
        }
    },
    manpower: {
        usage: "manpower [数]",
        desc: "自国の人的資源を +数 する（既定 10000）",
        run: (args) => {
            const n = parseInt(args[0], 10) || 10000;
            const c = countriesData[playerCountry];
            c.manpower = (c.manpower || 0) + n;
            return `人的資源 +${n}（現在 ${c.manpower}）`;
        }
    },
    debug: {
        usage: "debug [国タグ] | war A B | peace A B | wars | ally A B [partner|defense|full] | unally A B | station 国 駐屯先 [兵力] | thaw",
        desc: "CPU国の状況を一覧表示 / 国タグ付きで詳細 / war A B で2国を戦争状態に / peace で停戦 / wars で戦争一覧",
        run: (args) => {
            const sub = (args[0] || "").toLowerCase();
            if (sub === "war" || sub === "peace") {
                const a = resolveCountryTag(args[1]), b = resolveCountryTag(args[2]);
                if (!a || !b) return `国が見つかりません（${args[1] || ""} / ${args[2] || ""}）。国タグか国名で指定（tags で一覧）`;
                if (a === b) return "同じ国どうしは指定できません";
                if (sub === "war") return declareWar(a, b) ? `${countryName(a)} と ${countryName(b)} を戦争状態にしました` : "すでに戦争中です";
                return makePeace(a, b) ? `${countryName(a)} と ${countryName(b)} を停戦しました` : "戦争中ではありません";
            }
            if (sub === "ally" || sub === "unally") {
                const a = resolveCountryTag(args[1]), b = resolveCountryTag(args[2]);
                if (!a || !b) return "国が見つかりません";
                if (sub === "unally") return breakAlliance(a, b) ? "同盟を解消しました" : "同盟していません";
                const type = ALLIANCE_TYPES[args[3]] ? args[3] : 'defense';
                const r = formAlliance(a, b, { type: type });
                return r.ok ? `${countryName(a)} と ${countryName(b)} が${ALLIANCE_TYPES[type].name}を結びました` : r.reason;
            }
            if (sub === "station") {
                // debug station 駐屯させる国 駐屯先の国 [兵力]  … 駐屯先の国の軍事都市の区画へ
                const o = resolveCountryTag(args[1]), h = resolveCountryTag(args[2]);
                if (!o || !h) return "使い方: debug station 駐屯させる国 駐屯先の国 [兵力]";
                const n = parseInt(args[3], 10) || 1000;
                const layer = allWorldLayers.find(l => l.feature.properties.owner === h && l.cityRef && cityHasType(l.cityRef, "military"));
                if (!layer) return `${countryName(h)} に軍事都市がありません`;
                return placeGarrison(layer, o, { inf: n, elite: 0, tank: 0 }) ? `${countryName(o)} 軍 ${n} 名を ${layer.feature.properties.name || "区画"} に駐屯させました` : `${countryName(h)} は ${countryName(o)} の駐屯を認めていません（同盟と基地権が必要）`;
            }
            if (sub === "thaw") {
                ensureDiplomacy();
                Object.values(diplomacy.rel).forEach(r => { r.frozen = false; });
                return "凍結している戦線をすべて動かしました";
            }
            if (sub === "wars") {
                ensureDiplomacy();
                const l = Object.keys(diplomacy.rel).filter(k => diplomacy.rel[k].state === "war").map(k => k.replace("|", " ↔ "));
                return l.length ? "戦争中:\n" + l.join("\n") : "戦争中の国はありません";
            }
            if (args[0]) {
                const tag = (resolveCountryTag(args[0]) || args[0]).toUpperCase();
                if (!countriesData[tag]) return `国タグ ${tag} はありません（tags で一覧）`;
                return cpuDebugLine(tag, true);
            }
            const list = cpuAiCountries();
            if (!list.length) return "ai が on / defence の国がありません（countries.json に \"ai\": \"on\" などを書く）";
            return `CPU ${list.length} 国（CPU ${GAME_CONFIG.cpu.enabled ? "稼働中" : "停止中"}）\n` + list.map(t => cpuDebugLine(t, false)).join("\n");
        }
    },
    cpu: {
        usage: "cpu on|off",
        desc: "CPUの行動を全体で 開始/停止",
        run: (args) => {
            if (args[0] === "on") GAME_CONFIG.cpu.enabled = true;
            else if (args[0] === "off") GAME_CONFIG.cpu.enabled = false;
            else return `CPU は現在 ${GAME_CONFIG.cpu.enabled ? "on" : "off"}`;
            return `CPU を ${GAME_CONFIG.cpu.enabled ? "稼働" : "停止"} にしました`;
        }
    },
    research: {
        usage: "research [数]",
        desc: "研究ポイントを +数 する（既定 500）",
        run: (args) => {
            const n = parseInt(args[0], 10) || 500;
            const t = getTechState(playerCountry);
            t.points += n;
            return `研究ポイント +${n}（現在 ${Math.floor(t.points)}）`;
        }
    },
    ult: {
        usage: "ult 国タグ annex|tribute|disarm|vassal",
        desc: "最後通告を、確率を無視して受け入れさせる（テスト用）",
        run: (args) => {
            const tag = (args[0] || '').toUpperCase(), kind = args[1];
            if (!countriesData[tag] || !ULTIMATUMS[kind]) return "使い方: ult 国タグ annex|tribute|disarm|vassal";
            proposeUltimatum(tag, kind, true);
            return `${countryName(tag)} に ${ULTIMATUMS[kind].name} を受け入れさせました`;
        }
    },
    infamy: {
        usage: "infamy [数]",
        desc: "自国の嫌われ度を +数 する（既定 30）",
        run: (args) => { addInfamy(playerCountry, parseInt(args[0], 10) || 30); return `嫌われ度 ${Math.round(getInfamy(playerCountry))}`; }
    },
    money: {
        usage: "money [数]",
        desc: "お金を +数 する（既定 5000）",
        run: (args) => {
            const n = parseInt(args[0], 10) || 5000;
            addMoney(playerCountry, n);
            return `お金 +${n}（現在 ${Math.floor(getMoney(playerCountry))}）`;
        }
    },
    techall: {
        usage: "techall",
        desc: "実装済みの技術をすべて研究済みにする",
        run: () => {
            const t = getTechState(playerCountry);
            getTechNodes().forEach(n => { if (n.implemented !== false && !(n.exclusive && t.done[n.exclusive])) t.done[n.id] = true; });
            return "実装済みの技術をすべて研究しました。";
        }
    },
    train: {
        usage: "train",
        desc: "自国の訓練度を100%にする",
        run: () => {
            countriesData[playerCountry].trainingProgress = 100;
            return "訓練度を100%にしました。";
        }
    },
    war: {
        usage: "war <国タグ>",
        desc: "指定国に宣戦布告した状態にする",
        run: (args) => {
            const tag = (args[0] || "").toUpperCase();
            if (!countriesData[tag] || tag === playerCountry) return "有効な他国のタグを指定してください（tags で一覧）。";
            if (!warDeclaredCountries.includes(tag)) warDeclaredCountries.push(tag);
            return `${countriesData[tag].name} と交戦状態にしました。`;
        }
    },
    peace: {
        usage: "peace <国タグ>",
        desc: "指定国との交戦状態を解除する",
        run: (args) => {
            const tag = (args[0] || "").toUpperCase();
            warDeclaredCountries = warDeclaredCountries.filter(t => t !== tag);
            return `${tag} との交戦状態を解除しました。`;
        }
    },
    surrender: {
        usage: "surrender <国タグ>",
        desc: "指定国を即座に降伏させ、全土を自国領にする",
        run: (args) => {
            const tag = (args[0] || "").toUpperCase();
            if (!countriesData[tag] || tag === playerCountry) return "有効な他国のタグを指定してください（tags で一覧）。";
            if (surrenderedCountries.includes(tag)) return `${tag} はすでに降伏済みです。`;
            surrenderCountry(tag);
            return `${countriesData[tag].name} を降伏させました。`;
        }
    }
};

// チートコードを1行ぶん実行して結果の文字列を返す
function runCheatCommand(line) {
    const parts = line.trim().split(/\s+/);
    const name = (parts.shift() || "").toLowerCase();
    if (!name) return "";
    if (!playerCountry || !countriesData[playerCountry]) return "先に国を選んでゲームを開始してください。";
    const cmd = CHEAT_COMMANDS[name];
    if (!cmd) return `不明なコマンド: ${name}（help で一覧）`;
    try {
        const result = cmd.run(parts);
        if (typeof updateStatusHudBar === 'function') updateStatusHudBar();
        return result;
    } catch (e) {
        return `エラー: ${e.message}`;
    }
}

function cheatPrint(text) {
    const log = document.getElementById("cheatLog");
    if (!log) return;
    const row = document.createElement("div");
    row.style.whiteSpace = "pre-wrap";
    row.textContent = text;
    log.appendChild(row);
    while (log.children.length > 40) log.removeChild(log.firstChild);
    log.scrollTop = log.scrollHeight;
}

function ensureCheatConsole() {
    let box = document.getElementById("cheatConsole");
    if (box) return box;

    box = document.createElement("div");
    box.id = "cheatConsole";
    box.style.cssText = "display:none; position:fixed; left:50%; bottom:20px; transform:translateX(-50%); " +
        "width:min(560px, 92vw); z-index:4000; background:rgba(10,10,10,0.94); border:1px solid #ffcc00; " +
        "border-radius:6px; padding:8px; color:#ddd; font-family:monospace; font-size:12px;";
    box.innerHTML = `
        <div style="color:#ffcc00; font-weight:bold; margin-bottom:4px;">🛠 チートコンソール（F2で閉じる / help で一覧）</div>
        <div id="cheatLog" style="max-height:160px; overflow-y:auto; margin-bottom:6px;"></div>
        <input id="cheatInput" type="text" autocomplete="off" spellcheck="false"
            style="width:100%; box-sizing:border-box; background:#000; color:#0f0; border:1px solid #555; padding:6px; font-family:monospace;">
    `;
    document.body.appendChild(box);

    const input = box.querySelector("#cheatInput");
    input.addEventListener("keydown", function (e) {
        e.stopPropagation(); // 地図やSキー等のショートカットに入力を渡さない
        if (e.key === "Enter") {
            const line = input.value.trim();
            if (!line) return;
            cheatHistory.push(line);
            cheatHistoryIndex = cheatHistory.length;
            cheatPrint("> " + line);
            const out = runCheatCommand(line);
            if (out) cheatPrint(out);
            input.value = "";
        } else if (e.key === "ArrowUp") {
            e.preventDefault();
            if (cheatHistoryIndex > 0) input.value = cheatHistory[--cheatHistoryIndex];
        } else if (e.key === "ArrowDown") {
            e.preventDefault();
            if (cheatHistoryIndex < cheatHistory.length - 1) input.value = cheatHistory[++cheatHistoryIndex];
            else { cheatHistoryIndex = cheatHistory.length; input.value = ""; }
        } else if (e.key === "Escape" || e.key === "F2") {
            e.preventDefault();
            toggleCheatConsole(false);
        }
    });
    return box;
}

function toggleCheatConsole(forceOpen) {
    const box = ensureCheatConsole();
    const open = typeof forceOpen === 'boolean' ? forceOpen : box.style.display === "none";
    box.style.display = open ? "block" : "none";
    if (open) box.querySelector("#cheatInput").focus();
}

document.addEventListener('keydown', function (e) {
    if (!cheatOn()) return;
    if (e.key === "F2" || e.code === "Backquote") {
        e.preventDefault();
        toggleCheatConsole();
    }
});
