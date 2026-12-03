/* Small DOM/format helpers shared by views and app */
(function (IH) {
  'use strict';
  const U = IH.ui = {};
  const pad = (n) => String(n).padStart(2, '0');

  U.esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const esc = U.esc;

  U.time = (ts) => { const d = new Date(ts); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
  U.dateTime = (ts) => new Date(ts).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
  U.dur = (ms) => {
    const m = Math.floor(Math.max(0, ms) / 60000);
    if (m < 1) return '<1m';
    const h = Math.floor(m / 60);
    if (h >= 48) return Math.floor(h / 24) + 'd ' + (h % 24) + 'h';
    return h > 0 ? h + 'h ' + (m % 60) + 'm' : m + 'm';
  };
  U.ago = (ts) => U.dur(Date.now() - ts) + ' ago';

  U.initials = (name) => String(name || '?').split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  U.avatar = (e, big) => {
    const name = e ? e.name : '?';
    let h = 0;
    for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 360;
    return '<span class="avatar' + (big ? ' big' : '') + '" style="--h:' + h + '">' + esc(U.initials(name)) + '</span>';
  };

  U.sev = (s) => '<span class="badge sev-' + esc(s.slice(3)) + '">' + esc(s) + '</span>';
  U.status = (st) => '<span class="badge st st-' + esc(st.toLowerCase()) + '">' + esc(st) + '</span>';
  U.avail = (a) => '<span class="pill av-' + esc(a.toLowerCase().replace(/[^a-z]/g, '')) + '"><i></i>' + esc(a) + '</span>';
  U.dots = (l) => '<span class="dots" title="' + esc(IH.consts.LEVELS[l]) + '">' + [1, 2, 3].map((i) => '<i class="' + (i <= l ? 'on' : '') + '"></i>').join('') + '</span>';

  U.toast = (msg, kind) => {
    const root = document.getElementById('toasts');
    if (!root) return;
    const el = document.createElement('div');
    el.className = 'toast ' + (kind || '');
    el.textContent = msg;
    root.appendChild(el);
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 300); }, kind === 'error' ? 5000 : 3000);
  };

  U.openModal = (o) => {
    const root = document.getElementById('modal-root');
    root.innerHTML = '<div class="modal-backdrop" data-action="modal-backdrop"><div class="modal' + (o.wide ? ' wide' : '') + '" role="dialog" aria-modal="true" aria-label="' + esc(o.title) + '">' +
      '<div class="modal-head"><h2>' + esc(o.title) + '</h2><button class="icon-btn" data-action="close-modal" aria-label="Close">✕</button></div>' +
      '<div class="modal-body">' + o.body + '</div></div></div>';
    document.body.classList.add('modal-open');
    const first = root.querySelector('input:not([type=hidden]), select, textarea');
    if (first && !o.noFocus) first.focus();
  };
  U.closeModal = () => { document.getElementById('modal-root').innerHTML = ''; document.body.classList.remove('modal-open'); };
  U.isModalOpen = () => !!document.querySelector('#modal-root .modal');

  U.confirm = (msg, okLabel, danger) => new Promise((resolve) => {
    const root = document.getElementById('confirm-root');
    root.innerHTML = '<div class="modal-backdrop"><div class="modal small" role="alertdialog"><div class="modal-body"><p>' + esc(msg) + '</p>' +
      '<div class="modal-foot"><button class="btn" data-confirm="0">Cancel</button><button class="btn ' + (danger ? 'danger' : 'primary') + '" data-confirm="1">' + esc(okLabel || 'Confirm') + '</button></div></div></div></div>';
    root.onclick = (e) => {
      const b = e.target.closest('[data-confirm]');
      if (b) { root.innerHTML = ''; root.onclick = null; resolve(b.dataset.confirm === '1'); }
    };
  });

  U.download = (filename, text, mime) => {
    const blob = new Blob([text], { type: mime || 'text/plain' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  };
})(window.IH = window.IH || {});
