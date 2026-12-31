/* Tolly Gift — effects.js v5 (FINAL with fixes)
   SFX + sync + games + profile tabs + Daily + Wheel + Battle + Contract */
(function() {
  'use strict';
  if (window.__tollyEffectsV5) return;
  window.__tollyEffectsV5 = true;

  const LS_ME = 'tolly_me_v2';
  let socket = null;
  let socketTries = 0;
  let minesSession = null;
  let rocketState = null;
  let currentGame = 'dice';

  window.TollySFX = window.TollySFX || (function() {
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

  function wrapBalanceUI() {
    if (typeof window.updateBalanceUI !== 'function') return;
    if (window.updateBalanceUI.__wrapped) return;
    const orig = window.updateBalanceUI;
    const wrapped = function() {
      orig.apply(this, arguments);
      try { if (typeof state !== 'undefined' && state && state.me) localStorage.setItem(LS_ME, JSON.stringify(state.me)); } catch(e) {}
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

  function connectSocket() {
    if (!window.io) { if (++socketTries < 40) setTimeout(connectSocket, 500); return; }
    try {
      socket = window.io({
        transports: ['websocket', 'polling'],
        auth: { initData: (typeof initDataHeader === 'function' ? initDataHeader() : '') },
        reconnection: true, reconnectionAttempts: Infinity, reconnectionDelay: 1000, reconnectionDelayMax: 5000
      });
      socket.on('connect', function() { console.log('[socket] connected'); try { refreshMe(); } catch(e) {} try { loadLiveDrops(); } catch(e) {} });
      socket.on('disconnect', function(r) { console.log('[socket] disconnected:', r); });
      socket.on('connect_error', function(e) { console.warn('[socket] connect_error:', e.message); });
      socket.on('rocket:state', function(d) { rocketState = d || {}; renderRocketState(d); });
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
      socket.on('rocket:error', function(code) {
        const map = { waiting_phase: 'Ставки только в фазе ожидания', already_bet: 'Ты уже сделал ставку', bad_amount: 'Некорректная сумма', insufficient_balance: 'Недостаточно средств' };
        const st = document.getElementById('rkStatus');
        if (st) st.innerHTML = '<span class="lose">' + (map[code] || code) + '</span>';
      });
      socket.on('live:drop', function() { try { loadLiveDrops(); } catch(e) {} });
      socket.on('stats', function(st) {
        if (!st) return;
        if (st.cases != null) { const el = document.getElementById('statCases'); if (el) el.textContent = st.cases; }
        if (st.drops != null) { const el = document.getElementById('statDrops'); if (el) el.textContent = st.drops; }
        if (st.players != null) { const el = document.getElementById('statPlayers'); if (el) el.textContent = st.players; }
        if (st.online != null) {
          document.querySelectorAll('.stat').forEach(el => {
            const lbl = el.querySelector('.lbl');
            if (lbl && lbl.textContent.trim().toLowerCase() === 'онлайн') {
              const val = el.querySelector('.val');
              if (val) val.innerHTML = '<span class="pulse-dot"></span>' + st.online;
            }
          });
        }
      });
      socket.on('balance:update', function(data) {
        if (!data || typeof state === 'undefined' || !state || !state.me) return;
        if (data.stars != null) state.me.balance_stars = data.stars;
        if (data.points != null) state.me.balance_points = data.points;
        if (data.balance_stars != null) state.me.balance_stars = data.balance_stars;
        if (data.balance_points != null) state.me.balance_points = data.balance_points;
        try { localStorage.setItem(LS_ME, JSON.stringify(state.me)); } catch(e) {}
        try { updateBalanceUI(); } catch(e) {}
      });
      socket.on('me:update', function(user) {
        if (!user || typeof state === 'undefined' || !state) return;
        state.me = Object.assign({}, state.me || {}, user);
        try { localStorage.setItem(LS_ME, JSON.stringify(state.me)); } catch(e) {}
        try { updateBalanceUI(); } catch(e) {}
      });
      socket.on('battle:matched', function(d) {
        try {
          if (d && d.youWin) alert('🏆 ПОБЕДА в бою! Забрал оба скина');
          else if (d) alert('😢 Поражение в бою');
          try { refreshMe(); } catch(e) {}
          const box = document.getElementById('pfTabBody');
          const activeTab = document.querySelector('#pfTabs .active');
          if (box && activeTab && activeTab.dataset.tab === 'battle') renderBattleTab(box);
        } catch(e) {}
      });
      socket.on('battle:queue', function() {
        const box = document.getElementById('pfTabBody');
        const activeTab = document.querySelector('#pfTabs .active');
        if (box && activeTab && activeTab.dataset.tab === 'battle') renderBattleTab(box);
      });
      socket.on('promo:issued', function(d) {
        try { alert('🎉 ' + (d.message || ('Промокод ' + d.code + ' на ' + d.amount + ' pts'))); } catch(e) {}
      });
    } catch(e) { console.warn('[socket] init:', e); }
  }

  function renderGameParams(game) {
    const activeTab = document.querySelector('#gameTabs button.active');
    if (activeTab && activeTab.dataset.game) game = activeTab.dataset.game;
    currentGame = game || currentGame;
    const paramsEl = document.getElementById('gmParams');
    const playBtn = document.getElementById('gmPlay');
    const result = document.getElementById('gmResult');
    if (result) result.innerHTML = '';
    if (!paramsEl) return;
    if (playBtn) { playBtn.style.display = ''; playBtn.disabled = false; }
    const st = 'style="width:70px;background:#05090f;border:1px solid var(--border);color:#fff;border-radius:9px;padding:8px 10px;font-size:12px"';
    if (currentGame === 'dice') paramsEl.innerHTML = '<input id="gmTarget" type="number" min="2" max="98" value="50" ' + st + ' /> <span class="small">шанс &lt; target (2–98)</span>';
    else if (currentGame === 'plinko') paramsEl.innerHTML = '<select id="gmRisk" ' + st + '><option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option></select>';
    else if (currentGame === 'mines') paramsEl.innerHTML = '<input id="gmMines" type="number" min="3" max="24" value="3" ' + st + ' /> <span class="small">мин (3–24)</span>';
    else if (currentGame === 'crafts') paramsEl.innerHTML = '<select id="gmMode" ' + st + '><option value="safe">Safe ×3</option><option value="normal" selected>Normal ×5</option><option value="risky">Risky ×100</option></select> <input id="gmSlot" type="number" min="0" max="8" value="4" ' + st + ' /> <span class="small">слот 0–8</span>';
    else if (currentGame === 'race') paramsEl.innerHTML = '<select id="gmChar" ' + st + '><option>Ice</option><option>Fire</option><option>Shadow</option><option>Storm</option><option>Leaf</option><option>Bolt</option></select>';
    else if (currentGame === 'upgrade') paramsEl.innerHTML = 'Множитель: <input id="gmMult" type="number" min="1.1" max="100" step="0.1" value="2" ' + st + ' />';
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
    const b = document.getElementById('gmBet'), c = document.getElementById('gmCurrency');
    return { bet: b ? Math.max(0, Number(b.value) || 0) : 0, currency: c ? c.value : 'points' };
  }

  async function playDice() {
    const { bet, currency } = getBet();
    const target = Number(((document.getElementById('diceTarget') || document.getElementById('gmTarget') || {}).value) || 50);
    if (bet < 1) return showError({ message: 'Введи ставку' });
    if (target < 2 || target > 98) return showError({ message: 'Target 2–98' });
    try {
      const d = await api('/api/games/dice', 'POST', { bet, currency, target });
      showResult(d.win ? '✅ Roll ' + d.roll + ' &lt; ' + target + ' ×' + Number(d.multiplier).toFixed(2) + ' → +' + Number(d.payout).toFixed(2) : '❌ Roll ' + d.roll + ' ≥ ' + target, d.win);
      try { refreshMe(); } catch(e) {}
    } catch(e) { showError(e); }
  }
  async function playPlinko() {
    const { bet, currency } = getBet();
    const risk = ((document.getElementById('plinkoRisk') || document.getElementById('gmRisk') || {}).value) || 'easy';
    if (bet < 1) return showError({ message: 'Введи ставку' });
    try {
      const d = await api('/api/games/plinko', 'POST', { bet, currency, risk });
      showResult('Позиция ' + d.pos + ' ×' + Number(d.mult).toFixed(2) + ' → ' + Number(d.payout).toFixed(2), Number(d.mult) >= 1);
      try { refreshMe(); } catch(e) {}
    } catch(e) { showError(e); }
  }
  async function playCrafts() {
    const { bet, currency } = getBet();
    const mode = ((document.getElementById('craftsMode') || document.getElementById('gmMode') || {}).value) || 'normal';
    const slot = Number(((document.getElementById('craftsSlot') || document.getElementById('gmSlot') || {}).value) || 0);
    if (bet < 1) return showError({ message: 'Введи ставку' });
    try {
      const d = await api('/api/games/crafts', 'POST', { bet, currency, mode, slot });
      showResult(d.win ? '✅ Слот ' + d.slot + ' попал! ×' + d.multiplier + ' → +' + d.payout : '❌ Победил слот ' + d.winningSlot + ' (твой ' + d.slot + ')', d.win);
      try { refreshMe(); } catch(e) {}
    } catch(e) { showError(e); }
  }
  async function playUpgradeMini() {
    const { bet, currency } = getBet();
    const targetMult = Number(((document.getElementById('gmMult') || {}).value) || 2);
    if (bet < 1) return showError({ message: 'Введи ставку' });
    if (targetMult < 1.1 || targetMult > 100) return showError({ message: 'Множитель 1.1–100' });
    try {
      const d = await api('/api/games/upgrade', 'POST', { bet, currency, targetMult });
      showResult(d.win
        ? '✅ Выигрыш ×' + Number(d.multiplier).toFixed(2) + ' → +' + Number(d.payout).toFixed(2)
        : '❌ Промах (шанс ' + (d.chance * 100).toFixed(1) + '%)', d.win);
      try { refreshMe(); } catch(e) {}
    } catch(e) { showError(e); }
  }
  async function playRace() {
    const { bet, currency } = getBet();
    const character = ((document.getElementById('raceChar') || document.getElementById('gmChar') || {}).value) || 'Ice';
    if (bet < 1) return showError({ message: 'Введи ставку' });
    try {
      const d = await api('/api/games/race', 'POST', { bet, currency, character });
      showResult('🏁 Победитель: ' + d.winner + (d.win ? ' ×' + d.multiplier + ' → +' + d.payout : ''), d.win);
      try { refreshMe(); } catch(e) {}
    } catch(e) { showError(e); }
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
      try { refreshMe(); } catch(e) {}
    } catch(e) { showError(e); }
  }
  function renderMinesGrid() {
    const res = document.getElementById('gmResult');
    if (!res || !minesSession) return;
    let h = '<div class="mines-grid">';
    for (let i = 0; i < 25; i++) h += '<div class="mine-cell" data-cell="' + i + '">💎</div>';
    h += '</div><div class="row" style="justify-content:center;margin-top:10px"><button class="btn-orange" id="minesCashout" disabled>Забрать</button></div>';
    res.innerHTML = h;
    res.querySelectorAll('.mine-cell').forEach(function(cell) { cell.addEventListener('click', function() { openMineCell(Number(cell.dataset.cell)); }); });
    const co = document.getElementById('minesCashout'); if (co) co.addEventListener('click', cashoutMines);
  }
  async function openMineCell(cell) {
    if (!minesSession) return;
    const el = document.querySelector('.mine-cell[data-cell="' + cell + '"]');
    if (!el || el.classList.contains('opened') || el.classList.contains('boom')) return;
    try {
      const d = await api('/api/games/mines/open', 'POST', { id: minesSession.id, cell });
      if (d.boom) {
        el.classList.add('boom'); el.textContent = '💥'; minesSession = null;
        const res = document.getElementById('gmResult'); if (res) res.insertAdjacentHTML('beforeend', '<div class="lose">💥 Взрыв!</div>');
        if (window.TollySFX) TollySFX.lose();
      } else {
        el.classList.add('opened'); el.textContent = '💎'; minesSession.opened.push(cell);
        const co = document.getElementById('minesCashout'); if (co) { co.disabled = false; co.textContent = 'Забрать ' + Number(d.nextPayout || d.payout || 0).toFixed(2); }
        if (window.TollySFX) TollySFX.tick();
        if (d.autoCashout) {
          minesSession = null;
          const res = document.getElementById('gmResult'); if (res) res.insertAdjacentHTML('beforeend', '<div class="win">💰 Авто-выигрыш: +' + Number(d.payout || 0).toFixed(2) + '</div>');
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
      const res = document.getElementById('gmResult'); if (res) res.insertAdjacentHTML('beforeend', '<div class="win">💰 Забрано: +' + Number(d.payout || 0).toFixed(2) + ' (×' + Number(d.multiplier).toFixed(2) + ')</div>');
      if (window.TollySFX) TollySFX.win();
      try { refreshMe(); } catch(e) {}
    } catch(e) { showError(e); }
  }

  function renderRocketState(d) {
    if (!d) return;
    const st = document.getElementById('rkStatus'), mEl = document.getElementById('rocketMult');
    if (d.phase === 'waiting') {
      const sec = Math.max(0, Math.ceil((d.startAt - Date.now()) / 1000));
      if (st) st.innerHTML = '<span class="win">⏳ Ставки через ' + sec + ' сек</span>';
      if (mEl) { mEl.textContent = '1.00x'; mEl.classList.remove('crashed'); }
    } else if (d.phase === 'running') { if (st) st.innerHTML = '<span class="win">🚀 Летим!</span>'; }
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
    const st = document.getElementById('rkStatus'); if (st) st.innerHTML = '<span class="win">Ставка принята, ждём старта...</span>';
    try { refreshMe(); } catch(e) {}
  }
  function cashoutRocket() {
    if (!socket || !socket.connected) return alert('Нет соединения с сервером');
    if (!rocketState || rocketState.phase !== 'running') return alert('Сейчас не летим');
    socket.emit('rocket:cashout');
    const st = document.getElementById('rkStatus'); if (st) st.innerHTML = '<span class="win">Забираем...</span>';
  }

  async function loadBackpack() {
    const box = document.getElementById('invList');
    if (!box) return;
    box.innerHTML = '<p class="small" style="text-align:center;padding:20px 0">Загрузка...</p>';
    try {
      const d = await api('/api/inventory');
      const items = (d.items || []).filter(function(it) { return it.status === 'owned'; });
      if (!items.length) { box.innerHTML = '<p class="small" style="text-align:center;padding:30px 0">Инвентарь пуст</p>'; return; }
      box.innerHTML = '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:10px">' +
        items.map(function(it) {
          const r = String(it.rarity || 'common').toLowerCase();
          const locked = it.locked_reason === 'free24_conditions';
          return '<div class="cc-item ' + r + '" style="padding:8px;' + (locked ? 'opacity:.85;position:relative' : '') + '">' +
            (locked ? '<div style="position:absolute;top:4px;right:4px;background:rgba(255,184,0,.95);color:#1a0d00;border-radius:6px;padding:2px 6px;font-size:9px;font-weight:900;z-index:2">🔒 FREE24</div>' : '') +
            '<div class="cc-pic" style="height:96px">' + skinHtml(it, null, null) + '</div>' +
            '<b>' + esc(it.name) + '</b>' +
            '<small>' + esc(r) + ' · ' + (it.price_points || 0) + ' pts</small>' +
            (locked ? '<button class="btn-orange" style="width:100%;padding:6px;font-size:10px;margin-top:6px" onclick="requestWithdraw(' + it.id + ')">Вывести</button>' : '') +
          '</div>';
        }).join('') + '</div>';
    } catch(e) { box.innerHTML = '<p class="lose">' + esc(e.message) + '</p>'; }
  }

  window.requestWithdraw = async function(invId) {
    if (!confirm('Подать заявку на вывод скина?')) return;
    try {
      const d = await api('/api/free24/request-withdraw', 'POST', { inventoryId: invId });
      alert('✅ Заявка #' + d.requestId + ' отправлена админу.');
      try { loadBackpack(); } catch(e) {}
    } catch(e) {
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
      box.innerHTML = rows.map(function(r, i) {
        return '<div class="admin-row" style="margin-bottom:8px">' +
          '<b style="min-width:32px;color:var(--gold);font-family:Orbitron">#' + (i + 1) + '</b>' +
          '<span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(r.username || 'anon') + '</span>' +
          '<span style="color:var(--cyan);font-family:Orbitron;font-weight:900">' + Number(r.won || 0).toFixed(0) + '</span>' +
        '</div>';
      }).join('');
    } catch(e) { box.innerHTML = '<p class="lose">' + esc(e.message) + '</p>'; }
  }

  window.renderGameParams = renderGameParams;
  window.loadBackpack = loadBackpack;
  window.loadLeaderboard = loadLeaderboard;

  function wirePlayButton() {
    const playBtn = document.getElementById('gmPlay');
    if (!playBtn) return;
    playBtn.onclick = function() {
      const activeTab = document.querySelector('#gameTabs button.active');
      if (activeTab && activeTab.dataset.game) currentGame = activeTab.dataset.game;
      if (currentGame === 'dice') playDice();
      else if (currentGame === 'plinko') playPlinko();
      else if (currentGame === 'mines') startMines();
      else if (currentGame === 'crafts') playCrafts();
      else if (currentGame === 'race') playRace();
      else if (currentGame === 'upgrade') playUpgradeMini();
    };
  }

  function fmtTime(sec) {
    sec = Math.max(0, Math.floor(sec));
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }

  function enhanceProfileModal() {
    const body = document.getElementById('profileBody');
    if (!body) return;
    if (body.querySelector('#pfTabs')) return;
    const wrap = document.createElement('div');
    wrap.innerHTML =
      '<div style="margin-top:14px;border-top:1px solid var(--border);padding-top:14px">' +
        '<div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px" id="pfTabs">' +
          '<button data-tab="promo"    class="dep-tab active" style="flex:1;min-width:80px">Промо</button>' +
          '<button data-tab="daily"    class="dep-tab" style="flex:1;min-width:80px">Daily</button>' +
          '<button data-tab="wheel"    class="dep-tab" style="flex:1;min-width:80px">Колесо</button>' +
          '<button data-tab="battle"   class="dep-tab" style="flex:1;min-width:80px">Battle</button>' +
          '<button data-tab="contract" class="dep-tab" style="flex:1;min-width:80px">Контракт</button>' +
          '<button data-tab="author"   class="dep-tab" style="flex:1;min-width:80px">Автор</button>' +
          '<button data-tab="free24"   class="dep-tab" style="flex:1;min-width:80px">Free24</button>' +
        '</div>' +
        '<div id="pfTabBody"></div>' +
      '</div>';
    body.appendChild(wrap);
    const tabs = wrap.querySelectorAll('#pfTabs button');
    tabs.forEach(function(t) {
      t.onclick = function() {
        tabs.forEach(function(x) { x.classList.remove('active'); });
        t.classList.add('active');
        renderProfileTab(t.dataset.tab);
      };
    });
    renderProfileTab('promo');
  }

  function renderProfileTab(tab) {
    const box = document.getElementById('pfTabBody');
    if (!box) return;
    if (tab === 'promo') {
      box.innerHTML =
        '<label class="dep-label">Введи промокод</label>' +
        '<div class="dep-custom"><input type="text" id="pfPromoInput" placeholder="TOLLY2025" style="text-transform:uppercase"></div>' +
        '<button class="dep-cta" id="pfPromoBtn">Активировать</button>' +
        '<div class="dep-note">Промокод можно активировать один раз.</div>';
      box.querySelector('#pfPromoBtn').onclick = async function() {
        const code = box.querySelector('#pfPromoInput').value.trim();
        if (!code) return alert('Введи код');
        try {
          const d = await api('/api/promo/redeem-v2', 'POST', { code: code });
          try { refreshMe(); } catch(e) {}
          let msg = '✅ Промокод активирован:';
          if (d.stars) msg += ' +' + d.stars + ' Stars';
          if (d.points) msg += ' +' + d.points + ' Points';
          if (d.item) msg += ' + ' + d.item.name;
          alert(msg);
          box.querySelector('#pfPromoInput').value = '';
        } catch(e) {
          const map = { not_found: 'Код не найден', limit_reached: 'Лимит исчерпан', expired: 'Срок истёк', already_used: 'Уже использован', empty: 'Пустой код' };
          alert('❌ ' + (map[e.message] || e.message));
        }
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
        '<button class="dep-cta" id="pfAuthorBtn">Привязать / сменить</button>' +
        '<div class="dep-note">Код автора можно сменить раз в 30 дней. 5% с депозитов идёт автору.</div>';
      box.querySelector('#pfAuthorBtn').onclick = async function() {
        const code = box.querySelector('#pfAuthorInput').value.trim();
        if (!code) return alert('Введи код');
        try {
          await api('/api/author-code/redeem', 'POST', { code: code });
          try { refreshMe(); } catch(e) {}
          alert('✅ Код автора привязан');
          box.querySelector('#pfAuthorInput').value = '';
        } catch(e) {
          const map = { not_found: 'Код не найден', empty: 'Пустой код', self_code: 'Нельзя использовать свой код', cooldown: 'Смена раз в 30 дней' };
          alert('❌ ' + (map[e.message] || e.message));
        }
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
      const waitStr = fmtTime(d.wait || 0);
      box.innerHTML =
        '<div style="text-align:center;padding:14px 0">' +
          '<div style="font-family:Orbitron;font-size:26px;color:var(--gold);margin-bottom:4px">🔥 ' + (d.streak || 0) + ' дней</div>' +
          '<div class="small">Лучший стрик: ' + (d.bestStreak || 0) + ' · Множитель: ×' + preview.mult + '</div>' +
        '</div>' +
        '<div class="admin-row" style="margin:8px 0">' +
          '<div style="flex:1"><b style="display:block;color:#fff">День ' + preview.day + ' / 7</b>' +
          '<small class="small">Награда: ' + preview.points + ' pts' + (preview.stars ? ' + ' + preview.stars + '⭐' : '') + '</small></div>' +
          '<div style="font-family:Orbitron;color:var(--cyan);font-weight:900;font-size:18px">×' + preview.mult + '</div>' +
        '</div>' +
        (d.canClaim ? '<button class="dep-cta" id="dailyClaimBtn">🎁 Забрать бонус</button>' :
          '<div class="dep-note" style="text-align:center">⏳ Следующая награда через <b>' + waitStr + '</b></div>') +
        '<div class="dep-note">7 дней подряд = ×2, 30 дней = ×5. Пропустил 48ч — стрик сгорает.</div>';
      const btn = document.getElementById('dailyClaimBtn');
      if (btn) btn.onclick = async function() {
        try {
          const d2 = await api('/api/daily/claim', 'POST', {});
          try { refreshMe(); } catch(e) {}
          let msg = '✅ +' + d2.reward.points + ' pts';
          if (d2.reward.stars) msg += ' +' + d2.reward.stars + '⭐';
          msg += ' (стрик ' + d2.streak + ', ×' + d2.reward.mult + ')';
          alert(msg);
          renderDailyTab(box);
        } catch(e) { alert(e.message === 'cooldown' ? '⏳ Ещё рано' : ('❌ ' + e.message)); }
      };
    } catch(e) { box.innerHTML = '<p class="lose">' + esc(e.message) + '</p>'; }
  }

  async function renderWheelTab(box) {
    box.innerHTML = '<p class="small" style="text-align:center;padding:20px 0">Загрузка...</p>';
    try {
      const d = await api('/api/wheel/status');
      const segs = d.segments || [];
      const colors = ['#2a5a8a','#1f7a3f','#8a5a1f','#7a1f3f','#5a1f7a','#1f5a7a','#7a7a1f','#c0392b','#555'];
      const step = 360 / segs.length;
      const gradient = segs.map((s, i) => colors[i % colors.length] + ' ' + (i * step) + 'deg ' + ((i + 1) * step) + 'deg').join(',');
      const waitStr = fmtTime(d.wait || 0);
      box.innerHTML =
        '<div style="position:relative;width:280px;height:280px;margin:10px auto">' +
          '<div style="position:absolute;top:-12px;left:50%;transform:translateX(-50%);z-index:3;color:#ffb800;font-size:22px">▼</div>' +
          '<div id="wheelRot" style="width:100%;height:100%;border-radius:50%;background:conic-gradient(' + gradient + ');box-shadow:0 0 30px rgba(255,184,0,.5);transition:transform 3.5s cubic-bezier(0.17,0.67,0.16,1)"></div>' +
          '<div style="position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);width:60px;height:60px;border-radius:50%;background:#0a0f1a;border:3px solid var(--gold);display:flex;align-items:center;justify-content:center;font-family:Orbitron;color:var(--gold);font-weight:900;z-index:2">GO</div>' +
        '</div>' +
        '<div id="wheelResult" style="text-align:center;min-height:24px;margin:10px 0;font-weight:900"></div>' +
        (d.canSpin ? '<button class="dep-cta" id="wheelSpinBtn">🎰 Крутить (бесплатно)</button>' :
          '<div class="dep-note" style="text-align:center">⏳ Следующий спин через <b>' + waitStr + '</b></div>') +
        '<div class="dep-note">Кулдаун ' + (d.cooldownHours || 4) + 'ч. Призы: поинты, Stars, редкие скины.</div>';
      const btn = document.getElementById('wheelSpinBtn');
      if (btn) btn.onclick = async function() {
        btn.disabled = true; btn.textContent = 'Крутим...';
        try {
          const r = await api('/api/wheel/spin', 'POST', {});
          const rot = 360 * 5 + (360 - (r.segment * step + step / 2));
          const rotEl = document.getElementById('wheelRot');
          if (rotEl) rotEl.style.transform = 'rotate(' + rot + 'deg)';
          setTimeout(function() {
            const resEl = document.getElementById('wheelResult');
            if (resEl) {
              let msg = r.label;
              if (r.granted && r.granted.type === 'points') msg = '💰 +' + r.granted.amount + ' pts';
              else if (r.granted && r.granted.type === 'stars') msg = '⭐ +' + r.granted.amount + ' Stars';
              else if (r.granted && r.granted.type === 'skin') msg = '🎁 ' + r.granted.item.name;
              else msg = '😢 Пусто';
              resEl.innerHTML = '<span style="color:var(--gold);font-size:18px">' + esc(msg) + '</span>';
            }
            if (window.TollySFX) { r.granted && r.granted.type !== 'none' ? TollySFX.win() : TollySFX.lose(); }
            try { refreshMe(); } catch(e) {}
            setTimeout(function() { renderWheelTab(box); }, 2500);
          }, 3600);
        } catch(e) {
          btn.disabled = false; btn.textContent = '🎰 Крутить (бесплатно)';
          alert(e.message === 'cooldown' ? '⏳ Рано' : ('❌ ' + e.message));
        }
      };
    } catch(e) { box.innerHTML = '<p class="lose">' + esc(e.message) + '</p>'; }
  }

  async function renderBattleTab(box) {
    try {
      const [q, hist, casesList] = await Promise.all([
        api('/api/battle/queue').catch(function() { return { inQueue: false }; }),
        api('/api/battle/history').catch(function() { return { rows: [] }; }),
        api('/api/public/cases').catch(function() { return { cases: [] }; })
      ]);
      const histHtml = (hist.rows || []).length
        ? hist.rows.map(function(b) {
            const won = b.winner_id === (state.me && state.me.id);
            const i1 = JSON.parse(b.item1_json || '{}'), i2 = JSON.parse(b.item2_json || '{}');
            return '<div class="admin-row" style="margin:0 0 6px"><span style="flex:1;font-size:11px">' + esc(i1.name || '?') + ' vs ' + esc(i2.name || '?') + '</span>' +
              '<b style="color:' + (won ? 'var(--cyan)' : 'var(--red)') + ';font-family:Orbitron">' + (won ? '+' : '-') + b.bet + '</b></div>';
          }).join('')
        : '<p class="small" style="text-align:center">Ещё не было боёв</p>';
      const caseOpts = (casesList.cases || []).filter(function(c) { return c.slug !== 'free24'; })
        .map(function(c) { return '<option value="' + c.slug + '" data-pts="' + c.price_points + '" data-stars="' + c.price_stars + '">' + esc(c.name) + ' — ' + c.price_points + ' pts</option>'; }).join('');
      const st = 'style="width:100%;background:#05090f;border:1px solid var(--border);color:#fff;border-radius:9px;padding:8px;font-size:12px;margin-bottom:8px"';
      box.innerHTML =
        (q.inQueue
          ? '<div class="admin-row" style="margin:0 0 10px;background:rgba(255,184,0,.1)"><span style="flex:1">⏳ Ищем соперника...</span>' +
            '<button class="btn-orange" id="battleLeaveBtn" style="padding:6px 10px;font-size:11px">Отменить</button></div>'
          : '<select id="battleCase" ' + st + '>' + caseOpts + '</select>' +
            '<select id="battleCurrency" ' + st + '><option value="points">Points</option><option value="stars">Stars</option></select>' +
            '<button class="dep-cta" id="battleJoinBtn">⚔️ Найти соперника</button>') +
        '<div style="margin-top:14px"><b class="small" style="display:block;margin-bottom:6px">История боёв</b>' + histHtml + '</div>';
      const joinBtn = document.getElementById('battleJoinBtn');
      if (joinBtn) joinBtn.onclick = async function() {
        const cs = document.getElementById('battleCase'), cur = document.getElementById('battleCurrency');
        if (!cs || !cs.value) return alert('Выбери кейс');
        const opt = cs.options[cs.selectedIndex];
        const bet = cur.value === 'stars' ? Number(opt.dataset.stars) : Number(opt.dataset.pts);
        joinBtn.disabled = true; joinBtn.textContent = 'Ищем...';
        try {
          const r = await api('/api/battle/join', 'POST', { caseSlug: cs.value, currency: cur.value, bet: bet });
          if (r.status === 'waiting') { alert('⏳ Ты в очереди, ждём соперника.'); renderBattleTab(box); }
          else { alert(r.youWin ? '🏆 ПОБЕДА!' : '😢 Проиграл.'); try { refreshMe(); } catch(e) {} renderBattleTab(box); }
        } catch(e) {
          joinBtn.disabled = false; joinBtn.textContent = '⚔️ Найти соперника';
          const map = { case_not_found: 'Кейс не найден', bet_mismatch: 'Ставка не совпадает', already_in_queue: 'Ты уже в очереди', insufficient_balance: 'Недостаточно средств' };
          alert('❌ ' + (map[e.message] || e.message));
        }
      };
      const leaveBtn = document.getElementById('battleLeaveBtn');
      if (leaveBtn) leaveBtn.onclick = async function() {
        try { await api('/api/battle/leave', 'POST', {}); try { refreshMe(); } catch(e) {} renderBattleTab(box); }
        catch(e) { alert('❌ ' + e.message); }
      };
    } catch(e) { box.innerHTML = '<p class="lose">' + esc(e.message) + '</p>'; }
  }

  async function renderContractTab(box) {
    box.innerHTML = '<p class="small" style="text-align:center;padding:20px 0">Загрузка...</p>';
    try {
      const inv = await api('/api/inventory');
      const items = (inv.items || []).filter(function(it) { return it.status === 'owned' && !it.locked_reason; });
      if (items.length < 2) { box.innerHTML = '<p class="small" style="text-align:center;padding:20px 0">Нужно минимум 2 скина без блокировки</p>'; return; }
      box.innerHTML =
        '<div class="small" style="margin-bottom:8px">Выбери 2–10 скинов → получишь случайный из пула.</div>' +
        '<div style="max-height:280px;overflow-y:auto;margin-bottom:10px">' +
          items.map(function(it) {
            return '<label class="admin-row" style="margin:0 0 4px;cursor:pointer">' +
              '<input type="checkbox" class="ctChk" value="' + it.id + '" data-pts="' + (it.price_points || 0) + '" style="margin-right:8px">' +
              '<span style="flex:1;font-size:12px">' + esc(it.name) + '</span>' +
              '<b style="color:var(--gold);font-family:Orbitron;font-size:11px">' + (it.price_points || 0) + '</b>' +
            '</label>';
          }).join('') +
        '</div>' +
        '<div class="small" style="margin-bottom:8px">Выбрано: <b id="ctSum">0</b> pts</div>' +
        '<button class="dep-cta" id="ctCreateBtn">🔨 Создать контракт</button>' +
        '<div id="ctResult" style="margin-top:10px"></div>';
      const chks = box.querySelectorAll('.ctChk'), sumEl = document.getElementById('ctSum');
      function upd() { let s = 0; chks.forEach(function(c) { if (c.checked) s += Number(c.dataset.pts); }); if (sumEl) sumEl.textContent = s; }
      chks.forEach(function(c) { c.addEventListener('change', upd); });
      document.getElementById('ctCreateBtn').onclick = async function() {
        const sel = [];
        chks.forEach(function(c) { if (c.checked) sel.push(Number(c.value)); });
        if (sel.length < 2 || sel.length > 10) return alert('Нужно 2–10 скинов');
        try {
          const r = await api('/api/contracts/create', 'POST', { itemIds: sel });
          document.getElementById('ctResult').innerHTML =
            '<div class="win">🎁 Получен: <b>' + esc(r.chosen.name) + '</b> (' + r.chosen.price_points + ' pts)</div>' +
            '<div class="small">Вложено: ' + r.totalValue + ' pts</div>';
          try { refreshMe(); } catch(e) {}
          setTimeout(function() { renderContractTab(box); }, 2000);
        } catch(e) {
          const map = { bad_items_count: 'Нужно 2–10', item_not_owned: 'Скин не твой', item_locked: 'Скин заблокирован', no_value: 'Нулевая стоимость' };
          alert('❌ ' + (map[e.message] || e.message));
        }
      };
    } catch(e) { box.innerHTML = '<p class="lose">' + esc(e.message) + '</p>'; }
  }

  async function loadFree24Tab(box) {
    try {
      const [d, my] = await Promise.all([
        api('/api/free24/status'),
        api('/api/free24/my-requests').catch(function() { return { rows: [] }; })
      ]);
      const cd = d.cooldown, c = d.conditions;
      const waitStr = fmtTime(cd.wait || 0);
      const next = cd.nextAt ? new Date(cd.nextAt * 1000).toLocaleString('ru-RU') : '—';
      const lockedHtml = (d.lockedItems || []).length
        ? d.lockedItems.map(function(it) {
            const r = String(it.rarity || 'common').toLowerCase();
            return '<div class="admin-row" style="margin:0 0 6px">' +
              '<div style="width:44px;height:44px;border-radius:8px;overflow:hidden;background:#080d18;flex-shrink:0">' + skinHtml(it, null, null) + '</div>' +
              '<div style="flex:1;min-width:0"><b style="display:block;color:#fff;font-size:12px">' + esc(it.name) + '</b>' +
              '<small class="small">' + esc(r) + ' · ' + (it.price_points || 0) + ' pts</small></div>' +
              '<button class="btn-orange" style="padding:7px 10px;font-size:11px" onclick="requestWithdraw(' + it.id + ')">Вывести</button>' +
            '</div>';
          }).join('')
        : '<p class="small" style="margin:0">Нет заблокированных скинов</p>';
      const reqHtml = (my.rows || []).length
        ? my.rows.map(function(r) {
            const stClass = r.status === 'approved' ? 'win' : (r.status === 'rejected' ? 'lose' : '');
            const stLabel = r.status === 'approved' ? '✅ Одобрено' : (r.status === 'rejected' ? '❌ Отклонено' : '⏳ Ожидает');
            return '<div class="admin-row" style="margin:0 0 6px"><span style="flex:1;font-size:12px">#' + r.id + ' ' + esc(r.item_name || '') + '</span>' +
              '<b class="' + stClass + '" style="font-size:11px">' + stLabel + '</b></div>';
          }).join('')
        : '<p class="small" style="margin:0">Заявок пока нет</p>';
      const condsHtml =
        '<div class="admin-row" style="margin:0 0 6px"><span style="flex:1;font-size:12px">Подписка на ' + esc(c.channel.handle) + '</span>' +
        '<b class="' + (c.channel.subscribed ? 'win' : 'lose') + '" style="font-size:11px">' + (c.channel.subscribed ? '✅ Есть' : '❌ Нет') + '</b></div>' +
        '<div class="admin-row" style="margin:0 0 6px"><span style="flex:1;font-size:12px">Рефов: ' + c.refs.have + ' / ' + c.refs.required + '</span>' +
        '<b class="' + (c.refs.ok ? 'win' : 'lose') + '" style="font-size:11px">' + (c.refs.ok ? '✅ Готово' : '⏳ Мало') + '</b></div>';
      box.innerHTML =
        '<div class="admin-row" style="margin:0 0 10px;background:rgba(255,184,0,.08)">' +
          '<span style="flex:1;font-size:12px">' + (cd.wait > 0 ? '⏳ Кулдаун: <b>' + waitStr + '</b>' : '✅ Доступно сейчас') + '</span>' +
          '<span class="small">' + (cd.nextAt ? 'next: ' + next : '') + '</span>' +
        '</div>' +
        '<b class="small" style="display:block;margin:10px 0 6px">Условия</b>' + condsHtml +
        '<b class="small" style="display:block;margin:10px 0 6px">Заблокированные скины</b>' + lockedHtml +
        '<b class="small" style="display:block;margin:10px 0 6px">Мои заявки</b>' + reqHtml;
    } catch(e) { box.innerHTML = '<p class="lose">' + esc(e.message) + '</p>'; }
  }

  window.startRocket = startRocket;
  window.cashoutRocket = cashoutRocket;
  window.enhanceProfileModalNow = enhanceProfileModal;

  (function init() {
    var attempts = 0;
    var iv = setInterval(function() {
      attempts++;
      try { wrapBalanceUI(); } catch(e) {}
      try { restoreCache(); } catch(e) {}
      if (window.io && typeof initDataHeader === 'function') {
        try { connectSocket(); } catch(e) {}
        clearInterval(iv);
      }
      if (attempts > 60) clearInterval(iv);
    }, 500);
    var iv2 = setInterval(function() {
      if (document.getElementById('gmPlay')) {
        try { wirePlayButton(); } catch(e) {}
        try { renderGameParams(); } catch(e) {}
        clearInterval(iv2);
      }
    }, 500);
    setInterval(function() { try { enhanceProfileModal(); } catch(e) {} }, 1000);
  })();
})();
