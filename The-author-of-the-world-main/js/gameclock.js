// gameclock.js - ゲーム内の時間（日）と速度。ゲームの時間はすべてここで進む
// （読み込み順は index.html を参照。config.js の直後。これを使うファイルより前に読み込むこと）
//
//   ・ゲーム時間は、速度1のとき実時間と同じ（1日 = 48秒）。速度2〜5は、1日の実時間が 12 / 3 / 0.75 / 0.1875 秒（config.js の time.dayLengthSec）
//   ・戦闘・進軍・回復・人口・経済など、時間で進むものは setInterval / setTimeout の代わりに
//       GameClock.every(ms, fn)  … ゲーム時間で ms ごとに fn を呼ぶ
//       GameClock.after(ms, fn)  … ゲーム時間で ms 後に fn を1回呼ぶ
//       GameClock.frame(fn)      … 約50msごとに fn(経過ゲーム秒) を呼ぶ（アニメーション用）
//       GameClock.onDay(fn)      … 1日ごとに fn(日数) を呼ぶ
//       GameClock.nowMs()        … ゲーム開始からのゲーム時間（ms）。クールダウンなどの記録に使う
//   ・一時停止中はすべて止まる。速度は キー1〜5、スペースで一時停止

const GameClock = (function () {
    const cfg = () => GAME_CONFIG.time;
    const st = { speed: 1, paused: false, gameMs: 0, dayAcc: 0, day: 0, last: performance.now() };
    const everyList = [], afterList = [], frameList = [], dayHandlers = [];
    let seq = 1;
    const MAX_CATCHUP = 30;   // 1回の更新で、同じ every を何回まで呼ぶか（重くなりすぎないように）

    function baseDaySec() { return cfg().dayLengthSec[0]; }
    function dayLen() { return cfg().dayLengthSec[st.speed - 1]; }
    function scale() { return st.paused ? 0 : baseDaySec() / dayLen(); }   // 実時間1秒あたりのゲーム秒

    function run(fn, arg) { try { fn(arg); } catch (e) { console.error('[clock] 処理でエラー', e); } }

    function tick() {
        const now = performance.now();
        const dtReal = Math.min((now - st.last) / 1000, 1);
        st.last = now;
        const dtGame = dtReal * scale();          // ゲーム秒
        if (dtGame > 0) {
            const gms = dtGame * 1000;
            st.gameMs += gms;
            // 日
            st.dayAcc += dtGame;
            let g = 0;
            while (st.dayAcc >= baseDaySec() && g++ < 60) { st.dayAcc -= baseDaySec(); st.day++; dayHandlers.forEach(fn => run(fn, st.day)); }
            // 一定間隔
            everyList.slice().forEach(e => {
                if (e.dead) return;
                e.acc += gms;
                let n = 0;
                while (e.acc >= e.ms && n++ < MAX_CATCHUP && !e.dead) { e.acc -= e.ms; run(e.fn); }
                if (e.acc > e.ms) e.acc = e.ms;   // 溜まりすぎた分は捨てる（重くて追いつけないとき、ゲーム時間のほうを遅らせる）
            });
            // 遅延実行
            for (let i = afterList.length - 1; i >= 0; i--) {
                const a = afterList[i];
                if (st.gameMs >= a.at) { afterList.splice(i, 1); if (!a.dead) run(a.fn); }
            }
            frameList.slice().forEach(f => { if (!f.dead) run(f.fn, dtGame); });
        }
        updateUI();
    }

    function dateText() {
        const s = cfg().start;
        const d = new Date(Date.UTC(s.year, s.month - 1, s.day + st.day));
        return `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日`;
    }

    function updateUI() {
        const el = document.getElementById('gameClockBox');
        if (!el) return;
        const txt = el.querySelector('.gc-date');
        if (txt) txt.textContent = `📅 ${dateText()}`;
        el.querySelectorAll('button[data-speed]').forEach(b => {
            const on = !st.paused && +b.dataset.speed === st.speed;
            b.style.background = on ? '#1565c0' : '#333';
            b.style.borderColor = on ? '#90caf9' : '#666';
        });
        const pb = el.querySelector('button[data-pause]');
        if (pb) { pb.style.background = st.paused ? '#b71c1c' : '#333'; pb.textContent = st.paused ? '▶' : '⏸'; }
    }

    function buildHTML() {
        const btn = 'padding:3px 0; width:26px; color:#fff; border:1px solid #666; border-radius:4px; cursor:pointer;';
        return `<span class="gc-date" style="font-weight:bold; white-space:nowrap;"></span>
            <span style="display:inline-flex; gap:3px;">
                <button data-pause="1" onclick="GameClock.togglePause()" style="${btn}">⏸</button>
                ${[1, 2, 3, 4, 5].map(n => `<button data-speed="${n}" onclick="GameClock.setSpeed(${n})" style="${btn}">${n}</button>`).join('')}
            </span>`;
    }

    document.addEventListener('keydown', e => {
        const t = e.target;
        if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
        if (e.code === 'Space') { e.preventDefault(); api.togglePause(); }
        else if (/^[1-5]$/.test(e.key)) api.setSpeed(+e.key);
    });

    const api = {
        every(ms, fn) { const e = { id: seq++, ms: ms, fn: fn, acc: 0 }; everyList.push(e); return e.id; },
        after(ms, fn) { const a = { id: seq++, at: st.gameMs + ms, fn: fn }; afterList.push(a); return a.id; },
        frame(fn) { const f = { id: seq++, fn: fn }; frameList.push(f); return f.id; },
        cancel(id) {
            [everyList, afterList, frameList].forEach(list => {
                const i = list.findIndex(x => x.id === id);
                if (i >= 0) { list[i].dead = true; list.splice(i, 1); }
            });
        },
        onDay(fn) { dayHandlers.push(fn); },
        nowMs() { return st.gameMs; },
        getDay() { return st.day; },
        getSpeed() { return st.speed; },
        isPaused() { return st.paused; },
        setSpeed(n) { st.speed = Math.max(1, Math.min(cfg().dayLengthSec.length, n)); st.paused = false; updateUI(); },
        togglePause() { st.paused = !st.paused; updateUI(); },
        dateText: dateText,
        buildHTML: buildHTML,
        updateUI: updateUI
    };
    setInterval(tick, 50);
    return api;
})();
