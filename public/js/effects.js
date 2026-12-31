/* ================================================================
   Tolly Gift — effects.js v2 (additive, no init conflict)
   ================================================================ */
(function() {
  'use strict';
  if (window.__tollyEffectsV2) return;
  window.__tollyEffectsV2 = true;

  const LS_ME = 'tolly_me_v2';
  let socket = null;
  let socketTries = 0;
  let minesSession = null;
  let rocketState = null;
  let currentGame = 'dice';

  /* ---------------- SFX (WebAudio, без файлов) ---------------- */
  window.TollySFX = (function() {
    let ctx = null;
    function ac() {
      if (!ctx) { try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch(e) { ctx = null; } }
      if (ctx && ctx.state === 'suspended') { try { ctx.resume(); } catch(e) {} }
      return ctx;
    }
    function blip(f, d, t, g) {
      const c = ac(); if (!c) return;
      try {
        const o = c.createOscillator(), gain = c.createGain();
        o.type = t || 'sine'; o.frequency.value = f; gain.gain.value = g || 0.05;
        o.connect(gain); gain.connect(c.destination);
        const now = c.currentTime;
        o.start(now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + d);
        o.stop(now + d);
      } catch(e) {}
    }
    return {
      open: function() { blip(880, .15, 'triangle', .06); },
      tick: function() { blip(1200 + Math.random()*500, .03, 'square', .015); },
      win:  function() { blip(660,.15); setTimeout(()=>blip(880,.2),100); setTimeout(()=>blip(1320,.3),220); },
      rare: function() { blip(880,.2,'sawtooth',.05); setTimeout(()=>blip(1100,.2,'sawtooth',.05),150); setTimeout(()=>blip(1650,.4,'sawtooth',.05),300); },
      lose: function() { blip(220,.3,'sawtooth',.05); setTimeout(()=>blip(150,.4,'sawtooth',.05),200); }
    };
  })();

  /* ---------------- Кэш state.me ---------------- */
  function wrapBalanceUI() {
    if (typeof window.updateBalanceUI !== 'function') return;
    if (window.updateBalanceUI.__wrapped) return;
    const orig = window.updateBalanceUI;
    const wrapped = function() {
      orig.apply(this, arguments);
      try {
        if (typeof state !== 'undefined' && state && state.me) {
          localStorage.setItem(LS_ME, JSON.stringify(state.me));
        }
      } catch(e) {}
    };
    wrapped.__wrapped = true;
    window.updateBalanceUI = wrapped;
  }
  function restoreCache() {
    try {
      const raw = localStorage.getItem(LS_ME);
      if (raw && typeof state !== 'undefined' && state && !state.me) {
        state.me = JSON.parse(raw);
        try { updateBalanceUI(); } catch(e) {}
      }
    } catch(e) {}
  }

  /* ---------------- Socket.io ---------------- */
  function connectSocket() {
    if (!window.io) {
      if (++socketTries < 40) setTimeout(connectSocket, 500);
      return;
    }
    try {
      socket = window.io({
        transports: ['websocket', 'polling'],
        auth: { initData: (typeof initDataHeader === 'function' ? initDataHeader() : '') },
        reconnection: true,
        reconnectionAttempts: Infinity,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 5000
      });

      socket.on('connect', function() {
        console.log('[socket] connected');
        try { refreshMe(); } catch(e) {}
        try { loadLiveDrops(); } catch(e) {}
      });
      socket.on('disconnect', function(r) { console.log('[socket] disconnected:', r); });
      socket.on('connect_error', function(e) { console.warn('[socket] connect_error:', e.message); });

      // ---- Rocket (всё через сокет, как в бэкенде) ----
      socket.on('rocket:state', function(d) {
        rocketState = d || {};
        renderRocketState(d);
      });
      socket.on('rocket:tick', function(d) {
        if (!d) return;
        const el = document.getElementById('rocketMult');
        if (el) { el.textContent = Number(d.multiplier || 1).toFixed(2) + 'x'; el.classList.remove('crashed'); }
      });
      socket.on('rocket:crash', function(d) {
        const el = document.getElementById('rocketMult');
        if (el) { el.textContent = Number(d.crashPoint || 1).toFixed(2) + 'x'; el.classList.add('crashed'); }
        const st = document.getElementById('rkStatus');
        if (st) st.innerHTML = '<span class="lose">💥 Краш на ' + Number(d.crashPoint || 1).toFixed(2) + 'x</span>';
        rocketState = { phase: 'crashed' };
        try { refreshMe(); } catch(e) {}
      });
      socket.on('rocket:player-joined', function(d) {
        if (!d) return;
        console.log('[rocket] joined:', d.username, d.amount);
      });
      socket.on('rocket:player-cashed', function(d) {
        if (!d) return;
        console.log('[rocket] cashed:', d.userId, 'x' + d.mult, '+' + d.payout);
      });
      socket.on('rocket:error', function(code) {
        const map = {
          waiting_phase: 'Ставки только в фазе ожидания',
          already_bet: 'Ты уже сделал ставку',
          bad_amount: 'Некорректная сумма',
          insufficient_balance: 'Недостаточно средств'
        };
        const st = document.getElementById('rkStatus');
        if (st) st.innerHTML = '<span class="lose">' + (map[code] || code) + '</span>';
      });

      // ---- Live-дропы (если бэк начнёт эмитить) ----
      socket.on('live:drop', function() { try { loadLiveDrops(); } catch(e) {} });

      // ---- Обновление баланса (если бэк начнёт эмитить) ----
      socket.on('balance:update', function(data) {
        if (!data || typeof state === 'undefined' || !state || !state.me) return;
        if (data.stars != null) state.me.balance_stars = data.stars;
        if (data.points != null) state.me.balance_points = data.points;
        try { localStorage.setItem(LS_ME, JSON.stringify(state.me)); } catch(e) {}
        try { updateBalanceUI(); } catch(e) {}
      });
      socket.on('me:update', function(user) {
        if (!user || typeof state === 'undefined' || !state) return;
        state.me = Object.assign({}, state.me || {}, user);
        try { localStorage.setItem(LS_ME, JSON.stringify(state.me)); } catch(e) {}
        try { updateBalanceUI(); } catch(e) {}
      });
    } catch(e) { console.warn('[socket] init:', e); }
  }

  /* ---------------- Game UI: переопределяем renderGameParams ---------------- */
  function renderGameParams(game) {
    currentGame = game || currentGame;
    const paramsEl = document.getElementById('gmParams');
    const playBtn = document.getElementById('gmPlay');
    const result = document.getElementById('gmResult');
    if (result) result.innerHTML = '';
    if (!paramsEl) return;
    if (playBtn) { playBtn.style.display = ''; playBtn.disabled = false; }

    if (currentGame === 'dice') {
      paramsEl.innerHTML =
        '<input id="diceTarget" type="number" min="2" max="98" value="50" style="width:70px;background:#05090f;border:1px solid var(--border);color:#fff;border-radius:9px;padding:8px 10px;font-size:12px" />' +
        ' <span class="small">шанс &lt; target (2–98)</span>';
    } else if (currentGame === 'plinko') {
      paramsEl.innerHTML =
        '<select id="plinkoRisk" style="background:#05090f;border:1px solid var(--border);color:#fff;border-radius:9px;padding:8px 10px;font-size:12px">' +
        '<option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option></select>';
    } else if (currentGame === 'mines') {
      paramsEl.innerHTML =
        '<input id="minesCount" type="number" min="3" max="24" value="3" style="width:70px;background:#05090f;border:1px solid var(--border);color:#fff;border-radius:9px;padding:8px 10px;font-size:12px" />' +
        ' <span class="small">мин (3–24)</span>';
    } else if (currentGame === 'crafts') {
      paramsEl.innerHTML =
        '<select id="craftsMode" style="background:#05090f;border:1px solid var(--border);color:#fff;border-radius:9px;padding:8px 10px;font-size:12px">' +
        '<option value="safe">Safe ×3</option><option value="normal" selected>Normal ×5</option><option value="risky">Risky ×100</option></select>' +
        ' <input id="craftsSlot" type="number" min="0" max="8" value="4" style="width:60px;background:#05090f;border:1px solid var(--border);color:#fff;border-radius:9px;padding:8px 10px;font-size:12px" />' +
        ' <span class="small">слот 0–8</span>';
    } else if (currentGame === 'race') {
      paramsEl.innerHTML =
        '<select id="raceChar" style="background:#05090f;border:1px solid var(--border);color:#fff;border-radius:9px;padding:8px 10px;font-size:12px">' +
        '<option>Ice</option><option>Fire</option><option>Shadow</option><option>Storm</option><option>Leaf</option><option>Bolt</option></select>';
    }
  }

  function showResult(html, win) {
    const res = document.getElementById('gmResult');
    if (res) res.innerHTML = '<div class="' + (win ? 'win' : 'lose') + '" style="margin-top:12px">' + html + '</div>';
    if (window.TollySFX) win ? TollySFX.win() : TollySFX.lose();
  }
  function showError(e) {
    const res = document.getElementById('gmResult');
    if (res) res.innerHTML = '<div class="lose" style="margin-top:10px">' + (typeof esc === 'function' ? esc(e.message) : e.message) + '</div>';
  }
  function getBet() {
    const b = document.getElementById('gmBet');
    const c = document.getElementById('gmCurrency');
    return {
      bet: b ? Math.max(0, Number(b.value) || 0) : 0,
      currency: c ? c.value : 'points'
    };
  }

  /* ---------------- Игры ---------------- */
  async function playDice() {
    const { bet, currency } = getBet();
    const target = Number((document.getElementById('diceTarget') || {}).value || 50);
    if (bet < 1) return showError({ message: 'Введи ставку' });
    if (target < 2 || target > 98) return showError({ message: 'Target 2–98' });
    try {
      const d = await api('/api/games/dice', 'POST', { bet, currency, target });
      showResult(
        (d.win ? '✅ Roll ' + d.roll + ' &lt; ' + target + ' ×' + Number(d.multiplier).toFixed(2) + ' → +' + Number(d.payout).toFixed(2)
               : '❌ Roll ' + d.roll + ' ≥ ' + target),
        d.win
      );
      try { refreshMe(); } catch(e) {}
    } catch(e) { showError(e); }
  }

  async function playPlinko() {
    const { bet, currency } = getBet();
    const risk = (document.getElementById('plinkoRisk') || {}).value || 'easy';
    if (bet < 1) return showError({ message: 'Введи ставку' });
    try {
      const d = await api('/api/games/plinko', 'POST', { bet, currency, risk });
      const win = Number(d.mult) >= 1;
      showResult('Позиция ' + d.pos + ' ×' + Number(d.mult).toFixed(2) + ' → ' + Number(d.payout).toFixed(2), win);
      try { refreshMe(); } catch(e) {}
    } catch(e) { showError(e); }
  }

  async function playCrafts() {
    const { bet, currency } = getBet();
    const mode = (document.getElementById('craftsMode') || {}).value || 'normal';
    const slot = Number((document.getElementById('craftsSlot') || {}).value || 0);
    if (bet < 1) return showError({ message: 'Введи ставку' });
    try {
      const d = await api('/api/games/crafts', 'POST', { bet, currency, mode, slot });
      showResult(
        d.win ? '✅ Слот ' + d.slot + ' попал! ×' + d.multiplier + ' → +' + d.payout
              : '❌ Победил слот ' + d.winningSlot + ' (твой ' + d.slot + ')',
        d.win
      );
      try { refreshMe(); } catch(e) {}
    } catch(e) { showError(e); }
  }

  async function playRace() {
    const { bet, currency } = getBet();
    const character = (document.getElementById('raceChar') || {}).value || 'Ice';
    if (bet < 1) return showError({ message: 'Введи ставку' });
    try {
      const d = await api('/api/games/race', 'POST', { bet, currency, character });
      showResult(
        '🏁 Победитель: ' + d.winner + (d.win ? ' ×' + d.multiplier + ' → +' + d.payout : ''),
        d.win
      );
      try { refreshMe(); } catch(e) {}
    } catch(e) { showError(e); }
  }

  async function startMines() {
    const { bet, currency } = getBet();
    const mines = Number((document.getElementById('minesCount') || {}).value || 3);
    if (bet < 1) return showError({ message: 'Введи ставку' });
    if (mines < 3 || mines > 24) return showError({ message: 'Мин 3–24' });
    try {
      const d = await api('/api/games/mines/start', 'POST', { bet, currency, mines });
      minesSession = { id: d.id, bet, currency, mines: d.mines, opened: [] };
      renderMinesGrid();
      try { refreshMe(); } catch(e) {}
    } catch(e) { showError(e); }
  }
  function renderMinesGrid() {
    const res = document.getElementById('gmResult');
    if (!res || !minesSession) return;
    let h = '<div class="mines-grid">';
    for (let i = 0; i < 25; i++) h += '<div class="mine-cell" data-cell="' + i + '">💎</div>';
    h += '</div><div class="row" style="justify-content:center;margin-top:10px">' +
         '<button class="btn-orange" id="minesCashout" disabled>Забрать</button></div>';
    res.innerHTML = h;
    res.querySelectorAll('.mine-cell').forEach(function(cell) {
      cell.addEventListener('click', function() { openMineCell(Number(cell.dataset.cell)); });
    });
    const co = document.getElementById('minesCashout');
    if (co) co.addEventListener('click', cashoutMines);
  }
  async function openMineCell(cell) {
    if (!minesSession) return;
    const el = document.querySelector('.mine-cell[data-cell="' + cell + '"]');
    if (!el || el.classList.contains('opened') || el.classList.contains('boom')) return;
    try {
      const d = await api('/api/games/mines/open', 'POST', { id: minesSession.id, cell });
      if (d.boom) {
        el.classList.add('boom'); el.textContent = '💥';
        minesSession = null;
        const res = document.getElementById('gmResult');
        if (res) res.insertAdjacentHTML('beforeend', '<div class="lose">💥 Взрыв!</div>');
        if (window.TollySFX) TollySFX.lose();
      } else {
        el.classList.add('opened'); el.textContent = '💎';
        minesSession.opened.push(cell);
        const co = document.getElementById('minesCashout');
        if (co) { co.disabled = false; co.textContent = 'Забрать ' + Number(d.nextPayout || d.payout || 0).toFixed(2); }
        if (window.TollySFX) TollySFX.tick();
        if (d.autoCashout) {
          minesSession = null;
          const res = document.getElementById('gmResult');
          if (res) res.insertAdjacentHTML('beforeend', '<div class="win">💰 Авто-выигрыш: +' + Number(d.payout || 0).toFixed(2) + '</div>');
          if (window.TollySFX) TollySFX.win();
        }
      }
      try { refreshMe(); } catch(e) {}
    } catch(e) { showError(e); }
  }
  async function cashoutMines() {
    if (!minesSession || !minesSession.opened.length) return;
    try {
      const d = await api('/api/games/mines/cashout', 'POST', { id: minesSession.id });
      minesSession = null;
      const res = document.getElementById('gmResult');
      if (res) res.insertAdjacentHTML('beforeend', '<div class="win">💰 Забрано: +' + Number(d.payout || 0).toFixed(2) + ' (×' + Number(d.multiplier).toFixed(2) + ')</div>');
      if (window.TollySFX) TollySFX.win();
      try { refreshMe(); } catch(e) {}
    } catch(e) { showError(e); }
  }

  /* ---------------- Rocket (сокет) ---------------- */
  function renderRocketState(d) {
    if (!d) return;
    const st = document.getElementById('rkStatus');
    const mEl = document.getElementById('rocketMult');
    if (d.phase === 'waiting') {
      const sec = Math.max(0, Math.ceil((d.startAt - Date.now()) / 1000));
      if (st) st.innerHTML = '<span class="win">⏳ Ставки через ' + sec + ' сек</span>';
      if (mEl) { mEl.textContent = '1.00x'; mEl.classList.remove('crashed'); }
    } else if (d.phase === 'running') {
      if (st) st.innerHTML = '<span class="win">🚀 Летим!</span>';
    }
  }
  function startRocket() {
    if (!socket || !socket.connected) return alert('Нет соединения с сервером');
    if (!rocketState || rocketState.phase !== 'waiting') return alert('Ставки принимаются только в фазе ожидания');
    const betEl = document.getElementById('rkBet');
    const curEl = document.getElementById('rkCurrency');
    const autoEl = document.getElementById('rkAuto');
    const amount = betEl ? Math.max(0, Number(betEl.value) || 0) : 0;
    const currency = curEl ? curEl.value : 'points';
    const auto = autoEl ? Number(autoEl.value) : 0;
    if (amount < 1) return alert('Введи ставку');
    socket.emit('rocket:bet', { amount: amount, currency: currency, autoCashout: auto > 1 ? auto : null });
    const st = document.getElementById('rkStatus');
    if (st) st.innerHTML = '<span class="win">Ставка принята, ждём старта...</span>';
    try { refreshMe(); } catch(e) {}
  }
  function cashoutRocket() {
    if (!socket || !socket.connected) return alert('Нет соединения с сервером');
    if (!rocketState || rocketState.phase !== 'running') return alert('Сейчас не летим');
    socket.emit('rocket:cashout');
    const st = document.getElementById('rkStatus');
    if (st) st.innerHTML = '<span class="win">Забираем...</span>';
  }

  /* ---------------- Backpack / Leaderboard ---------------- */
  async function loadBackpack() {
    const box = document.getElementById('invList');
    if (!box) return;
    box.innerHTML = '<p class="small" style="text-align:center;padding:20px 0">Загрузка...</p>';
    try {
      const d = await api('/api/inventory');
      const items = (d.items || []).filter(function(it) { return it.status === 'owned'; });
      if (!items.length) {
        box.innerHTML = '<p class="small" style="text-align:center;padding:30px 0">Инвентарь пуст</p>';
        return;
      }
      box.innerHTML = '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:10px">' +
        items.map(function(it) {
          const r = String(it.rarity || 'common').toLowerCase();
          return '<div class="cc-item ' + r + '" style="padding:8px">' +
            '<div class="cc-pic" style="height:96px">' + skinHtml(it, null, null) + '</div>' +
            '<b>' + esc(it.name) + '</b>' +
            '<small>' + esc(r) + ' · ' + (it.price_points || 0) + ' pts</small>' +
          '</div>';
        }).join('') + '</div>';
    } catch(e) {
      box.innerHTML = '<p class="lose">' + esc(e.message) + '</p>';
    }
  }
  async function loadLeaderboard() {
    const box = document.getElementById('lbList');
    if (!box) return;
    box.innerHTML = '<p class="small" style="text-align:center;padding:20px 0">Загрузка...</p>';
    try {
      const d = await api('/api/leaderboard');
      const rows = d.rows || [];
      if (!rows.length) { box.innerHTML = '<p class="small" style="text-align:center;padding:30px 0">Пока пусто</p>'; return; }
      box.innerHTML = rows.map(function(r, i) {
        return '<div class="admin-row" style="margin-bottom:8px">' +
          '<b style="min-width:32px;color:var(--gold);font-family:Orbitron">#' + (i + 1) + '</b>' +
          '<span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(r.username || 'anon') + '</span>' +
          '<span style="color:var(--cyan);font-family:Orbitron;font-weight:900">' + Number(r.won || 0).toFixed(0) + '</span>' +
        '</div>';
      }).join('');
    } catch(e) {
      box.innerHTML = '<p class="lose">' + esc(e.message) + '</p>';
    }
  }

  /* ---------------- Пробрасываем renderGameParams на window ---------------- */
  // Только если твоя версия не глобальная. Если глобальная — перезаписываем (наша корректнее для бэка).
  window.renderGameParams = renderGameParams;

  // Точка входа в игру — перехватываем клик по #gmPlay (через assign, чтобы избежать дублей)
  function wirePlayButton() {
    const playBtn = document.getElementById('gmPlay');
    if (!playBtn) return;
    playBtn.onclick = function() {
      if (currentGame === 'dice') playDice();
      else if (currentGame === 'plinko') playPlinko();
      else if (currentGame === 'mines') startMines();
      else if (currentGame === 'crafts') playCrafts();
      else if (currentGame === 'race') playRace();
    };
  }

  // ---------------- Init ----------------
  function init() {
    wrapBalanceUI();
    restoreCache();
    connectSocket();

    // Кнопки rocket — через .onclick, чтобы не дублировать listeners
    const rkBet = document.getElementById('rkBetBtn');
    const rkCash = document.getElementById('rkCashBtn');
    if (rkBet) rkBet.onclick = startRocket;
    if (rkCash) rkCash.onclick = cashoutRocket;

    // Табы игр
    const tabs = document.getElementById('gameTabs');
    if (tabs) {
      tabs.querySelectorAll('button').forEach(function(b) {
        b.addEventListener('click', function() {
          tabs.querySelectorAll('button').forEach(function(x) { x.classList.remove('active'); });
          b.classList.add('active');
          renderGameParams(b.dataset.game);
        });
      });
    }
    wirePlayButton();

    // Наблюдаем за сменой вьюх (у тебя showView меняет класс hidden)
    // Отслеживаем через hashchange + MutationObserver по контейнерам
    const onViewChange = function() {
      const bp = document.getElementById('viewBackpack');
      if (bp && !bp.classList.contains('hidden') && !bp.dataset.loaded) {
        bp.dataset.loaded = '1';
        loadBackpack();
      }
      const lb = document.getElementById('viewLeaderboard');
      if (lb && !lb.classList.contains('hidden') && !lb.dataset.loaded) {
        lb.dataset.loaded = '1';
        loadLeaderboard();
      }
    };
    window.addEventListener('hashchange', onViewChange);
    window.addEventListener('popstate', onViewChange);
    // Также MutationObserver — на случай showView() без hashchange
    try {
      const mo = new MutationObserver(onViewChange);
      ['viewBackpack','viewLeaderboard'].forEach(function(id) {
        const el = document.getElementById(id);
        if (el) mo.observe(el, { attributes: true, attributeFilter: ['class'] });
      });
    } catch(e) {}
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.__tolly = {
    get socket() { return socket; },
    get rocket() { return rocketState; },
    get mines() { return minesSession; }
  };
})();