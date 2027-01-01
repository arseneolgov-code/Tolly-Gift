/* Tolly Gift — 3D-кейсы (Three.js) + редкая анимация 1/100 */
(function () {
  function pickColor(card) {
    const title = card ? (card.querySelector('.case-name')?.textContent || '') : '';
    const slug = (card?.dataset?.slug || '') + ' ' + title;
    if (/elite|vip|onyx|black|ring/i.test(slug)) return 0xa855f7;   // фиолетовый
    if (/winter|space|gem|magic/i.test(slug)) return 0x22d3ee;      // бирюзовый
    if (/hell|18plus|arm|cap/i.test(slug)) return 0xef4444;         // красный
    if (/money|gold|fortune|oscar/i.test(slug)) return 0xffb800;    // золотой
    if (/pepe|kitty|peach/i.test(slug)) return 0x10b981;            // зелёный
    return 0xff7a00;                                                 // оранжевый
  }

  function render3DCase(canvas, colorHex) {
    if (!window.THREE || !canvas) return;
    const w = canvas.clientWidth || 240;
    const h = canvas.clientHeight || 170;

    const renderer = new THREE.WebGLRenderer({ canvas: canvas, alpha: true, antialias: true });
    renderer.setSize(w, h, false);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, w / h, 0.1, 100);
    camera.position.set(0, 1.6, 4.7);
    camera.lookAt(0, 0, 0);

    scene.add(new THREE.AmbientLight(0xffffff, 0.75));

    const keyLight = new THREE.PointLight(colorHex, 2.4, 14);
    keyLight.position.set(2.5, 3.5, 3.5);
    scene.add(keyLight);

    const rimLight = new THREE.PointLight(0x22d3ee, 1.5, 14);
    rimLight.position.set(-3, 1.2, -2);
    scene.add(rimLight);

    const group = new THREE.Group();
    scene.add(group);

    // Корпус
    const bodyGeo = new THREE.BoxGeometry(1.6, 1.1, 1.1);
    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0x1b303a, metalness: 0.78, roughness: 0.32
    });
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    group.add(body);

    // Светящиеся рёбра
    const edges = new THREE.EdgesGeometry(bodyGeo);
    const line = new THREE.LineSegments(
      edges,
      new THREE.LineBasicMaterial({ color: colorHex })
    );
    group.add(line);

    // Замок
    const lockGeo = new THREE.BoxGeometry(0.36, 0.36, 0.2);
    const lockMat = new THREE.MeshStandardMaterial({
      color: colorHex, metalness: 0.95, roughness: 0.15,
      emissive: colorHex, emissiveIntensity: 0.75
    });
    const lock = new THREE.Mesh(lockGeo, lockMat);
    lock.position.set(0, 0.1, 0.63);
    group.add(lock);

    // Парящее ядро
    const coreGeo = new THREE.OctahedronGeometry(0.27, 0);
    const coreMat = new THREE.MeshStandardMaterial({
      color: 0xffffff, emissive: colorHex, emissiveIntensity: 1.25,
      metalness: 0.4, roughness: 0.2
    });
    const core = new THREE.Mesh(coreGeo, coreMat);
    core.position.set(0, 0.98, 0);
    group.add(core);

    let t = 0;
    function animate() {
      requestAnimationFrame(animate);
      t += 0.016;
      group.rotation.y = Math.sin(t * 0.8) * 0.5 + t * 0.25;
      group.rotation.x = Math.sin(t * 0.6) * 0.1;
      group.position.y = Math.sin(t * 1.6) * 0.07;
      core.rotation.y += 0.035;
      core.rotation.x += 0.015;
      core.position.y = 0.98 + Math.sin(t * 3) * 0.06;
      renderer.render(scene, camera);
    }
    animate();
  }

  function initAll3DCases() {
    if (!window.THREE) return;
    document.querySelectorAll('.case-stage').forEach(function (stage) {
      let canvas = stage.querySelector('canvas');
      if (!canvas) {
        // Если в шаблоне только эмодзи — создаём canvas сами
        canvas = document.createElement('canvas');
        stage.appendChild(canvas);
      }
      if (canvas.dataset.threeInited) return;
      canvas.dataset.threeInited = '1';
      const card = stage.closest('.case-card');
      render3DCase(canvas, pickColor(card));
    });
  }

  window.TollyCases3D = {
    initAll: initAll3DCases
  };

  // Редкая анимация 1/100
  window.triggerRareAnimation = function (itemName, rarity) {
    let overlay = document.getElementById('rareOverlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'rareOverlay';
      overlay.innerHTML =
        '<div class="rare-title">🔥 RARE 1/100 DROP! 🔥</div>' +
        '<div class="rare-sub" id="rareItemName"></div>';
      document.body.appendChild(overlay);
    }
    const nameEl = document.getElementById('rareItemName');
    if (nameEl) {
      nameEl.textContent = (itemName || '') + (rarity ? ' · ' + rarity.toUpperCase() : '');
    }

    overlay.classList.remove('show');
    void overlay.offsetWidth;
    overlay.classList.add('show');

    const app = document.querySelector('.app');
    if (app) {
      app.classList.add('shake');
      setTimeout(function () { app.classList.remove('shake'); }, 500);
    }

    // Частицы
    const colors = ['#ffb800', '#ff7a00', '#a855f7', '#22d3ee', '#ec4899', '#10b981'];
    for (let i = 0; i < 64; i++) {
      (function () {
        const p = document.createElement('div');
        p.className = 'rare-particle';
        const col = colors[Math.floor(Math.random() * colors.length)];
        p.style.background = col;
        p.style.color = col;
        p.style.left = '50%';
        p.style.top = '50%';
        document.body.appendChild(p);

        const ang = Math.random() * Math.PI * 2;
        const dist = 120 + Math.random() * 420;
        const dx = Math.cos(ang) * dist;
        const dy = Math.sin(ang) * dist;

        p.animate(
          [
            { transform: 'translate(-50%, -50%) scale(1)', opacity: 1 },
            { transform: 'translate(calc(-50% + ' + dx + 'px), calc(-50% + ' + dy + 'px)) scale(0)', opacity: 0 }
          ],
          { duration: 1000 + Math.random() * 700, easing: 'cubic-bezier(.1,.8,.3,1)' }
        );
        setTimeout(function () { p.remove(); }, 1800);
      })();
    }

    setTimeout(function () { overlay.classList.remove('show'); }, 1700);
  };

  // Автозапуск при появлении карточек в DOM
  let scheduled = false;
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(function () {
      scheduled = false;
      initAll3DCases();
    });
  }

  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
  setTimeout(initAll3DCases, 500);
})();