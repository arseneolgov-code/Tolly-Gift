/* ================================================================
   Tolly Gift — effects.js v5 (PHASE 1 FINAL)
   SFX + sync + games + profile tabs + Free24 + Daily + Spin
   + Referral + Achievements + History + Multi-open
   ================================================================ */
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

  /* ---------------- SFX ---------------- */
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

  /* ---------------- renderGameParams ---------------- */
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

  /* ---------------- Rocket ---------------- */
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

  /* ---------------- Backpack ---------------- */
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
          const locked = it.locked_reason === 'free24_conditions';
          return '<div class="cc-item ' + r + '" style="padding:8px;' + (locked ? 'opacity:.85;position:relative' : '') + '">' +
            (locked ? '<div style="position:absolute;top:4px;right:4px;background:rgba(255,184,0,.95);color:#1a0d00;border-radius:6px;padding:2px 6px;font-size:9px;font-weight:900;z-index:2">🔒 FREE24</div>' : '') +
            '<div class="cc-pic" style="height:96px">' + skinHtml(it, null, null) + '</div>' +
            '<b>' + esc(it.name) + '</b>' +
            '<small>' + esc(r) + ' · ' + (it.price_points || 0) + ' pts</small>' +
            (locked ? '<button class="btn-orange" style="width:100%;padding:6px;font-size:10px;margin-top:6px" onclick="requestWithdraw(' + it.id + ')">Вывести</button>' : '') +
          '</div>';
        }).join('') + '</div>';
    } catch(e) {
      box.innerHTML = '<p class="lose">' + esc(e.message) + '</p>';
    }
  }

  window.requestWithdraw = async function(invId) {
    if (!confirm('Подать заявку на вывод скина? Админ проверит условия и подарит скин в Telegram.')) return;
    try {
      const d = await api('/api/free24/request-withdraw', 'POST', { inventoryId: invId });
      alert('✅ Заявка #' + d.requestId + ' отправлена админу. Жди.');
      try { loadBackpack(); } catch(e) {}
    } catch(e) {
      const map = {
        not_subscribed: '❌ Ты не подписан на канал @TollyWorlds',
        not_enough_refs: '❌ Не хватает приглашённых (нужно 3)',
        already_requested: '⏳ Заявка уже подана, жди',
        not_locked_item: '❌ Этот скин не заблокирован',
        cannot_verify_subscription: '❌ Не удалось проверить подписку. Убедись что бот — админ канала.'
      };
      alert(map[e.message] || ('Ошибка: ' + e.message));
    }
  };

  /* ---------------- Leaderboard ---------------- */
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

  window.renderGameParams = renderGameParams;
  window.loadBackpack = loadBackpack;
  window.loadLeaderboard = loadLeaderboard;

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

  /* ============================================================
     ПРОФИЛЬ: 8 вкладок
     ============================================================ */
  function enhanceProfileModal() {
    const body = document.getElementById('profileBody');
    if (!body || body.__enhanced) return;
    body.__enhanced = true;

    const wrap = document.createElement('div');
    wrap.innerHTML =
      '<div style="margin-top:14px;border-top:1px solid var(--border);padding-top:14px">' +
        '<div style="display:flex;gap:4px;margin-bottom:12px;overflow-x:auto;scrollbar-width:none;-ms-overflow-style:none" id="pfTabs">' +
          '<button data-tab="promo" class="dep-tab active" style="flex:1;min-width:85px">Промокод</button>' +
          '<button data-tab="author" class="dep-tab" style="flex:1;min-width:70px">Автор</button>' +
          '<button data-tab="free24" class="dep-tab" style="flex:1;min-width:70px">Free24</button>' +
          '<button data-tab="daily" class="dep-tab" style="flex:1;min-width:65px">Daily</button>' +
          '<button data-tab="spin" class="dep-tab" style="flex:1;min-width:65px">Колесо</button>' +
          '<button data-tab="ref" class="dep-tab" style="flex:1;min-width:65px">Рефы</button>' +
          '<button data-tab="achv" class="dep-tab" style="flex:1;min-width:70px">Ачивки</button>' +
          '<button data-tab="hist" class="dep-tab" style="flex:1;min-width:70px">История</button>' +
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
        '<div class="dep-note">Промокод можно активировать один раз. Если не работает — проверь срок/лимит.</div>';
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
    } else if (tab === 'author') {
      box.innerHTML =
        '<label class="dep-label">Код автора</label>' +
        '<div class="dep-custom"><input type="text" id="pfAuthorInput" placeholder="AUTHOR2025" style="text-transform:uppercase"></div>' +
        '<button class="dep-cta" id="pfAuthorBtn">Привязать / сменить</button>' +
        '<div class="dep-note">Код автора можно сменить раз в 30 дней. После активации 5% с твоих депозитов идёт автору.</div>';
      box.querySelector('#pfAuthorBtn').onclick = async function() {
        const code = box.querySelector('#pfAuthorInput').value.trim();
        if (!code) return alert('Введи код');
        try {
          await api('/api/author-code/redeem', 'POST', { code: code });
          try { refreshMe(); } catch(e) {}
          alert('✅ Код автора привязан');
          box.querySelector('#pfAuthorInput').value = '';
        } catch(e) {
          const map = { not_found: 'Код не найден', empty: 'Пустой код', self_code: 'Нельзя использовать свой код', cooldown: 'Смена доступна раз в 30 дней' };
          alert('❌ ' + (map[e.message] || e.message));
        }
      };
    } else if (tab === 'free24') {
      box.innerHTML = '<p class="small">Загрузка...</p>';
      loadFree24Tab(box);
    } else if (tab === 'daily') {
      box.innerHTML = '<p class="small">Загрузка...</p>';
      loadDailyTab(box);
    } else if (tab === 'spin') {
      box.innerHTML = '<p class="small">Загрузка...</p>';
      loadSpinTab(box);
    } else if (tab === 'ref') {
      box.innerHTML = '<p class="small">Загрузка...</p>';
      loadRefTab(box);
    } else if (tab === 'achv') {
      box.innerHTML = '<p class="small">Загрузка...</p>';
      loadAchvTab(box);
    } else if (tab === 'hist') {
      box.innerHTML = '<p class="small">Загрузка...</p>';
      loadHistTab(box);
    }
  }

  function fmtTime(sec) {
    sec = Math.max(0, Math.floor(sec));
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }

  /* ---------- FREE24 TAB ---------- */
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
              '<div style="flex:1;min-width:0">' +
                '<b style="display:block;color:#fff;font-size:12px">' + esc(it.name) + '</b>' +
                '<small class="small">' + esc(r) + ' · ' + (it.price_points || 0) + ' pts</small>' +
              '</div>' +
              '<button class="btn-orange" style="padding:7px 10px;font-size:11px" onclick="requestWithdraw(' + it.id + ')">Вывести</button>' +
            '</div>';
          }).join('')
        : '<p class="small" style="margin:0">Нет заблокированных скинов</p>';

      const reqHtml = (my.rows || []).length
        ? my.rows.map(function(r) {
            const stColor = r.status === 'approved' ? 'approved' : (r.status === 'rejected' ? 'rejected' : 'pending');
            const stLabel = r.status === 'approved' ? '✓ выдан' : (r.status === 'rejected' ? '✕ отказ' : '⏳ ждём');
            return '<div class="dep-req" style="margin-bottom:6px">' +
              '<span>' + esc(r.item_name) + ' <small style="opacity:.7">#' + r.id + '</small></span>' +
              '<span class="st ' + stColor + '">' + stLabel + '</span>' +
            '</div>';
          }).join('')
        : '<p class="small" style="margin:0">Заявок ещё нет</p>';

      box.innerHTML =
        '<div class="profile-section" style="margin-bottom:10px">' +
          '<h4>⏱ Открытие Free 24h</h4>' +
          '<p class="small" style="margin:0">' +
            (cd.wait > 0 ? 'Следующее через <b style="color:var(--gold)">' + waitStr + '</b><br><span style="color:var(--muted)">' + next + '</span>' : '✅ Доступно сейчас') +
          '</p>' +
        '</div>' +
        '<div class="profile-section" style="margin-bottom:10px">' +
          '<h4>🔓 Условия для вывода скинов</h4>' +
          '<div class="admin-row" style="margin:0 0 6px">' +
            '<span style="flex:1">Подписка на <b style="color:var(--cyan)">' + esc(c.channel.handle) + '</b></span>' +
            '<span class="st ' + (c.channel.subscribed ? 'approved' : 'pending') + '">' + (c.channel.subscribed ? '✓' : 'нет') + '</span>' +
          '</div>' +
          '<button class="btn-ghost" id="pfVerifySub" style="width:100%;margin-bottom:6px">Проверить подписку</button>' +
          '<div class="admin-row" style="margin:0 0 6px">' +
            '<span style="flex:1">Приглашено</span>' +
            '<span class="st ' + (c.refs.ok ? 'approved' : 'pending') + '">' + c.refs.have + ' / ' + c.refs.required + '</span>' +
          '</div>' +
          '<a class="btn-ghost" href="https://t.me/TollyWorlds" target="_blank" style="display:block;text-align:center;text-decoration:none">📢 Открыть канал</a>' +
          '<p class="small" style="margin:8px 0 0">NFT у рефов проверяет админ вручную — при подаче заявки.</p>' +
        '</div>' +
        '<div class="profile-section" style="margin-bottom:10px">' +
          '<h4>🎁 Заблокированные скины (' + ((d.lockedItems || []).length) + ')</h4>' +
          lockedHtml +
        '</div>' +
        '<div class="profile-section">' +
          '<h4>📋 Мои заявки</h4>' +
          reqHtml +
        '</div>';

      const btnV = box.querySelector('#pfVerifySub');
      if (btnV) btnV.onclick = async function() {
        btnV.disabled = true; btnV.textContent = 'Проверяем...';
        try {
          const r = await api('/api/free24/verify-subscription', 'POST', {});
          alert(r.ok ? '✅ Подписка подтверждена' : '❌ Ты не подписан на @TollyWorlds');
          loadFree24Tab(box);
        } catch(e) { alert('Ошибка: ' + e.message); btnV.disabled = false; btnV.textContent = 'Проверить подписку'; }
      };
    } catch(e) {
      box.innerHTML = '<p class="lose">Ошибка: ' + esc(e.message) + '</p>';
    }
  }

  window.openFree24Modal = function() {
    const root = document.getElementById('modalRoot');
    if (!root) return;
    root.innerHTML =
      '<div class="modal-bg"><div class="modal-box profile-modal">' +
        '<div class="modal-head"><h3>Free 24h</h3><button class="close-x" onclick="closeModal()">✕</button></div>' +
        '<div id="pfTabBody" style="min-height:200px"><p class="small">Загрузка...</p></div>' +
      '</div></div>';
    loadFree24Tab(document.getElementById('pfTabBody'));
  };

  /* ---------- DAILY TAB ---------- */
  async function loadDailyTab(box) {
    try {
      const d = await api('/api/daily/status');
      box.innerHTML =
        '<div class="profile-section" style="margin-bottom:10px">' +
          '<h4>🎁 Ежедневная награда</h4>' +
          '<div style="text-align:center;padding:16px 0">' +
            '<div style="font-size:14px;color:var(--muted);margin-bottom:8px">День ' + d.nextDay + ' · Стрик ' + d.streak + (d.streak >= 30 ? ' (×5)' : d.streak >= 7 ? ' (×2)' : '') + '</div>' +
            '<div style="font-size:32px;font-weight:900;font-family:Orbitron;background:var(--grad);-webkit-background-clip:text;background-clip:text;color:transparent">+' + d.nextReward.points + ' pts</div>' +
          '</div>' +
          (d.available
            ? '<button class="dep-cta" id="pfDailyBtn">Забрать награду</button>'
            : '<button class="dep-cta" disabled>Через ' + fmtTime(d.wait) + '</button>') +
        '</div>' +
        '<div class="profile-section">' +
          '<h4>📈 Как работает</h4>' +
          '<p class="small" style="margin:0;line-height:1.6">' +
            '• Заходи каждый день — стрик растёт<br>' +
            '• 7 дней подряд → ×2 к награде<br>' +
            '• 30 дней подряд → ×5 к награде<br>' +
            '• Пропустил день — стрик обнуляется' +
          '</p>' +
        '</div>';
      const btn = box.querySelector('#pfDailyBtn');
      if (btn) btn.onclick = async function() {
        btn.disabled = true; btn.textContent = 'Забираем...';
        try {
          const r = await api('/api/daily/claim', 'POST', {});
          try { refreshMe(); } catch(e) {}
          alert('✅ +' + r.reward.points + ' pts! Стрик: ' + r.streak + ' дней');
          loadDailyTab(box);
        } catch(e) {
          alert('Ошибка: ' + e.message);
          loadDailyTab(box);
        }
      };
    } catch(e) { box.innerHTML = '<p class="lose">' + esc(e.message) + '</p>'; }
  }

  /* ---------- SPIN TAB ---------- */
  async function loadSpinTab(box) {
    try {
      const d = await api('/api/spin/status');
      const sectors = d.sectors || [];
      let wheelHtml = '<div style="position:relative;width:240px;height:240px;margin:20px auto">';
      wheelHtml += '<div id="spinWheel" style="position:absolute;inset:0;border-radius:50%;border:4px solid rgba(255,44,245,.35);box-shadow:0 0 40px rgba(255,44,245,.3),inset 0 0 30px rgba(0,0,0,.8);overflow:hidden;transition:transform 4s cubic-bezier(.12,.82,.16,1)">';
      const total = sectors.length;
      const deg = 360 / total;
      let cg = 'conic-gradient(';
      sectors.forEach(function(s, i) {
        cg += s.color + ' ' + (i * deg) + 'deg, ' + s.color + ' ' + ((i + 1) * deg) + 'deg' + (i < total - 1 ? ', ' : '');
      });
      cg += ')';
      wheelHtml += '<div style="position:absolute;inset:0;background:' + cg + '"></div>';
      wheelHtml += '<div style="position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);width:64px;height:64px;border-radius:50%;background:var(--grad);display:flex;align-items:center;justify-content:center;font-family:Orbitron;font-weight:900;color:#fff;font-size:11px;box-shadow:0 0 22px rgba(255,44,245,.6);z-index:2">SPIN</div>';
      wheelHtml += '</div>';
      wheelHtml += '<div style="position:absolute;top:-6px;left:50%;transform:translateX(-50%);width:0;height:0;border-left:14px solid transparent;border-right:14px solid transparent;border-top:22px solid #ffb800;filter:drop-shadow(0 0 10px #ffb800);z-index:3"></div>';
      wheelHtml += '</div>';

      box.innerHTML =
        '<div class="profile-section" style="margin-bottom:10px">' +
          '<h4>🎡 Колесо фортуны</h4>' +
          wheelHtml +
          '<div id="spinResult" style="text-align:center;font-weight:900;margin-top:10px;min-height:22px"></div>' +
          (d.available
            ? '<button class="dep-cta" id="pfSpinBtn" style="margin-top:10px">Крутить бесплатно</button>'
            : '<button class="dep-cta" disabled style="margin-top:10px">Через ' + fmtTime(d.wait) + '</button>') +
        '</div>' +
        '<div class="profile-section">' +
          '<h4>🎁 Что можно выиграть</h4>' +
          '<div style="display:grid;grid-template-columns:repeat(2,1fr);gap:6px;font-size:11px">' +
            sectors.map(function(s) { return '<div style="padding:6px;background:rgba(255,255,255,.04);border-radius:8px;border-left:3px solid ' + s.color + '">' + s.label + '</div>'; }).join('') +
          '</div>' +
        '</div>';
      const btn = box.querySelector('#pfSpinBtn');
      if (btn) btn.onclick = async function() {
        btn.disabled = true; btn.textContent = 'Крутим...';
        try {
          const r = await api('/api/spin/spin', 'POST', {});
          const wheel = document.getElementById('spinWheel');
          const total = sectors.length;
          const deg = 360 / total;
          const targetAngle = -(r.index * deg) + (360 * 5) - (deg / 2);
          if (wheel) {
            wheel.style.transform = 'rotate(0deg)';
            void wheel.offsetWidth;
            wheel.style.transform = 'rotate(' + targetAngle + 'deg)';
          }
          setTimeout(function() {
            const res = document.getElementById('spinResult');
            if (res) {
              const s = r.sector;
              const txt = s.amount > 0 ? (s.type === 'stars' ? '+' + s.amount + ' ⭐' : '+' + s.amount + ' pts') : 'Пусто';
              res.innerHTML = '<span style="color:' + s.color + ';font-size:16px">' + txt + '</span>';
            }
            try { refreshMe(); } catch(e) {}
            if (window.TollySFX) r.sector.amount > 0 ? TollySFX.win() : TollySFX.lose();
            setTimeout(function() { loadSpinTab(box); }, 2500);
          }, 4100);
        } catch(e) {
          alert('Ошибка: ' + e.message);
          loadSpinTab(box);
        }
      };
    } catch(e) { box.innerHTML = '<p class="lose">' + esc(e.message) + '</p>'; }
  }

  /* ---------- REFERRAL TAB ---------- */
  async function loadRefTab(box) {
    try {
      const d = await api('/api/referral/info');
      box.innerHTML =
        '<div class="profile-section" style="margin-bottom:10px">' +
          '<h4>👥 Реферальная программа</h4>' +
          '<div class="profile-stats" style="margin-bottom:10px">' +
            '<div class="profile-stat"><div class="ps-lbl">Рефов</div><div class="ps-val">' + d.refs + '</div></div>' +
            '<div class="profile-stat"><div class="ps-lbl">Заработано ⭐</div><div class="ps-val">' + d.earnedStars + '</div></div>' +
            '<div class="profile-stat"><div class="ps-lbl">Заработано pts</div><div class="ps-val">' + d.earnedPoints + '</div></div>' +
          '</div>' +
          '<label class="dep-label">Твой код</label>' +
          '<div class="dep-custom"><input type="text" readonly value="' + esc(d.refCode) + '" onclick="this.select()" /></div>' +
          (d.refLink ? (
            '<label class="dep-label">Ссылка для приглашения</label>' +
            '<div class="dep-custom"><input type="text" readonly value="' + esc(d.refLink) + '" onclick="this.select()" /></div>' +
            '<button class="dep-cta" id="pfCopyRefLink">Скопировать ссылку</button>'
          ) : '<p class="small">Ссылка появится после настройки bot_username в настройках</p>') +
          '<div class="dep-note">Ты получаешь <b>5% от каждого депозита</b> своих рефов навсегда.</div>' +
        '</div>';
      const cpBtn = box.querySelector('#pfCopyRefLink');
      if (cpBtn) cpBtn.onclick = function() {
        try { navigator.clipboard.writeText(d.refLink); cpBtn.textContent = '✓ Скопировано'; } catch(e) {}
      };
    } catch(e) { box.innerHTML = '<p class="lose">' + esc(e.message) + '</p>'; }
  }

  /* ---------- ACHIEVEMENTS TAB ---------- */
  async function loadAchvTab(box) {
    try {
      const d = await api('/api/achievements');
      const list = d.achievements || [];
      const unlocked = list.filter(function(a) { return a.unlocked; }).length;
      box.innerHTML =
        '<div class="profile-section">' +
          '<h4>🏆 Достижения (' + unlocked + ' / ' + list.length + ')</h4>' +
          '<div style="display:flex;flex-direction:column;gap:6px">' +
            list.map(function(a) {
              return '<div class="admin-row" style="margin:0;opacity:' + (a.unlocked ? 1 : 0.65) + '">' +
                '<span style="font-size:22px">' + (a.unlocked ? '🏆' : '🔒') + '</span>' +
                '<div style="flex:1">' +
                  '<b style="display:block;color:#fff;font-size:12px">' + esc(a.name) + '</b>' +
                  '<small class="small">' + esc(a.desc) + '</small>' +
                '</div>' +
                '<span style="color:var(--gold);font-family:Orbitron;font-weight:900;font-size:12px">+' + a.points + ' pts</span>' +
              '</div>';
            }).join('') +
          '</div>' +
        '</div>';
    } catch(e) { box.innerHTML = '<p class="lose">' + esc(e.message) + '</p>'; }
  }

  /* ---------- HISTORY TAB ---------- */
  async function loadHistTab(box) {
    try {
      const d = await api('/api/history');
      const rows = d.rows || [];
      if (!rows.length) {
        box.innerHTML = '<p class="small" style="text-align:center;padding:20px 0">Пока нет истории</p>';
        return;
      }
      box.innerHTML =
        '<div class="profile-section">' +
          '<h4>📜 Последние 50 игр</h4>' +
          '<div style="max-height:400px;overflow-y:auto">' +
            rows.map(function(r) {
              const win = r.payout > 0;
              const date = new Date(r.created_at * 1000).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
              return '<div class="dep-req" style="margin-bottom:4px;font-size:11px">' +
                '<span>' + esc(r.game) + ' · ' + r.bet + ' ' + (r.currency === 'stars' ? '⭐' : '🪙') + '</span>' +
                '<span style="color:' + (win ? 'var(--green)' : 'var(--red)') + ';font-weight:800">' + (win ? '+' + Number(r.payout).toFixed(0) : '−') + '</span>' +
                '<span class="small" style="margin-left:8px">' + date + '</span>' +
              '</div>';
            }).join('') +
          '</div>' +
        '</div>';
    } catch(e) { box.innerHTML = '<p class="lose">' + esc(e.message) + '</p>'; }
  }

  /* ============================================================
     MULTI-OPEN: кнопки ×5 / ×10 в модалке кейса
     ============================================================ */
  function enhanceCaseModal() {
    const modal = document.querySelector('.modal-box');
    if (!modal) return;
    if (modal.querySelector('.multi-open-row')) return;
    const doOpenBtn = modal.querySelector('#doOpenBtn');
    if (!doOpenBtn) return;
    const wrap = document.createElement('div');
    wrap.className = 'multi-open-row';
    wrap.style.cssText = 'display:flex;gap:6px;justify-content:center;margin-top:10px;flex-wrap:wrap';
    wrap.innerHTML =
      '<button class="btn-ghost" data-count="5" style="padding:8px 14px;font-size:12px">×5</button>' +
      '<button class="btn-ghost" data-count="10" style="padding:8px 14px;font-size:12px">×10</button>';
    doOpenBtn.parentElement.appendChild(wrap);
    wrap.querySelectorAll('button').forEach(function(btn) {
      btn.onclick = async function() {
        if (!currentOpenCase) return;
        const count = Number(btn.dataset.count);
        btn.disabled = true;
        const orig = btn.textContent;
        btn.textContent = '...';
        try {
          const d = await api('/api/cases/' + currentOpenCase.slug + '/open-multi', 'POST', { currency: currentOpenCase.currency, count: count });
          try { refreshMe(); } catch(e) {}
          const res = document.getElementById('openResult');
          if (res && d.results) {
            const html = d.results.map(function(r) {
              const w = r.item || {};
              const rr = String(w.rarity || 'common').toLowerCase();
              return '<div class="result-banner ' + rr + '" style="margin-top:8px;padding:10px">' +
                '<div class="rb-pic" style="width:56px;height:56px">' + skinHtml(w, currentOpenCase.slug, null) + '</div>' +
                '<div class="rb-info"><b style="font-size:13px">' + esc(w.name || 'Skin') + '</b><small>' + esc(rr) + '</small></div>' +
              '</div>';
            }).join('');
            res.innerHTML = '<div style="max-height:300px;overflow-y:auto;margin-top:10px">' + html + '</div>';
          }
          btn.disabled = false;
          btn.textContent = orig;
        } catch(e) {
          alert('Ошибка: ' + e.message);
          btn.disabled = false;
          btn.textContent = orig;
        }
      };
    });
  }

  function wrapCaseModal() {
    if (typeof window.openCaseModal !== 'function') return;
    if (window.openCaseModal.__wrapped) return;
    const orig = window.openCaseModal;
    window.openCaseModal = async function() {
      await orig.apply(this, arguments);
      setTimeout(enhanceCaseModal, 300);
    };
    window.openCaseModal.__wrapped = true;
  }

  /* === Оборачиваем openProfileModal === */
  function wrapProfile() {
    if (typeof window.openProfileModal !== 'function') return;
    if (window.openProfileModal.__wrapped) return;
    const orig = window.openProfileModal;
    const wrapped = async function() {
      await orig.apply(this, arguments);
      let tries = 0;
      const t = setInterval(function() {
        const b = document.getElementById('profileBody');
        if (b && b.querySelector('.profile-stats')) {
          clearInterval(t);
          enhanceProfileModal();
        }
        if (++tries > 30) clearInterval(t);
      }, 100);
    };
    wrapped.__wrapped = true;
    window.openProfileModal = wrapped;

    const pb = document.getElementById('profileBtn');
    if (pb) pb.onclick = wrapped;
  }

  /* === Обработка free24_cooldown === */
  function wrapApi() {
    if (typeof window.api !== 'function') return;
    if (window.api.__wrapped) return;
    const orig = window.api;
    window.api = async function(path, method, body) {
      try {
        return await orig.apply(this, arguments);
      } catch(e) {
        if (e.message === 'free24_cooldown') {
          try {
            const r = await fetch('/api/free24/status', {
              headers: { 'x-telegram-init-data': (typeof initDataHeader === 'function' ? initDataHeader() : '') }
            });
            if (r.ok) {
              const d = await r.json();
              const wait = (d.cooldown && d.cooldown.wait) || 0;
              alert('⏳ Free 24h откроется через ' + fmtTime(wait));
            } else {
              alert('⏳ Free 24h ещё на кулдауне');
            }
          } catch(err) { alert('⏳ Free 24h ещё на кулдауне'); }
          throw new Error('Free 24h ещё не готово, попробуй позже');
        }
        throw e;
      }
    };
    window.api.__wrapped = true;
  }

  /* === Бейдж на карточке free24 === */
  function wrapLoadCases() {
    if (typeof window.loadCases !== 'function') return;
    if (window.loadCases.__wrapped) return;
    const orig = window.loadCases;
    window.loadCases = async function() {
      await orig.apply(this, arguments);
      try { await decorateFree24Cards(); } catch(e) {}
    };
    window.loadCases.__wrapped = true;
  }

  async function decorateFree24Cards() {
    try {
      const d = await api('/api/free24/status');
      const wait = (d.cooldown && d.cooldown.wait) || 0;
      document.querySelectorAll('.case-card[data-slug="free24"]').forEach(function(card) {
        let badge = card.querySelector('.free24-badge');
        if (!badge) {
          badge = document.createElement('div');
          badge.className = 'free24-badge';
          badge.style.cssText = 'position:absolute;top:10px;right:10px;background:rgba(255,184,0,.95);color:#1a0d00;border-radius:8px;padding:4px 8px;font-size:10px;font-weight:900;letter-spacing:.5px;z-index:5;box-shadow:0 0 16px rgba(255,184,0,.6)';
          card.style.position = 'relative';
          card.appendChild(badge);
        }
        if (wait > 0) {
          badge.textContent = '⏳ ' + fmtTime(wait);
          badge.style.background = 'rgba(120,160,255,.9)';
          badge.style.color = '#fff';
        } else {
          badge.textContent = '✓ Доступно';
          badge.style.background = 'rgba(34,255,156,.95)';
          badge.style.color = '#062';
        }
      });
    } catch(e) {}
  }

  /* ---------------- Init ---------------- */
  function init() {
    wrapApi();
    wrapBalanceUI();
    restoreCache();
    connectSocket();
    wrapProfile();
    wrapLoadCases();
    wrapCaseModal();

    const rkBet = document.getElementById('rkBetBtn');
    const rkCash = document.getElementById('rkCashBtn');
    if (rkBet) rkBet.onclick = startRocket;
    if (rkCash) rkCash.onclick = cashoutRocket;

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

    const onViewChange = function() {
      const bp = document.getElementById('viewBackpack');
      if (bp && !bp.classList.contains('hidden')) {
        clearTimeout(bp._t); bp._t = setTimeout(loadBackpack, 80);
      }
      const lb = document.getElementById('viewLeaderboard');
      if (lb && !lb.classList.contains('hidden')) {
        clearTimeout(lb._t); lb._t = setTimeout(loadLeaderboard, 80);
      }
    };
    window.addEventListener('hashchange', onViewChange);
    window.addEventListener('popstate', onViewChange);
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
