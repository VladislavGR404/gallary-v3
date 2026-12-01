(() => {
  const gallery = document.querySelector('.gallery');
  const cards = Array.from(document.querySelectorAll('.photo-card'));
  const status = document.querySelector('.deal-status');
  const dealRadio = document.getElementById('mode-deal');

  const LIKE_THRESHOLD = 42;      // px of horizontal drag to show the verdict badge
  const THROW_IMPULSE = 260;      // projected px of momentum needed to throw
  const THROW_PULL = 130;         // or a solid slow pull, px
  const DEAD_ZONE = 10;           // ignore micro-jerk on release
  const TAP_ZONE = 24;            // a tap on a duel card, px
  const FLIGHT = 620;             // ms of momentum carried into the throw
  const VEL_WINDOW = 90;          // velocity sampling window, ms
  const STORAGE_KEY = 'ivi-gallery-deck-v2';

  let drag = null;
  let dealing = 0; // cards still flying in
  // phase: 'collect' — свайпаем стопку и собираем колоду из лайков,
  //        'versus' — дуэли из колоды: карточка 1 vs карточка 2,
  //        'final' — победитель определён
  let phase = 'collect';
  const liked = new Set();    // колода: карточки, свайпнутые вправо при сборе
  const disliked = new Set(); // отброшенные при сборе
  let queue = [];             // карточки колоды, ждущие своей дуэли
  let duelLeft = null;
  let duelRight = null;
  const dealAnims = new Map();

  const isDeal = () => dealRadio.checked;
  const remaining = () => cards.filter(c => !c.classList.contains('thrown'));
  const byTitle = t => cards.find(c => c.dataset.title === t);

  // ---------- persistence ----------

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        phase,
        liked: [...liked].map(c => c.dataset.title),
        disliked: [...disliked].map(c => c.dataset.title),
        queue: queue.map(c => c.dataset.title),
        left: duelLeft && duelLeft.dataset.title,
        right: duelRight && duelRight.dataset.title,
      }));
    } catch (e) { /* storage unavailable — play without saving */ }
  }

  function loadState() {
    try {
      const s = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (!s || !s.phase) return;
      phase = s.phase;
      (s.liked || []).forEach(t => { const c = byTitle(t); if (c) liked.add(c); });
      (s.disliked || []).forEach(t => { const c = byTitle(t); if (c) disliked.add(c); });
      queue = (s.queue || []).map(byTitle).filter(Boolean);
      duelLeft = s.left ? byTitle(s.left) : null;
      duelRight = s.right ? byTitle(s.right) : null;
    } catch (e) { /* corrupted state — start fresh */ }
  }

  function cancelDealAnims() {
    dealAnims.forEach(anim => anim.cancel());
    dealAnims.clear();
    dealing = 0;
  }

  function resetCard(c) {
    c.classList.remove(
      'dragging', 'like', 'dislike', 'thrown',
      'vs-left', 'vs-right', 'out-of-play', 'liked', 'rejected'
    );
    c.style.transform = '';
    c.style.transition = '';
    c.style.opacity = '';
  }

  function dealCards(list) {
    const vmax = Math.max(window.innerWidth, window.innerHeight) * 1.45;
    list.forEach((card, idx) => {
      const i = idx + 1;
      const a = (i * 137.5 * Math.PI) / 180;
      const startX = Math.cos(a) * vmax;
      const startY = Math.sin(a) * vmax;
      const startRot = Math.sin(a) * 60;
      const end = `rotate(${(i - 18) * 0.4}deg) translateY(${(i - 18) * -0.6}px)`;
      dealing++;
      const anim = card.animate(
        [
          { transform: `translate(${startX}px, ${startY}px) rotate(${startRot}deg)` },
          { transform: end },
        ],
        { duration: 650, delay: i * 40, easing: 'cubic-bezier(0.22, 0.61, 0.36, 1)', fill: 'both' }
      );
      dealAnims.set(card, anim);
      anim.onfinish = () => {
        anim.cancel();
        dealAnims.delete(card);
        dealing--;
      };
    });
  }

  // ---------- phase 1: collect the deck ----------

  function startCollect() {
    cancelDealAnims();
    gallery.classList.remove('chosen', 'versus');
    cards.forEach(c => {
      resetCard(c);
      // уже разобранные при сборе карточки больше не участвуют
      if (liked.has(c) || disliked.has(c)) c.classList.add('thrown');
    });
    const rest = remaining();
    status.textContent = `Собираем колоду · свайп вправо — в колоду, влево — мимо · в колоде: ${liked.size} · осталось: ${rest.length}`;
    dealCards(rest);
  }

  function throwCard(card, vx, vy, dxHint) {
    const minSpeed = 0.55; // px/ms
    if (Math.abs(vx) < minSpeed) vx = (dxHint >= 0 ? 1 : -1) * minSpeed;
    const flight = FLIGHT; // ms of momentum carried into the throw
    let tx = vx * flight;
    let ty = vy * flight;
    const mag = Math.hypot(tx, ty);
    const maxMag = Math.max(window.innerWidth, window.innerHeight) * 1.3;
    const scale = mag < THROW_IMPULSE ? THROW_IMPULSE / mag : mag > maxMag ? maxMag / mag : 1;
    tx *= scale;
    ty *= scale;

    const dur = Math.min(500 + mag * 0.15, 850);
    const rot = Math.sign(tx) * Math.min(14 + mag * 0.02, 42);

    card.classList.add('thrown');
    card.style.transition = `transform ${dur}ms cubic-bezier(0.2, 0.7, 0.3, 1), opacity 0.4s ease ${dur * 0.35}ms`;
    card.style.transform = `translate(${tx}px, ${ty}px) rotate(${rot}deg)`;
    card.style.opacity = '0';

    const verdict = tx > 0 ? 'Лайк' : 'Дизлайк';
    if (verdict === 'Лайк') {
      liked.add(card);
      disliked.delete(card);
    } else {
      disliked.add(card);
      liked.delete(card);
    }
    saveState();

    const rest = remaining();
    if (phase === 'collect' && rest.length === 0) {
      if (liked.size >= 2) {
        status.textContent = `Колода собрана: ${liked.size} постеров. Тасуем и начинаем дуэли…`;
        setTimeout(startVersus, 900);
      } else {
        status.textContent = 'Для дуэлей нужно хотя бы 2 лайка. Стопка раздаётся заново…';
        setTimeout(() => {
          liked.clear();
          disliked.clear();
          renderCollection();
          saveState();
          startCollect();
        }, 2200);
      }
    } else {
      status.textContent = `${verdict}: ${card.dataset.title || '—'} · в колоде: ${liked.size} · осталось: ${rest.length}`;
    }
  }

  // ---------- phase 2: duels from the deck ----------

  function shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function updateDuelStatus() {
    status.textContent = queue.length
      ? `Карточка 1 vs карточка 2 — тапните ту, которую оставить · ждут дуэли: ${queue.length}`
      : 'Последняя пара — выберите победителя колоды';
  }

  function showVersus() {
    gallery.classList.remove('chosen');
    gallery.classList.add('versus');
    cards.forEach(c => {
      resetCard(c);
      if (c !== duelLeft && c !== duelRight) c.classList.add('out-of-play');
    });
    if (duelLeft) duelLeft.classList.add('vs-left');
    if (duelRight) duelRight.classList.add('vs-right');
    updateDuelStatus();
  }

  function startVersus() {
    phase = 'versus';
    queue = shuffle([...liked]);
    duelLeft = queue.shift();
    duelRight = queue.shift();
    saveState();
    showVersus();
  }

  function flyIn(card) {
    const w = Math.max(window.innerWidth, window.innerHeight) * 0.8;
    const anim = card.animate(
      [
        { transform: `translate(${w}px, 24px) rotate(24deg)`, opacity: 0 },
        { transform: 'translate(120px, 0) rotate(4deg)', opacity: 1 },
      ],
      { duration: 450, easing: 'cubic-bezier(0.22, 0.61, 0.36, 1)', fill: 'both' }
    );
    anim.onfinish = () => anim.cancel();
  }

  function flyAway(card, dir) {
    card.classList.add('thrown');
    card.style.transition = 'transform 0.55s cubic-bezier(0.2, 0.7, 0.3, 1), opacity 0.4s ease 0.15s';
    card.style.transform = `translate(${dir * window.innerWidth}px, 60px) rotate(${dir * 28}deg)`;
    card.style.opacity = '0';
  }

  function chooseDuel(picked) {
    if (phase !== 'versus') return;
    const other = picked === duelLeft ? duelRight : duelLeft;
    if (!other || (picked !== duelLeft && picked !== duelRight)) return;

    // проигравший улетает в противоположную от победителя сторону
    flyAway(other, picked === duelLeft ? 1 : -1);

    // победитель переходит в левый слот и ждёт следующего соперника
    picked.classList.remove('vs-right');
    picked.classList.add('vs-left');
    duelLeft = picked;
    duelRight = null;

    const next = queue.shift();
    if (next) {
      duelRight = next;
      resetCard(next); // вынимаем из колоды: снимает out-of-play и inline-стили
      setTimeout(() => {
        next.classList.add('vs-right');
        flyIn(next);
      }, 280);
      updateDuelStatus();
    } else {
      finishVersus(picked);
    }
    saveState();
  }

  function finishVersus(winner) {
    phase = 'final';
    duelLeft = winner;
    duelRight = null;
    queue = [];
    cards.forEach(c => {
      resetCard(c);
      if (c !== winner) c.classList.add('out-of-play');
    });
    gallery.classList.remove('versus');
    gallery.classList.add('chosen');
    renderCollection();
    status.textContent = `Победитель колоды: ${winner.dataset.title || '—'} · в колоде было ${liked.size} постеров`;
    saveState();
  }

  function showFinal() {
    gallery.classList.remove('versus');
    gallery.classList.add('chosen');
    cards.forEach(c => {
      resetCard(c);
      if (c !== duelLeft) c.classList.add('out-of-play');
    });
    status.textContent = duelLeft
      ? `Победитель колоды: ${duelLeft.dataset.title || '—'} · в колоде было ${liked.size} постеров`
      : '';
  }

  // ---------- collection panel ----------

  function renderCollection() {
    const box = document.querySelector('.collection');
    box.innerHTML = '';
    liked.forEach(card => {
      const item = document.createElement('div');
      item.className = 'collection-item';
      item.title = card.dataset.title || '';
      const img = document.createElement('img');
      img.src = card.querySelector('img').src;
      img.alt = card.dataset.title || '';
      item.appendChild(img);
      box.appendChild(item);
    });
  }

  // ---------- drag & throw ----------

  document.querySelectorAll('.mode-radio').forEach(r =>
    r.addEventListener('change', () => {
      cancelDealAnims();
      if (dealRadio.checked) {
        if (phase === 'versus' && duelLeft && duelRight) showVersus();
        else if (phase === 'final' && duelLeft) showFinal();
        else startCollect();
      }
    })
  );

  gallery.addEventListener('pointerdown', e => {
    if (!isDeal() || dealing > 0 || gallery.classList.contains('chosen')) return;
    const card = e.target.closest('.photo-card');
    if (!card || card.classList.contains('thrown') || card.classList.contains('out-of-play')) return;
    if (phase === 'collect') {
      const rem = remaining();
      if (rem[rem.length - 1] !== card) return; // interact only with the top card
    }
    drag = {
      card,
      startX: e.clientX,
      startY: e.clientY,
      samples: [{ x: e.clientX, y: e.clientY, t: performance.now() }],
    };
    card.classList.add('dragging');
    card.setPointerCapture(e.pointerId);
  });

  gallery.addEventListener('pointermove', e => {
    if (!drag) return;
    const { card } = drag;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    const now = performance.now();
    drag.samples.push({ x: e.clientX, y: e.clientY, t: now });
    while (drag.samples.length > 2 && now - drag.samples[0].t > VEL_WINDOW) {
      drag.samples.shift();
    }

    card.style.transition = 'none';
    card.style.transform = `translate(${dx}px, ${dy}px) rotate(${dx * 0.08}deg)`;

    if (phase === 'collect') {
      card.classList.toggle('like', dx > LIKE_THRESHOLD);
      card.classList.toggle('dislike', dx < -LIKE_THRESHOLD);
    }
  });

  function endDrag(e) {
    if (!drag) return;
    const { card, startX, startY, samples } = drag;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    drag = null;
    card.classList.remove('dragging');

    // velocity over the sampling window, px/ms — stable against micro-spikes
    const first = samples[0];
    const last = { x: e.clientX, y: e.clientY, t: performance.now() };
    const vt = Math.max(last.t - first.t, 1);
    const vx = (last.x - first.x) / vt;
    const vy = (last.y - first.y) / vt;

    const moved = Math.hypot(dx, dy);

    if (phase === 'versus') {
      // в дуэлях выбор — тап по карточке, которую оставляем
      card.classList.remove('like', 'dislike');
      card.style.transition = 'transform 0.35s cubic-bezier(0.22, 0.61, 0.36, 1)';
      card.style.transform = '';
      if (moved < TAP_ZONE) chooseDuel(card);
      return;
    }

    const projected = dx + vx * FLIGHT; // where the momentum would carry the card

    if (moved < DEAD_ZONE || (Math.abs(projected) < THROW_IMPULSE && Math.abs(dx) < THROW_PULL)) {
      card.classList.remove('like', 'dislike');
      card.style.transition = 'transform 0.35s cubic-bezier(0.22, 0.61, 0.36, 1)';
      card.style.transform = '';
    } else {
      throwCard(card, vx, vy, dx);
    }
  }

  gallery.addEventListener('pointerup', endDrag);
  gallery.addEventListener('pointercancel', endDrag);

  // ---------- reset & init ----------

  document.querySelector('.reset-btn').addEventListener('click', () => {
    liked.clear();
    disliked.clear();
    queue = [];
    duelLeft = null;
    duelRight = null;
    phase = 'collect';
    try { localStorage.removeItem(STORAGE_KEY); } catch (e) {}
    renderCollection();
    startCollect();
  });

  loadState();
  renderCollection();
  if (isDeal()) {
    if (phase === 'versus' && duelLeft && duelRight) showVersus();
    else if (phase === 'final' && duelLeft) showFinal();
    else {
      phase = 'collect';
      startCollect();
    }
  }
})();
