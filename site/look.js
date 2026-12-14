/* Appearance for the E3 restyle: main colour, panel style, spacing.
   Applied to <html> before the app paints; kept in this browser only. */
(function (G) {
  'use strict';
  const KEY = 'salesPace.look.v1';
  const ACCENTS = [
    ['Electric blue', '#1f8fff', '#0b63ce'], ['Emerald', '#34d399', '#047857'], ['Crimson', '#f87171', '#c62828'], ['Amber', '#fbbf24', '#b45309'],
    ['Violet', '#a78bfa', '#6d28d9'], ['Cyan', '#22d3ee', '#0e7490'], ['Orange', '#fb923c', '#c2410c'], ['Rose', '#f472b6', '#be185d']];
  const look = { acc: 0, custom: '', surface: 'outline', density: 'comfortable' };
  try { Object.assign(look, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) {}
  if (!ACCENTS[look.acc]) look.acc = 0;

  function apply() {
    const r = document.documentElement;
    const hex = /^#[0-9a-f]{6}$/i.test(look.custom) ? look.custom : '';
    r.style.setProperty('--acc', hex || ACCENTS[look.acc][1]);
    r.style.setProperty('--btn', hex ? `color-mix(in srgb, ${hex} 62%, #000)` : ACCENTS[look.acc][2]);
    r.setAttribute('data-surface', look.surface);
    r.setAttribute('data-density', look.density);
    try { localStorage.setItem(KEY, JSON.stringify(look)); } catch (e) {}
  }
  const rerender = () => { if (typeof G.render === 'function') G.render(); };
  G.setLookAccent = i => { look.acc = +i; look.custom = ''; apply(); rerender(); };
  G.setLookCustom = hex => { look.custom = hex; apply(); };
  G.setLookSurface = s => { if (['outline', 'solid', 'glass'].includes(s)) { look.surface = s; apply(); rerender(); } };
  G.setLookDensity = d => { if (['comfortable', 'compact'].includes(d)) { look.density = d; apply(); rerender(); } };
  G.resetLook = () => { Object.assign(look, { acc: 0, custom: '', surface: 'outline', density: 'comfortable' }); apply(); rerender(); };

  /* Settings → Appearance cards. Uses the app's t(), esc() and cardHead(). */
  G.lookCardsHtml = function () {
    const t = G.t, esc = G.esc;
    const surf = [['outline', t('Outline'), t('Thin lines, no fill.'), 'o'], ['solid', t('Solid'), t('Darker ground, filled panels.'), 's'], ['glass', t('Glass'), t('Frosted panels over soft colour.'), 'g']];
    const name = look.custom ? t('Any colour') : t(ACCENTS[look.acc][0]);
    return `
    <section class="card" aria-label="${esc(t('Main colour'))}">
      ${G.cardHead('eye', esc(t('Main colour')), `<span class="muted">${esc(name)}</span>`)}
      <div class="look-sw">
        ${ACCENTS.map(([n, a, b], i) => `<button type="button" onclick="setLookAccent(${i})" aria-pressed="${!look.custom && look.acc === i}"><span class="c"><i style="background:${a}"></i><i style="background:${b}"></i></span>${esc(t(n))}</button>`).join('')}
        <label><span class="c"><input type="color" value="${look.custom || ACCENTS[look.acc][1]}" oninput="setLookCustom(this.value)" onchange="render()" aria-label="${esc(t('Any colour'))}"></span>${esc(t('Any colour'))}</label>
      </div>
      <p class="hint">${esc(t('Each colour has a bright shade for bars and text and a deeper shade for buttons, so white button text stays readable.'))}</p>
    </section>
    <section class="card" aria-label="${esc(t('Panel style'))}">
      ${G.cardHead('layers', esc(t('Panel style')))}
      <div class="look-surf">${surf.map(([k, n, d, c]) => `<button type="button" onclick="setLookSurface('${k}')" aria-pressed="${look.surface === k}"><div class="pv ${c}"><b></b><b></b><b></b></div><div class="tx"><strong>${esc(n)}</strong><span>${esc(d)}</span></div></button>`).join('')}</div>
    </section>
    <section class="card" aria-label="${esc(t('Spacing'))}">
      ${G.cardHead('menu', esc(t('Spacing')))}
      <div class="look-seg" role="group" aria-label="${esc(t('Spacing'))}">${[['comfortable', t('Comfortable')], ['compact', t('Compact')]].map(([k, n]) => `<button type="button" onclick="setLookDensity('${k}')" aria-pressed="${look.density === k}">${esc(n)}</button>`).join('')}</div>
      <div class="button-row"><button type="button" class="btn btn-ghost btn-sm" onclick="resetLook()">${esc(t('Reset appearance'))}</button></div>
      <p class="hint">${esc(t('Compact fits more rows on a laptop screen. Appearance is saved on this device only.'))}</p>
    </section>`;
  };

  // Uzbek for the new screens (English is the key, as in i18n.js).
  if (typeof UZ === 'object' && UZ) Object.assign(UZ, {
    'Team dashboard': 'Jamoa paneli', 'My sales': 'Mening sotuvlarim', 'What it takes to reach your goal': 'Maqsadga yetish uchun nima kerak', 'Your numbers now': 'Hozirgi ko‘rsatkichlaringiz',
    'Leads taken / day': 'Kunlik olingan lidlar', 'Dialogue time / day': 'Kunlik suhbat vaqti', 'Conversion (RNP)': 'Konversiya (RNP)', 'Goal': 'Maqsad', 'Leads taken per day': 'Kuniga olingan lidlar',
    'Dialogue time per day': 'Kuniga suhbat vaqti', 'Or raise conversion.': 'Yoki konversiyani oshiring.', 'On track': 'Rejada', 'Versus now': 'Hozirgiga nisbatan', 'Per day': 'Kuniga', 'Leads': 'Lidlar',
    'Dialogue': 'Suhbat', 'My latest sales': 'Oxirgi sotuvlarim', 'last 6 working days': 'oxirgi 6 ish kuni', 'needed': 'kerak', 'now': 'hozir', 'already enough': 'yetarli',
    '1 lead taken is worth': '1 ta lid qiymati', '1 minute of dialogue is worth': '1 daqiqa suhbat qiymati', 'Fill in today’s numbers': 'Bugungi raqamlarni kiriting', 'Edit in entries': 'Yozuvlarda tahrirlash',
    'Appearance': 'Ko‘rinish', 'Main colour': 'Asosiy rang', 'Panel style': 'Panel uslubi', 'Spacing': 'Oraliq',
    'Outline': 'Chiziqli', 'Solid': 'To‘q', 'Glass': 'Shisha', 'Comfortable': 'Keng', 'Compact': 'Zich', 'Any colour': 'Istalgan rang',
    'Thin lines, no fill.': 'Ingichka chiziqlar, fonsiz.', 'Darker ground, filled panels.': 'To‘qroq fon, to‘ldirilgan panellar.', 'Frosted panels over soft colour.': 'Yumshoq rang ustida xira shisha panellar.',
    'Reset appearance': 'Ko‘rinishni tiklash', 'Electric blue': 'Elektr ko‘k', 'Emerald': 'Zumrad', 'Crimson': 'Qizil', 'Amber': 'Sariq', 'Violet': 'Binafsha', 'Cyan': 'Moviy', 'Orange': 'To‘q sariq', 'Rose': 'Pushti',
    'Sold so far': 'Hozircha sotildi', 'Expected today {p}%': 'Bugun kutilgan {p}%', 'of the {plan} plan': '{plan} rejadan',
    'Behind today’s pace by': 'Bugungi sur’atdan ortda', 'Ahead of today’s pace by': 'Bugungi sur’atdan oldinda', 'Month forecast': 'Oy prognozi', 'Remaining to plan': 'Rejagacha qoldi',
    'Last week’s winner': 'O‘tgan hafta g‘olibi', 'This week’s race': 'Shu haftalik poyga', 'No sale in 3+ days': '3+ kun sotuvsiz', 'Everyone sold in the last 2 days.': 'Hamma oxirgi 2 kunda sotdi.',
    'Weekly report': 'Haftalik hisobot', 'Team standings': 'Jamoalar jadvali', 'Top sellers': 'Eng yaxshi sotuvchilar', 'Call time 2:30+ on 6 of 7 days': '7 kundan 6 kunida 2:30+ qo‘ng‘iroq',
    'vs last week': 'o‘tgan haftaga nisbatan', 'Sold per week': 'Haftalik sotuv', 'Tap a team to draw it on the chart': 'Grafikda ko‘rish uchun jamoani bosing', 'Avg check': 'O‘rtacha chek',
    '{n} days left': '{n} kun qoldi', 'Open': 'Ochish', 'Week': 'Hafta', 'Change': 'O‘zgarish', 'All teams line': 'Barcha jamoalar', 'Team average': 'Jamoa o‘rtachasi',
  });
  apply();
})(window);
