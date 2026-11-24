// Inventory checklist: tap to mark present, ⚠ to report problems. Saves each change
// immediately and polls so several staff can work on the same check.
(function () {
  const cfg = window.INV;
  const state = cfg.checks; // key -> check
  const pending = new Set(); // keys with a save in flight
  const rows = [...document.querySelectorAll('.inv-row')];
  const byKey = new Map(rows.map((li) => [li.dataset.key, li]));
  const toast = document.getElementById('inv-toast');
  let activeTab = '';

  function showToast(msg, isError) {
    toast.textContent = msg;
    toast.className = 'show' + (isError ? ' error' : '');
    clearTimeout(showToast.t);
    showToast.t = setTimeout(() => (toast.className = ''), isError ? 6000 : 1800);
  }

  function statusText(c, li) {
    if (!c) return '';
    if (c.status === 'issue') {
      const parts = [cfg.labels[c.issue_type] || 'Issue'];
      if (c.missing_components && c.missing_components.length) parts.push('missing: ' + c.missing_components.join(', '));
      if (c.note) parts.push(c.note);
      return '⚠ ' + parts.join(' · ');
    }
    const who = c.checked_by_name ? ` · ${c.checked_by_name}` : '';
    if (li.dataset.kind === 'bulk' && c.counted != null) {
      const exp = Number(li.dataset.expected);
      return `✓ Counted ${c.counted}${c.counted < exp ? ` (${exp - c.counted} short!)` : ''}${who}`;
    }
    return '✓ Present' + who;
  }

  function paint(li) {
    const c = state[li.dataset.key];
    li.classList.toggle('done', !!c && c.status === 'present');
    li.classList.toggle('issue', !!c && c.status === 'issue');
    li.querySelector('.inv-tap').setAttribute('aria-pressed', c && c.status === 'present' ? 'true' : 'false');
    li.querySelector('.inv-status').textContent = statusText(c, li);
    const count = li.querySelector('.inv-count');
    if (count && document.activeElement !== count) count.value = c && c.counted != null ? c.counted : '';
  }

  function progress() {
    const checkable = rows.filter((li) => !li.classList.contains('out'));
    const done = checkable.filter((li) => state[li.dataset.key]).length;
    document.getElementById('inv-bar').style.width = checkable.length ? `${(done / checkable.length) * 100}%` : '100%';
    document.getElementById('inv-progress-text').textContent = `${done} of ${checkable.length} checked`;
    document.querySelectorAll('.inv-tabs button').forEach((b) => {
      const left = checkable.filter((li) => !state[li.dataset.key] && (!b.dataset.tab || li.closest('.inv-room').dataset.location === b.dataset.tab)).length;
      b.querySelector('.count').textContent = left ? `(${left} left)` : '✓';
    });
    filter();
  }

  function filter() {
    const q = document.getElementById('inv-search').value.trim().toLowerCase();
    const hideDone = document.getElementById('inv-hide-done').checked;
    for (const li of rows) {
      const room = li.closest('.inv-room').dataset.location;
      const visible = (!activeTab || room === activeTab) && (!q || li.dataset.search.includes(q)) &&
        !(hideDone && (state[li.dataset.key] || li.classList.contains('out')));
      li.hidden = !visible;
    }
    // Hide empty category headings and rooms.
    document.querySelectorAll('.inv-list').forEach((ul) => {
      const any = [...ul.children].some((li) => !li.hidden);
      ul.hidden = !any;
      ul.previousElementSibling.hidden = !any;
    });
    document.querySelectorAll('.inv-room').forEach((sec) => {
      sec.hidden = ![...sec.querySelectorAll('.inv-row')].some((li) => !li.hidden);
    });
  }

  async function save(li, body) {
    const key = li.dataset.key;
    const before = state[key];
    pending.add(key);
    li.classList.add('saving');
    try {
      const res = await fetch(`/inventory/${cfg.id}/check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ item_id: li.dataset.item, unit_id: li.dataset.unit, ...body }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Save failed (${res.status})`);
      if (data.check) state[key] = data.check; else delete state[key];
    } catch (e) {
      if (before) state[key] = before; else delete state[key];
      showToast(`Couldn't save ${li.dataset.name}: ${e.message}. Check your connection and try again.`, true);
    } finally {
      pending.delete(key);
      li.classList.remove('saving');
      paint(li);
      progress();
    }
  }

  // Tap = present / undo.
  document.addEventListener('click', (e) => {
    const tap = e.target.closest('.inv-tap');
    if (tap && !tap.disabled) {
      const li = tap.closest('.inv-row');
      const c = state[li.dataset.key];
      if (c && c.status === 'issue') return openIssue(li); // edit the issue instead of silently clearing it
      const optimistic = c ? null : { status: 'present', key: li.dataset.key };
      if (optimistic) state[li.dataset.key] = optimistic; else delete state[li.dataset.key];
      paint(li);
      progress();
      save(li, c ? { status: 'clear' } : { status: 'present' });
      return;
    }
    const issue = e.target.closest('.inv-issue');
    if (issue) openIssue(issue.closest('.inv-row'));
    const tab = e.target.closest('.inv-tabs button');
    if (tab) {
      activeTab = tab.dataset.tab;
      document.querySelectorAll('.inv-tabs button').forEach((b) => b.classList.toggle('active', b === tab));
      filter();
      window.scrollTo({ top: 0 });
    }
  });

  // Counted items: entering a number marks it as counted.
  document.addEventListener('change', (e) => {
    if (!e.target.classList.contains('inv-count')) return;
    const li = e.target.closest('.inv-row');
    const v = e.target.value.trim();
    if (v === '') return save(li, { status: 'clear' });
    save(li, { status: 'present', counted: v });
  });

  // ---- Issue dialog ----
  const dialog = document.getElementById('issue-dialog');
  const form = dialog.querySelector('form');
  let dialogRow = null;

  function syncComponents() {
    const show = form.elements.issue_type.value === 'missing_components' && JSON.parse(dialogRow.dataset.components).length > 0;
    document.getElementById('issue-components').hidden = !show;
  }
  form.addEventListener('change', (e) => { if (e.target.name === 'issue_type') syncComponents(); });

  function openIssue(li) {
    dialogRow = li;
    const c = state[li.dataset.key];
    document.getElementById('issue-title').textContent = li.dataset.name;
    const current = c && c.status === 'issue' ? c : null;
    form.elements.issue_type.value = current ? current.issue_type : 'missing';
    form.elements.note.value = current ? current.note || '' : '';
    const list = document.getElementById('issue-component-list');
    list.innerHTML = '';
    for (const name of JSON.parse(li.dataset.components)) {
      const label = document.createElement('label');
      label.className = 'check';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.value = name;
      box.checked = !!current && (current.missing_components || []).includes(name);
      label.append(box, ' ' + name);
      list.append(label);
    }
    document.getElementById('issue-clear').hidden = !current;
    syncComponents();
    dialog.returnValue = ''; // Esc keeps the old value otherwise
    dialog.showModal();
  }

  dialog.addEventListener('close', () => {
    const action = dialog.returnValue;
    if (!dialogRow || action === 'cancel' || !action) return;
    if (action === 'clear') return save(dialogRow, { status: 'clear' });
    const type = form.elements.issue_type.value;
    const missing = type === 'missing_components'
      ? [...document.querySelectorAll('#issue-component-list input:checked')].map((b) => b.value)
      : [];
    if (type === 'missing_components' && !missing.length && !form.elements.note.value.trim()) {
      showToast('Tick the missing components or add a note.', true);
      return openIssue(dialogRow);
    }
    save(dialogRow, { status: 'issue', issue_type: type, note: form.elements.note.value, missing_components: missing });
  });

  // ---- Finish ----
  document.getElementById('inv-finish-form').addEventListener('submit', (e) => {
    const left = rows.filter((li) => !li.classList.contains('out') && !state[li.dataset.key]).length;
    const msg = left
      ? `${left} item${left > 1 ? 's are' : ' is'} still unchecked and will be listed as "Not checked". Finish anyway?`
      : 'Finish this inventory check and generate the report?';
    if (!confirm(msg)) e.preventDefault();
  });

  document.getElementById('inv-search').addEventListener('input', filter);
  document.getElementById('inv-hide-done').addEventListener('change', filter);

  // ---- Sync with other staff ----
  async function poll() {
    if (document.hidden) return;
    try {
      const res = await fetch(`/inventory/${cfg.id}/checks`, { headers: { Accept: 'application/json' } });
      if (!res.ok) return;
      const data = await res.json();
      if (data.status !== 'in_progress') {
        showToast('This inventory check was finished by someone else. Opening the report…');
        return setTimeout(() => location.reload(), 1500);
      }
      const fresh = Object.fromEntries(data.checks.map((c) => [c.key, c]));
      for (const li of rows) {
        const key = li.dataset.key;
        if (pending.has(key)) continue;
        const a = state[key], b = fresh[key];
        if (JSON.stringify(a || null) === JSON.stringify(b || null)) continue;
        if (b) state[key] = b; else delete state[key];
        paint(li);
      }
      progress();
    } catch { /* offline: try again next time */ }
  }
  setInterval(poll, 10000);
  document.addEventListener('visibilitychange', poll);

  rows.forEach(paint);
  progress();
})();
