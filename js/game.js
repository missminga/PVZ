// 拼音小卫士：选对声母 + 韵母，同一条路上的铅笔炮就发射，赶跑举着这个拼音的迷糊怪。
(() => {
  "use strict";

  const D = window.PINYIN_DATA;
  const VALID = {};
  for (const [k, v] of Object.entries(D.valid)) VALID[k] = new Set(v.split(" "));

  const W = 1000, TOP = 50, LANES = 5, LANE_H = 100, H = TOP + LANES * LANE_H;
  const CANNON_X = 72, FENCE_X = 30, SPAWN_X = W + 50, BULLET_SPEED = 900;
  const FONT = '"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans SC",sans-serif';
  // 连续第 1、2、3、4 次及以上选错时，铅笔炮卡住的秒数（拼对一次就重新从头算）
  const JAM_SECONDS = [2, 3, 4, 5];
  // 正确率低于这个数，就算守住了也不算过关（不解锁下一关）
  const PASS_ACCURACY = 0.6;
  const COLORS = ["#a66cff", "#ff8a5b", "#4ecdc4", "#ff6fa8", "#6c9bff", "#f5b700", "#7bc96f"];

  const $ = (s) => document.querySelector(s);
  const canvas = $("#field");
  const ctx = canvas.getContext("2d");

  // ---------- 存档 ----------
  const SAVE_KEY = "pinyin-guard-v1";
  let save = { unlocked: 1, stars: {}, sound: true, voice: true, hard: false };
  try { Object.assign(save, JSON.parse(localStorage.getItem(SAVE_KEY) || "{}")); } catch (e) { /* 忽略 */ }
  const persist = () => { try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) { /* 忽略 */ } };

  // ---------- 工具 ----------
  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const shuffle = (arr) => { for (let k = arr.length - 1; k > 0; k--) { const j = Math.floor(Math.random() * (k + 1)); [arr[k], arr[j]] = [arr[j], arr[k]]; } return arr; };
  const laneY = (lane) => TOP + lane * LANE_H + LANE_H / 2;
  // 书写规则：j q x 后面的 ü 去掉两点
  const written = (i, f) => (/^[jqx]$/.test(i) && f[0] === "ü" ? i + "u" + f.slice(1) : i + f);

  // ---------- 声音 ----------
  let actx = null;
  function beep(freqs, dur = 0.12, type = "triangle", vol = 0.15) {
    if (!save.sound) return;
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      if (actx.state === "suspended") actx.resume();
      freqs.forEach((f, k) => {
        const o = actx.createOscillator(), g = actx.createGain();
        const t0 = actx.currentTime + k * dur;
        o.type = type; o.frequency.value = f;
        g.gain.setValueAtTime(vol, t0);
        g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
        o.connect(g).connect(actx.destination);
        o.start(t0); o.stop(t0 + dur);
      });
    } catch (e) { /* 没有声音也能玩 */ }
  }
  const sfx = {
    tap: () => beep([660], 0.05, "sine", 0.08),
    shoot: () => beep([520, 780], 0.07),
    hit: () => beep([880, 1175, 1568], 0.08),
    wrong: () => beep([220, 180], 0.12, "sawtooth", 0.06),
    hurt: () => beep([300, 200, 140], 0.14, "square", 0.06),
    win: () => beep([523, 659, 784, 1047], 0.13),
  };
  let zhVoice = null;
  function pickVoice() {
    if (!("speechSynthesis" in window)) return;
    const vs = speechSynthesis.getVoices();
    zhVoice = vs.find((v) => /zh[-_]CN/i.test(v.lang)) || vs.find((v) => /^zh/i.test(v.lang)) || null;
  }
  if ("speechSynthesis" in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
  function say(text) {
    if (!save.voice || !("speechSynthesis" in window)) return;
    try {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "zh-CN"; u.rate = 0.8;
      if (zhVoice) u.voice = zhVoice;
      speechSynthesis.speak(u);
    } catch (e) { /* 忽略 */ }
  }

  // ---------- 画布清晰度 ----------
  function fitCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = W * dpr; canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  fitCanvas();

  // ---------- 界面切换 ----------
  function showScreen(id) {
    document.querySelectorAll(".screen").forEach((s) => s.classList.toggle("active", s.id === id));
  }

  function renderMenu() {
    const box = $("#levels");
    box.innerHTML = "";
    D.levels.forEach((L, k) => {
      const b = document.createElement("button");
      b.className = "level-btn";
      const locked = k + 1 > save.unlocked;
      b.disabled = locked;
      const st = save.stars[k] || 0;
      const [num, title] = L.name.split(" · ");
      b.innerHTML = `<div class="num">${num}</div><div class="title">${locked ? "🔒 " : ""}${title}</div>` +
        `<div class="stars">${"★".repeat(st)}${"☆".repeat(3 - st)}</div>`;
      b.onclick = () => { sfx.tap(); startLevel(k); };
      box.appendChild(b);
    });
    $("#opt-hard").checked = save.hard;
  }

  // ---------- 游戏状态 ----------
  let S = null;

  function startLevel(idx) {
    const L = D.levels[idx];
    let queue = [];
    while (queue.length < L.goal) queue = queue.concat(shuffle(L.words.slice()));
    S = {
      idx, L, queue: queue.slice(0, L.goal),
      initials: D.initials.filter((i) => L.words.some((w) => w.i === i)),
      monsters: [], bullets: [], particles: [], floats: [],
      kick: new Array(LANES).fill(0),
      hearts: 3, defeated: 0, escaped: 0, spawned: 0, spawnTimer: 1.5,
      selI: null, selF: null, wrongs: 0, lastLane: -1, nextId: 1,
      correct: 0, mistakes: 0, jamUntil: 0, jamShown: false,
      paused: false, over: false, endTimer: -1, hurtFlash: 0, t: 0,
    };
    buildKeys();
    $("#keys-area").classList.remove("jammed");
    $("#jam").classList.add("hidden");
    setCombo();
    setMsg(L.tip);
    updateHud();
    hideOverlay();
    showScreen("game");
  }

  function spawn() {
    const w = S.queue[S.spawned++];
    const nearSpawn = new Set(S.monsters.filter((m) => m.x > W - 200).map((m) => m.lane));
    let lanes = [...Array(LANES).keys()].filter((l) => l !== S.lastLane && !nearSpawn.has(l));
    if (!lanes.length) lanes = [...Array(LANES).keys()];
    const lane = pick(lanes);
    S.lastLane = lane;
    S.monsters.push({
      id: S.nextId++, w, lane, x: SPAWN_X,
      speed: S.L.speed * rand(0.9, 1.1),
      color: pick(COLORS), phase: rand(0, 6), state: "walk", t: 0, targeted: false, flash: 0,
    });
  }

  const walking = () => S.monsters.filter((m) => m.state === "walk");

  // ---------- 拼读按钮 ----------
  function buildKeys() {
    const mk = (box, list, kind) => {
      box.innerHTML = "";
      list.forEach((v) => {
        const b = document.createElement("button");
        b.className = `key ${kind}`;
        b.textContent = v;
        b.dataset.v = v;
        b.onclick = () => choose(kind, v);
        box.appendChild(b);
      });
    };
    mk($("#row-i"), S.initials, "i");
    mk($("#row-f"), S.L.finals, "f");
    refreshKeys();
  }

  function refreshKeys() {
    document.querySelectorAll(".key.i").forEach((b) => b.classList.toggle("sel", b.dataset.v === S.selI));
    document.querySelectorAll(".key.f").forEach((b) => b.classList.toggle("sel", b.dataset.v === S.selF));
  }

  function clearHints() { document.querySelectorAll(".key.hint").forEach((b) => b.classList.remove("hint")); }

  function showHint() {
    const front = walking().sort((a, b) => a.x - b.x)[0];
    if (!front) return;
    clearHints();
    // 只提示声母，韵母要孩子自己想
    document.querySelector(`.key.i[data-v="${front.w.i}"]`)?.classList.add("hint");
    front.flash = 2;
    say(front.w.h);
    setMsg(`小提示：先读一读最近的「${front.w.py}」，它的声母是 ${front.w.i}，韵母是什么呢？`, "");
  }

  function setCombo(cls = "", text = null) {
    const el = $("#combo");
    el.className = "combo " + cls;
    if (text !== null) { el.innerHTML = text; return; }
    const i = S && S.selI ? `<span class="i">${S.selI}</span>` : `<span class="q">声母</span>`;
    const f = S && S.selF ? `<span class="f">${S.selF}</span>` : `<span class="q">韵母</span>`;
    el.innerHTML = `${i} + ${f}`;
  }

  function setMsg(text, cls = "") {
    const el = $("#msg");
    el.textContent = text;
    el.className = "msg " + cls;
  }

  let debounceUntil = 0;
  const jammed = () => S && S.t < S.jamUntil;
  function choose(kind, v) {
    if (!S || S.paused || S.over || performance.now() < debounceUntil) return;
    if (jammed()) { sfx.wrong(); shake($("#jam")); return; }
    sfx.tap();
    if (kind === "i") S.selI = S.selI === v ? null : v;
    else S.selF = S.selF === v ? null : v;
    refreshKeys();
    setCombo();
    if (S.selI && S.selF) {
      const i = S.selI, f = S.selF;
      debounceUntil = performance.now() + 250;
      evaluate(i, f);
      S.selI = S.selF = null;
      setTimeout(() => { if (S) refreshKeys(); }, 250);
    }
  }

  function evaluate(i, f) {
    const wr = written(i, f);
    const I = `<span class="i">${i}</span>`, F = `<span class="f">${f}</span>`;
    if (!VALID[i].has(f)) {
      let msg;
      const umlaut = "ü" + f.slice(1);
      if (/^[jqx]$/.test(i) && f[0] === "u" && VALID[i].has(umlaut)) {
        msg = `${i} 不和 ${f} 拼哦！${i} 后面看到的 u，其实是去掉两点的 ü，要选「${umlaut}」。`;
      } else if (D.wholeSyllables.includes(i + f)) {
        msg = `${i + f} 是整体认读音节，直接认读，不用拼。`;
      } else {
        msg = `普通话里没有「${wr}」这个音，再想想～`;
      }
      return wrong(msg, `${I} + ${F} ✗`, "bad");
    }
    const target = walking()
      .filter((m) => !m.targeted && m.w.i === i && m.w.f === f)
      .sort((a, b) => a.x - b.x)[0];
    if (!target && walking().some((m) => m.targeted && m.w.i === i && m.w.f === f)) {
      setCombo("ok", `${I} + ${F} → ${wr}`);
      setMsg("这只已经被打中啦，看看下一只！", "good");
      return;
    }
    if (!target) {
      return wrong(`${i} + ${f} 能拼出「${wr}」，可是没有迷糊怪举着它。看清牌子再拼！`, `${I} + ${F} → ${wr}`, "meh");
    }
    target.targeted = true;
    fire(target);
    S.correct++;
    S.wrongs = 0;
    clearHints();
    setCombo("ok", `${I} + ${F} → ${target.w.py}`);
    setMsg(`拼对啦！${i} — ${f} → ${target.w.py}  发射！`, "good");
  }

  // 选错的惩罚：铅笔炮卡住几秒（键盘锁住，怪兽照走），连续错得越多卡得越久
  function wrong(msg, comboHtml, cls) {
    sfx.wrong();
    S.wrongs++;
    S.mistakes++;
    const sec = JAM_SECONDS[Math.min(S.wrongs, JAM_SECONDS.length) - 1];
    S.jamUntil = S.t + sec;
    clearHints();
    setCombo(cls, comboHtml);
    shake($("#combo"));
    setMsg(`${msg}（铅笔炮卡住 ${sec} 秒）`, "bad");
    syncJam();
    updateHud();
  }

  function shake(el) {
    el.classList.remove("shake");
    void el.offsetWidth; // 让抖动动画能重复播放
    el.classList.add("shake");
  }

  // 卡住状态同步到界面：盖住按钮、显示倒计时；卡住结束时，连错两次以上给提示
  function syncJam() {
    const jam = jammed();
    if (jam) $("#jam").textContent = `🔧 铅笔炮卡住了… ${Math.ceil(S.jamUntil - S.t)}`;
    if (jam === S.jamShown) return;
    S.jamShown = jam;
    $("#keys-area").classList.toggle("jammed", jam);
    $("#jam").classList.toggle("hidden", !jam);
    if (!jam) {
      setCombo();
      if (S.wrongs >= 2 && !S.over) showHint();
    }
  }

  function fire(m) {
    sfx.shoot();
    S.kick[m.lane] = 1;
    S.bullets.push({ lane: m.lane, x: CANNON_X + 40, target: m, text: m.w.py, spin: 0 });
  }

  function hit(m) {
    m.state = "die"; m.t = 0;
    S.defeated++;
    sfx.hit();
    say(m.w.h);
    const y = laneY(m.lane);
    for (let k = 0; k < 14; k++) {
      const a = rand(0, Math.PI * 2), sp = rand(80, 260);
      S.particles.push({ x: m.x, y: y - 10, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 60, life: 0.8, color: pick(["#ffd23f", "#ff6b6b", "#4ecdc4", "#fff"]) });
    }
    S.floats.push({ x: m.x, y: y - 50, text: `${m.w.h} ${m.w.py}`, life: 1.4 });
    updateHud();
  }

  function escape(m) {
    m.state = "gone";
    S.escaped++;
    S.hearts--;
    S.hurtFlash = 0.5;
    sfx.hurt();
    setMsg(`哎呀，迷糊怪跑进花园了！它举的是「${m.w.h} ${m.w.py}」= ${m.w.i} + ${m.w.f}`, "bad");
    updateHud();
  }

  function updateHud() {
    $("#hud-level").textContent = S.L.name;
    $("#hud-hearts").textContent = "❤️".repeat(Math.max(S.hearts, 0)) + "🤍".repeat(3 - Math.max(S.hearts, 0));
    $("#hud-progress").textContent = `赶跑 ${S.defeated}/${S.L.goal} · 错 ${S.mistakes}`;
    $("#btn-sound").classList.toggle("off", !save.sound);
    $("#btn-voice").classList.toggle("off", !save.voice);
  }

  // ---------- 结束 ----------
  function finish() {
    S.over = true;
    const tries = S.correct + S.mistakes;
    const acc = tries ? S.correct / tries : 1;
    const win = S.hearts > 0 && acc >= PASS_ACCURACY;
    const accStars = acc >= 0.9 ? 3 : acc >= 0.7 ? 2 : 1;
    const accLine = `正确率 ${Math.round(acc * 100)}%（拼对 ${S.correct} 次，选错 ${S.mistakes} 次）`;
    if (win) {
      sfx.win();
      // 星星看两样：剩几颗心、正确率（≥90% 3 星，≥70% 2 星，其余 1 星），取较少的
      const stars = Math.min(S.hearts, accStars);
      save.stars[S.idx] = Math.max(save.stars[S.idx] || 0, stars);
      save.unlocked = Math.max(save.unlocked, Math.min(S.idx + 2, D.levels.length));
      persist();
      const last = S.idx === D.levels.length - 1;
      showOverlay(last ? "🏆 全部通关！" : "🎉 守住啦！", "★".repeat(stars) + "☆".repeat(3 - stars),
        `赶跑了 ${S.defeated} 只迷糊怪。\n${accLine}` + (accStars < S.hearts ? "\n少瞎蒙、看清再拼，就能拿更多星星！" : ""), [
          ...(last ? [] : [["下一关 ▶", () => startLevel(S.idx + 1), true]]),
          ["再玩一次", () => startLevel(S.idx)],
          ["选关", toMenu],
        ]);
    } else if (S.hearts > 0) {
      sfx.wrong();
      showOverlay("😅 守住了，可是蒙得太多", "",
        `${accLine}\n正确率要到 ${Math.round(PASS_ACCURACY * 100)}% 才算过关。先读一读牌子，再找声母和韵母！`, [
          ["再试一次", () => startLevel(S.idx), true],
          ["选关", toMenu],
        ]);
    } else {
      showOverlay("😵 花园被占领了", "", `别灰心，看清牌子上的拼音，先找声母，再找韵母！\n${accLine}`, [
        ["再试一次", () => startLevel(S.idx), true],
        ["选关", toMenu],
      ]);
    }
  }

  function showOverlay(title, stars, text, btns) {
    $("#ov-title").textContent = title;
    $("#ov-stars").textContent = stars;
    $("#ov-text").textContent = text;
    const box = $("#ov-btns");
    box.innerHTML = "";
    btns.forEach(([label, fn, primary]) => {
      const b = document.createElement("button");
      b.textContent = label;
      if (primary) b.className = "primary";
      b.onclick = () => { sfx.tap(); fn(); };
      box.appendChild(b);
    });
    $("#overlay").classList.remove("hidden");
  }
  const hideOverlay = () => $("#overlay").classList.add("hidden");

  function toMenu() {
    S = null;
    hideOverlay();
    renderMenu();
    showScreen("menu");
  }

  function setPaused(p) {
    if (!S || S.over) return;
    S.paused = p;
    if (p) showOverlay("⏸ 暂停", "", "休息一下～", [["继续", () => setPaused(false), true], ["选关", toMenu]]);
    else hideOverlay();
  }

  // ---------- 更新 ----------
  function update(dt) {
    S.t += dt;
    S.spawnTimer -= dt;
    const alive = walking().length;
    if (S.spawned < S.L.goal) {
      if (alive === 0 && S.spawnTimer > 1) S.spawnTimer = 1;
      if (S.spawnTimer <= 0 && alive < S.L.maxOnField) {
        spawn();
        S.spawnTimer = rand(4.5, 7);
      }
    }

    for (const m of S.monsters) {
      m.t += dt;
      m.flash = Math.max(0, m.flash - dt);
      if (m.state === "walk") {
        m.x -= m.speed * dt;
        if (m.x < FENCE_X + 10) escape(m);
      }
    }
    S.monsters = S.monsters.filter((m) => m.state === "walk" || (m.state === "die" && m.t < 0.45));

    for (const b of S.bullets) {
      b.x += BULLET_SPEED * dt;
      b.spin += dt * 10;
      if (b.target && b.target.state === "walk" && b.x >= b.target.x - 20) { hit(b.target); b.done = true; }
      if (b.x > W + 40) b.done = true;
    }
    S.bullets = S.bullets.filter((b) => !b.done);

    for (const p of S.particles) { p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 400 * dt; p.life -= dt; }
    S.particles = S.particles.filter((p) => p.life > 0);
    for (const f of S.floats) { f.y -= 40 * dt; f.life -= dt; }
    S.floats = S.floats.filter((f) => f.life > 0);
    for (let l = 0; l < LANES; l++) S.kick[l] = Math.max(0, S.kick[l] - dt * 5);
    S.hurtFlash = Math.max(0, S.hurtFlash - dt);
    syncJam();

    if (!S.over && S.endTimer < 0) {
      const done = S.spawned >= S.L.goal && walking().length === 0 && S.bullets.length === 0;
      if (S.hearts <= 0 || done) S.endTimer = 1.0;
    }
    if (S.endTimer >= 0 && !S.over) {
      S.endTimer -= dt;
      if (S.endTimer < 0) finish();
    }
  }

  // ---------- 绘制 ----------
  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawField() {
    // 天空和远处的灌木
    ctx.fillStyle = "#cdeefd"; ctx.fillRect(0, 0, W, TOP);
    ctx.fillStyle = "#7cc35a";
    for (let x = -20; x < W + 40; x += 46) { ctx.beginPath(); ctx.arc(x, TOP, 26, Math.PI, 0); ctx.fill(); }
    for (let l = 0; l < LANES; l++) {
      ctx.fillStyle = l % 2 ? "#a8dc7e" : "#9ad06e";
      ctx.fillRect(0, TOP + l * LANE_H, W, LANE_H);
      // 小花点缀
      ctx.fillStyle = "rgba(255,255,255,.35)";
      for (let k = 0; k < 6; k++) {
        const x = 180 + ((k * 157 + l * 89) % 780), y = TOP + l * LANE_H + 14 + ((k * 37 + l * 23) % 70);
        ctx.beginPath(); ctx.arc(x, y, 2.5, 0, Math.PI * 2); ctx.fill();
      }
    }
    // 花园篱笆
    ctx.fillStyle = "#e8c48a";
    ctx.fillRect(0, TOP - 10, FENCE_X, H - TOP + 10);
    ctx.fillStyle = "#d4a865";
    for (let y = TOP - 4; y < H; y += 24) {
      roundRect(4, y, FENCE_X - 8, 18, 4); ctx.fill();
    }
    if (S.hurtFlash > 0) {
      ctx.fillStyle = `rgba(255,60,60,${S.hurtFlash * 0.6})`;
      ctx.fillRect(0, 0, W, H);
    }
  }

  // 铅笔炮
  function drawCannon(lane) {
    const jam = S.t < S.jamUntil;
    const y = laneY(lane) + 6, x = CANNON_X - S.kick[lane] * 10 + (jam ? Math.sin(S.t * 45 + lane) * 1.8 : 0);
    ctx.save();
    ctx.translate(x, y);
    // 轮子
    ctx.fillStyle = "#6b4f3a";
    ctx.beginPath(); ctx.arc(-22, 20, 9, 0, Math.PI * 2); ctx.arc(14, 20, 9, 0, Math.PI * 2); ctx.fill();
    // 橡皮
    ctx.fillStyle = "#f49ac1"; roundRect(-48, -13, 14, 26, 5); ctx.fill();
    ctx.fillStyle = "#b9bec7"; ctx.fillRect(-36, -13, 8, 26);
    // 笔杆
    ctx.fillStyle = "#f7c948"; ctx.fillRect(-28, -13, 44, 26);
    ctx.fillStyle = "#e9b52f"; ctx.fillRect(-28, -4, 44, 8);
    // 笔尖
    ctx.fillStyle = "#f1d3a3";
    ctx.beginPath(); ctx.moveTo(16, -13); ctx.lineTo(40, 0); ctx.lineTo(16, 13); ctx.closePath(); ctx.fill();
    ctx.fillStyle = "#444";
    ctx.beginPath(); ctx.moveTo(32, -4.5); ctx.lineTo(40, 0); ctx.lineTo(32, 4.5); ctx.closePath(); ctx.fill();
    if (jam) {
      // 卡住了：灰一层，笔尖冒烟
      ctx.fillStyle = "rgba(90,90,90,.35)";
      ctx.fillRect(-48, -13, 88, 26);
      for (let k = 0; k < 3; k++) {
        const p = (S.t * 1.3 + k / 3 + lane * 0.17) % 1;
        ctx.globalAlpha = 0.7 * (1 - p);
        ctx.fillStyle = "#8d8d8d";
        ctx.beginPath(); ctx.arc(40 + p * 12, -10 - p * 34, 5 + p * 9, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  // 迷糊怪
  function drawMonster(m) {
    const y0 = laneY(m.lane) + 14;
    const bob = Math.sin(m.t * 6 + m.phase) * 3;
    ctx.save();
    ctx.translate(m.x, y0 + bob);
    if (m.state === "die") {
      const k = m.t / 0.45;
      ctx.globalAlpha = Math.max(0, 1 - k);
      ctx.scale(1 + k * 0.6, 1 + k * 0.6);
    }
    // 脚
    const step = Math.sin(m.t * 8 + m.phase) * 4;
    ctx.fillStyle = shade(m.color, -30);
    ctx.beginPath(); ctx.ellipse(-12 + step, 28, 9, 6, 0, 0, Math.PI * 2); ctx.ellipse(12 - step, 28, 9, 6, 0, 0, Math.PI * 2); ctx.fill();
    // 身体
    ctx.fillStyle = m.color;
    ctx.beginPath(); ctx.ellipse(0, 4, 30, 28, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = shade(m.color, 40);
    ctx.beginPath(); ctx.ellipse(2, 12, 17, 13, 0, 0, Math.PI * 2); ctx.fill();
    // 触角
    ctx.strokeStyle = shade(m.color, -30); ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(-10, -20); ctx.lineTo(-16, -32); ctx.moveTo(10, -20); ctx.lineTo(16, -32); ctx.stroke();
    ctx.fillStyle = "#ffd23f";
    ctx.beginPath(); ctx.arc(-16, -33, 4, 0, Math.PI * 2); ctx.arc(16, -33, 4, 0, Math.PI * 2); ctx.fill();
    // 眼睛（看向左边的花园）
    ctx.fillStyle = "#fff";
    ctx.beginPath(); ctx.arc(-10, -4, 8, 0, Math.PI * 2); ctx.arc(9, -4, 8, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#2d2d2d";
    ctx.beginPath(); ctx.arc(-13, -3, 3.6, 0, Math.PI * 2); ctx.arc(6, -3, 3.6, 0, Math.PI * 2); ctx.fill();
    // 嘴
    ctx.strokeStyle = "#2d2d2d"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(-1, 9, 7, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
    // 举牌的手和杆
    ctx.strokeStyle = "#8a6a4a"; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(22, 2); ctx.lineTo(22, -44); ctx.stroke();
    ctx.restore();

    if (m.state !== "walk") return;
    // 牌子：一行，拼音在前、汉字在后（挑战模式只写汉字）
    const hard = save.hard;
    ctx.font = `bold 26px ${FONT}`;
    const pyW = hard ? 0 : ctx.measureText(m.w.py).width;
    const gap = hard ? 0 : 8, hanW = hard ? 30 : 22;
    const sw = Math.max(60, pyW + gap + hanW + 22), sh = 40;
    const sx = m.x + 22 - sw / 2, sy = y0 + bob - 44 - sh;
    ctx.fillStyle = "#fffdf5";
    ctx.strokeStyle = m.flash > 0 && Math.floor(m.flash * 6) % 2 === 0 ? "#ff9f1c" : "#c9a46a";
    ctx.lineWidth = m.flash > 0 ? 4 : 2.5;
    roundRect(sx, sy, sw, sh, 10); ctx.fill(); ctx.stroke();
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";
    let tx = sx + 11;
    if (!hard) {
      ctx.fillStyle = "#3b2f2a";
      ctx.fillText(m.w.py, tx, sy + sh / 2 + 1);
      tx += pyW + gap;
      ctx.font = `20px ${FONT}`;
      ctx.fillStyle = "#8a7a6a";
    } else {
      ctx.font = `bold 28px ${FONT}`;
      ctx.fillStyle = "#3b2f2a";
    }
    ctx.fillText(m.w.h, tx, sy + sh / 2 + 1);
  }

  function shade(hex, amt) {
    const n = parseInt(hex.slice(1), 16);
    const c = (v) => Math.max(0, Math.min(255, v + amt));
    return `rgb(${c(n >> 16)},${c((n >> 8) & 255)},${c(n & 255)})`;
  }

  function drawBullet(b) {
    const y = laneY(b.lane) + 6;
    ctx.save();
    ctx.translate(b.x, y);
    ctx.fillStyle = "#fff3b0"; ctx.strokeStyle = "#f0a500"; ctx.lineWidth = 3;
    const w = Math.max(44, b.text.length * 15 + 16);
    roundRect(-w / 2, -17, w, 34, 17); ctx.fill(); ctx.stroke();
    ctx.fillStyle = "#b35c00";
    ctx.font = `bold 20px ${FONT}`;
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(b.text, 0, 1);
    ctx.restore();
  }

  function draw() {
    ctx.clearRect(0, 0, W, H);
    drawField();
    for (let l = 0; l < LANES; l++) drawCannon(l);
    const ms = S.monsters.slice().sort((a, b) => a.lane - b.lane);
    ms.forEach(drawMonster);
    S.bullets.forEach(drawBullet);
    for (const p of S.particles) {
      ctx.globalAlpha = Math.max(0, p.life / 0.8);
      ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.arc(p.x, p.y, 4, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    for (const f of S.floats) {
      ctx.globalAlpha = Math.min(1, f.life);
      ctx.font = `bold 28px ${FONT}`;
      ctx.lineWidth = 5; ctx.strokeStyle = "#fff";
      ctx.strokeText(f.text, f.x, f.y);
      ctx.fillStyle = "#27ae60";
      ctx.fillText(f.text, f.x, f.y);
    }
    ctx.globalAlpha = 1;
  }

  // ---------- 主循环 ----------
  let last = performance.now();
  function step() {
    const now = performance.now();
    // 按实际经过的时间推进（最多补 0.25 秒），每小步不超过 0.05 秒，免得子弹穿过怪兽
    let left = Math.min(0.25, Math.max(0, now - last) / 1000);
    last = now;
    while (left > 0 && S && !S.paused && !S.over) {
      const dt = Math.min(0.05, left);
      update(dt);
      left -= dt;
    }
    if (S) draw();
  }
  function frame() {
    step();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  // 兜底：有的内嵌浏览器/省电模式会卡住动画帧，页面可见却 150ms 没有新帧时，用定时器推进
  setInterval(() => {
    if (!document.hidden && performance.now() - last > 150) step();
  }, 50);

  // ---------- 事件 ----------
  // 点怪兽：朗读它牌子上的字
  canvas.addEventListener("click", (e) => {
    if (!S || S.paused) return;
    const r = canvas.getBoundingClientRect();
    const x = (e.clientX - r.left) * (W / r.width), y = (e.clientY - r.top) * (H / r.height);
    const m = walking().find((m) => {
      const my = laneY(m.lane) + 14;
      return Math.abs(x - (m.x + 10)) < 50 && y > my - 90 && y < my + 36;
    });
    if (m) { m.flash = 1; say(m.w.h); }
  });

  $("#btn-menu").onclick = () => { sfx.tap(); if (S && !S.over) setPaused(true); else toMenu(); };
  $("#btn-pause").onclick = () => { sfx.tap(); setPaused(!(S && S.paused)); };
  $("#btn-clear").onclick = () => { if (!S) return; sfx.tap(); S.selI = S.selF = null; refreshKeys(); setCombo(); };
  $("#btn-sound").onclick = () => { save.sound = !save.sound; persist(); updateHud(); sfx.tap(); };
  $("#btn-voice").onclick = () => { save.voice = !save.voice; persist(); updateHud(); if (save.voice) say("你好"); };
  $("#opt-hard").onchange = (e) => { save.hard = e.target.checked; persist(); };
  $("#unlock-all").onclick = () => {
    if (!confirm("解锁全部关卡？")) return;
    save.unlocked = D.levels.length; persist(); renderMenu();
  };
  document.addEventListener("visibilitychange", () => { if (document.hidden && S && !S.paused && !S.over) setPaused(true); });
  // 键盘：Esc 暂停，Backspace 重选
  document.addEventListener("keydown", (e) => {
    if (!S) return;
    if (e.key === "Escape") setPaused(!S.paused);
    if (e.key === "Backspace") { S.selI = S.selF = null; refreshKeys(); setCombo(); }
  });

  renderMenu();
  // 给 tests/smoke.html 用的只读接口
  window.__pinyinGuard = { state: () => S };
})();
