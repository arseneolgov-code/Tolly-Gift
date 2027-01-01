/* Tolly Gift — patch.js (fixes mini-games, reel, adminBtn, profile tabs, SFX, socket balance) */
(function () {
  'use strict';
  if (window.__tollyPatch) return;
  window.__tollyPatch = true;

  /* 1. SFX.lose всегда есть */
  window.TollySFX = window.TollySFX || {};
  ['open','tick','win','rare'].forEach(k => { if (typeof window.TollySFX[k] !== 'function') window.TollySFX[k] = function(){}; });
  if (typeof window.TollySFX.lose !== 'function') {
    window.TollySFX.lose = function () {
      try {
        const C = window.AudioContext || window.webkitAudioContext;
        if (!C) return;
        const c = new C();
        const o = c.createOscillator(), g = c.createGain();
        o.type = 'sawtooth'; o.frequency.value = 180; g.gain.value = 0.05;
        o.connect(g); g.connect(c.destination);
        o.start(); g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + 0.35);
        o.stop(c.currentTime + 0.36);
      } catch (e) {}
    };
  }

  /* 2. Кнопка админки по state.me.is_admin */
  function syncAdminBtn() {
    try {
      if (typeof state === 'undefined' || !state || !state.me) return;
      const b = document.getElementById('adminBtn');
      if (b) b.style.display = state.me.is_admin ? 'flex' : 'none';
    } catch (e) {}
  }
  if (typeof window.updateBalanceUI === 'function' && !window.updateBalanceUI.__patch) {
    const orig = window.updateBalanceUI;
    const w = function () { orig.apply(this, arguments); syncAdminBtn(); };
    w.__patch = true;
    window.updateBalanceUI = w;
  }
  if (typeof window.refreshMe === 'function' && !window.refreshMe.__patch) {
    const orig = window.refreshMe;
    const w = async function () { const r = await orig.apply(this, arguments); syncAdminBtn(); return r; };
    w.__patch = true;
    window.refreshMe = w;
  }
  setTimeout(syncAdminBtn, 1000);
  setInterval(syncAdminBtn, 3000);

  /* 3. Мини-игры: вкладки + Upgrade + майнс */
  let patchMines = null;

  function getActiveGame() {
    const a = document.querySelector('#gameTabs button.active');
    return (a && a.dataset.game) || window.__game || 'dice';
  }

  window.renderGameParams = function () {
    const g = getActiveGame();
    window.__game = g;
    const box = document.getElementById('gmParams');
    const res = document.getElementById('gmResult');
    if (res) res.innerHTML = '';
    if (!box) return;
    const st = 'style="width:80px;background:#05090f;border:1px solid var(--border);color:#fff;border-radius:9px;padding:8px 10px;font-size:12px"';
    if (g === 'dice') box.innerHTML = 'Цель: <input id="gmTarget" type="number" min="2" max="98" value="50" ' + st + '>';
    else if (g === 'plinko') box.innerHTML = '<select id="gmRisk" ' + st + '><option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option></select>';
    else if (g === 'mines') box.innerHTML = 'Мин: <input id="gmMines" type="number" min="3" max="24" value="3" ' + st + '>';
    else if (g === 'crafts') box.innerHTML = '<select id="gmMode" ' + st + '><option value="safe">Safe x3</option><option value="normal" selected>Normal x5</option><option value="risky">Risky x100</option></select> Слот: <input id="gmSlot" type="number" min="0" max="8" value="4" ' + st + '>';
    else if (g === 'race') box.innerHTML = '<select id="gmChar" ' + st + '><option>Ice</option><option>Fire</option><option>Shadow</option><option>Storm</option><option>Leaf</option><option>Bolt</option></select>';
    else if (g === 'upgrade') box.innerHTML = 'Множитель: <input id="gmMult" type="number" min="1.1" max="100" step="0.1" value="2" ' + st + '>';
  };

  function bindGameTabs() {
    document.querySelectorAll('#gameTabs button').forEach(b => {
      b.onclick = function () {
        document.querySelectorAll('#gameTabs button').forEach(x => x.classList.remove('active'));
        b.classList.add('active');
        window.__game = b.dataset.game;
        patchMines = null;
        window.renderGameParams();
      };
    });
  }

  function renderPatchMines() {
    const box = document.getElementById('gmResult');
    if (!box || !patchMines) return;
    let cells = '';
    for (let i = 0; i < 25; i++) {
      const op = patchMines.opened.includes(i);
      cells += '<div class="mine-cell' + (op ? ' opened' : '') + '" data-cell="' + i + '">' + (op ? '💎' : '') + '</div>';
    }
    box.innerHTML = '<div class="mines-grid" id="patchMinesGrid">' + cells + '</div>' +
      '<div class="row" style="justify-content:center;margin-top:10px">' +
      '<button class="btn-orange" id="patchMinesCash"' + (patchMines.opened.length ? '' : ' disabled') + '>Забрать</button>' +
      '<button class="btn-ghost" id="patchMinesStop">Сдаться</button></div>';
    box.querySelectorAll('.mine-cell').forEach(el => {
      el.onclick = async () => {
        if (!patchMines) return;
        const cell = Number(el.dataset.cell);
        if (patchMines.opened.includes(cell)) return;
        try {
          const d = await api('/api/games/mines/open', 'POST', { id: patchMines.id, cell });
          if (d.boom) {
            el.classList.add('boom'); el.textContent = '💥';
            const st = document.createElement('div'); st.className = 'lose'; st.textContent = '💥 Взрыв!';
            box.appendChild(st); patchMines = null;
            if (window.TollySFX.lose) TollySFX.lose();
          } else {
            patchMines.opened.push(cell);
            renderPatchMines();
            if (d.autoCashout) {
              patchMines = null;
              box.insertAdjacentHTML('beforeend', '<div class="win">Авто-выигрыш: +' + (d.payout || 0).toFixed(2) + '</div>');
              if (window.TollySFX.win) TollySFX.win();
            }
            refreshMe();
          }
        } catch (e) { alert(e.message); }
      };
    });
    const cbtn = document.getElementById('patchMinesCash');
    if (cbtn) cbtn.onclick = async () => {
      if (!patchMines) return;
      try {
        const d = await api('/api/games/mines/cashout', 'POST', { id: patchMines.id });
        patchMines = null;
        box.insertAdjacentHTML('beforeend', '<div class="win">Забрано: +' + (d.payout || 0).toFixed(2) + '</div>');
        if (window.TollySFX.win) TollySFX.win();
        refreshMe();
      } catch (e) { alert(e.message); }
    };
    const sbtn = document.getElementById('patchMinesStop');
    if (sbtn) sbtn.onclick = () => { patchMines = null; box.innerHTML = '<div class="lose">Игра прервана</div>'; };
  }

  function bindPlayBtn() {
    const btn = document.getElementById('gmPlay');
    if (!btn) return;
    btn.onclick = async () => {
      const currency = (document.getElementById('gmCurrency') || {}).value || 'points';
      const bet = Number((document.getElementById('gmBet') || {}).value || 0);
      const box = document.getElementById('gmResult');
      if (!bet || bet < 1) return alert('Введи ставку');
      const g = getActiveGame();
      try {
        if (g === 'mines') {
          if (patchMines) return alert('Сначала заверши игру');
          const mines = Number((document.getElementById('gmMines') || {}).value || 3);
          const d = await api('/api/games/mines/start', 'POST', { currency, bet, mines });
          patchMines = { id: d.id, opened: [] };
          renderPatchMines();
          refreshMe();
          return;
        }
        let ep = '', body = { currency, bet }, res = '';
        if (g === 'dice') {
          const target = Number((document.getElementById('gmTarget') || {}).value || 50);
          ep = '/api/games/dice'; body.target = target;
          const d = await api(ep, 'POST', body);
          res = '<div class="' + (d.win ? 'win' : 'lose') + '">' + (d.win ? 'Победа' : 'Проигрыш') + ' · roll ' + d.roll + ' · x' + Number(d.multiplier || 0).toFixed(2) + ' · +' + Number(d.payout || 0).toFixed(2) + '</div>';
        } else if (g === 'plinko') {
          const risk = (document.getElementById('gmRisk') || {}).value || 'easy';
          ep = '/api/games/plinko'; body.risk = risk;
          const d = await api(ep, 'POST', body);
          res = '<div class="' + (Number(d.mult) >= 1 ? 'win' : 'lose') + '">Позиция ' + d.pos + ' · x' + Number(d.mult).toFixed(2) + ' · +' + Number(d.payout || 0).toFixed(2) + '</div>';
        } else if (g === 'crafts') {
          const mode = (document.getElementById('gmMode') || {}).value || 'normal';
          const slot = Number((document.getElementById('gmSlot') || {}).value || 0);
          ep = '/api/games/crafts'; body.mode = mode; body.slot = slot;
          const d = await api(ep, 'POST', body);
          res = '<div class="' + (d.win ? 'win' : 'lose') + '">' + (d.win ? 'Победа' : 'Проигрыш') + ' · слот ' + d.winningSlot + ' · x' + d.multiplier + ' · +' + Number(d.payout || 0).toFixed(2) + '</div>';
        } else if (g === 'race') {
          const character = (document.getElementById('gmChar') || {}).value || 'Ice';
          ep = '/api/games/race'; body.character = character;
          const d = await api(ep, 'POST', body);
          res = '<div class="' + (d.win ? 'win' : 'lose') + '">Победитель: ' + d.winner + ' · +' + Number(d.payout || 0).toFixed(2) + '</div>';
        } else if (g === 'upgrade') {
          const targetMult = Number((document.getElementById('gmMult') || {}).value || 2);
          ep = '/api/games/upgrade'; body.targetMult = targetMult;
          const d = await api(ep, 'POST', body);
          res = '<div class="' + (d.win ? 'win' : 'lose') + '">' + (d.win ? 'Победа' : 'Проигрыш') + ' · шанс ' + (d.chance * 100).toFixed(1) + '% · x' + Number(d.multiplier || 0).toFixed(2) + ' · +' + Number(d.payout || 0).toFixed(2) + '</div>';
        }
        if (box) box.innerHTML = res;
        if (res && res.includes('class="win"') && TollySFX.win) TollySFX.win();
        else if (TollySFX.lose) TollySFX.lose();
        refreshMe();
      } catch (e) {
        if (box) box.innerHTML = '<div class="lose">' + e.message + '</div>';
      }
    };
  }

  /* 4. Рулетка кейса: остановка на выпавшем предмете */
  let spinTimer = null;
  function patchCaseOpen() {
    const btn = document.getElementById('doOpenBtn');
    if (!btn || btn.__patched) return;
    const modal = document.getElementById('modalRoot');
    if (!modal || !modal.querySelector('.modal-box')) return;
    btn.__patched = true;
    btn.onclick = async () => {
      if (typeof currentOpenCase === 'undefined' || !currentOpenCase) return;
      btn.disabled = true;
      if (window.TollySFX.open) TollySFX.open();
      if (spinTimer) clearInterval(spinTimer);
      spinTimer = setInterval(() => { if (window.TollySFX.tick) TollySFX.tick(); }, 80);
      try {
        const data = await api('/api/cases/' + currentOpenCase.slug + '/open', 'POST', { currency: currentOpenCase.currency });
        refreshMe();
        const track = document.getElementById('reelTrack');
        const wrap = track && track.parentElement;
        const cardW = 144;
        const centerOffset = wrap ? (wrap.clientWidth / 2 - cardW / 2) : 0;
        const rollIndex = (data.rollIndex !== undefined && data.rollIndex !== null) ? data.rollIndex : 50;
        const won = data.item || {};
        const r = String(won.rarity || 'common').toLowerCase();
        const ann = (currentOpenCase.items || []).find(x => x.id === won.id || x.name === won.name) || won;
        if (track && track.children[rollIndex]) {
          const card = track.children[rollIndex];
          card.className = 'reel-card ' + r;
          card.innerHTML = '<div class="r-pic">' + skinHtml(ann, currentOpenCase.slug, ann._rarityIndex) + '</div>' +
            '<small>' + esc(won.name || 'Skin') + '</small><div class="r-rar"></div>';
        }
        if (track) {
          const targetX = -(rollIndex * cardW - centerOffset);
          track.style.transition = 'transform 3.2s cubic-bezier(.12,.82,.16,1)';
          track.style.transform = 'translateX(' + targetX + 'px)';
        }
        setTimeout(() => {
          if (spinTimer) { clearInterval(spinTimer); spinTimer = null; }
          const res = document.getElementById('openResult');
          if (res) {
            res.innerHTML = '<div class="result-banner ' + r + '">' +
              '<div class="rb-pic">' + skinHtml(ann, currentOpenCase.slug, ann._rarityIndex) + '</div>' +
              '<div class="rb-info"><b>' + esc(won.name || 'Skin') + '</b><small>' + esc(r) + '</small></div></div>';
          }
          if (data.rareAnim) {
            if (TollySFX.rare) TollySFX.rare();
            if (window.triggerRareAnimation) window.triggerRareAnimation(won.name, won.rarity);
          } else if (TollySFX.win) TollySFX.win();
          btn.disabled = false;
        }, 3300);
      } catch (e) {
        if (spinTimer) { clearInterval(spinTimer); spinTimer = null; }
        btn.disabled = false;
        alert('Ошибка: ' + e.message);
      }
    };
  }

  /* 5. Вкладки профиля (если не добавил effects.js) */
  function injectProfileTabs() {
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
      '</div><div id="pfTabBody"></div></div>';
    body.appendChild(wrap);
    wrap.querySelectorAll('#pfTabs button').forEach(b => {
      b.onclick = () => {
        wrap.querySelectorAll('#pfTabs button').forEach(x => x.classList.remove('active'));
        b.classList.add('active');
        renderPatchProfileTab(b.dataset.tab);
      };
    });
    renderPatchProfileTab('promo');
  }

  function renderPatchProfileTab(tab) {
    const box = document.getElementById('pfTabBody');
    if (!box) return;
    if (tab === 'promo') {
      box.innerHTML = '<label class="dep-label">Промокод</label><div class="dep-custom"><input id="pPromo" placeholder="TOLLY2025" style="text-transform:uppercase"></div><button class="dep-cta" id="pPromoBtn">Активировать</button>';
      box.querySelector('#pPromoBtn').onclick = async () => {
        const code = box.querySelector('#pPromo').value.trim();
        if (!code) return;
        try { const d = await api('/api/promo/redeem-v2', 'POST', { code }); refreshMe(); alert('Активировано! +' + (d.points || 0) + ' pts, +' + (d.stars || 0) + ' stars'); }
        catch (e) { alert('Ошибка: ' + e.message); }
      };
      return;
    }
    if (tab === 'daily') {
      box.innerHTML = 'Загрузка...';
      api('/api/daily/status').then(d => {
        box.innerHTML = '<div class="admin-row"><b>Стрик: ' + (d.streak || 0) + '</b><span>День ' + (d.preview ? d.preview.day : 1) + '/7</span></div>' +
          (d.canClaim ? '<button class="dep-cta" id="pDailyBtn">Забрать бонус</button>' : '<p class="small">Через ' + Math.ceil(d.wait / 3600) + ' ч</p>');
        const b = document.getElementById('pDailyBtn');
        if (b) b.onclick = async () => {
          try { const r = await api('/api/daily/claim', 'POST', {}); refreshMe(); alert('+' + r.reward.points + ' pts'); renderPatchProfileTab('daily'); }
          catch (e) { alert(e.message); }
        };
      }).catch(e => box.innerHTML = '<p class="lose">' + e.message + '</p>');
      return;
    }
    if (tab === 'wheel') {
      box.innerHTML = 'Загрузка...';
      api('/api/wheel/status').then(d => {
        box.innerHTML = (d.canSpin ? '<button class="dep-cta" id="pWheelBtn">Крутить колесо</button>' : '<p class="small">Кулдаун: ' + Math.ceil(d.wait / 3600) + ' ч</p>') +
          '<div id="pWheelRes" class="small" style="margin-top:8px"></div>';
        const b = document.getElementById('pWheelBtn');
        if (b) b.onclick = async () => {
          b.disabled = true;
          try {
            const r = await api('/api/wheel/spin', 'POST', {});
            document.getElementById('pWheelRes').innerHTML = 'Приз: <b>' + r.label + '</b>';
            refreshMe();
          } catch (e) { alert(e.message); b.disabled = false; }
        };
      }).catch(e => box.innerHTML = '<p class="lose">' + e.message + '</p>');
      return;
    }
    if (tab === 'battle') {
      Promise.all([api('/api/battle/queue').catch(() => ({})), api('/api/public/cases').catch(() => ({ cases: [] }))]).then(([q, cs]) => {
        const opts = (cs.cases || []).filter(c => c.slug !== 'free24').map(c => '<option value="' + c.slug + '">' + esc(c.name) + ' — ' + c.price_points + ' pts</option>').join('');
        box.innerHTML = q.inQueue
          ? '<p class="small">Ты в очереди.</p><button class="dep-cta" id="pBtLeave">Отменить</button>'
          : '<select id="pBtCase" style="width:100%;margin-bottom:8px;background:#05090f;color:#fff;padding:8px;border-radius:8px">' + opts + '</select>' +
            '<button class="dep-cta" id="pBtJoin">В бой</button>';
        const jb = document.getElementById('pBtJoin'), lb = document.getElementById('pBtLeave');
        if (jb) jb.onclick = async () => {
          const sel = document.getElementById('pBtCase');
          const c = (cs.cases || []).find(x => x.slug === sel.value);
          if (!c) return;
          try { const r = await api('/api/battle/join', 'POST', { caseSlug: c.slug, currency: 'points', bet: c.price_points }); refreshMe(); alert(r.status === 'waiting' ? 'В очереди' : (r.youWin ? 'Победа!' : 'Проигрыш')); }
          catch (e) { alert(e.message); }
        };
        if (lb) lb.onclick = async () => { await api('/api/battle/leave', 'POST', {}); refreshMe(); renderPatchProfileTab('battle'); };
      }).catch(e => box.innerHTML = '<p class="lose">' + e.message + '</p>');
      return;
    }
    if (tab === 'contract') {
      api('/api/inventory').then(inv => {
        const items = (inv.items || []).filter(x => x.status === 'owned' && !x.locked_reason);
        if (items.length < 2) { box.innerHTML = '<p class="small">Нужно минимум 2 скина</p>'; return; }
        box.innerHTML = items.map(it => '<label class="admin-row" style="margin-bottom:4px"><input type="checkbox" class="pCtChk" value="' + it.id + '"> <span style="flex:1">' + esc(it.name) + '</span><b>' + it.price_points + ' pts</b></label>').join('') +
          '<button class="dep-cta" id="pCtBtn">Создать контракт</button>';
        document.getElementById('pCtBtn').onclick = async () => {
          const ids = Array.from(box.querySelectorAll('.pCtChk:checked')).map(x => Number(x.value));
          if (ids.length < 2) return alert('Выбери 2–10');
          try { const r = await api('/api/contracts/create', 'POST', { itemIds: ids }); alert('Получено: ' + r.chosen.name); refreshMe(); renderPatchProfileTab('contract'); }
          catch (e) { alert(e.message); }
        };
      }).catch(e => box.innerHTML = '<p class="lose">' + e.message + '</p>');
      return;
    }
    if (tab === 'author') {
      box.innerHTML = '<input id="pAuth" placeholder="AUTHOR2025" style="width:100%;padding:8px;margin-bottom:8px;background:#05090f;color:#fff;border-radius:8px"><button class="dep-cta" id="pAuthBtn">Привязать</button>';
      document.getElementById('pAuthBtn').onclick = async () => {
        const code = document.getElementById('pAuth').value.trim();
        if (!code) return;
        try { await api('/api/author-code/redeem', 'POST', { code }); alert('Привязано'); }
        catch (e) { alert(e.message); }
      };
      return;
    }
    if (tab === 'free24') {
      api('/api/free24/status').then(d => {
        box.innerHTML = '<div class="small">Рефов: ' + d.conditions.refs.have + ' / ' + d.conditions.refs.required + '<br>Подписка: ' + (d.conditions.channel.subscribed ? '✅' : '❌') + '</div>';
      }).catch(e => box.innerHTML = '<p class="lose">' + e.message + '</p>');
    }
  }

  /* Наблюдатели за модалками */
  const mo = new MutationObserver(() => {
    patchCaseOpen();
    injectProfileTabs();
  });
  mo.observe(document.body, { childList: true, subtree: true });

  /* Первичная привязка игр */
  setTimeout(() => {
    bindGameTabs();
    bindPlayBtn();
    window.renderGameParams();
    syncAdminBtn();
    injectProfileTabs();
  }, 800);
  setInterval(() => {
    bindGameTabs();
    bindPlayBtn();
    patchCaseOpen();
    injectProfileTabs();
  }, 1500);
})();