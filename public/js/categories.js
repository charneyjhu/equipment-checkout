// Drag-to-reorder for Admin > Manage categories (mouse, touch and pen via pointer events).
// The order is saved as soon as a row is dropped. The up/down buttons are the no-JS fallback.
(function () {
  const body = document.getElementById('cat-rows');
  if (!body) return;
  const status = document.getElementById('cat-status');
  let dragging = null;

  const say = (text, bad) => {
    if (!status) return;
    status.textContent = text;
    status.classList.toggle('bad', !!bad);
  };
  const rows = () => Array.from(body.querySelectorAll('tr[data-id]'));

  // The disabled state of the arrow buttons follows the new order.
  const refreshArrows = () => {
    const all = rows();
    all.forEach((tr, i) => {
      const [up, down] = tr.querySelectorAll('.cat-order-col button');
      if (up) up.disabled = i === 0;
      if (down) down.disabled = i === all.length - 1;
    });
  };

  const save = () => {
    const order = rows().map((tr) => tr.dataset.id).join(',');
    say('Saving…');
    fetch(body.dataset.orderUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ order }),
      credentials: 'same-origin',
    })
      .then((r) => (r.ok ? say('Order saved.') : say("Couldn't save the order. Reload and try again.", true)))
      .catch(() => say("Couldn't save the order. Check your connection and try again.", true));
  };

  body.addEventListener('pointerdown', (e) => {
    const handle = e.target.closest('.drag-handle');
    if (!handle || (e.pointerType === 'mouse' && e.button !== 0)) return;
    dragging = { row: handle.closest('tr'), before: rows().map((tr) => tr.dataset.id).join(',') };
    dragging.row.classList.add('dragging');
    handle.setPointerCapture(e.pointerId);
    e.preventDefault();
  });

  body.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    // Put the dragged row before the first other row whose midpoint is below the pointer.
    const others = rows().filter((tr) => tr !== dragging.row);
    const next = others.find((tr) => {
      const r = tr.getBoundingClientRect();
      return e.clientY < r.top + r.height / 2;
    });
    const wantBefore = next || null;
    if (dragging.row.nextElementSibling !== wantBefore) body.insertBefore(dragging.row, wantBefore);
  });

  const finish = () => {
    if (!dragging) return;
    const { row, before } = dragging;
    dragging = null;
    row.classList.remove('dragging');
    refreshArrows();
    if (rows().map((tr) => tr.dataset.id).join(',') !== before) save();
  };
  body.addEventListener('pointerup', finish);
  body.addEventListener('pointercancel', finish);
})();
