/* Tolly Gift — effects.js (fixed: mini-games, upgrade, profile tabs, rocket, daily/wheel/battle/contract/free24) */
(function () {
  'use strict';
  if (window.__tollyEffectsFixed) return;
  window.__tollyEffectsFixed = true;

  const LS_ME = 'tolly_me_v2';
  let socket = null;
  let socketTries = 0;
  let minesSession = null;
  let rocketState = null;
  let currentGame = 'dice';

  /* ===== SFX fallback + lose ===== */
  window.TollySFX = window.TollySFX || {};
  ['open', 'tick', 'win', 'rare'].forEach(k => {
    if (typeof window.TollySFX[k] !== 'function') window.TollySFX[k] = function () {};
  });
  if (typeof window.TollySFX.lose !== 'function') {
    window.TollySFX.lose = function () {
      try {
        const C = window.AudioContext || window.webkitAudioContext;
        if (!C) return;
        const c = new C();
        const o = c.createOscillator(), g = c.createGain();
        o.type = 'sawtooth'; o.frequency.value = 180; g.gain.value = 0.05;
        o.connect(g); g.connect(c.destination);
        o.start();
        g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + 0.35);
        o.stop(c.currentTime + 0.36);
      } catch (e) {}
    };
  }

  function wrapBalanceUI() {
    if (typeof window.updateBalanceUI !== 'function') return;
    if (window.updateBalanceUI.__wrapped) return;
    const orig = window.updateBalanceUI;
    const wrapped = function () {
      orig.apply(this, arguments);
      try { if (typeof state !== 'undefined' && state && state.me) localStorage.setItem(LS_ME, JSON.stringify(state.me)); } catch (e) {}
    };
    wrapped.__wrapped = true;
    window.updateBalanceUI = wrapped;
  }

  function restoreCache() {
    try {
      const raw = localStorage.getItem(LS_ME);
      if (raw && typeof state !== 'undefined' && state && !state.me) {
        state.me = JSON.parse(raw);
        try { updateBalanceUI(); } catch (e) {}
      }
    } catch (e) {}
  }

  /* ===== SOCKET ===== */
  function connectSocket() {
    if (!window.io) { if (++socketTries < 40) setTimeout(connectSocket, 500); return; }
    if (socket) return;
    try {
      socket = window.io({
        transports: ['websocket', 'polling'],
        auth: { initData: (typeof initDataHeader === 'function' ? initDataHeader() : '') },
        reconnection: true, reconnectionAttempts: Infinity, reconnectionDelay: 1000, reconnectionDelayMax: 5000
      });
      socket.on('connect', function () {
        try { if (typeof refreshMe === 'function') refreshMe(); } catch (e) {}
        try { if (typeof loadLiveDrops === 'function') loadLiveDrops(); } catch (e) {}
      });
      socket.on('rocket:state', function (d) { rocketState = d || {}; renderRocketState(d); });
      socket.on('rocket:tick', function (d) {
        if (!d) return;
        const el = document.getElementById('rocketMult');
        if (el) { el.textContent = Number(d.multiplier || 1).toFixed(2) + 'x'; el.classList.remove('crashed'); }
      });
      socket.on('rocket:crash', function (d) {
        const el = document.getElementById('rocketMult');
        if (el) { el.textContent = Number(d.crashPoint || 1).toFixed(2) + 'x'; el.classList.add('crashed'); }
        const st = document.getElementById('rkStatus');
        if (st) st.innerHTML = '<span class="lose">💥 Краш на ' + Number(d.crashPoint || 1).toFixed(2) + 'x</span>';
        rocketState = { phase: 'crashed' };
        try { if (typeof refreshMe === 'function') refreshMe(); } catch (e) {}
      });
      socket.on('rocket:error', function (code) {
        const map = { waiting_phase: 'Ставки только в фазе ожидания', already_bet: 'Ты уже сделал ставку', bad_amount: 'Некорректная сумма', insufficient_balance: 'Недостаточно средств' };
        const st = document.getElementById('rkStatus');
        if (st) st.innerHTML = '<span class="lose">' + (map[code] || code) + '</span>';
      });
      socket.on('live:drop', function () { try { if (typeof loadLiveDrops === 'function') loadLiveDrops(); } catch (e) {} });
      socket.on('balance:update', function (data) {
        if (!data || typeof state === 'undefined' || !state || !state.me) return;
        if (data.stars != null) state.me.balance_stars = data.stars;
        if (data.points != null) state.me.balance_points = data.points;
        if (data.balance_stars != null) state.me.balance_stars = data.balance_stars;
        if (data.balance_points != null) state.me.balance_points = data.balance_points;
        try { localStorage.setItem(LS_ME, JSON.stringify(state.me)); } catch (e) {}
        try { updateBalanceUI(); } catch (e) {}
      });
      socket.on('battle:matched', function (d) {
        try {
          alert(d && d.youWin ? '🏆 ПОБЕДА в бою!' : '😢 Поражение в бою');
          if (typeof refreshMe === 'function') refreshMe();
        } catch (e) {}
      });
      socket.on('promo:issued', function (d) {
        try { alert('🎉 ' + (d.message || ('Промокод ' + d.code))); } catch (e) {}
      });
    } catch (e) {}
  }

  /* ===== MINI-GAMES ===== */
  function getActiveGame() {
    const a = document.querySelector('#gameTabs button.active');
    return (a && a.dataset.game) || currentGame || 'dice';
  }

  function renderGameParams() {
    currentGame = getActiveGame();
    const paramsEl = document.getElementById('gmParams');
    const playBtn = document.getElementById('gmPlay');
    const result = document.getElementById('gmResult');
    if (result) result.innerHTML = '';
    if (!paramsEl) return;
    if (playBtn) { playBtn.style.display = ''; playBtn.disabled = false; }
    const st = 'style="width:80px;background:#05090f;border:1px solid var(--border);color:#fff;border-radius:9px;padding:8px 10px;font-size:12px"';
    if (currentGame === 'dice') paramsEl.innerHTML = 'Цель: <input id="gmTarget" type="number" min="2" max="98" value="50" ' + st + '>';
    else if (currentGame === 'plinko') paramsEl.innerHTML = '<select id="gmRisk" ' + st + '><option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option></select>';
    else if (currentGame === 'mines') paramsEl.innerHTML = 'Мин: <input id="gmMines" type="number" min="3" max="24" value="3" ' + st + '>';
    else if (currentGame === 'crafts') paramsEl.innerHTML = '<select id="gmMode" ' + st + '><option value="safe">Safe x3</option><option value="normal" selected>Normal x5</option><option value="risky">Risky x100</option></select> Слот: <input id="gmSlot" type="number" min="0" max="8" value="4" ' + st + '>';
    else if (currentGame === 'race') paramsEl.innerHTML = '<select id="gmChar" ' + st + '><option>Ice</option><option>Fire</option><option>Shadow</option><option>Storm</option><option>Leaf</option><option>Bolt</option></select>';
    else if (currentGame === 'upgrade') paramsEl.innerHTML = 'Множитель: <input id="gmMult" type="number" min="1.1" max="100" step="0.1" value="2" ' + st + '>';
  }

  function getBet() {
    const b = document.getElementById('gmBet'), c = document.getElementById('gmCurrency');
    return { bet: b ? Math.max(0, Number(b.value) || 0) : 0, currency: c ? c.value : 'points' };
  }
  function showResult(html, win) {
    const res = document.getElementById('gmResult');
    if (res) res.innerHTML = '<div class="' + (win ? 'win' : 'lose') + '" style="margin-top:12px">' + html + '</div>';
    if (win ? window.TollySFX.win : window.TollySFX.lose) {
      (win ? window.TollySFX.win : window.TollySFX.lose)();
    }
  }
  function showError(e) {
    const res = document.getElementById('gmResult');
    if (res) res.innerHTML = '<div class="lose" style="margin-top:10px">' + (typeof esc === 'function' ? esc(e.message) : e.message) + '</div>';
  }

  async function playDice() {
    const { bet, currency } = getBet();
    const target = Number(((document.getElementById('diceTarget') || document.getElementById('gmTarget') || {}).value) || 50);
    if (bet < 1) return showError({ message: 'Введи ставку' });
    if (target < 2 || target > 98) return showError({ message: 'Цель 2–98' });
    try {
      const d = await api('/api/games/dice', 'POST', { bet, currency, target });
      showResult(d.win ? '✅ Roll ' + d.roll + ' < ' + target + ' ×' + Number(d.multiplier).toFixed(2) + ' → +' + Number(d.payout).toFixed(2) : '❌ Roll ' + d.roll + ' ≥ ' + target, d.win);
      try { refreshMe(); } catch (e) {}
    } catch (e) { showError(e); }
  }

  async function playPlinko() {
    const { bet, currency } = getBet();
    const risk = ((document.getElementById('plinkoRisk') || document.getElementById('gmRisk') || {}).value) || 'easy';
    if (bet < 1) return showError({ message: 'Введи ставку' });
    try {
      const d = await api('/api/games/plinko', 'POST', { bet, currency, risk });
      showResult('Позиция ' + d.pos + ' ×' + Number(d.mult).toFixed(2) + ' → ' + Number(d.payout).toFixed(2), Number(d.mult) >= 1);
      try { refreshMe(); } catch (e) {}
    } catch (e) { showError(e); }
  }

  async function playCrafts() {
    const { bet, currency } = getBet();
    const mode = ((document.getElementById('craftsMode') || document.getElementById('gmMode') || {}).value) || 'normal';
    const slot = Number(((document.getElementById('craftsSlot') || document.getElementById('gmSlot') || {}).value) || 0);
    if (bet < 1) return showError({ message: 'Введи ставку' });
    try {
      const d = await api('/api/games/crafts', 'POST', { bet, currency, mode, slot });
      showResult(d.win ? '✅ Слот ' + d.slot + ' попал! ×' + d.multiplier + ' → +' + d.payout : '❌ Победил слот ' + d.winningSlot, d.win);
      try { refreshMe(); } catch (e) {}
    } catch (e) { showError(e); }
  }

  async function playRace() {
    const { bet, currency } = getBet();
    const character = ((document.getElementById('raceChar') || document.getElementById('gmChar') || {}).value) || 'Ice';
    if (bet < 1) return showError({ message: 'Введи ставку' });
    try {
      const d = await api('/api/games/race', 'POST', { bet, currency, character });
      showResult('🏁 Победитель: ' + d.winner + (d.win ? ' ×' + d.multiplier + ' → +' + d.payout : ''), d.win);
      try { refreshMe(); } catch (e) {}
    } catch (e) { showError(e); }
  }

  async function playUpgradeMini() {
    const { bet, currency } = getBet();
    const targetMult = Number(((document.getElementById('gmMult') || {}).value) || 2);
    if (bet < 1) return showError({ message: 'Введи ставку' });
    if (targetMult < 1.1 || targetMult > 100) return showError({ message: 'Множитель 1.1–100' });
    try {
      const d = await api('/api/games/upgrade', 'POST', { bet, currency, targetMult });
      showResult(d.win ? '✅ Выигрыш ×' + Number(d.multiplier).toFixed(2) + ' → +' + Number(d.payout).toFixed(2) : '❌ Промах (шанс ' + (d.chance * 100).toFixed(1) + '%)', d.win);
      try { refreshMe(); } catch (e) {}
    } catch (e) { showError(e); }
  }

  async function startMines() {
    const { bet, currency } = getBet();
    const mines = Number(((document.getElementById('minesCount') || document.getElementById('gmMines') || {}).value) || 3);
    if (bet < 1) return showError({ message: 'Введи ставку' });
    if (mines < 3 || mines > 24) return showError({ message: 'Мин 3–24' });
    try {
      const d = await api('/api/games/mines/start', 'POST', { bet, currency, mines });
      minesSession = { id: d.id, bet, currency, mines: d.mines, opened: [] };
      renderMinesGrid();
      try { refreshMe(); } catch (e) {}
    } catch (e) { showError(e); }
  }

  function renderMinesGrid() {
    const res = document.getElementById('gmResult');
    if (!res || !minesSession) return;
    let h = '<div class="mines-grid">';
    for (let i = 0; i < 25; i++) h += '<div class="mine-cell" data-cell="' + i + '"></div>';
    h += '</div><div class="row" style="justify-content:center;margin-top:10px"><button class="btn-orange" id="minesCashout" disabled>Забрать</button></div>';
    res.innerHTML = h;
    res.querySelectorAll('.mine-cell').forEach(function (cell) {
      cell.addEventListener('click', function () { openMineCell(Number(cell.dataset.cell)); });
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
        (d.mineSet || []).forEach(function (idx) {
          const c = document.querySelector('.mine-cell[data-cell="' + idx + '"]');
          if (c && !c.classList.contains('boom')) { c.classList.add('boom'); c.textContent = '💣'; }
        });
        minesSession = null;
        const res = document.getElementById('gmResult');
        if (res) res.insertAdjacentHTML('beforeend', '<div class="lose">💥 Взрыв!</div>');
        if (window.TollySFX.lose) window.TollySFX.lose();
      } else {
        el.classList.add('opened'); el.textContent = '💎';
        minesSession.opened.push(cell);
        const co = document.getElementById('minesCashout');
        if (co) { co.disabled = false; co.textContent = 'Забрать ' + Number(d.nextPayout || d.payout || 0).toFixed(2); }
        if (window.TollySFX.tick) window.TollySFX.tick();
        if (d.autoCashout) {
          minesSession = null;
          const res = document.getElementById('gmResult');
          if (res) res.insertAdjacentHTML('beforeend', '<div class="win">💰 Авто-выигрыш: +' + Number(d.payout || 0).toFixed(2) + '</div>');
          if (window.TollySFX.win) window.TollySFX.win();
        }
      }
      try { refreshMe(); } catch (e) {}
    } catch (e) { showError(e); }
  }

  async function cashoutMines() {
    if (!minesSession || !minesSession.opened.length) return;
    try {
      const d = await api('/api/games/mines/cashout', 'POST', { id: minesSession.id });
      minesSession = null;
      const res = document.getElementById('gmResult');
      if (res) res.insertAdjacentHTML('beforeend', '<div class="win">💰 Забрано: +' + Number(d.payout || 0).toFixed(2) + ' (×' + Number(d.multiplier).toFixed(2) + ')</div>');
      if (window.TollySFX.win) window.TollySFX.win();
      try { refreshMe(); } catch (e) {}
    } catch (e) { showError(e); }
  }

  function wirePlayButton() {
    const playBtn = document.getElementById('gmPlay');
    if (!playBtn) return;
    playBtn.onclick = function () {
      currentGame = getActiveGame();
      if (currentGame === 'dice') playDice();
      else if (currentGame === 'plinko') playPlinko();
      else if (currentGame === 'mines') startMines();
      else if (currentGame === 'crafts') playCrafts();
      else if (currentGame === 'race') playRace();
      else if (currentGame === 'upgrade') playUpgradeMini();
    };
  }

  function bindGameTabs() {
    document.querySelectorAll('#gameTabs button').forEach(function (b) {
      if (b.__tollyGameBound) return;
      b.__tollyGameBound = true;
      b.addEventListener('click', function () {
        setTimeout(function () {
          document.querySelectorAll('#gameTabs button').forEach(function (x) { x.classList.remove('active'); });
          b.classList.add('active');
          currentGame = b.dataset.game;
          renderGameParams();
        }, 0);
      });
    });
  }

  /* ===== ROCKET ===== */
  function renderRocketState(d) {
    if (!d) return;
    const st = document.getElementById('rkStatus'), mEl = document.getElementById('rocketMult');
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
    const betEl = document.getElementById('rkBet'), curEl = document.getElementById('rkCurrency'), autoEl = document.getElementById('rkAuto');
    const amount = betEl ? Math.max(0, Number(betEl.value) || 0) : 0;
    const currency = curEl ? curEl.value : 'points';
    const auto = autoEl ? Number(autoEl.value) : 0;
    if (amount < 1) return alert('Введи ставку');
    socket.emit('rocket:bet', { amount: amount, currency: currency, autoCashout: auto > 1 ? auto : null });
    const st = document.getElementById('rkStatus');
    if (st) st.innerHTML = '<span class="win">Ставка принята, ждём старта...</span>';
    try { refreshMe(); } catch (e) {}
  }
  function cashoutRocket() {
    if (!socket || !socket.connected) return alert('Нет соединения с сервером');
    if (!rocketState || rocketState.phase !== 'running') return alert('Сейчас не летим');
    socket.emit('rocket:cashout');
    const st = document.getElementById('rkStatus');
    if (st) st.innerHTML = '<span class="win">Забираем...</span>';
  }

  /* ===== BACKPACK / LEADERBOARD ===== */
  async function loadBackpack() {
    const box = document.getElementById('invList');
    if (!box) return;
    box.innerHTML = '<p class="small" style="text-align:center;padding:20px 0">Загрузка...</p>';
    try {
      const d = await api('/api/inventory');
      const items = (d.items || []).filter(function (it) { return it.status === 'owned'; });
      if (!items.length) { box.innerHTML = '<p class="small" style="text-align:center;padding:30px 0">Инвентарь пуст</p>'; return; }
      box.innerHTML = '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:10px">' +
        items.map(function (it) {
          const r = String(it.rarity || 'common').toLowerCase();
          const locked = it.locked_reason === 'free24_conditions';
          return '<div class="cc-item ' + r + '" style="padding:8px;' + (locked ? 'opacity:.85;position:relative' : '') + '">' +
            (locked ? '<div style="position:absolute;top:4px;right:4px;background:rgba(255,184,0,.95);color:#1a0d00;border-radius:6px;padding:2px 6px;font-size:9px;font-weight:900;z-index:2">🔒 FREE24</div>' : '') +
            '<div class="cc-pic" style="height:96px">' + (typeof skinHtml === 'function' ? skinHtml(it, null, null) : '') + '</div>' +
            '<b>' + (typeof esc === 'function' ? esc(it.name) : it.name) + '</b>' +
            '<small>' + r + ' · ' + (it.price_points || 0) + ' pts</small>' +
            (locked ? '<button class="btn-orange" style="width:100%;padding:6px;font-size:10px;margin-top:6px" onclick="requestWithdraw(' + it.id + ')">Вывести</button>' : '') +
          '</div>';
        }).join('') + '</div>';
    } catch (e) { box.innerHTML = '<p class="lose">' + e.message + '</p>'; }
  }

  window.requestWithdraw = async function (invId) {
    if (!confirm('Подать заявку на вывод скина?')) return;
    try {
      const d = await api('/api/free24/request-withdraw', 'POST', { inventoryId: invId });
      alert('✅ Заявка #' + d.requestId + ' отправлена админу.');
      try { loadBackpack(); } catch (e) {}
    } catch (e) {
      const map = { not_subscribed: '❌ Не подписан на канал', not_enough_refs: '❌ Не хватает приглашённых', already_requested: '⏳ Заявка уже подана', not_locked_item: '❌ Не заблокированный скин', cannot_verify_subscription: '❌ Ошибка проверки подписки' };
      alert(map[e.message] || ('Ошибка: ' + e.message));
    }
  };

  async function loadLeaderboard() {
    const box = document.getElementById('lbList');
    if (!box) return;
    box.innerHTML = '<p class="small" style="text-align:center;padding:20px 0">Загрузка...</p>';
    try {
      const d = await api('/api/leaderboard');
      const rows = d.rows || [];
      if (!rows.length) { box.innerHTML = '<p class="small" style="text-align:center;padding:30px 0">Пока пусто</p>'; return; }
      box.innerHTML = rows.map(function (r, i) {
        return '<div class="admin-row" style="margin-bottom:8px">' +
          '<b style="min-width:32px;color:var(--gold);font-family:Orbitron">#' + (i + 1) + '</b>' +
          '<span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + (typeof esc === 'function' ? esc(r.username || 'anon') : r.username) + '</span>' +
          '<span style="color:var(--cyan);font-family:Orbitron;font-weight:900">' + Number(r.won || 0).toFixed(0) + '</span>' +
        '</div>';
      }).join('');
    } catch (e) { box.innerHTML = '<p class="lose">' + e.message + '</p>'; }
  }

  window.renderGameParams = renderGameParams;
  window.loadBackpack = loadBackpack;
  window.loadLeaderboard = loadLeaderboard;
  window.startRocket = startRocket;
  window.cashoutRocket = cashoutRocket;

  /* ===== PROFILE TABS ===== */
  function fmtTime(sec) {
    sec = Math.max(0, Math.floor(sec));
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }

  function enhanceProfileModal() {
    const body = document.getElementById('profileBody');
    if (!body || body.querySelector('#pfTabs')) return;
    const wrap = document.createElement('div');
    wrap.innerHTML =
      '<div style="margin-top:14px;border-top:1px solid var(--border);padding-top:14px">' +
        '<div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px" id="pfTabs">' +
          '<button data-tab="promo" class="dep-tab active" style="flex:1;min-width:80px">Промо</button>' +
          '<button data-tab="daily" class="dep-tab" style="flex:1;min-width:80px">Daily</button>' +
          '<button data-tab="wheel" class="dep-tab" style="flex:1;min-width:80px">Колесо</button>' +
          '<button data-tab="battle" class="dep-tab" style="flex:1;min-width:80px">Battle</button>' +
          '<button data-tab="contract" class="dep-tab" style="flex:1;min-width:80px">Контракт</button>' +
          '<button data-tab="author" class="dep-tab" style="flex:1;min-width:80px">Автор</button>' +
          '<button data-tab="free24" class="dep-tab" style="flex:1;min-width:80px">Free24</button>' +
        '</div>' +
        '<div id="pfTabBody"></div>' +
      '</div>';
    body.appendChild(wrap);
    const tabs = wrap.querySelectorAll('#pfTabs button');
    tabs.forEach(function (t) {
      t.onclick = function () {
        tabs.forEach(function (x) { x.classList.remove('active'); });
        t.classList.add('active');
        renderProfileTab(t.dataset.tab);
      };
    });
    renderProfileTab('promo');
  }
  window.enhanceProfileModalNow = enhanceProfileModal;

  function renderProfileTab(tab) {
    const box = document.getElementById('pfTabBody');
    if (!box) return;
    if (tab === 'promo') {
      box.innerHTML =
        '<label class="dep-label">Введи промокод</label>' +
        '<div class="dep-custom"><input type="text" id="pfPromoInput" placeholder="TOLLY2025" style="text-transform:uppercase"></div>' +
        '<button class="dep-cta" id="pfPromoBtn">Активировать</button>';
      box.querySelector('#pfPromoBtn').onclick = async function () {
        const code = box.querySelector('#pfPromoInput').value.trim();
        if (!code) return;
        try {
          const d = await api('/api/promo/redeem-v2', 'POST', { code });
          try { refreshMe(); } catch (e) {}
          let msg = '✅ Активировано:';
          if (d.stars) msg += ' +' + d.stars + ' Stars';
          if (d.points) msg += ' +' + d.points + ' Points';
          if (d.item) msg += ' + ' + d.item.name;
          alert(msg);
        } catch (e) { alert('❌ ' + e.message); }
      };
      return;
    }
    if (tab === 'daily') return renderDailyTab(box);
    if (tab === 'wheel') return renderWheelTab(box);
    if (tab === 'battle') return renderBattleTab(box);
    if (tab === 'contract') return renderContractTab(box);
    if (tab === 'author') {
      box.innerHTML =
        '<label class="dep-label">Код автора</label>' +
        '<div class="dep-custom"><input type="text" id="pfAuthorInput" placeholder="AUTHOR2025" style="text-transform:uppercase"></div>' +
        '<button class="dep-cta" id="pfAuthorBtn">Привязать / сменить</button>';
      box.querySelector('#pfAuthorBtn').onclick = async function () {
        const code = box.querySelector('#pfAuthorInput').value.trim();
        if (!code) return;
        try { await api('/api/author-code/redeem', 'POST', { code }); alert('✅ Привязано'); }
        catch (e) { alert('❌ ' + e.message); }
      };
      return;
    }
    if (tab === 'free24') { box.innerHTML = '<p class="small">Загрузка...</p>'; loadFree24Tab(box); return; }
  }

  async function renderDailyTab(box) {
    box.innerHTML = '<p class="small" style="text-align:center;padding:20px 0">Загрузка...</p>';
    try {
      const d = await api('/api/daily/status');
      const preview = d.preview || { points: 0, stars: 0, mult: 1, day: 1 };
      box.innerHTML =
        '<div style="text-align:center;padding:14px 0">' +
          '<div style="font-family:Orbitron;font-size:26px;color:var(--gold)">🔥 ' + (d.streak || 0) + ' дней</div>' +
          '<div class="small">Лучший стрик: ' + (d.bestStreak || 0) + ' · Множитель: ×' + preview.mult + '</div>' +
        '</div>' +
        '<div class="admin-row"><div style="flex:1"><b>День ' + preview.day + ' / 7</b><br><small>' + preview.points + ' pts' + (preview.stars ? ' + ' + preview.stars + '⭐' : '') + '</small></div><b>×' + preview.mult + '</b></div>' +
        (d.canClaim ? '<button class="dep-cta" id="dailyClaimBtn">🎁 Забрать бонус</button>' :
          '<div class="dep-note">⏳ Через ' + fmtTime(d.wait || 0) + '</div>');
      const btn = document.getElementById('dailyClaimBtn');
      if (btn) btn.onclick = async function () {
        try {
          const d2 = await api('/api/daily/claim', 'POST', {});
          try { refreshMe(); } catch (e) {}
          alert('✅ +' + d2.reward.points + ' pts (стрик ' + d2.streak + ')');
          renderDailyTab(box);
        } catch (e) { alert('❌ ' + e.message); }
      };
    } catch (e) { box.innerHTML = '<p class="lose">' + e.message + '</p>'; }
  }

  async function renderWheelTab(box) {
    box.innerHTML = '<p class="small" style="text-align:center;padding:20px 0">Загрузка...</p>';
    try {
      const d = await api('/api/wheel/status');
      const segs = d.segments || [];
      const colors = ['#2a5a8a','#1f7a3f','#8a5a1f','#7a1f3f','#5a1f7a','#1f5a7a','#7a7a1f','#c0392b','#555'];
      const step = 360 / (segs.length || 9);
      const gradient = segs.map((s, i) => colors[i % colors.length] + ' ' + (i * step) + 'deg ' + ((i + 1) * step) + 'deg').join(',');
      box.innerHTML =
        '<div style="position:relative;width:260px;height:260px;margin:10px auto">' +
          '<div style="position:absolute;top:-12px;left:50%;transform:translateX(-50%);z-index:3;color:#ffb800;font-size:22px">▼</div>' +
          '<div id="wheelRot" style="width:100%;height:100%;border-radius:50%;background:conic-gradient(' + gradient + ');box-shadow:0 0 30px rgba(255,184,0,.5);transition:transform 3.5s cubic-bezier(0.17,0.67,0.16,1)"></div>' +
          '<div style="position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);width:54px;height:54px;border-radius:50%;background:#0a0f1a;border:3px solid var(--gold);display:flex;align-items:center;justify-content:center;font-family:Orbitron;color:var(--gold);font-weight:900;z-index:2">GO</div>' +
        '</div>' +
        '<div id="wheelResult" style="text-align:center;min-height:24px;margin:10px 0;font-weight:900"></div>' +
        (d.canSpin ? '<button class="dep-cta" id="wheelSpinBtn">🎰 Крутить</button>' :
          '<div class="dep-note" style="text-align:center">⏳ Через ' + fmtTime(d.wait || 0) + '</div>');
      const btn = document.getElementById('wheelSpinBtn');
      if (btn) btn.onclick = async function () {
        btn.disabled = true; btn.textContent = 'Крутим...';
        try {
          const r = await api('/api/wheel/spin', 'POST', {});
          const rot = 360 * 5 + (360 - (r.segment * step + step / 2));
          const rotEl = document.getElementById('wheelRot');
          if (rotEl) rotEl.style.transform = 'rotate(' + rot + 'deg)';
          setTimeout(function () {
            const resEl = document.getElementById('wheelResult');
            if (resEl) {
              let msg = r.label;
              if (r.granted && r.granted.type === 'points') msg = '💰 +' + r.granted.amount + ' pts';
              else if (r.granted && r.granted.type === 'stars') msg = '⭐ +' + r.granted.amount + ' Stars';
              else if (r.granted && r.granted.type === 'skin') msg = '🎁 ' + r.granted.item.name;
              else msg = '😢 Пусто';
              resEl.innerHTML = '<span style="color:var(--gold);font-size:18px">' + msg + '</span>';
            }
            try { refreshMe(); } catch (e) {}
            setTimeout(function () { renderWheelTab(box); }, 2000);
          }, 3500);
        } catch (e) {
          btn.disabled = false; btn.textContent = '🎰 Крутить';
          alert('❌ ' + e.message);
        }
      };
    } catch (e) { box.innerHTML = '<p class="lose">' + e.message + '</p>'; }
  }

  async function renderBattleTab(box) {
    try {
      const [q, hist, casesList] = await Promise.all([
        api('/api/battle/queue').catch(function () { return { inQueue: false }; }),
        api('/api/battle/history').catch(function () { return { rows: [] }; }),
        api('/api/public/cases').catch(function () { return { cases: [] }; })
      ]);
      const histHtml = (hist.rows || []).length
        ? hist.rows.map(function (b) {
            const won = b.winner_id === (state.me && state.me.id);
            const i1 = JSON.parse(b.item1_json || '{}'), i2 = JSON.parse(b.item2_json || '{}');
            return '<div class="admin-row" style="margin:0 0 6px"><span style="flex:1;font-size:11px">' + (i1.name || '?') + ' vs ' + (i2.name || '?') + '</span>' +
              '<b style="color:' + (won ? 'var(--cyan)' : 'var(--red)') + '">' + (won ? '+' : '-') + b.bet + '</b></div>';
          }).join('')
        : '<p class="small" style="text-align:center">Ещё не было боёв</p>';
      const caseOpts = (casesList.cases || []).filter(function (c) { return c.slug !== 'free24'; })
        .map(function (c) { return '<option value="' + c.slug + '" data-pts="' + c.price_points + '" data-stars="' + c.price_stars + '">' + c.name + ' — ' + c.price_points + ' pts</option>'; }).join('');
      box.innerHTML =
        (q.inQueue
          ? '<div class="admin-row"><span style="flex:1">⏳ Ищем соперника...</span><button class="btn-orange" id="battleLeaveBtn">Отменить</button></div>'
          : '<select id="battleCase" style="width:100%;background:#05090f;color:#fff;border-radius:9px;padding:8px;margin-bottom:8px">' + caseOpts + '</select>' +
            '<select id="battleCurrency" style="width:100%;background:#05090f;color:#fff;border-radius:9px;padding:8px;margin-bottom:8px"><option value="points">Points</option><option value="stars">Stars</option></select>' +
            '<button class="dep-cta" id="battleJoinBtn">⚔️ Найти соперника</button>') +
        '<div style="margin-top:14px"><b class="small" style="display:block;margin-bottom:6px">История боёв</b>' + histHtml + '</div>';
      const joinBtn = document.getElementById('battleJoinBtn');
      if (joinBtn) joinBtn.onclick = async function () {
        const cs = document.getElementById('battleCase'), cur = document.getElementById('battleCurrency');
        if (!cs || !cs.value) return;
        const opt = cs.options[cs.selectedIndex];
        const bet = cur.value === 'stars' ? Number(opt.dataset.stars) : Number(opt.dataset.pts);
        joinBtn.disabled = true; joinBtn.textContent = 'Ищем...';
        try {
          const r = await api('/api/battle/join', 'POST', { caseSlug: cs.value, currency: cur.value, bet });
          if (r.status === 'waiting') { alert('⏳ В очереди'); renderBattleTab(box); }
          else { alert(r.youWin ? '🏆 ПОБЕДА!' : '😢 Проиграл'); try { refreshMe(); } catch (e) {} renderBattleTab(box); }
        } catch (e) {
          joinBtn.disabled = false; joinBtn.textContent = '⚔️ Найти соперника';
          alert('❌ ' + e.message);
        }
      };
      const leaveBtn = document.getElementById('battleLeaveBtn');
      if (leaveBtn) leaveBtn.onclick = async function () {
        try { await api('/api/battle/leave', 'POST', {}); try { refreshMe(); } catch (e) {} renderBattleTab(box); }
        catch (e) { alert('❌ ' + e.message); }
      };
    } catch (e) { box.innerHTML = '<p class="lose">' + e.message + '</p>'; }
  }

  async function renderContractTab(box) {
    box.innerHTML = '<p class="small" style="text-align:center;padding:20px 0">Загрузка...</p>';
    try {
      const inv = await api('/api/inventory');
      const items = (inv.items || []).filter(function (it) { return it.status === 'owned' && !it.locked_reason; });
      if (items.length < 2) { box.innerHTML = '<p class="small" style="text-align:center;padding:20px 0">Нужно минимум 2 скина</p>'; return; }
      box.innerHTML =
        '<div class="small" style="margin-bottom:8px">Выбери 2–10 скинов</div>' +
        '<div style="max-height:260px;overflow-y:auto;margin-bottom:10px">' +
          items.map(function (it) {
            return '<label class="admin-row" style="margin:0 0 4px;cursor:pointer">' +
              '<input type="checkbox" class="ctChk" value="' + it.id + '" data-pts="' + (it.price_points || 0) + '" style="margin-right:8px">' +
              '<span style="flex:1;font-size:12px">' + it.name + '</span>' +
              '<b style="color:var(--gold);font-size:11px">' + (it.price_points || 0) + '</b>' +
            '</label>';
          }).join('') +
        '</div>' +
        '<button class="dep-cta" id="ctCreateBtn">🔨 Создать контракт</button>' +
        '<div id="ctResult" style="margin-top:10px"></div>';
      const chks = box.querySelectorAll('.ctChk');
      document.getElementById('ctCreateBtn').onclick = async function () {
        const sel = [];
        chks.forEach(function (c) { if (c.checked) sel.push(Number(c.value)); });
        if (sel.length < 2 || sel.length > 10) return alert('Нужно 2–10 скинов');
        try {
          const r = await api('/api/contracts/create', 'POST', { itemIds: sel });
          document.getElementById('ctResult').innerHTML =
            '<div class="win">🎁 Получен: <b>' + r.chosen.name + '</b> (' + r.chosen.price_points + ' pts)</div>';
          try { refreshMe(); } catch (e) {}
          setTimeout(function () { renderContractTab(box); }, 1500);
        } catch (e) { alert('❌ ' + e.message); }
      };
    } catch (e) { box.innerHTML = '<p class="lose">' + e.message + '</p>'; }
  }

  async function loadFree24Tab(box) {
    try {
      const [d, my] = await Promise.all([
        api('/api/free24/status'),
        api('/api/free24/my-requests').catch(function () { return { rows: [] }; })
      ]);
      const cd = d.cooldown, c = d.conditions;
      const lockedHtml = (d.lockedItems || []).length
        ? d.lockedItems.map(function (it) {
            return '<div class="admin-row" style="margin:0 0 6px">' +
              '<div style="width:44px;height:44px;border-radius:8px;overflow:hidden;background:#080d18">' + (typeof skinHtml === 'function' ? skinHtml(it, null, null) : '') + '</div>' +
              '<div style="flex:1"><b>' + it.name + '</b><br><small>' + (it.price_points || 0) + ' pts</small></div>' +
              '<button class="btn-orange" style="padding:6px 8px;font-size:10px" onclick="requestWithdraw(' + it.id + ')">Вывести</button>' +
            '</div>';
          }).join('')
        : '<p class="small">Нет заблокированных скинов</p>';
      box.innerHTML =
        '<div class="admin-row"><span style="flex:1">' + (cd.wait > 0 ? '⏳ Кулдаун: <b>' + fmtTime(cd.wait) + '</b>' : '✅ Доступно сейчас') + '</span></div>' +
        '<div class="admin-row"><span style="flex:1">Подписка на ' + c.channel.handle + '</span><b>' + (c.channel.subscribed ? '✅' : '❌') + '</b></div>' +
        '<div class="admin-row"><span style="flex:1">Рефов: ' + c.refs.have + ' / ' + c.refs.required + '</span><b>' + (c.refs.ok ? '✅' : '⏳') + '</b></div>' +
        '<b class="small" style="display:block;margin:10px 0 6px">Заблокированные скины</b>' + lockedHtml;
    } catch (e) { box.innerHTML = '<p class="lose">' + e.message + '</p>'; }
  }

  /* ===== INIT / WATCHERS ===== */
  function tickFixes() {
    try { wrapBalanceUI(); } catch (e) {}
    try { restoreCache(); } catch (e) {}
    try { if (window.io && !socket && typeof initDataHeader === 'function') connectSocket(); } catch (e) {}
    try { bindGameTabs(); } catch (e) {}
    try { wirePlayButton(); } catch (e) {}
    try { enhanceProfileModal(); } catch (e) {}
  }

  setInterval(tickFixes, 700);
  setTimeout(tickFixes, 200);
  try { connectSocket(); } catch (e) {}
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', tickFixes);
  else tickFixes();
})();
