/* Hover details for every chart, bar and number.
   - [data-tip]: rich tooltip (HTML the app escaped itself) shown next to the cursor.
   - title="" / SVG <title>: turned into the same tooltip the first time they're hovered,
     so every existing hint in the app shows instantly in the same style. */
(function () {
  'use strict';
  const box = document.createElement('div');
  box.className = 'hover-tip'; box.setAttribute('role', 'tooltip');
  let cur = null;
  const plain = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  function source(el) {
    for (let n = el; n && n !== document.body; n = n.parentNode) {
      if (n.nodeType !== 1) continue;
      if (n.hasAttribute('data-tip')) return n;
      if (n.hasAttribute('title') && n.getAttribute('title')) { n.setAttribute('data-tip', plain(n.getAttribute('title'))); n.removeAttribute('title'); return n; }
      const st = n.namespaceURI === 'http://www.w3.org/2000/svg' && n.querySelector && n.querySelector(':scope > title');
      if (st) { n.setAttribute('data-tip', plain(st.textContent)); st.remove(); return n; }
    }
    return null;
  }
  function place(e) {
    const pad = 14, r = box.getBoundingClientRect();
    let x = e.clientX + pad, y = e.clientY + pad;
    if (x + r.width > innerWidth - 8) x = e.clientX - r.width - pad;
    if (y + r.height > innerHeight - 8) y = e.clientY - r.height - pad;
    box.style.transform = `translate(${Math.max(8, x)}px, ${Math.max(8, y)}px)`;
  }
  document.addEventListener('pointermove', e => {
    if (e.pointerType === 'touch') return;
    const el = source(e.target);
    if (el !== cur) {
      if (cur) cur.classList.remove('tip-on');
      cur = el;
      if (!el) { box.classList.remove('on'); return; }
      el.classList.add('tip-on');
      box.innerHTML = el.getAttribute('data-tip');
      if (!box.isConnected) document.body.appendChild(box);
      box.classList.add('on');
    }
    if (cur) place(e);
  }, { passive: true });
  document.addEventListener('pointerleave', () => { box.classList.remove('on'); if (cur) cur.classList.remove('tip-on'); cur = null; });
  // touch: tap shows the tooltip for 2.5 s
  document.addEventListener('click', e => {
    const el = source(e.target);
    if (!el || e.pointerType === 'mouse') return;
    box.innerHTML = el.getAttribute('data-tip');
    if (!box.isConnected) document.body.appendChild(box);
    box.classList.add('on'); place(e);
    clearTimeout(box._t); box._t = setTimeout(() => box.classList.remove('on'), 2500);
  });
  addEventListener('scroll', () => box.classList.remove('on'), { passive: true });
})();
