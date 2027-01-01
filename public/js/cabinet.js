/* Личный кабинет: промокоды и коды авторов */
(function () {
  const ERR = {
    empty: 'Введите код', not_found: 'Такого кода нет', expired: 'Срок действия кода истёк',
    already_used: 'Вы уже активировали этот код', limit_reached: 'Активации закончились',
    need_deposit: 'Код доступен после пополнения баланса', too_many: 'Подождите минуту',
    self_code: 'Нельзя ввести собственный код', already_yours: 'Этот код уже активен',
    cooldown: 'Сменить автора можно раз в 30 дней', bad_code: 'Код: 3–32 символа, латиница, цифры, _ или -',
    code_exists: 'Такой код уже есть', owner_not_found: 'Пользователь не найден (он должен хоть раз открыть приложение)',
    owner_has_code: 'У этого автора уже есть код'
  };
  const text = e => ERR[e.message] || 'Ошибка: ' + e.message;
  const $ = id => document.getElementById(id);
  let prefill = {};

  const field = (id, placeholder) =>
    '<div style="display:flex;gap:8px"><input id="' + id + '" maxlength="32" placeholder="' + placeholder + '" autocomplete="off" ' +
    'style="flex:1;min-width:0;padding:10px;border-radius:10px;border:1px solid var(--border);background:#05090f;color:#fff;text-transform:uppercase">' +
    '<button class="dep-tab active" id="' + id + 'Btn">Применить</button></div>' +
    '<p class="small" id="' + id + 'Msg" role="status" style="margin:8px 0 0"></p>';

  function bind(id, send) {
    const input = $(id), btn = $(id + 'Btn'), msg = $(id + 'Msg');
    const go = async () => {
      const code = input.value.trim().toUpperCase();
      if (!code) { msg.textContent = ERR.empty; return; }
      btn.disabled = true;
      try { msg.textContent = await send(code); input.value = ''; await refreshMe(); }
      catch (e) { msg.textContent = text(e); }
      btn.disabled = false;
    };
    btn.onclick = go;
    input.onkeydown = e => { if (e.key === 'Enter') go(); };
  }

  async function authorStatus() {
    const box = $('authorInfo');
    if (!box) return;
    try {
      const d = await api('/api/author/me');
      let html = d.supporting
        ? 'Вы поддерживаете автора <b>' + esc(d.supporting) + '</b>.' +
          (d.nextChangeAt > Date.now() / 1000 ? ' Сменить можно с ' + new Date(d.nextChangeAt * 1000).toLocaleDateString('ru-RU') + '.' : '')
        : 'Автор получит 5% от ваших пополнений в Stars. Сменить его можно раз в 30 дней.';
      const link = d.own && d.bot ? 'https://t.me/' + d.bot + '?start=author_' + d.own.code : '';
      if (d.own) html += '<br><br>Ваш код: <b>' + esc(d.own.code) + '</b><br>Подписчиков: ' + d.own.supporters + ' · Заработано: ' + d.own.total_stars + ' ⭐' +
        (link ? '<br><button class="dep-tab" id="authorCopy">Скопировать ссылку</button>' : '');
      box.innerHTML = html;
      if (link) $('authorCopy').onclick = async () => {
        try { await navigator.clipboard.writeText(link); $('authorCopy').textContent = 'Скопировано'; }
        catch { $('authorCopy').textContent = link; }
      };
    } catch (e) { box.textContent = text(e); }
  }

  function mount() {
    if (!$('cabinetCodes')) return;
    $('cabinetCodes').innerHTML =
      '<div class="profile-section"><h4>🎟 Промокод</h4>' + field('cabPromo', 'Промокод') + '</div>' +
      '<div class="profile-section"><h4>✍️ Код автора</h4><div class="small" id="authorInfo" style="margin-bottom:10px">Загрузка…</div>' + field('cabAuthor', 'Код автора') + '</div>';
    bind('cabPromo', async code => {
      const d = await api('/api/promo/redeem-v2', 'POST', { code });
      return 'Получено: ' + [d.stars && d.stars + ' ⭐', d.points && d.points + ' pts', d.item && d.item.name].filter(Boolean).join(', ');
    });
    bind('cabAuthor', async code => {
      await api('/api/author-code/redeem', 'POST', { code });
      await authorStatus();
      return 'Код активирован';
    });
    if (prefill.promo) $('cabPromo').value = prefill.promo;
    if (prefill.author) $('cabAuthor').value = prefill.author;
    prefill = {};
    authorStatus();
  }

  /* Ссылки ?start=promo_CODE и ?start=author_CODE: код подставляется, игрок подтверждает сам */
  function fromLink() {
    const app = window.Telegram && window.Telegram.WebApp;
    const param = (app && app.initDataUnsafe && app.initDataUnsafe.start_param) || new URLSearchParams(location.search).get('startapp') || '';
    const m = /^(promo|author)_([A-Za-z0-9_-]{3,32})$/.exec(param);
    if (!m) return;
    prefill[m[1]] = m[2].toUpperCase();
    openProfileModal();
  }

  async function adminAuthors(box) {
    const d = await api('/api/admin/author-codes');
    box.innerHTML = '<div class="admin-card"><h3>Новый код автора</h3><div class="admin-row">' +
      '<input id="na_code" placeholder="CODE"><input id="na_owner" placeholder="@username или Telegram ID"><button id="na_add">Создать</button></div>' +
      '<h3 style="margin-top:20px">Список</h3>' +
      (d.rows.map(r => '<div class="admin-row"><span>' + esc(r.code) + ' · ' + esc(r.owner_username || '#' + r.owner_user_id) + ' · ' + r.supporters + ' чел. · ' + r.total_stars + ' ⭐</span>' +
        '<button class="danger" data-del="' + r.id + '">Удалить</button></div>').join('') || '<p class="small">Пока нет кодов</p>') + '</div>';
    const run = async fn => { try { await fn(); await adminAuthors(box); } catch (e) { toast(text(e)); } };
    $('na_add').onclick = () => run(() => api('/api/admin/author-code', 'POST', { code: $('na_code').value, owner: $('na_owner').value }));
    box.querySelectorAll('[data-del]').forEach(b => b.onclick = () => run(() => api('/api/admin/author-code/' + b.dataset.del, 'DELETE')));
  }

  window.Cabinet = { mount, fromLink, adminAuthors };
})();
