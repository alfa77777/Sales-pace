/* ============================================================
   Sales Pace — single-page app (v3: pay plans, history, Uzbek)
   One site and one login for everyone:
     · guests see the team dashboard and leaderboard
     · sellers get their sales, pay, entries and daily standards
     · the admin (team leader) gets everything, plus a workspace for
       every seller, salaries, and the pay-plan editor
   Routes live in the URL hash: #/dashboard, #/seller?name=Malika&tab=entries
   Runs against Google Apps Script, or against the in-browser demo backend
   when window.SalesPaceDemo is present (sales-pace-demo.html).
   Calculations come from pace-lib.js; Uzbek text from i18n.js (UZ).
   ============================================================ */

const DEMO = typeof window !== 'undefined' && !!window.SalesPaceDemo;
const SCRIPT_URL = (typeof window !== 'undefined' && window.SALES_PACE_SCRIPT_URL) || '';
const REFRESH_MS = 20000;
const SESSION_KEY = DEMO ? 'salesPace.demoSession.v1' : 'salesPace.session.v1';
const THEME_KEY = 'salesPace.theme';
const LANG_KEY = 'salesPace.lang';
const BULK_LIMIT = 200;
const AMOUNT_LIMIT = 1e12;
const CLASSES = ['C', 'G', 'O', 'A', 'B'];
const CATS = ['C', 'OTHER'];

function isConfigured(){ return DEMO || (!!SCRIPT_URL && SCRIPT_URL.indexOf('PASTE_YOUR') === -1); }

/* ---------- safe storage (blocked in some sandboxes / private modes) ---------- */

function storeGet(k){ try{ return window.localStorage.getItem(k); }catch(e){ return null; } }
function storeSet(k, v){ try{ window.localStorage.setItem(k, v); }catch(e){} }
function storeDel(k){ try{ window.localStorage.removeItem(k); }catch(e){} }

/* ---------- language ---------- */

let lang = storeGet(LANG_KEY) === 'uz' ? 'uz' : 'en';
const UZ_DICT = (typeof UZ !== 'undefined' && UZ) || {};
/* t('English text {name}', { name }) — English is the key; Uzbek comes from i18n.js. */
function t(s, vars){
  let out = s;
  if (lang === 'uz'){
    if (Object.prototype.hasOwnProperty.call(UZ_DICT, s)) out = UZ_DICT[s];
    else if (typeof MISSING_UZ !== 'undefined' && s && /[A-Za-z]{2}/.test(s)) MISSING_UZ.add(s);
  }
  if (vars) out = String(out).replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null ? vars[k] : m));
  return out;
}
window.paceTranslate = t;
/* Count phrases: cnt(3, '{n} day', '{n} days'). Uzbek needs no plural form. */
function cnt(n, one, many){ return t(n === 1 ? one : many, { n }); }
const MONTHS = {
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  uz: ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr'],
};
const MONTHS_SHORT = {
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  uz: ['yan', 'fev', 'mar', 'apr', 'may', 'iyn', 'iyl', 'avg', 'sen', 'okt', 'noy', 'dek'],
};
const WEEKDAYS = {
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  uz: ['Ya', 'Du', 'Se', 'Ch', 'Pa', 'Ju', 'Sh'],
};
function monthName(m){ return MONTHS[lang][m]; }
function monthLabel(key){ const p = String(key).split('-').map(Number); return monthName(p[1] - 1) + ' ' + p[0]; }
function setLang(l){
  if (l !== 'en' && l !== 'uz') return;
  lang = l;
  storeSet(LANG_KEY, l);
  document.documentElement.setAttribute('lang', l);
  render();
}
function toggleLang(){ setLang(lang === 'en' ? 'uz' : 'en'); }

/* Server messages arrive in English; show them in the chosen language. */
const hasUz = (k) => Object.prototype.hasOwnProperty.call(UZ_DICT, k);
const MISSING_UZ = new Set(); // filled while browsing in Uzbek; used by the tests
function trServer(msg){
  msg = String(msg || '');
  if (lang !== 'uz') return msg;
  if (hasUz(msg)) return UZ_DICT[msg];
  let m;
  if ((m = msg.match(/^(New p|P)assword must be at least (\d+) characters\.$/))) return t(m[1] === 'P' ? 'Password must be at least {n} characters.' : 'New password must be at least {n} characters.', { n: m[2] });
  if ((m = msg.match(/^Unknown seller: (.*)\.$/))) return t('Unknown seller: {name}.', { name: m[1] });
  if ((m = msg.match(/^(.*) has sales up to (\d{4}-\d{2}-\d{2})\. Choose that day or later, or move those sales first\.$/))) return t('{name} has sales up to {d}. Choose that day or later, or move those sales first.', { name: m[1], d: m[2] });
  if ((m = msg.match(/^(.*) was deactivated after (\d{4}-\d{2}-\d{2})\. Sales after that day can’t be added\.$/))) return t('{name} was deactivated after {d}. Sales after that day can’t be added.', { name: m[1], d: m[2] });
  if ((m = msg.match(/^(.*) appears twice\. Combine the amounts into one row\.$/))) return t('{name} appears twice. Combine the amounts into one row.', { name: m[1] });
  if ((m = msg.match(/^(.*) still has (\d+) seller\(s\)\. Move them to another team first\.$/))) return t('{team} still has {n} seller(s). Move them to another team first.', { team: m[1], n: m[2] });
  if ((m = msg.match(/^(.*) is not in (.*)\.$/))) return t('{name} is not in {team}.', { name: m[1], team: m[2] });
  if ((m = msg.match(/^You can have at most (\d+) teams\.$/))) return t('You can have at most {n} teams.', { n: m[1] });
  if ((m = msg.match(/^Too many rows in one save \(max (\d+)\)\.$/))) return t('Too many rows in one save (max {n}).', { n: m[1] });
  if ((m = msg.match(/^A pay table can have at most (\d+) rows\.$/))) return t('A pay table can have at most {n} rows.', { n: m[1] });
  if ((m = msg.match(/^Server error: (.*)$/))) return t('Server error: {e}', { e: m[1] });
  if ((m = msg.match(/^([^:]+): (.+)$/))){
    const rest = m[2].charAt(0).toUpperCase() + m[2].slice(1);
    if (hasUz(m[2])) return m[1] + ': ' + UZ_DICT[m[2]];
    if (hasUz(rest)) return m[1] + ': ' + UZ_DICT[rest];
  }
  MISSING_UZ.add('server: ' + msg);
  return msg;
}

/* ---------- state ---------- */

const data = { plan: 0, sellers: [], entries: [], standards: [], activity: [], calls: [], rnpTotals: [], auditLog: [], adminExists: true, payConfigs: [], payBase: null, teamPlans: {} };
let callIndex = new Map();
let dataVersion = 0;
let leadIndex = new Map();
let activityIndex = new Map();
let loaded = false;
let loading = false;
let syncError = null;
let lastSynced = null;
let loadSeq = 0;
let appliedSeq = 0;

let session = readSession(); // { token, role, name, exp }
let route = { name: 'dashboard', params: {} };
let afterLogin = null;
let sidebarOpen = false;

let busy = false;
let pendingKey = null;
let errors = {};
let authBusy = false;
let authBanner = null;
let modal = null;
let toastState = null;
let toastTimer = null;
let focusAfter = null;
const resetFields = new Set();
const pendingRequests = {};

const ui = {
  month: currentMonthKey(),
  openRiskLevel: 'auto',
  editingEntryId: null,
  editingStandardName: null,
  activityDate: {},
  complianceDate: '',
  entrySeller: '',
  entryPeriod: 'month',
  entriesTab: 'list',
  bulkDate: '',
  settingsTab: 'pay',
  teamQuery: '',
  teamFilter: 'all',
  keepSaleOpen: false,
  newSellerLogin: true,
  payMonth: '',
  payDraft: null,
  payTeam: '',
  team: storeGet('salesPace.team') || '',
  editingTeamId: null,
  rnpWeekly: false,
  rnpSeller: '',
  rnpEmpty: false,
};
function resetEditing(){
  ui.editingEntryId = null;
  ui.editingStandardName = null;
}

/* ---------- small helpers ---------- */

function esc(s){
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function jsArg(s){ return esc(JSON.stringify(String(s == null ? '' : s))); }
function val(id){ const el = document.getElementById(id); return el ? String(el.value) : ''; }
function isChecked(id){ const el = document.getElementById(id); return !!(el && el.checked); }
function newRequestId(){ return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10); }
function isDateStr(s){ return /^\d{4}-\d{2}-\d{2}$/.test(s); }
function initial(name){ return String(name || '?').trim().charAt(0).toUpperCase() || '?'; }
function money(n){ return fmt(n) + " so'm"; }
function pctText(p){ return (Math.round(p * 10) / 10).toString().replace(/\.0$/, '') + '%'; }
function sellerByName(name){ return data.sellers.find(s => s.name === name) || null; }
function sellerNames(){ return data.sellers.map(s => s.name); }
/* Deactivated sellers keep their history (sales, pay up to the last working
   day) but drop out of every list for later months and of daily work. */
function isDeactivated(s){ return !!(s && (s.endDate || s.endMonth)); }
function sellerEndMonth(s){ return s ? (s.endMonth || (s.endDate ? s.endDate.slice(0, 7) : '')) : ''; }
/* ---------- teams ----------
   One admin, many teams. Each seller belongs to one team (data.sellers[].team).
   The admin picks a team (or "All teams") with the team tabs; sellers always see
   their own team; guests pick a team on the dashboard / leaderboard.
   With a single team nothing changes on screen. */
function teamsList(){ return data.teams && data.teams.length ? data.teams : [{ id: '1', name: t('Team 1') }]; }
function multiTeam(){ return teamsList().length > 1; }
function teamById(id){ return teamsList().find(x => x.id === id) || null; }
function teamName(id){ if (id === 'all') return t('All teams'); const tm = teamById(id); return tm ? tm.name : '—'; }
function sellerTeam(s){ return (s && s.team) || '1'; }
function teamOfName(name){ return sellerTeam(sellerByName(name)); }
function curTeam(){
  if (!multiTeam()) return '1';
  if (isSeller() && session) return teamOfName(session.name);
  const v = ui.team;
  if (v === 'all' && isAdmin()) return 'all';
  if (teamById(v)) return v;
  return isAdmin() ? 'all' : teamsList()[0].id;
}
function setTeam(id){
  ui.team = id; storeSet('salesPace.team', id);
  ui.payDraft = null; ui.openRiskLevel = 'auto'; ui.teamFilter = 'all';
  render({ fresh: true });
}
function teamMembers(team){ team = team || curTeam(); return team === 'all' ? data.sellers : data.sellers.filter(s => sellerTeam(s) === team); }
/* Sales of a team's sellers (sales of a removed seller count for the first team). */
function teamEntries(team){
  team = team || curTeam();
  if (team === 'all') return data.entries;
  const names = new Set(teamMembers(team).map(s => s.name));
  return data.entries.filter(e => names.has(e.seller) || (team === '1' && !sellerByName(e.seller)));
}
function teamCalls(team){
  team = team || curTeam();
  if (team === 'all') return data.calls;
  const names = new Set(teamMembers(team).map(s => s.name));
  return data.calls.filter(c => names.has(c.seller));
}
function activeSellers(team){ return teamMembers(team).filter(s => !isDeactivated(s)); }
function rosterFor(month, team){ return teamMembers(team).filter(s => !isDeactivated(s) || sellerEndMonth(s) >= month); }
/* Team tabs (like the RNP page): admin gets "All teams" too. Sellers never see them. */
function teamTabs(){
  if (!multiTeam() || isSeller()) return '';
  const cur = curTeam();
  const opts = (isAdmin() ? [{ id: 'all', name: t('All teams') }] : []).concat(teamsList());
  return `<div class="team-tabs" role="tablist" aria-label="${esc(t('Team'))}">${opts.map(o => {
    const n = o.id === 'all' ? activeSellers('all').length : activeSellers(o.id).length;
    return `<button type="button" role="tab" aria-selected="${cur === o.id}" class="team-tab ${cur === o.id ? 'active' : ''}" onclick="setTeam(${jsArg(o.id)})">${esc(o.name)} <span class="num">(${n})</span></button>`;
  }).join('')}</div>`;
}
function activeOn(s, date){ return !isDeactivated(s) || (s.endDate ? s.endDate >= date : sellerEndMonth(s) >= date.slice(0, 7)); }
function sumAmounts(list){ return list.reduce((s, e) => s + e.amount, 0); }
function parseYmd(s){ const p = String(s).split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); }
function ymdOf(d){ return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
function addDaysStr(s, n){ const d = parseYmd(s); d.setDate(d.getDate() + n); return ymdOf(d); }
function currentMonthKey(){ return todayStr().slice(0, 7); }
function addMonths(key, n){
  const p = key.split('-').map(Number);
  const d = new Date(p[0], p[1] - 1 + n, 1);
  return d.getFullYear() + '-' + pad(d.getMonth() + 1);
}
function dayLabel(s){
  const d = parseYmd(s);
  if (isNaN(d.getTime())) return esc(s);
  if (lang === 'uz') return `${WEEKDAYS.uz[d.getDay()]}, ${d.getDate()}-${MONTHS_SHORT.uz[d.getMonth()]}`;
  return `${WEEKDAYS.en[d.getDay()]}, ${d.getDate()} ${MONTHS_SHORT.en[d.getMonth()]}`;
}
function shortDay(s){
  const d = parseYmd(s);
  return lang === 'uz' ? `${d.getDate()}-${MONTHS_SHORT.uz[d.getMonth()]}` : `${d.getDate()} ${MONTHS_SHORT.en[d.getMonth()]}`;
}
function weekday(s){ return WEEKDAYS[lang][parseYmd(s).getDay()]; }
function newestFirst(list){
  return list.map((e, i) => [e, i])
    .sort((a, b) => String(b[0].date).localeCompare(String(a[0].date)) || b[1] - a[1])
    .map(x => x[0]);
}
function requestIdFor(key, fp){
  const p = pendingRequests[key];
  if (p && p.fp === fp) return p.id;
  const id = newRequestId();
  pendingRequests[key] = { fp, id };
  return id;
}
function clearRequest(key){ if (key) delete pendingRequests[key]; }
function errorHtml(key){
  return errors[key] ? `<div class="banner banner-error" role="alert">${esc(errors[key])}</div>` : '';
}
function fail(key, text){ errors[key] = text; render(); return null; }

/* ---------- pay plans ---------- */

function cfgFor(month){
  return effectivePayConfig(data.payConfigs, data.payBase, month)
    || { teamPlan: data.plan || 0, leaderPlan: 0, categories: {}, leader: { tiers: [] }, sellers: {} };
}
/* The team plan is either a typed number or (teamMode 'sum') the sum of the
   selected sellers' plans. Guests can't see sellers' plans, so for them the
   server sends the summed plan per month in data.teamPlans. */
function sellerStartDate(name){ const s = sellerByName(name); return s ? s.startDate || '' : ''; }
/* Weekly rest day (0 = Sunday … 6 = Saturday) or null. */
function sellerRestDow(name){ const s = sellerByName(name); return s && s.restDay != null ? s.restDay : null; }
function isSellerRestDate(name, date){ return isRestDate(date, sellerRestDow(name)); }
const WEEKDAYS_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
function weekdayName(dow){ return t(WEEKDAYS_EN[dow]); }
/* Days from `from` (exclusive) to `to` (inclusive) that are working days. */
function workDaysSince(from, to, restDow){
  let n = 0;
  for (let d = addDaysStr(from, 1); d <= to; d = addDaysStr(d, 1)) if (!isRestDate(d, restDow)) n++;
  return n;
}
function teamSelect(id, selected){
  return `<select id="${id}">${teamsList().map(x => `<option value="${esc(x.id)}" ${x.id === selected ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>`;
}
function restDaySelect(id, selected){
  const order = [1, 2, 3, 4, 5, 6, 0]; // Monday first
  return `<select id="${id}"><option value="" ${selected == null ? 'selected' : ''}>${esc(t('No rest day'))}</option>${order.map(d => `<option value="${d}" ${selected === d ? 'selected' : ''}>${esc(weekdayName(d))}</option>`).join('')}</select>`;
}
function sellerEndDate(name){ const s = sellerByName(name); return s ? s.endDate || '' : ''; }
/* One team's settings in a month's config: team 1 at the top level (as before
   teams existed), others in cfg.teams[id]. Same rule as teamSlot_() in Code.gs. */
function teamSlot(c, team){
  if (!team || team === '1') return c;
  const sl = c.teams && c.teams[team];
  return sl || { teamPlan: 0, leaderPlan: 0, teamMode: 'manual', teamSellers: [], leader: { tiers: ((c.leader || {}).tiers || []) } };
}
function teamPlanFor(month, team){
  team = team || curTeam();
  if (team === 'all') return teamsList().reduce((sum, x) => sum + teamPlanFor(month, x.id), 0);
  const c = cfgFor(month);
  const sl = teamSlot(c, team);
  if (!isSumPlan(sl)) return Number(sl.teamPlan) || 0;
  // Plan sellers minus leaders: a leader's sales count for the team, their plan doesn't.
  const planNames = fullMonthSellers(sl.teamSellers || [], month).filter(n => !(sellerByName(n) || {}).leader);
  if (session) return teamPlanSum(Object.assign({}, c, { teamSellers: planNames }), month, sellerStartDate, sellerEndDate);
  return Number(((data.teamPlans || {})[team] || {})[month]) || 0;
}
/* Sellers whose plans make up the plan, or null when it is a typed number.
   "All teams": everyone in a typed-plan team plus the ticked sellers of sum-mode teams
   (null when no team uses the sum). */
/* Ticked sellers who worked from the 1st of the month. Anyone who started later
   in the month is an extra seller: no plan, their sales show as extra. */
// Deactivated sellers leave the team plan from the month of their last working day:
// that month and later they have no plan, and any sales they made show as extra.
function fullMonthSellers(names, month){
  const first = month + '-01';
  return names.filter(n => {
    const st = sellerStartDate(n) || '';
    if (st && st > first) return false;
    const s = sellerByName(n);
    const endM = s && isDeactivated(s) ? sellerEndMonth(s) : '';
    return !endM || endM > month;
  });
}
function leftInMonth(name, month){ const s = sellerByName(name); return !!s && isDeactivated(s) && sellerEndMonth(s) <= month; }
function teamSellersFor(month, team){
  team = team || curTeam();
  const c = cfgFor(month);
  if (team !== 'all'){ const sl = teamSlot(c, team); return isSumPlan(sl) ? fullMonthSellers(sl.teamSellers || [], month) : null; }
  if (!teamsList().some(x => isSumPlan(teamSlot(c, x.id)))) return null;
  const out = [];
  teamsList().forEach(x => {
    const sl = teamSlot(c, x.id);
    if (isSumPlan(sl)) out.push(...fullMonthSellers(sl.teamSellers || [], month));
    else out.push(...teamMembers(x.id).map(s => s.name));
  });
  return out;
}
function isExtraSeller(name, month){ const ts = teamSellersFor(month, teamOfName(name)); return !!ts && ts.indexOf(name) === -1; }
function leaderPlanFor(month, team){
  team = team || curTeam();
  const sl = teamSlot(cfgFor(month), team);
  return Number(sl.leaderPlan) > 0 ? Number(sl.leaderPlan) : teamPlanFor(month, team);
}
/* A seller's category, tiers and plan for one month. plan is the FAIR plan:
   prorated by days worked when they started mid-month (fullPlan = whole month). */
function sellerInfo(name, month){
  const base = sellerPayInfo(cfgFor(month), name);
  const s = sellerByName(name);
  const pf = planForMonth(base.plan, month, s ? s.startDate : '', s ? s.endDate : '');
  return Object.assign({}, base, { fullPlan: base.plan, plan: pf.plan, pf, _start: s ? s.startDate : '', restDow: s ? s.restDay : null });
}
function sellerStats(name, month){
  const info = sellerInfo(name, month);
  return computeStats(data.entries.filter(e => e.seller === name), info.plan, month, { startDay: info.pf.startDay, restDow: info.restDow });
}
function startNote(info, month){
  if (!info.pf) return '';
  if (info.pf.notStarted) return t('Starts on {d}', { d: shortDay(sellerStartOf(info)) });
  if (info.pf.ended) return t('Deactivated');
  if (info.pf.prorated && info.pf.endDay < info.pf.dim){
    return info.pf.startDay > 1
      ? t('{a}–{b}: {n} of {m} days', { a: shortDay(month + '-' + pad(info.pf.startDay)), b: shortDay(month + '-' + pad(info.pf.endDay)), n: info.pf.days, m: info.pf.dim })
      : t('Until {d}: {n} of {m} days', { d: shortDay(month + '-' + pad(info.pf.endDay)), n: info.pf.days, m: info.pf.dim });
  }
  if (info.pf.prorated) return t('From {d}: {n} of {m} days', { d: shortDay(month + '-' + pad(info.pf.startDay)), n: info.pf.days, m: info.pf.dim });
  return '';
}
function sellerStartOf(info){ return info && info._start ? info._start : ''; }
function monthSales(month, seller){ return data.entries.filter(e => e.date.startsWith(month) && (!seller || e.seller === seller)); }
function payFor(name, month){
  const info = sellerInfo(name, month);
  if (!info.tiers) return null;
  return computePay(sumAmounts(monthSales(month, name)), info.plan, info.tiers, 'seller');
}
/* A team's leader bonus: a % of ALL that team's sales. null for "All teams". */
function leaderPayFor(month, team){
  team = team || curTeam();
  if (team === 'all') return null;
  const sl = teamSlot(cfgFor(month), team);
  return computePay(sumAmounts(monthEntries(teamEntries(team), month)), leaderPlanFor(month, team), (sl.leader || {}).tiers, 'leader');
}
function catLabel(cat){ return cat === 'C' ? t('C · Demo class') : cat === 'OTHER' ? t('Other · G, O, A, B') : t('No category'); }
const CLASS_NAMES = { C: 'Demo class', G: 'Global', O: 'Organic (Telegram, Instagram…)', A: 'Web application · A', B: 'Web application · B' };
function classLabel(c){ return c + ' — ' + t(CLASS_NAMES[c] || ''); }
function classPill(c){ return c ? `<span class="pill cls cls-${c}" title="${esc(t(CLASS_NAMES[c] || ''))}">${c}</span>` : '<span class="muted">—</span>'; }
function defaultClass(name){
  const last = newestFirst(data.entries.filter(e => e.seller === name && e.cls))[0];
  if (last) return last.cls;
  return sellerInfo(name, currentMonthKey()).cat === 'C' ? 'C' : 'O';
}
/* ---------- RNP: product + payment method of each sale (lists from the ERP's RNP page) ---------- */
const PRODUCTS_DEFAULT = ['Prepayment', "Bo'talog'im", "Jo'shqin", 'Uchqun', 'Math', 'Milliy sertifikat', "Speaking jo'shqin"];
const PAYMENTS_DEFAULT = ['Payme', 'Click', 'Uzum_pay', 'Paynet', 'Octo', 'Open bank', 'Bank', 'Uzcard', 'Paylov', 'Uzum_nasiya', 'Alif mobile', 'Anor nasiya', 'Paylater', 'Variant', 'Yandex split', 'Tozamoliya'];
function productList(){ return data.products && data.products.length ? data.products : PRODUCTS_DEFAULT; }
function paymentList(){ return data.payments && data.payments.length ? data.payments : PAYMENTS_DEFAULT; }
function paymentLabel(p){ return String(p || '').replace(/_/g, ' '); }
function lastOf(name, key){ const e = newestFirst(data.entries.filter(x => x.seller === name && x[key]))[0]; return e ? e[key] : ''; }
function defaultProduct(name){ return lastOf(name, 'product') || "Jo'shqin"; }
function defaultPayment(name){ return lastOf(name, 'payment') || 'Click'; }
function productSelect(id, selected, cls){
  return `<select id="${id}" class="${cls || ''}">${productList().map(p => `<option value="${esc(p)}" ${p === selected ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select>`;
}
function paymentSelect(id, selected, cls){
  return `<select id="${id}" class="${cls || ''}">${paymentList().map(p => `<option value="${esc(p)}" ${p === selected ? 'selected' : ''}>${esc(paymentLabel(p))}</option>`).join('')}</select>`;
}
function saleExtraFields(prefix, seller){
  return `<div class="field"><label for="${prefix}-product">${esc(t('Product'))}</label>${productSelect(prefix + '-product', seller ? defaultProduct(seller) : "Jo'shqin")}</div>
    <div class="field"><label for="${prefix}-payment">${esc(t('Payment method'))}</label>${paymentSelect(prefix + '-payment', seller ? defaultPayment(seller) : 'Click')}</div>`;
}
function classSelect(id, selected, cls, extra){
  return `<select id="${id}" class="${cls || ''}" ${extra || ''}>${CLASSES.map(c => `<option value="${c}" ${c === selected ? 'selected' : ''}>${esc(classLabel(c))}</option>`).join('')}</select>`;
}
function tierRange(tiers, i){
  const from = tiers[i].from;
  const next = tiers[i + 1];
  if (!next) return `${pctText(from)}+`;
  const step = Number.isInteger(from) && Number.isInteger(next.from) ? 1 : 0.1;
  return `${pctText(from).replace('%', '')}–${pctText(next.from - step)}`;
}
/* Overall pay across one tier: at its first % (lo) and at its last whole %
   (hi, e.g. 59% for a 40–59% tier). The tier's % applies to ALL month sales,
   so pay jumps when the next tier starts. */
function tierStep(tiers, i){ const n = tiers[i + 1]; return n && Number.isInteger(n.from) && Number.isInteger(tiers[i].from) ? 1 : 0.1; }
function tierPayBand(tiers, i, plan, kind){
  const tr = tiers[i], next = tiers[i + 1];
  const fixed = Number(kind === 'leader' ? tr.bonus : tr.fix) || 0;
  const pct = Number(tr.pct) || 0;
  const loPct = Number(tr.from) || 0;
  const hiPct = next ? (Number(next.from) || 0) - tierStep(tiers, i) : null;
  const at = (p) => fixed + plan * p / 100 * pct / 100;
  return { fixed, pct, loPct, hiPct, loSold: plan * loPct / 100, lo: at(loPct), hi: hiPct == null ? null : at(hiPct) };
}
/* Ladder cells: overall pay in the tier, and the extra pay for reaching it
   (pay at its first % minus pay at the last % of the tier below, e.g. 60% − 59%). */
function tierPayCells(tiers, i, plan, kind, cur, curIndex){
  const b = tierPayBand(tiers, i, plan, kind);
  const prev = i > 0 ? tierPayBand(tiers, i - 1, plan, kind) : null;
  const extra = prev ? b.lo - prev.hi : null;
  const fixWord = kind === 'leader' ? t('Bonus') : t('Fixed');
  const rows = [[t('{p} of plan = sales {s}', { p: pctText(b.loPct), s: fmt(b.loSold) }), ''], [fixWord, fmt(b.fixed)], [t('{pct} of sales', { pct: pctText(b.pct) }), fmt(b.loSold * b.pct / 100)], [t('Overall pay'), fmt(b.lo)]];
  if (prev) rows.push([t('Pay at {p}', { p: pctText(prev.hiPct) }), fmt(prev.hi)], [t('Extra for reaching {p}', { p: pctText(b.loPct) }), '+' + fmt(extra)]);
  if (i > curIndex) rows.push([t('More than now'), '+' + fmt(b.lo - cur)]);
  const tip = esc(tipRows(t('Tier {r}', { r: tierRange(tiers, i) }), rows));
  const band = `${fmtShort(b.lo)}${b.hi == null ? '+' : `<small class="sub">${esc(t('up to {n}', { n: fmtShort(b.hi) }))}</small>`}`;
  const vsNow = i > curIndex ? `<small class="sub vsnow">${esc(t('+{n} vs now', { n: fmtShort(b.lo - cur) }))}</small>` : '';
  const big = prev ? `<b class="up">+${fmtShort(extra)}</b>` : '<span class="muted">—</span>';
  return { tip, cells: `<td class="num">${band}</td><td class="num">${big}${vsNow}</td>` };
}

/* ---------- icons ---------- */

const ICONS = {
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M10 21v-6h4v6"/>',
  trophy: '<path d="M8 21h8"/><path d="M12 17v4"/><path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 5h3v2a3 3 0 0 1-3 3"/><path d="M7 5H4v2a3 3 0 0 0 3 3"/>',
  chart: '<path d="M3 17l6-6 4 4 8-8"/><path d="M14 7h7v7"/>',
  receipt: '<path d="M8 6h13"/><path d="M8 12h13"/><path d="M8 18h13"/><path d="M3 6h.01"/><path d="M3 12h.01"/><path d="M3 18h.01"/>',
  check: '<path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
  checkCircle: '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><path d="M22 4 12 14.01l-3-3"/>',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1"/>',
  settings: '<path d="M4 21v-7"/><path d="M4 10V3"/><path d="M12 21v-9"/><path d="M12 8V3"/><path d="M20 21v-5"/><path d="M20 12V3"/><path d="M1 14h6"/><path d="M9 8h6"/><path d="M17 16h6"/>',
  login: '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><path d="M10 17l5-5-5-5"/><path d="M15 12H3"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/>',
  menu: '<path d="M3 6h18"/><path d="M3 12h18"/><path d="M3 18h18"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
  moon: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>',
  bolt: '<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/>',
  alert: '<path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  trendDown: '<path d="M3 7l6 6 4-4 8 8"/><path d="M14 17h7v-7"/>',
  eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  table: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M3 15h18M9 4v16"/>',
  layers: '<path d="m12 2 10 5-10 5L2 7l10-5z"/><path d="m2 17 10 5 10-5"/><path d="m2 12 10 5 10-5"/>',
  key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  trash: '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/>',
  target: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  pause: '<circle cx="12" cy="12" r="10"/><path d="M10 9v6M14 9v6"/>',
  refresh: '<path d="M23 4v6h-6"/><path d="M1 20v-6h6"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>',
  wallet: '<path d="M20 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-4a2 2 0 0 0 0 4h4v4a1 1 0 0 1-1 1H5a2 2 0 0 1-2-2V5"/><path d="M17 14h.01"/>',
  crown: '<path d="M2 18h20"/><path d="m3 7 5 5 4-7 4 7 5-5-2 11H5z"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>',
  chevL: '<path d="m15 18-6-6 6-6"/>',
  chevR: '<path d="m9 18 6-6-6-6"/>',
  flag: '<path d="M5 21V4"/><path d="M5 4h12l-2.5 4L17 12H5"/>',
  pie: '<path d="M21.21 15.89A10 10 0 1 1 8 2.83"/><path d="M22 12A10 10 0 0 0 12 2v10z"/>',
};
function icon(name){
  return `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICONS[name] || ''}</svg>`;
}

/* ---------- theme ---------- */

function currentTheme(){ return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark'; }
function applyTheme(th){
  document.documentElement.setAttribute('data-theme', th);
  const m = document.querySelector('meta[name="theme-color"]');
  if (m) m.setAttribute('content', th === 'light' ? '#EEF2F8' : '#070B14');
}
function setTheme(th){
  if (th !== 'light' && th !== 'dark') return;
  applyTheme(th);
  storeSet(THEME_KEY, th);
  render();
}
function toggleTheme(){ setTheme(currentTheme() === 'dark' ? 'light' : 'dark'); }

/* ---------- session ---------- */

function readSession(){
  try{
    const s = JSON.parse(storeGet(SESSION_KEY) || 'null');
    if (s && s.token && s.role && s.exp > Date.now()) return s;
  }catch(e){}
  storeDel(SESSION_KEY);
  return null;
}
function saveSession(s){ storeSet(SESSION_KEY, JSON.stringify(s)); }
function clearSession(){ storeDel(SESSION_KEY); }
function isAdmin(){ return !!session && session.role === 'admin'; }
function isSeller(){ return !!session && session.role === 'seller'; }
/* Team leader: a seller who also manages their own team (its sales, leads, call time). */
function isLeader(){ return isSeller() && !!session.leader; }
/* Admin or team leader: may open the team pages. */
function isManager(){ return isAdmin() || isLeader(); }
/* May the current user record or change data for this seller? */
function canManage(name){
  if (isAdmin()) return true;
  if (!isSeller()) return false;
  if (name === session.name) return true;
  return isLeader() && teamOfName(name) === session.leader;
}
function endSession(message){
  session = null;
  clearSession();
  resetEditing();
  modal = null;
  data.auditLog = [];
  data.sellers.forEach(s => { s.username = ''; });
  authBanner = message ? { type: 'error', text: message } : null;
}

/* ---------- API ---------- */

function networkErrorText(){
  return DEMO ? t('Something went wrong in the demo. Please try again.')
    : t('Could not reach Google Sheets. Check your connection and try again — retrying won’t save anything twice.');
}
async function apiGet(){
  if (DEMO) return window.SalesPaceDemo.get(session ? session.token : null);
  let url = SCRIPT_URL;
  if (session) url += (url.indexOf('?') === -1 ? '?' : '&') + 'token=' + encodeURIComponent(session.token);
  const res = await fetch(url, { method: 'GET' });
  if (!res.ok) throw new Error('Request failed (' + res.status + ')');
  return res.json();
}
async function apiPost(payload, requestId){
  const body = Object.assign({}, payload, { clientRequestId: requestId || newRequestId() });
  if (session) body.token = session.token;
  let json;
  if (DEMO){
    json = await window.SalesPaceDemo.post(body);
  } else {
    const res = await fetch(SCRIPT_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error('Request failed (' + res.status + ')');
    json = await res.json();
  }
  json = json || { ok: false, error: 'Empty response from the server.' };
  if (json.authError && session){
    endSession(t('Your session has ended. Please log in again.'));
    afterLogin = { name: route.name, params: route.params };
    navigate('login');
  }
  return json;
}

function applyData(d){
  data.plan = Number(d.plan) || 0;
  data.sellers = (d.sellers || []).map(s => ({ name: String(s.name), hasLogin: !!s.hasLogin, username: s.username || '', startDate: isDateStr(s.startDate || '') ? s.startDate : '', endDate: isDateStr(s.endDate || '') ? s.endDate : '', endMonth: /^\d{4}-\d{2}$/.test(s.endMonth || '') ? s.endMonth : '', restDay: validRestDow(s.restDay), team: String(s.team || '1'), leader: !!s.leader }));
  data.products = Array.isArray(d.products) && d.products.length ? d.products.map(String) : PRODUCTS_DEFAULT;
  data.payments = Array.isArray(d.payments) && d.payments.length ? d.payments.map(String) : PAYMENTS_DEFAULT;
  data.entries = (d.entries || []).map(e => ({
    id: String(e.id), date: String(e.date), seller: String(e.seller || ''), amount: Number(e.amount) || 0, cls: CLASSES.indexOf(e.cls) !== -1 ? e.cls : '',
    product: data.products.indexOf(e.product) !== -1 ? e.product : '', payment: data.payments.indexOf(e.payment) !== -1 ? e.payment : '',
  }));
  data.leads = (d.leads || []).map(l => ({ date: String(l.date), seller: String(l.seller), taken: Number(l.taken) || 0, contacted: Number(l.contacted) || 0 }));
  leadIndex = new Map();
  data.leads.forEach(l => leadIndex.set(l.date + '\u0001' + l.seller, l));
  data.standards = (d.standards || []).map(s => ({ name: String(s.name), unit: String(s.unit || ''), minPerDay: Number(s.minPerDay) || 0 }));
  data.activity = (d.activity || []).map(a => ({ date: String(a.date), seller: String(a.seller), standard: String(a.standard), value: Number(a.value) || 0 }));
  data.auditLog = d.auditLog || [];
  data.adminExists = d.adminExists !== false;
  data.payConfigs = (d.payConfigs || []).slice().sort((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : 0));
  data.payBase = d.payBase || null;
  data.teamPlans = d.teamPlans && typeof d.teamPlans === 'object' ? d.teamPlans : {};
  data.teams = Array.isArray(d.teams) ? d.teams.map(x => ({ id: String(x.id), name: String(x.name || ''), car: /^[a-z0-9-]{1,40}$/.test(String(x.car || '')) ? String(x.car) : '' })) : [];
  activityIndex = new Map();
  data.activity.forEach(a => activityIndex.set(a.date + '\u0001' + a.seller + '\u0001' + a.standard, a));
  data.calls = (d.calls || []).map(c => ({ date: String(c.date), seller: String(c.seller), minutes: Number(c.minutes) || 0, count: Number(c.count) || 0 }));
  data.rnpTotals = (d.rnpTotals || []).map(x => ({ month: String(x.month), seller: String(x.seller), count: Number(x.count) || 0, calls: Number(x.calls) || 0, prod: x.prod && typeof x.prod === 'object' ? x.prod : {} }));
  callIndex = new Map();
  data.calls.forEach(c => callIndex.set(c.date + '\u0001' + c.seller, c.minutes));
  dataVersion++;
}
/* Leads taken / contacted by a seller on a day (RNP), or null. */
function leadsOn(date, seller){ return leadIndex.get(date + '\u0001' + seller) || null; }
function leadFields(name, date){
  const ld = leadsOn(date, name);
  return `
    <div class="form-grid lead-grid">
      <div class="field"><label for="lead-taken">${esc(t('Leads taken'))}</label><input type="number" inputmode="numeric" id="lead-taken" min="0" step="1" value="${ld ? ld.taken : ''}" placeholder="0" onkeydown="if(event.key==='Enter')submitActivity(${jsArg(name)})"></div>
      <div class="field"><label for="lead-contacted">${esc(t('Leads contacted'))}</label><input type="number" inputmode="numeric" id="lead-contacted" min="0" step="1" value="${ld ? ld.contacted : ''}" placeholder="0" onkeydown="if(event.key==='Enter')submitActivity(${jsArg(name)})"></div>
    </div>`;
}
function findActivity(date, seller, standard){ return activityIndex.get(date + '\u0001' + seller + '\u0001' + standard) || null; }
/* Logged call minutes for one seller on one day, or null when nothing was logged. */
function callMinutes(date, seller){ const v = callIndex.get(date + '\u0001' + seller); return v === undefined ? null : v; }

async function load(silent){
  if (!isConfigured()){ render(); return; }
  const seq = ++loadSeq;
  loading = true;
  if (!silent) render();
  let toLogin = false;
  try{
    const d = await apiGet();
    if (seq >= appliedSeq){
      appliedSeq = seq;
      applyData(d);
      if (session){
        if (d.me && d.me.role){
          session.role = d.me.role;
          session.name = d.me.name;
          session.leader = d.me.leader || '';
          // The admin may have just made this seller a leader (or not): fix the page.
          if (!canAccess(route.name)) setTimeout(() => navigate(homeFor()), 0);
          saveSession(session);
        } else {
          endSession(t('Your session has ended. Please log in again.'));
          if (!canAccess(route.name)){ afterLogin = { name: route.name, params: route.params }; toLogin = true; }
        }
      }
      loaded = true;
      syncError = null;
      lastSynced = new Date();
    }
  }catch(err){
    if (seq >= appliedSeq) syncError = (err && err.message) || String(err);
  }
  if (seq === loadSeq) loading = false;
  if (toLogin){ navigate('login'); return; }
  if (!silent || isPassiveView()) render();
}
function syncNow(){ load(false); }

function isPassiveView(){
  if (busy || authBusy || modal) return false;
  if (ui.editingEntryId || ui.editingStandardName) return false;
  const a = document.activeElement;
  if (a && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName)) return false;
  if (route.name === 'seller') return (route.params.tab || 'sales') === 'sales';
  return ['dashboard', 'leaderboard', 'mysales', 'compliance', 'team', 'salaries'].indexOf(route.name) !== -1;
}

async function runAction(payload, successText, opts){
  if (busy) return null;
  opts = opts || {};
  busy = true;
  pendingKey = opts.pendingKey || null;
  if (opts.formKey) delete errors[opts.formKey];
  render();
  let res = null;
  try{
    res = await apiPost(payload, opts.requestId);
    clearRequest(opts.requestKey);
    if (res.ok){
      if (opts.closeModal) modal = null;
      if (opts.onSuccess) opts.onSuccess(res);
      showToast(typeof successText === 'function' ? successText(res) : successText);
      busy = false;
      pendingKey = null;
      await load(true);
      if (opts.afterLoad) opts.afterLoad(res);
    } else if (!res.authError){
      errors[opts.formKey || 'page'] = trServer(res.error) || t('Could not save. Please try again.');
    }
  }catch(err){
    errors[opts.formKey || 'page'] = networkErrorText();
  }
  busy = false;
  pendingKey = null;
  render();
  return res;
}

/* ---------- toast ---------- */

function showToast(text, kind){
  if (!text) return;
  toastState = { text, kind: kind || 'success' };
  renderToast();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastState = null; renderToast(); }, 3600);
}
function renderToast(){
  let root = document.getElementById('toast-root');
  if (!root){
    root = document.createElement('div');
    root.id = 'toast-root';
    root.className = 'toast-wrap';
    root.setAttribute('aria-live', 'polite');
    document.body.appendChild(root);
  }
  root.innerHTML = toastState
    ? `<div class="toast ${toastState.kind}" role="status">${icon(toastState.kind === 'error' ? 'alert' : 'checkCircle')}<span>${esc(toastState.text)}</span></div>`
    : '';
}

/* ---------- routing ---------- */

const ROUTES = {
  dashboard:   { access: 'user',   icon: 'home',     label: 'Dashboard' },
  leaderboard: { access: 'user',   icon: 'trophy',   label: 'Leaderboard' },
  mysales:     { access: 'seller', icon: 'chart',    label: 'My sales & pay' },
  myentries:   { access: 'seller', icon: 'receipt',  label: 'My entries' },
  standards:   { access: 'seller', icon: 'check',    label: 'Daily standards' },
  entries:     { access: 'manager', icon: 'receipt',  label: 'Entries' },
  team:        { access: 'manager', icon: 'users',    label: 'Team' },
  salaries:    { access: 'manager', icon: 'wallet',   label: 'Salaries' },
  seller:      { access: 'manager', icon: 'user',     label: 'Seller workspace' },
  compliance:  { access: 'manager', icon: 'check',    label: 'Compliance' },
  rnp:         { access: 'manager', icon: 'table',    label: 'RNP' },
  today:       { access: 'user',   icon: 'flag',     label: 'Today' },
  race:        { access: 'admin',   icon: 'crown',    label: 'Team race' },
  weekly:      { access: 'admin',   icon: 'pie',      label: 'Weekly report' },
  settings:    { access: 'user',   icon: 'settings', label: 'Settings' },
  login:       { access: 'guest',  icon: 'login',    label: 'Log in' },
};
const WS_TABS = [['sales', 'Sales & pay'], ['entries', 'Entries'], ['standards', 'Standards'], ['account', 'Account']];

function hrefFor(name, params){
  let h = '#/' + name;
  if (params){
    const q = new URLSearchParams();
    Object.keys(params).forEach(k => { if (params[k] != null && params[k] !== '') q.set(k, params[k]); });
    const s = q.toString();
    if (s) h += '?' + s;
  }
  return h;
}
/* The route lives in the URL hash, mirrored in memory: inside sandboxed
   frames (published artifacts) history/hash changes can be refused. */
let memHash = null;
function currentHash(){ return memHash != null ? memHash : String(location.hash || ''); }
function parseHash(){
  const raw = currentHash().replace(/^#\/?/, '');
  const qi = raw.indexOf('?');
  const path = qi === -1 ? raw : raw.slice(0, qi);
  const params = {};
  if (qi !== -1){
    try{ new URLSearchParams(raw.slice(qi + 1)).forEach((v, k) => { params[k] = v; }); }catch(e){}
  }
  if (!path && session) return { name: homeFor(), params };
  return ROUTES[path] ? { name: path, params } : { name: 'dashboard', params: {} };
}
function canAccess(name){
  const a = (ROUTES[name] || {}).access;
  if (a === 'public') return true;
  if (a === 'guest') return !session;
  if (!session) return false;
  if (a === 'user') return true;
  if (a === 'manager') return isManager();
  return session.role === a;
}
function homeFor(){ return !session ? 'login' : isSeller() ? 'mysales' : 'dashboard'; }
function resolveRoute(r){
  if (canAccess(r.name)) return r;
  if (!session && r.name !== 'login'){ afterLogin = r; return { name: 'login', params: {} }; }
  return { name: homeFor(), params: {} };
}
function replaceHash(h){
  memHash = h;
  try{ history.replaceState(null, '', h); }catch(e){}
}
function onRouteChange(){
  const r = resolveRoute(parseHash());
  const h = hrefFor(r.name, r.params);
  if (currentHash() !== h) replaceHash(h);
  const changed = r.name !== route.name || JSON.stringify(r.params) !== JSON.stringify(route.params);
  if (changed){ resetEditing(); errors = {}; }
  route = r;
  sidebarOpen = false;
  render({ fresh: changed });
  if (changed && typeof window.scrollTo === 'function') window.scrollTo(0, 0);
}
function navigate(name, params){ goTo(hrefFor(name, params)); }
function goTo(h){
  if (currentHash() !== h){
    memHash = h;
    try{ history.pushState(null, '', h); }catch(e){}
  }
  onRouteChange();
}
function onBrowserNav(){ memHash = null; onRouteChange(); }
function onLinkClick(e){
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = e.target && e.target.closest ? e.target.closest('a[href^="#/"]') : null;
  if (!a) return;
  e.preventDefault();
  goTo(a.getAttribute('href'));
}
function toggleSidebar(force){
  sidebarOpen = typeof force === 'boolean' ? force : !sidebarOpen;
  render();
}

function navItemsFor(){
  if (!session) return [];
  if (isLeader()) return ['mysales', 'today', 'dashboard', 'leaderboard', 'myentries', 'standards', 'team', 'entries', 'salaries', 'compliance', 'rnp', 'settings'];
  if (session.role === 'seller') return ['mysales', 'today', 'dashboard', 'leaderboard', 'myentries', 'standards', 'settings'];
  return ['dashboard', 'today', 'leaderboard', 'race', 'weekly', 'entries', 'team', 'salaries', 'compliance', 'rnp', 'settings'];
}
function navLabel(r){ return r === 'dashboard' && isSeller() ? 'Team dashboard' : ROUTES[r].label; }
function shortLabel(r){
  if (r === 'dashboard' && isSeller()) return t('Team');
  return t(({ dashboard: 'Home', leaderboard: 'Ranking', mysales: 'My sales', myentries: 'Entries', entries: 'Entries', login: 'Log in' })[r] || ROUTES[r].label);
}
function crumbLabel(){
  if (route.name === 'seller' && route.params.name) return route.params.name + ' · ' + t('workspace');
  return t(navLabel(route.name));
}

/* ---------- month switcher (past results) ---------- */

function firstMonth(){
  let first = currentMonthKey();
  data.entries.forEach(e => { const m = e.date.slice(0, 7); if (m < first) first = m; });
  return first;
}
function viewMonth(){
  const cur = currentMonthKey();
  if (!ui.month || ui.month > cur) ui.month = cur;
  return ui.month;
}
function isPast(month){ return month < currentMonthKey(); }
function setMonth(m){
  if (!/^\d{4}-\d{2}$/.test(m)) return;
  const cur = currentMonthKey();
  ui.month = m > cur ? cur : (m < firstMonth() ? firstMonth() : m);
  render({ fresh: true });
}
function monthSwitch(){
  const m = viewMonth();
  const cur = currentMonthKey();
  const first = firstMonth();
  const months = [];
  for (let k = cur; k >= first && months.length < 36; k = addMonths(k, -1)) months.push(k);
  return `
    <div class="month-switch" role="group" aria-label="${esc(t('Month'))}">
      <button type="button" class="icon-btn" onclick="setMonth('${addMonths(m, -1)}')" ${m <= first ? 'disabled' : ''} aria-label="${esc(t('Previous month'))}">${icon('chevL')}</button>
      <label class="sr-only" for="month-pick">${esc(t('Month'))}</label>
      <select id="month-pick" data-fixed onchange="setMonth(this.value)">${months.map(k => `<option value="${k}" ${k === m ? 'selected' : ''}>${esc(monthLabel(k))}</option>`).join('')}</select>
      <button type="button" class="icon-btn" onclick="setMonth('${addMonths(m, 1)}')" ${m >= cur ? 'disabled' : ''} aria-label="${esc(t('Next month'))}">${icon('chevR')}</button>
      ${m !== cur ? `<button type="button" class="btn btn-sm btn-ghost" onclick="setMonth('${cur}')">${esc(t('This month'))}</button>` : ''}
    </div>`;
}
function pastBanner(m){
  return isPast(m) ? `<div class="banner banner-info" role="note"><span>${esc(t('You are looking at {month}. These are final results for that month.', { month: monthLabel(m) }))}</span><button type="button" class="btn btn-sm btn-ghost" onclick="setMonth('${currentMonthKey()}')">${esc(t('Back to this month'))}</button></div>` : '';
}

/* ---------- render core ---------- */

function captureUi(root){
  const snap = { values: {}, checks: {}, scroll: {}, focus: null };
  root.querySelectorAll('input[id], select[id], textarea[id]').forEach(el => {
    if (el.type === 'checkbox' || el.type === 'radio') snap.checks[el.id] = el.checked;
    else snap.values[el.id] = el.value;
  });
  root.querySelectorAll('[data-scroll]').forEach(el => { snap.scroll[el.getAttribute('data-scroll')] = el.scrollTop; });
  const a = document.activeElement;
  if (a && a.id && root.contains(a)){
    snap.focus = { id: a.id, start: null, end: null };
    try{ snap.focus.start = a.selectionStart; snap.focus.end = a.selectionEnd; }catch(e){}
  }
  return snap;
}
function restoreUi(snap){
  Object.keys(snap.values).forEach(id => {
    if (resetFields.has(id)) return;
    const el = document.getElementById(id);
    if (!el || !('value' in el)) return;
    if (el.hasAttribute('data-fixed')) return;
    if (el.tagName === 'SELECT' && !Array.prototype.some.call(el.options, o => o.value === snap.values[id])) return;
    el.value = snap.values[id];
  });
  Object.keys(snap.checks).forEach(id => {
    if (resetFields.has(id)) return;
    const el = document.getElementById(id);
    if (el) el.checked = snap.checks[id];
  });
  Object.keys(snap.scroll).forEach(k => {
    const el = document.querySelector(`[data-scroll="${k}"]`);
    if (el) el.scrollTop = snap.scroll[k];
  });
  if (snap.focus && !focusAfter){
    const el = document.getElementById(snap.focus.id);
    if (el && !el.disabled){
      try{ el.focus({ preventScroll: true }); }catch(e){ el.focus(); }
      if (snap.focus.start != null){ try{ el.setSelectionRange(snap.focus.start, snap.focus.end); }catch(e){} }
    }
  }
}
function applyFocusAfter(){
  if (!focusAfter) return;
  const el = document.getElementById(focusAfter);
  focusAfter = null;
  if (!el) return;
  try{ el.focus({ preventScroll: true }); }catch(e){ el.focus(); }
  if (el.tagName === 'INPUT' && el.type === 'text'){
    try{ const n = el.value.length; el.setSelectionRange(n, n); }catch(e){}
  }
}
function render(opts){
  const app = document.getElementById('app');
  if (!app) return;
  const fresh = !!(opts && opts.fresh);
  const snap = fresh ? null : captureUi(app);
  const y = window.scrollY || 0;
  app.className = '';
  app.innerHTML = renderShell();
  if (snap) restoreUi(snap);
  resetFields.clear();
  if (Math.abs((window.scrollY || 0) - y) > 1) window.scrollTo(0, y);
  applyFocusAfter();
  if (document.getElementById('bulk-total')) updateBulkTotal();
  document.body.classList.toggle('modal-open', !!modal);
  if (loaded || !isConfigured()) markLoaded();
}
function markLoaded(){
  if (document.body && !document.body.classList.contains('loaded')){
    setTimeout(() => document.body.classList.add('loaded'), 700);
  }
}

/* ---------- shell ---------- */

function renderShell(){
  // Not logged in: only the welcome + login screen, no menu, no team data.
  if (!session) return `<div class="welcome-shell">${renderWelcome()}</div>${renderModal()}`;
  return `
  <div class="app ${sidebarOpen ? 'sidebar-open' : ''}">
    ${renderSidebar()}
    <div class="scrim" onclick="toggleSidebar(false)"></div>
    <div class="main">
      ${renderTopbar()}
      <main class="content" id="main-content">${renderView()}</main>
    </div>
    ${renderBottomNav()}
  </div>
  ${renderModal()}`;
}


function renderWelcome(){
  const dark = currentTheme() === 'dark';
  const ab = authBanner ? `<div class="banner banner-${authBanner.type}" role="${authBanner.type === 'error' ? 'alert' : 'status'}">${esc(authBanner.text)}</div>` : '';
  const setup = loaded && !data.adminExists;
  const form = setup ? `
        <h2>${esc(t('Set up admin access'))}</h2>
        <p class="muted">${esc(t('No admin account exists yet. You’re creating it now.'))}</p>
        ${ab}
        <div class="field"><label for="setup-username">${esc(t('Username'))}</label><input type="text" id="setup-username" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false"></div>
        <div class="field"><label for="setup-password">${esc(t('Password'))}</label><input type="password" id="setup-password" autocomplete="new-password"></div>
        <div class="field"><label for="setup-password-confirm">${esc(t('Confirm password'))}</label><input type="password" id="setup-password-confirm" autocomplete="new-password" onkeydown="if(event.key==='Enter')attemptAdminSetup()"></div>
        <button type="button" class="btn btn-block" onclick="attemptAdminSetup()" ${authBusy ? 'disabled' : ''}>${esc(authBusy ? t('Creating…') : t('Create admin account'))}</button>` : `
        <h2>${esc(t('Log in'))}</h2>
        <p class="muted">${esc(t('Sellers, team leaders and the admin use the same login.'))}</p>
        ${ab}
        <div class="field"><label for="login-username">${esc(t('Username'))}</label><input type="text" id="login-username" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false"></div>
        <div class="field"><label for="login-password">${esc(t('Password'))}</label><input type="password" id="login-password" autocomplete="current-password" onkeydown="if(event.key==='Enter')attemptLogin()"></div>
        <button type="button" class="btn btn-block" onclick="attemptLogin()" ${authBusy ? 'disabled' : ''}>${esc(authBusy ? t('Logging in…') : t('Log in'))}</button>
        <p class="hint">${esc(t('You’ll stay logged in on this device for 7 days, until you log out. No login yet? Ask your admin.'))}</p>`;
  const feats = [
    ['target', t('Pace to plan'), t('See every day how far you are from your monthly plan.')],
    ['wallet', t('Pay you can see'), t('Your salary tier updates with every sale.')],
    ['crown', t('Team race'), t('Teams compete week by week.')],
  ];
  const demo = DEMO ? `
      <section class="card welcome-demo">
        ${cardHead('bolt', esc(t('Demo accounts')))}
        <div class="demo-accounts">
          ${window.SalesPaceDemo.accounts.map(a => `
            <button type="button" class="demo-acc ${a.role === 'admin' ? 'admin' : ''}" onclick="demoLogin(${jsArg(a.username)})" ${authBusy ? 'disabled' : ''}>
              <b>${a.role === 'admin' ? esc(t('Admin — full control')) : esc(a.name) + (a.role === 'leader' ? ' · ' + esc(t('Team leader')) : '')}</b>
              <span>${esc(a.username)}${a.note ? ' · ' + esc(t(a.note)) : ''}</span>
            </button>`).join('')}
        </div>
      </section>` : '';
  return `
    <div class="welcome-top">
      <div class="brand">${icon('bolt')}<span>SALES <b>PACE</b></span></div>
      <div class="welcome-tools">
        <button type="button" class="icon-btn" onclick="toggleLang()" aria-label="${esc(lang === 'en' ? 'O‘zbek tiliga o‘tish' : 'Switch to English')}">${lang === 'en' ? 'UZ' : 'EN'}</button>
        <button type="button" class="icon-btn" onclick="toggleTheme()" aria-label="${esc(dark ? t('Switch to light theme') : t('Switch to dark theme'))}">${icon(dark ? 'sun' : 'moon')}</button>
      </div>
    </div>
    <main class="welcome" id="main-content">
      <section class="welcome-hero">
        <p class="kicker">${esc(t('Englify sales team'))}</p>
        <h1>${esc(t('Welcome to Sales Pace'))}</h1>
        <p class="welcome-lead">${esc(t('Your sales, plan, pay and team — in one place. Log in to see them.'))}</p>
        <ul class="welcome-feats">${feats.map(f => `<li>${icon(f[0])}<div><strong>${esc(f[1])}</strong><span>${esc(f[2])}</span></div></li>`).join('')}</ul>
      </section>
      <section class="card slash welcome-login">${form}</section>
      ${demo}
    </main>`;
}

function renderSidebar(){
  const items = navItemsFor().map(r => {
    const active = route.name === r;
    return `<a class="nav-item ${active ? 'active' : ''}" href="${hrefFor(r)}" ${active ? 'aria-current="page"' : ''}>${icon(ROUTES[r].icon)}<span>${esc(t(navLabel(r)))}</span></a>`;
  }).join('');
  let workspaces = '';
  if (isManager() && loaded && activeSellers().length){
    const risks = teamRisks();
    workspaces = `
      <div class="nav-label">${esc(t('Seller workspaces'))}${multiTeam() ? ' · ' + esc(teamName(curTeam())) : ''}</div>
      <nav class="seller-nav" aria-label="${esc(t('Seller workspaces'))}">
        ${activeSellers().map(s => {
          const r = risks[s.name].risk;
          const active = route.name === 'seller' && route.params.name === s.name;
          return `<a class="seller-link ${active ? 'active' : ''}" href="${hrefFor('seller', { name: s.name })}" ${active ? 'aria-current="page"' : ''} title="${esc(r ? r.label : t('No plan'))}">
            <span class="risk-dot ${r ? r.level : ''}" aria-hidden="true"></span><span class="name">${esc(s.name)}</span>
          </a>`;
        }).join('')}
      </nav>`;
  }
  const foot = session ? `
    <div class="sidebar-user">
      <span class="avatar ${isAdmin() ? 'admin' : ''}">${esc(initial(session.name))}</span>
      <div class="who">
        <div class="who-name">${esc(session.name)}</div>
        <div class="who-role">${esc(isAdmin() ? t('Admin') : isLeader() ? t('Team leader') + ' · ' + teamName(session.leader) : t('Seller'))}</div>
      </div>
      <button type="button" class="icon-btn" onclick="logOut()" aria-label="${esc(t('Log out'))}" title="${esc(t('Log out'))}">${icon('logout')}</button>
    </div>` : `<a class="btn btn-block" href="${hrefFor('login')}">${icon('login')}<span>${esc(t('Log in'))}</span></a>`;
  return `
    <aside class="sidebar" aria-label="${esc(t('Main navigation'))}">
      <a class="brand" href="${hrefFor('dashboard')}">
        <span class="brand-mark" aria-hidden="true">${icon('bolt')}</span>
        <span class="brand-name">Sales <b>Pace</b></span>
      </a>
      <div>
        <div class="nav-label">${esc(t('Menu'))}</div>
        <nav class="nav">${items}</nav>
      </div>
      ${workspaces ? `<div>${workspaces}</div>` : ''}
      <div class="sidebar-foot">
        ${DEMO ? `<span class="pill demo">${esc(t('Demo mode'))}</span>` : ''}
        ${foot}
      </div>
    </aside>`;
}

function syncStatusHtml(){
  if (DEMO || !isConfigured() || !loaded) return '';
  if (loading) return `<span class="sync-status">${esc(t('Syncing…'))}</span>`;
  if (syncError) return `<span class="sync-status err">${esc(t('Offline'))} · <button type="button" class="btn-link" onclick="syncNow()">${esc(t('Retry'))}</button></span>`;
  if (lastSynced){
    const tm = pad(lastSynced.getHours()) + ':' + pad(lastSynced.getMinutes());
    return `<span class="sync-status">${esc(t('Synced {time}', { time: tm }))} · <button type="button" class="btn-link" onclick="syncNow()">${esc(t('Sync'))}</button></span>`;
  }
  return '';
}
function renderTopbar(){
  const dark = currentTheme() === 'dark';
  const right = session ? `
      ${route.name !== 'login' ? `<button type="button" class="btn btn-sm add-sale-btn" onclick="openSaleModal()">${icon('plus')}<span>${esc(t('Add sale'))}</span></button>` : ''}
      <a class="user-chip" href="${hrefFor('settings')}" title="${esc(t('Account settings'))}">
        <span class="avatar sm ${isAdmin() ? 'admin' : ''}">${esc(initial(session.name))}</span>
        <span class="chip-name">${esc(session.name)}</span>
        <span class="pill ${isAdmin() ? 'role-admin' : isLeader() ? 'role-leader' : 'role-seller'}">${esc(isAdmin() ? t('Admin') : isLeader() ? t('Leader') : t('Seller'))}</span>
      </a>`
    : (route.name === 'login' ? '' : `<a class="btn btn-sm" href="${hrefFor('login')}">${icon('login')}<span>${esc(t('Log in'))}</span></a>`);
  return `
    <header class="topbar">
      <button type="button" class="icon-btn menu-btn" onclick="toggleSidebar()" aria-label="${esc(sidebarOpen ? t('Close menu') : t('Open menu'))}" aria-expanded="${sidebarOpen}">${icon('menu')}</button>
      <div class="topbar-title"><span class="crumb">${esc(crumbLabel())} <span>· ${esc(monthLabel(currentMonthKey()))}</span></span></div>
      <div class="topbar-right">
        ${syncStatusHtml()}
        <button type="button" class="icon-btn lang-toggle" onclick="toggleLang()" aria-label="${esc(lang === 'en' ? 'O‘zbek tiliga o‘tish' : 'Switch to English')}" title="${esc(lang === 'en' ? 'O‘zbekcha' : 'English')}">${lang === 'en' ? 'UZ' : 'EN'}</button>
        <button type="button" class="icon-btn theme-toggle" onclick="toggleTheme()" aria-label="${esc(dark ? t('Switch to light theme') : t('Switch to dark theme'))}" title="${esc(dark ? t('Light theme') : t('Dark theme'))}">${icon(dark ? 'sun' : 'moon')}</button>
        ${right}
      </div>
    </header>`;
}

function renderBottomNav(){
  let items;
  if (!session) return '';
  else if (isLeader()) items = ['mysales', 'team', 'add', 'entries', 'more'];
  else if (isSeller()) items = ['mysales', 'today', 'add', 'myentries', 'more'];
  else items = ['dashboard', 'salaries', 'add', 'entries', 'more'];
  return `<nav class="bottom-nav" aria-label="${esc(t('Quick navigation'))}">${items.map(it => {
    if (it === 'more') return `<button type="button" class="bottom-item ${sidebarOpen ? 'active' : ''}" onclick="toggleSidebar()" aria-expanded="${sidebarOpen}">${icon('more')}<span>${esc(t('More'))}</span></button>`;
    if (it === 'add') return `<button type="button" class="bottom-add" onclick="openSaleModal()" aria-label="${esc(t('Add sale'))}"><span class="plus">${icon('plus')}</span><span>${esc(t('Add sale'))}</span></button>`;
    const active = route.name === it;
    return `<a class="bottom-item ${active ? 'active' : ''}" href="${hrefFor(it)}" ${active ? 'aria-current="page"' : ''}>${icon(ROUTES[it].icon)}<span>${esc(it === 'salaries' ? t('Salaries') : shortLabel(it))}</span></a>`;
  }).join('')}</nav>`;
}

function renderView(){
  if (!isConfigured()) return viewNotConfigured();
  if (route.name === 'login') return viewLogin();
  if (!loaded){
    if (syncError) return viewLoadError();
    return `<section class="card" aria-busy="true"><p>${esc(DEMO ? t('Loading demo data…') : t('Loading data from Google Sheets…'))}</p></section>`;
  }
  const refreshBanner = syncError ? `
    <div class="banner banner-error" role="alert">
      <span>${esc(t('Could not refresh data. Showing the last successfully loaded data.'))}</span>
      <button type="button" class="btn btn-sm btn-ghost" onclick="syncNow()">${esc(t('Retry'))}</button>
    </div>` : '';
  let body;
  switch (route.name){
    case 'dashboard':   body = viewDashboard(); break;
    case 'leaderboard': body = viewLeaderboard(); break;
    case 'mysales':     body = viewMySales(); break;
    case 'myentries':   body = viewMyEntries(); break;
    case 'standards':   body = viewMyStandards(); break;
    case 'entries':     body = viewEntries(); break;
    case 'team':        body = viewTeam(); break;
    case 'salaries':    body = viewSalaries(); break;
    case 'seller':      body = viewWorkspace(); break;
    case 'compliance':  body = viewCompliance(); break;
    case 'rnp':         body = viewRnp(); break;
    case 'today':       body = viewToday(); break;
    case 'race':        body = viewRace(); break;
    case 'weekly':      body = viewWeekly(); break;
    case 'settings':    body = viewSettings(); break;
    default:            body = viewDashboard();
  }
  return refreshBanner + errorHtml('page') + body;
}

/* ---------- shared view pieces ---------- */

function pageHead(eyebrow, title, sub, actions){
  return `<header class="page-head">
    <div>
      ${eyebrow ? `<div class="eyebrow">${eyebrow}</div>` : ''}
      <h1>${title}</h1>
      ${sub ? `<div class="sub">${sub}</div>` : ''}
    </div>
    ${actions ? `<div class="page-actions">${actions}</div>` : ''}
  </header>`;
}
function cardHead(iconName, title, right){
  return `<div class="card-head"><h2 class="card-title">${iconName ? icon(iconName) : ''}${title}</h2>${right || ''}</div>`;
}
function riskPill(r){ return r ? `<span class="pill ${r.level}">${esc(r.label)}</span>` : `<span class="pill">${esc(t('No plan'))}</span>`; }
function catPill(cat){ return `<span class="pill plain cat-${cat || 'none'}">${esc(catLabel(cat))}</span>`; }
function paceTone(status){ return { good: 'ok', warn: 'needsattention', bad: 'critical' }[status] || ''; }
function sellerSelect(id, selected, cls, placeholder, extra){
  return `<select id="${id}" class="${cls || ''}" ${extra || ''}>
    ${placeholder ? `<option value="">${esc(placeholder)}</option>` : ''}
    ${data.sellers.filter(s => (!isDeactivated(s) || s.name === selected) && (!isLeader() || canManage(s.name))).map(s => `<option value="${esc(s.name)}" ${s.name === selected ? 'selected' : ''}>${esc(s.name)}${isDeactivated(s) ? ' · ' + esc(t('Deactivated')) : ''}</option>`).join('')}
  </select>`;
}
function personCell(name, opts){
  opts = opts || {};
  const inner = `<span class="avatar sm">${esc(initial(name))}</span><span>${esc(name)}</span>${opts.me ? ` <span class="pill role-seller">${esc(t('You'))}</span>` : ''}${opts.tag || ''}`;
  if (isManager() && canManage(name) && sellerByName(name)) return `<a class="person" href="${hrefFor('seller', { name, tab: opts.tab })}">${inner}</a>`;
  return `<span class="person">${inner}</span>`;
}

/* hitPct: what the milestone ticks are judged on (plan sellers only in sum mode). */
function renderTrack(pctComplete, label, marks, hitPct){
  const pct = Math.min(Math.max(pctComplete, 0), 100);
  const hp = hitPct == null ? pctComplete : hitPct;
  const ms = (marks || [25, 55, 80]).filter(m => m > 0 && m < 100).map(m =>
    `<div class="checkpoint ${hp >= m ? 'hit' : ''}" style="left:${m}%" data-label="${pctText(m)}"></div>`).join('');
  return `
    <div class="track" role="progressbar" aria-valuenow="${pctComplete.toFixed(1)}" aria-valuemin="0" aria-valuemax="100" aria-label="${esc(label)}">
      <div class="track-fill ${pctComplete >= 100 ? 'done' : ''}" style="width:${pct.toFixed(1)}%"></div>
      ${ms}
    </div>`;
}

function renderHero(label, amount, stats, marks, note, extra){
  const info = stats.info;
  const m = info.monthKey;
  const daysText = stats.closed
    ? esc(t('Month closed'))
    : esc(t('Day {d} of {n}', { d: info.dayOfMonth, n: info.daysInMonth })) + ' · ' + esc(stats.restDow != null ? cnt(stats.daysLeft, '{n} working day left', '{n} working days left') : cnt(stats.daysLeft, '{n} day left', '{n} days left'))
      + (stats.restToday ? ' · ' + esc(t('Rest day today')) : '');
  // Where the bar "should" be today: the team reward path (25 / 55 / 80%),
  // or for a seller the share of their working days already behind them.
  let expected = null;
  if (!stats.closed && stats.plan > 0){
    if (!marks) expected = expectedRewardPct(info.dayOfMonth, info.daysInMonth);
    else {
      const sd = stats.startDay || 1;
      const all = workDaysBetween(m, sd, info.daysInMonth, stats.restDow);
      expected = all > 0 ? Math.min(100, workDaysBetween(m, sd, info.dayOfMonth, stats.restDow) / all * 100) : 0;
    }
  }
  const gap = expected == null ? 0 : stats.totalSold - stats.plan * expected / 100;
  const pct = stats.pctComplete;
  const tr = renderTrack(pct, label, marks), cut = tr.lastIndexOf('</div>');
  const bar = tr.slice(0, cut) + (expected != null ? `<div class="pace-mark" style="left:${expected.toFixed(1)}%"><span>${esc(t('Expected today {p}%', { p: Math.round(expected) }))}</span></div>` : '') + tr.slice(cut);
  return `
    <section class="card hero" aria-label="${esc(label)}">
      <div class="hero-top">
        <div>
          <div class="hero-label">${esc(t('Sold so far'))} · ${esc(label)}${note ? ` <span class="pill plain">${esc(note)}</span>` : ''}${extra && extra.amount > 0 ? ` <span class="pill extra-pill" title="${esc(extra.names.join(', ') + ' · ' + t('Total with extra: {v}', { v: money(extra.total) }))}">${esc(extra.included ? t('incl. +{v} extra', { v: fmtShort(extra.amount) }) : t('+{v} extra', { v: fmtShort(extra.amount) }))}</span>` : ''}</div>
          <div class="hero-amount num">${fmt(stats.totalSold)}<small>so'm</small></div>
        </div>
        <div class="hero-of">
          <b>${pct.toFixed(pct < 10 ? 1 : 0)}%</b>
          <span>${esc(t('of the {plan} plan', { plan: fmt(amount) }))}</span>
        </div>
      </div>
      <div class="track-row">
        ${bar}
        <div class="track-pct num">${pct.toFixed(pct < 10 ? 1 : 0)}%</div>
      </div>
      <div class="hero-facts">
        <div>${esc(monthLabel(m))}<b style="font-family:var(--font-body);font-weight:500">${daysText}</b></div>
        ${expected != null ? `<div>${esc(gap < 0 ? t('Behind today’s pace by') : t('Ahead of today’s pace by'))}<b class="${gap < 0 ? 'bad' : 'good'}">${money(Math.abs(Math.round(gap)))}</b></div>` : `<div>${esc(t('Sold'))}<b>${money(stats.totalSold)}</b></div>`}
        <div>${stats.remaining > 0 ? esc(t('Remaining to plan')) : esc(t('Plan reached'))}<b>${stats.remaining > 0 ? money(stats.remaining) : '🎉'}</b></div>
      </div>
    </section>`;
}

function renderStatTiles(stats, todaySold, isTeam){
  if (stats.closed){
    const best = stats.bestDay;
    return `
      <section class="stat-grid" aria-label="${esc(t('Key numbers'))}">
        <div class="stat-tile status-${stats.paceStatus}">
          <div class="stat-label">${esc(t('Plan completed'))}</div>
          <div class="stat-value num">${stats.pctComplete.toFixed(1)}%</div>
          <div class="stat-sub">${esc(t('{sold} of {plan}', { sold: fmtShort(stats.totalSold), plan: fmtShort(stats.plan) }))}</div>
        </div>
        <div class="stat-tile">
          <div class="stat-label">${esc(t('Average per day'))}</div>
          <div class="stat-value num">${fmt(stats.recentAvgDaily)}</div>
          <div class="stat-sub">${esc(stats.restDow != null ? t('over {n} working days', { n: stats.recentDays }) : t('over {n} days', { n: stats.info.daysInMonth }))}</div>
        </div>
        <div class="stat-tile">
          <div class="stat-label">${esc(t('Best day'))}</div>
          <div class="stat-value num">${best ? fmt(best.amount) : '—'}</div>
          <div class="stat-sub">${best ? esc(shortDay(stats.info.monthKey + '-' + pad(best.day))) : esc(t('No sales'))}</div>
        </div>
        <div class="stat-tile">
          <div class="stat-label">${esc(t('Sales logged'))}</div>
          <div class="stat-value num">${stats.entries.length}</div>
          <div class="stat-sub">${esc(t('on {n} days', { n: stats.activeDays }))}</div>
        </div>
      </section>`;
  }
  const done = stats.remaining <= 0;
  const need = stats.dailyTarget;
  const todayGood = done || (need > 0 && todaySold >= need);
  const todaySub = done ? t('Plan already reached') : stats.restToday ? t('Rest day: no target today') : (need > 0 ? t('{p}% of today’s {need} need', { p: Math.round(todaySold / need * 100), need: fmtShort(need) }) : '—');
  const avgSub = done ? t("so'm/day recent pace") : t("so'm/day · {p}% of what’s needed", { p: Math.round(stats.paceRatio * 100) });
  return `
    <section class="stat-grid" aria-label="${esc(t('Key numbers'))}">
      <div class="stat-tile ${todayGood ? 'status-good' : ''}">
        <div class="stat-label">${esc(t('Sold today'))}</div>
        <div class="stat-value num">${fmt(todaySold)}</div>
        <div class="stat-sub">${esc(todaySub)}</div>
      </div>
      <div class="stat-tile status-${done ? 'good' : stats.neededStatus}">
        <div class="stat-label">${esc(t('Needed per day'))}</div>
        <div class="stat-value num">${done ? '🎉' : fmt(need)}</div>
        <div class="stat-sub">${esc(done ? t('Plan complete') : (stats.restDow != null ? t("so'm per working day to reach 100% of the plan") : t("so'm/day to reach 100% of the plan")))}</div>
      </div>
      <div class="stat-tile">
        <div class="stat-label">${esc(stats.restDow != null ? (stats.recentDays > 0 ? t('{n}-working-day average', { n: stats.recentDays }) : t('Recent average')) : t('{n}-day average', { n: stats.recentDays }))}</div>
        <div class="stat-value num">${fmt(stats.recentAvgDaily)}</div>
        <div class="stat-sub">${esc(avgSub)}</div>
      </div>
      <div class="stat-tile status-${stats.paceStatus}">
        <div class="stat-label">${esc(t('Projected finish'))}</div>
        <div class="stat-value num">${stats.forecastPct.toFixed(0)}%</div>
        <div class="stat-sub">${esc(t("≈ {amount} so'm by month end", { amount: fmtShort(stats.forecastTotal) }))}</div>
      </div>
    </section>`;
}

function renderChartCard(stats, title, opts){
  opts = opts || {};
  const team = opts.reward !== false;
  const fcColor = { good: 'var(--good-solid)', warn: '#E8A522', bad: 'var(--bad-solid)' }[stats.paceStatus];
  return `
    <section class="card slash" aria-label="${esc(title)}">
      ${cardHead('chart', esc(title), stats.closed ? `<span class="pill ${paceTone(stats.paceStatus)}">${esc(t('Final {p}%', { p: stats.pctComplete.toFixed(0) }))}</span>` : `<span class="pill ${paceTone(stats.paceStatus)}">${esc(t('Forecast {p}%', { p: stats.forecastPct.toFixed(0) }))}</span>`)}
      ${buildChart(stats, opts)}
      <div class="legend">
        <span><i style="border-color:var(--good-solid)"></i>${esc(t('Actual'))}</span>
        ${stats.closed ? '' : `<span><i class="dash" style="border-color:${fcColor}"></i>${esc(t('Forecast'))}</span>`}
        ${team ? `<span><i class="dash" style="border-color:var(--ch-reward)"></i>${esc(t('Reward pace 25 / 55 / 80%'))}</span>` : `<span><i style="border-color:var(--ch-grid)"></i>${esc(t('Pay tier lines'))}</span>`}
        <span><i class="dot" style="border-color:var(--ch-plan)"></i>${esc(t('Even pace to 100%'))}</span>
      </div>
    </section>`;
}

function renderDecadesCard(stats, planOnly){
  return `
    <section class="card slash" aria-label="${esc(t('Team reward milestones'))}">
      ${cardHead('target', esc(t('Team reward milestones')), `<span class="kicker">${esc(t('25% by day 10 · 55% by day 20 · 80% by month end'))}</span>`)}
      ${planOnly ? `<p class="hint decade-note">${esc(t('Counts sales of plan sellers only. Extra sales are not included.'))}</p>` : ''}
      <div class="decade-grid">${stats.decades.map(renderDecadeCard).join('')}</div>
    </section>`;
}

function monthLeaderboard(month){
  const board = computeLeaderboard(monthEntries(teamEntries(), month), rosterFor(month).map(s => s.name));
  let prev = null, rank = 0;
  return board.map((x, i) => {
    if (prev === null || x.amount !== prev){ rank = i + 1; prev = x.amount; }
    return { name: x.name, amount: x.amount, rank };
  });
}
function medal(l){ return `<span class="medal ${l.amount > 0 && l.rank <= 3 ? 'm' + l.rank : ''}">${l.rank}</span>`; }
function pctCell(amount, plan){
  if (!(plan > 0)) return `<span class="muted">${esc(t('No plan'))}</span>`;
  const p = amount / plan * 100;
  return `<div class="pct-cell"><div class="mini-track"><span class="${p >= 100 ? 'done' : ''}" style="width:${Math.min(p, 100).toFixed(1)}%"></span></div><span class="num">${p.toFixed(0)}%</span></div>`;
}

function renderClassMix(list, title){
  const total = sumAmounts(list);
  const by = {};
  list.forEach(e => { const k = e.cls || '—'; by[k] = (by[k] || 0) + e.amount; });
  const keys = CLASSES.concat(by['—'] ? ['—'] : []);
  const rows = keys.map(k => {
    const amt = by[k] || 0;
    const share = total > 0 ? amt / total * 100 : 0;
    const n = list.filter(e => (e.cls || '—') === k).length;
    return `<div class="mix-row" data-tip="${esc(tipRows(k === '—' ? t('No class') : k + ' · ' + t(CLASS_NAMES[k]), [[t('Amount'), fmt(amt) + " so'm"], [t('Sales'), String(n)], [t('Share of money'), share.toFixed(1) + '%']]))}">
      <span class="mix-name">${k === '—' ? `<span class="pill">—</span> ${esc(t('No class'))}` : `${classPill(k)} ${esc(t(CLASS_NAMES[k]))}`}</span>
      <span class="mini-track"><span class="mix-${k === '—' ? 'none' : k}" style="width:${share.toFixed(1)}%"></span></span>
      <span class="mix-amt num">${fmtShort(amt)} <span class="muted">${share.toFixed(0)}%</span></span>
    </div>`;
  }).join('');
  return `
    <section class="card" aria-label="${esc(title)}">
      ${cardHead('pie', esc(title), `<span class="kicker num">${money(total)}</span>`)}
      <div class="mix">${rows}</div>
    </section>`;
}

/* ---------- risk ---------- */

let riskMemo = null;
function teamRisks(){
  const today = todayStr();
  if (riskMemo && riskMemo.v === dataVersion && riskMemo.today === today && riskMemo.lang === lang) return riskMemo.map;
  const map = {};
  const month = today.slice(0, 7);
  data.sellers.forEach(s => {
    const mine = data.entries.filter(e => e.seller === s.name);
    const info = sellerInfo(s.name, month);
    const stats = computeStats(mine, info.plan, month, { startDay: info.pf.startDay, restDow: info.restDow });
    const todaySold = sumAmounts(mine.filter(e => e.date === today));
    const last = lastSaleDate(mine);
    const restToday = isRestDate(today, info.restDow);
    // Rest day: no standards expected, and rest days don't count as "days without a sale".
    const compliantToday = data.standards.length && !restToday
      ? data.standards.every(std => { const r = findActivity(today, s.name, std.name); return !!r && r.value >= std.minPerDay; })
      : null;
    const daysSinceLastSale = last ? workDaysSince(last < s.startDate ? s.startDate : last, today, info.restDow) : (s.startDate && s.startDate <= today ? workDaysSince(s.startDate, today, info.restDow) : null);
    const risk = !isDeactivated(s) && info.plan > 0 && stats.started ? classifyRisk(stats, { daysSinceLastSale, compliantToday }) : null;
    map[s.name] = { seller: s, info, stats, todaySold, last, compliantToday, risk, restToday };
  });
  riskMemo = { v: dataVersion, today, map, lang };
  return map;
}
const RISK_LEVELS = [['critical', 'Critical', 'alert'], ['atrisk', 'At risk', 'trendDown'], ['needsattention', 'Need attention', 'eye'], ['ontrack', 'On track', 'checkCircle']];
function toggleRiskList(level){ ui.openRiskLevel = ui.openRiskLevel === level ? null : level; render(); }
function renderActionCenter(){
  const map = teamRisks();
  const snaps = activeSellers().map(s => map[s.name]);
  const withPlan = snaps.filter(x => x.risk);
  const noPlan = snaps.filter(x => !x.risk);
  if (!withPlan.length){
    return `<section class="card" aria-label="${esc(t('Action Center'))}">${cardHead('bolt', esc(t('Action Center')))}<p>${esc(t('Give sellers a category to start tracking who’s on pace.'))}</p></section>`;
  }
  const buckets = { critical: [], atrisk: [], needsattention: [], ontrack: [] };
  withPlan.forEach(x => buckets[x.risk.level].push(x));
  let open = ui.openRiskLevel;
  if (open === 'auto') open = ['critical', 'atrisk', 'needsattention'].find(l => buckets[l].length) || null;
  const tiles = RISK_LEVELS.map(([level, label, ic]) => {
    const n = buckets[level].length;
    const isOpen = open === level;
    return `
      <button type="button" class="action-tile tone-${level} ${n ? 'has' : ''} ${isOpen ? 'open' : ''}" onclick="toggleRiskList('${level}')" ${n ? '' : 'disabled'} aria-expanded="${isOpen}">
        <span class="tile-icon">${icon(ic)}</span>
        <span><span class="count num" style="display:block">${n}</span><span class="label" style="display:block">${esc(t(label))}</span></span>
      </button>`;
  }).join('');
  const list = open && buckets[open].length ? `
    <div class="risk-list">
      ${buckets[open].map(x => `
        <a class="risk-row" href="${hrefFor('seller', { name: x.seller.name })}">
          <span class="who-cell"><span class="avatar sm">${esc(initial(x.seller.name))}</span>${esc(x.seller.name)} ${riskPill(x.risk)}</span>
          <span class="reason">${esc(x.risk.reason)}</span>
          <span class="go">${esc(t('Open workspace'))} →</span>
        </a>`).join('')}
    </div>` : '';
  const np = noPlan.length ? `<p class="hint">${noPlan.map(x => `<a href="${hrefFor('seller', { name: x.seller.name, tab: 'account' })}">${esc(x.seller.name)}</a>`).join(', ')} — ${esc(t('no category or plan yet.'))}</p>` : '';
  return `
    <section class="card" aria-label="${esc(t('Action Center'))}">
      ${cardHead('bolt', esc(t('Action Center')), `<span class="kicker">${esc(t('Tap a group, then a seller to open their workspace'))}</span>`)}
      <div class="action-grid">${tiles}</div>
      ${list}${np}
    </section>`;
}

/* ---------- views: public ---------- */

function viewNotConfigured(){
  return pageHead(esc(t('Setup')), esc(t('Connect Google Sheets')), '') + `
    <section class="card"><p>Paste your Apps Script Web App URL (it ends in <code>/exec</code>) into <code>index.html</code>, at the line <code>window.SALES_PACE_SCRIPT_URL = …</code>, then reload this page.</p></section>`;
}
function viewLoadError(){
  return pageHead('Sales Pace', esc(DEMO ? t('Demo could not start') : t('Can’t reach Google Sheets')), '') + `
    <section class="card">
      <div class="banner banner-error" role="alert"><span>${esc(syncError)}</span></div>
      <button type="button" class="btn" onclick="syncNow()">${icon('refresh')}<span>${esc(t('Try again'))}</span></button>
    </section>`;
}

/* "All teams": one row per team — plan, sold, % and pace, like the RNP team tabs. */
function renderTeamsCompare(m){
  const rows = teamsList().map(x => {
    const plan = teamPlanFor(m, x.id);
    const ts = teamSellersFor(m, x.id);
    const ents = teamEntries(x.id).filter(e => !ts || ts.indexOf(e.seller) !== -1);
    const st = plan ? computeStats(ents, plan, m) : null;
    const sold = sumAmounts(monthEntries(teamEntries(x.id), m));
    const extra = ts ? sold - (st ? st.totalSold : 0) : 0;
    const lp = leaderPayFor(m, x.id);
    return `<tr class="clickable" onclick="setTeam(${jsArg(x.id)})">
      <td><strong>${esc(x.name)}</strong><div class="sub-line muted">${esc(cnt(activeSellers(x.id).length, '{n} seller', '{n} sellers'))}</div></td>
      <td class="num">${plan ? fmtShort(plan) : '—'}</td>
      <td class="num"><strong>${fmtShort(st ? st.totalSold : sold)}</strong>${extra > 0 ? ` <span class="pill extra-pill">+${fmtShort(extra)}</span>` : ''}</td>
      <td>${plan && st ? pctCell(st.totalSold, plan) : '—'}</td>
      <td class="hide-sm">${st && !isPast(m) ? `<span class="pill ${paceTone(st.paceStatus)}">${esc(t('≈ {p}% by month end', { p: Math.round(st.forecastPct) }))}</span>` : '—'}</td>
      <td class="num hide-sm">${lp ? fmtShort(lp.total) : '—'}</td>
    </tr>`;
  }).join('');
  return `
    <section class="card slash" aria-label="${esc(t('Teams'))}">
      ${cardHead('users', esc(t('Teams')), `<span class="kicker">${esc(t('Tap a team to open it'))}</span>`)}
      <div class="table-wrap free"><table>
        <thead><tr><th scope="col">${esc(t('Team'))}</th><th scope="col">${esc(t('Plan'))}</th><th scope="col">${esc(t('Sold'))}</th><th scope="col">${esc(t('Of plan'))}</th><th scope="col" class="hide-sm">${esc(t('Forecast'))}</th><th scope="col" class="hide-sm">${esc(t('Leader bonus'))}</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
    </section>`;
}
/* Dashboard view in sum mode (admin only): 'plan' = plan sellers only, 'all' = everyone combined.
   Remembered per device. */
function dashView(){ return storeGet('salesPace.dashView') === 'all' ? 'all' : 'plan'; }
function setDashView(v){ storeSet('salesPace.dashView', v === 'all' ? 'all' : 'plan'); render({ fresh: true }); }
function dashViewSwitch(showAll){
  const b = (v, label, on) => `<button type="button" class="seg-btn ${on ? 'on' : ''}" aria-pressed="${on}" onclick="setDashView('${v}')">${esc(label)}</button>`;
  return `<div class="view-switch-row">
    <span class="view-switch-label">${esc(t('Count sales of'))}</span>
    <div class="seg" role="group" aria-label="${esc(t('Count sales of'))}">${b('plan', t('Plan sellers'), !showAll)}${b('all', t('All sellers'), showAll)}</div>
    <span class="hint view-switch-hint">${esc(showAll ? t('Everyone’s sales against the same plan. Reward milestones still count plan sellers only.') : t('Only ticked sellers count; others show as extra.'))}</span>
  </div>`;
}
function viewDashboard(){
  const m = viewMonth();
  const plan = teamPlanFor(m);
  const addBtn = session && !isPast(m) ? `<button type="button" class="btn" onclick="openSaleModal()">${icon('plus')}<span>${esc(t('Add sale'))}</span></button>` : '';
  const team = curTeam();
  const head = pageHead(esc(multiTeam() ? teamName(team) : t('Team overview')), esc(t('Dashboard')), '', monthSwitch() + addBtn) + teamTabs();
  if (!plan){
    return head + pastBanner(m) + (team === 'all' && isAdmin() ? renderTeamsCompare(m) : '') + `
      <section class="card">${cardHead('target', esc(t('No team plan for this month')))}
        <p>${isAdmin() ? `${esc(t('Set the team plan in'))} <a href="${hrefFor('settings')}" onclick="ui.settingsTab='pay'">${esc(t('Settings → Plans & pay'))}</a>.` : esc(t('The team leader hasn’t set this month’s plan yet.'))}</p>
      </section>` + (isAdmin() && !isPast(m) ? renderActionCenter() : '');
  }
  // Sum mode: the team plan's progress (hero, milestones, tiles, charts) counts
  // ONLY the selected sellers. Others' sales show as "+X extra" on top.
  // Leaderboard, latest sales and class mix still list everyone.
  // Admin-only switch "All sellers": the old combined view (everyone's sales vs
  // the same plan). Reward milestones always stay plan-sellers only.
  const ts = teamSellersFor(m);
  const inPlan = (e) => !ts || ts.indexOf(e.seller) !== -1;
  const entries = teamEntries(team);
  const all = computeStats(entries, plan, m);
  const planStats = ts ? computeStats(entries.filter(inPlan), plan, m) : all;
  const showAll = !!ts && isAdmin() && dashView() === 'all';
  const stats = showAll ? all : planStats;
  const todaySold = sumAmounts(stats.entries.filter(e => e.date === todayStr()));
  let extra = null;
  if (ts){
    const extraEntries = all.entries.filter(e => !inPlan(e));
    extra = { amount: sumAmounts(extraEntries), names: [...new Set(extraEntries.map(e => e.seller))], total: all.totalSold, included: showAll };
  }
  const calls = ts && !showAll ? teamCalls(team).filter(c => ts.indexOf(c.seller) !== -1) : teamCalls(team);
  const heroLabel = team === 'all' ? t('Plan of all teams') : (multiTeam() ? t('{team} plan', { team: teamName(team) }) : t('Team plan'));
  const heroNote = team === 'all' ? cnt(teamsList().length, 'Sum of {n} team', 'Sum of {n} teams') : (ts ? cnt(ts.length, 'Sum of {n} seller', 'Sum of {n} sellers') : '');
  const live = !isPast(m);
  const allTeams = team === 'all' && isAdmin();
  const mgr = isManager() && live;
  const rail = live ? renderWinnerCard() + renderRaceMini() : '';
  const grid = `<div class="e3-g">`
    + span(7, renderHero(heroLabel, plan, stats, null, heroNote, extra)) + span(5, renderStatTiles(stats, todaySold, true), 'kq')
    + (allTeams
      ? span(live ? 8 : 12, renderTeamsCompare(m)) + span(4, rail, 'stk')
        + span(isAdmin() && live ? 7 : 12, renderChartCard(stats, t('Team pace'), { reward: true })) + (isAdmin() && live ? span(5, renderActionCenter(), 'ac') : '')
      : span(rail ? 7 : 12, renderChartCard(stats, t('Team pace'), { reward: true })) + span(5, rail, 'stk')
        + (isAdmin() && live ? span(12, renderActionCenter(), 'ac') : ''))
    + span(5, renderLeaderboardCard(m)) + span(7, session ? renderSalesCallsCard(t(ts && !showAll ? 'Plan sellers: sales & call time' : 'Team sales & call time'), stats.entries, calls, m) : '')
    + span(7, renderDecadesCard(planStats, !!ts)) + span(5, renderClassMix(all.entries, t('Sales by client class')))
    + span(mgr ? 7 : 12, renderLatestSalesCard(all.entries, m)) + (mgr ? span(5, renderIdleCard(team)) : '')
    + `</div>`;
  return head + pastBanner(m)
    + (isSeller() ? `<div class="toolbar">${sellerSwitch('dashboard')}</div>` : '')
    + (ts && isAdmin() ? dashViewSwitch(showAll) : '')
    + grid;
}

/* ---------- E3 rail cards ---------- */
function e3Rows(rows, val, label, max){
  const mx = max || Math.max(...rows.map(val), 1);
  return `<div class="e3-rows">${rows.map((r, i) => `<div class="e3-row ${i === 0 && val(r) > 0 ? 'lead' : ''}" data-tip="${esc(tipRows(r.name, [[t('Sold'), fmt(r.sold || 0) + " so'm"], [t('Sales'), String(r.count || 0)], [t('Behind leader'), i ? fmt((rows[0].sold || 0) - (r.sold || 0)) : '—']]))}"><span>${esc(r.name)}</span><div class="t"><i style="width:${Math.max(0, Math.min(100, val(r) / mx * 100)).toFixed(1)}%"></i></div><span class="num">${label(r)}</span></div>`).join('')}</div>`;
}
function renderWinnerCard(){
  if (raceTeams().length < 2) return '';
  const mon = addDaysStr(mondayOf(todayStr()), -7);
  const rows = raceRows(mon), w = rows[0];
  if (!w || !w.sold) return '';
  return `<section class="card e3-win" aria-label="${esc(t('Last week’s winner'))}">
    ${cardHead('crown', esc(t('Last week’s winner')), `<span class="muted">${esc(raceLabel(mon))}</span>`)}
    <div class="nm">${esc(w.name)}</div>
    <div class="muted"><span class="num">${fmtShort(w.sold)}</span> · ${esc(cnt(w.count, '{n} sale', '{n} sales'))}${rows[1] ? ' · ' + esc(t('ahead of {team} by {v}', { team: rows[1].name, v: fmtShort(w.sold - rows[1].sold) })) : ''}</div>
  </section>`;
}
function renderRaceMini(){
  if (raceTeams().length < 2) return '';
  const today = todayStr(), mon = mondayOf(today);
  const left = 6 - daysBetween(mon, today);
  const rows = raceRows(mon);
  return `<section class="card" aria-label="${esc(t('This week’s race'))}">
    ${cardHead('trophy', esc(t('This week’s race')), isAdmin() ? `<a class="view-all" href="${hrefFor('race')}">${esc(t('Open'))} →</a>` : '')}
    ${e3Rows(rows, r => r.sold, r => fmtShort(r.sold))}
    <p class="e3-note">${esc(raceLabel(mon))} · ${esc(left > 0 ? t('{n} days left', { n: left }) : t('Last day'))}</p>
  </section>`;
}
function renderIdleCard(team){
  const today = todayStr();
  const list = activeSellers(team).filter(s => canManage(s.name)).map(s => {
    const last = data.entries.reduce((m, e) => e.seller === s.name && e.date > m ? e.date : m, '');
    const from = last || (s.startDate && s.startDate > currentMonthKey() + '-01' ? s.startDate : currentMonthKey() + '-01');
    return { s, last, days: daysBetween(from, today) };
  }).filter(x => x.days >= 3).sort((a, b) => b.days - a.days);
  return `<section class="card" aria-label="${esc(t('No sale in 3+ days'))}">
    ${cardHead('alert', esc(t('No sale in 3+ days')), `<span class="muted">${esc(cnt(list.length, '{n} seller', '{n} sellers'))}</span>`)}
    ${list.length ? `<ul class="e3-list">${list.map(x => `<li><a class="who" href="${hrefFor('seller', { name: x.s.name })}" style="text-decoration:none;color:inherit"><b>${esc(x.s.name)}</b><small>${esc(teamName(sellerTeam(x.s)))}${x.last ? ' · ' + esc(t('last sale {d}', { d: shortDay(x.last) })) : ' · ' + esc(t('no sales yet'))}</small></a><span class="pill critical">${esc(cnt(x.days, '{n} day', '{n} days'))}</span></li>`).join('')}</ul>` : `<p class="muted">${esc(t('Everyone sold in the last 2 days.'))}</p>`}
  </section>`;
}

/* ---------- weekly report (admin) ----------
   Monday–Sunday: what each team sold, change against the week before, the top
   sellers and who kept 2:30+ of call time on 6 of 7 days. */
function weekList(){
  const out = [], thisMon = mondayOf(todayStr());
  const first = data.entries.reduce((m, e) => (!m || e.date < m) ? e.date : m, '');
  let w = raceFirstWeek();
  if (first && w < first && daysBetween(first, addDaysStr(w, 6)) < 3) w = addDaysStr(w, 7); // skip a first week with under 4 days of data
  for (; w <= thisMon; w = addDaysStr(w, 7)) out.push(w);
  return out;
}
function weekTotals(mon){
  const sun = addDaysStr(mon, 6), inW = x => x.date >= mon && x.date <= sun;
  const ents = data.entries.filter(inW), cl = data.calls.filter(inW);
  return { sold: sumAmounts(ents), count: ents.length, calls: cl.reduce((a, c) => a + (c.count || 0), 0), minutes: cl.reduce((a, c) => a + c.minutes, 0), ents, cl };
}
function weekDelta(a, b){
  if (!b) return '<span class="muted">—</span>';
  const v = (a - b) / b * 100;
  return `<span class="${v >= 0 ? 'wk-up' : 'wk-dn'}">${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}%</span>`;
}
function weekSpark(vals, hi, weeks, name){
  const w = 84, h = 24, mx = Math.max(...vals, 1), mn = Math.min(...vals), r = mx - mn || 1;
  const pts = vals.map((v, i) => `${(vals.length > 1 ? i / (vals.length - 1) : 0) * (w - 4) + 2},${(h - 3 - (v - mn) / r * (h - 6)).toFixed(1)}`);
  const last = pts[pts.length - 1].split(',');
  const tip = weeks ? tipRows(name ? t('{team} · last {n} weeks', { team: name, n: weeks.length }) : t('Last {n} weeks', { n: weeks.length }), weeks.map((wk, i) => [raceLabel(wk), fmtShort(vals[i])])) : '';
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"${tip ? ` data-tip="${esc(tip)}"` : ''}><polyline points="${pts.join(' ')}" fill="none" stroke="${hi ? 'var(--acc)' : 'var(--ink-faint)'}" stroke-width="1.6" stroke-linejoin="round"/><circle cx="${last[0]}" cy="${last[1]}" r="2.5" fill="${hi ? 'var(--acc)' : 'var(--ink-faint)'}"/></svg>`;
}
function setWeeklyWeek(w){ ui.weeklyWeek = w; render({ fresh: true }); }
function setWeeklyTeam(id){ ui.weeklyTeam = ui.weeklyTeam === id ? '' : id; render(); }
function weeklyChart(weeks, k, teamId){
  const W = 1100, H = 300, L = 60, R = 34, T = 16, B = 30;
  const tot = weeks.map(w => weekTotals(w).sold);
  const ser = teamId ? weeks.map(w => (raceRows(w).find(r => r.id === teamId) || { sold: 0 }).sold) : tot;
  const avg = teamId ? tot.map(v => v / Math.max(raceTeams().length, 1)) : null;
  const all = ser.concat(avg || []);
  const raw = Math.max(...all, 1), mag = Math.pow(10, Math.floor(Math.log10(raw / 4))), step = [1, 2, 2.5, 5, 10].map(f => f * mag).find(st => st * 4 >= raw) || mag * 10;
  const mx = step * 4, mn = 0;
  const x = i => L + (weeks.length > 1 ? i / (weeks.length - 1) : 0.5) * (W - L - R), y = v => T + (1 - (v - mn) / (mx - mn)) * (H - T - B);
  const ticks = [0, 1, 2, 3, 4].map(i => mn + (mx - mn) * i / 4);
  const line = (a, col, sw) => `<polyline fill="none" stroke="${col}" stroke-width="${sw}" stroke-linejoin="round" points="${a.map((v, i) => x(i).toFixed(1) + ',' + y(v).toFixed(1)).join(' ')}"/>`;
  return `<svg class="wk-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t('Sold per week'))}">
    ${ticks.map(v => `<line x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="var(--line)"/><text x="${L - 8}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${esc(fmtShort(v))}</text>`).join('')}
    ${weeks.map((w, i) => `<text x="${x(i).toFixed(1)}" y="${H - 8}" text-anchor="middle">${esc(shortDay(w))}</text>`).join('')}
    <line x1="${x(k)}" x2="${x(k)}" y1="${T}" y2="${H - B}" stroke="var(--ink-faint)" stroke-dasharray="3 3" opacity=".6"/>
    ${avg ? line(avg, 'var(--ink-faint)', 1.6) : ''}${line(ser, 'var(--acc)', 2.4)}
    ${ser.map((v, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="${i === k ? 5 : 3}" fill="${i === k ? 'var(--acc)' : 'var(--bg)'}" stroke="var(--acc)" stroke-width="2"/>`).join('')}
    ${weeks.map((w, i) => {
      // one hover area per week, centred on its point, with the exact numbers
      const band = (W - L - R) / Math.max(weeks.length - 1, 1);
      const x0 = Math.max(L - 10, x(i) - band / 2), x1 = Math.min(W - R + 10, x(i) + band / 2);
      const wt = weekTotals(w);
      const prevV = i > 0 ? ser[i - 1] : null;
      const ch = prevV ? (ser[i] - prevV) / prevV * 100 : null;
      const rows = [[teamId ? teamName(teamId) : t('All teams'), fmt(Math.round(ser[i])) + " so'm"]];
      if (avg) rows.push([t('Team average'), fmt(Math.round(avg[i])) + " so'm"], [t('Versus average'), (ser[i] >= avg[i] ? '+' : '−') + fmtShort(Math.abs(ser[i] - avg[i]))]);
      if (!teamId) rows.push([t('Sales'), String(wt.count)], [t('Calls'), fmt(wt.calls)]);
      rows.push([t('Change vs week before'), ch == null ? '—' : (ch >= 0 ? '+' : '−') + Math.abs(ch).toFixed(1) + '%']);
      return `<rect class="ch-hit" x="${x0.toFixed(1)}" y="${T}" width="${(x1 - x0).toFixed(1)}" height="${H - T - B}" data-tip="${esc(tipRows(raceLabel(w) + (w === mondayOf(todayStr()) ? ' · ' + t('this week') : ''), rows))}"/>`;
    }).join('')}
  </svg>`;
}
function viewWeekly(){
  const teams = raceTeams();
  const weeks = weekList();
  const thisMon = mondayOf(todayStr());
  const done = weeks.filter(w => w < thisMon);
  let mon = ui.weeklyWeek && weeks.indexOf(ui.weeklyWeek) !== -1 ? ui.weeklyWeek : (done[done.length - 1] || thisMon);
  ui.weeklyWeek = mon;
  const k = weeks.indexOf(mon), prev = k > 0 ? weeks[k - 1] : null;
  const running = mon === thisMon;
  const cur = weekTotals(mon), pw = prev ? weekTotals(prev) : null;
  const rows = raceRows(mon), prows = prev ? raceRows(prev) : [];
  const spark = weeks.slice(Math.max(0, k - 7), k + 1);
  const picker = `<select class="input-sm" onchange="setWeeklyWeek(this.value)" aria-label="${esc(t('Week'))}">${weeks.slice().reverse().map(w => `<option value="${w}" ${w === mon ? 'selected' : ''}>${esc(raceLabel(w))}${w === thisMon ? ' · ' + esc(t('this week')) : ''}</option>`).join('')}</select>`;
  const top = rows[0];
  const title = !top || !top.sold ? t('Weekly report') : running ? t('{team} leads the week with {v}', { team: top.name, v: fmtShort(top.sold) }) : t('{team} won the week with {v}', { team: top.name, v: fmtShort(top.sold) });
  // Sellers: money in the week, and days with 2:30+ (150 min) of call time.
  const bySeller = {};
  cur.ents.forEach(e => { const b = bySeller[e.seller] = bySeller[e.seller] || { sold: 0, count: 0 }; b.sold += e.amount; b.count++; });
  const best = Object.keys(bySeller).map(n => ({ name: n, ...bySeller[n] })).sort((a, b) => b.sold - a.sold).slice(0, 5);
  const topNames = best.slice(0, 3).map(x => x.name);
  const long = {};
  cur.cl.forEach(c => { if (c.minutes >= 150) long[c.seller] = (long[c.seller] || 0) + 1; });
  const dialog = Object.keys(long).filter(n => long[n] >= 6).sort();
  const strip = `<section class="stat-grid" aria-label="${esc(t('Key numbers'))}">
    <div class="stat-tile"><div class="stat-label">${esc(t('Sold'))}</div><div class="stat-value num">${fmtShort(cur.sold)}</div><div class="stat-sub">${pw ? weekDelta(cur.sold, pw.sold) + ' ' + esc(t('vs last week')) : '—'}</div></div>
    <div class="stat-tile"><div class="stat-label">${esc(t('Sales'))}</div><div class="stat-value num">${cur.count}</div><div class="stat-sub">${pw ? weekDelta(cur.count, pw.count) + ' ' + esc(t('vs last week')) : '—'}</div></div>
    <div class="stat-tile"><div class="stat-label">${esc(t('Calls'))}</div><div class="stat-value num">${fmt(cur.calls)}</div><div class="stat-sub">${pw ? weekDelta(cur.calls, pw.calls) + ' ' + esc(t('vs last week')) : '—'}</div></div>
    <div class="stat-tile"><div class="stat-label">${esc(t('Avg check'))}</div><div class="stat-value num">${cur.count ? fmtShort(cur.sold / cur.count) : '—'}</div><div class="stat-sub">${pw && cur.count && pw.count ? weekDelta(cur.sold / cur.count, pw.sold / pw.count) + ' ' + esc(t('vs last week')) : '—'}</div></div>
  </section>`;
  const sel = ui.weeklyTeam && teams.some(x => x.id === ui.weeklyTeam) ? ui.weeklyTeam : '';
  const standings = `<section class="card" aria-label="${esc(t('Team standings'))}">
    ${cardHead('trophy', esc(t('Team standings')), `<span class="muted">${esc(t('Tap a team to draw it on the chart'))}</span>`)}
    <div class="table-wrap free"><table><thead><tr><th>#</th><th>${esc(t('Team'))}</th><th class="align-right">${esc(t('Sold'))}</th><th class="align-right">${esc(t('Change'))}</th><th class="align-right">${esc(t('Sales'))}</th><th class="align-right">${esc(t('Avg check'))}</th><th class="align-right">${esc(t('Call time'))}</th><th class="align-right">${esc(t('8 weeks'))}</th></tr></thead>
    <tbody>${rows.map((r, i) => { const p = prows.find(x => x.id === r.id); const series = spark.map(w => (raceRows(w).find(x => x.id === r.id) || { sold: 0 }).sold);
      return `<tr class="go ${sel === r.id ? 'selected' : ''}" onclick="setWeeklyTeam('${esc(r.id)}')" tabindex="0" onkeydown="if(event.key==='Enter')setWeeklyTeam('${esc(r.id)}')"><td class="muted num">${i + 1}</td><td><b style="font-weight:${i ? 500 : 650}">${esc(r.name)}</b>${i === 0 && r.sold ? ` <span class="pill ok">${esc(running ? t('Leading') : t('Winner'))}</span>` : ''}</td><td class="align-right num">${fmtShort(r.sold)}</td><td class="align-right num">${p ? weekDelta(r.sold, p.sold) : '—'}</td><td class="align-right num">${r.count}</td><td class="align-right num">${r.count ? fmtShort(r.sold / r.count) : '—'}</td><td class="align-right num">${(r.minutes ? fmtHM(r.minutes) : "—")}</td><td class="align-right">${weekSpark(series, sel ? sel === r.id : i === 0, spark, r.name)}</td></tr>`; }).join('')}</tbody></table></div>
  </section>`;
  const chart = `<section class="card" aria-label="${esc(t('Sold per week'))}">
    ${cardHead('chart', esc(sel ? t('{team} against the team average', { team: teamName(sel) }) : t('Sold per week, all teams')), `<span class="legend-dots"><span><i style="background:var(--acc)"></i>${esc(sel ? teamName(sel) : t('All teams'))}</span>${sel ? `<span><i style="background:var(--ink-faint)"></i>${esc(t('Team average'))}</span>` : ''}</span>`)}
    ${weeklyChart(weeks, k, sel)}
  </section>`;
  const side = `<section class="card" aria-label="${esc(t('Top sellers'))}">
    ${cardHead('crown', esc(t('Top sellers')))}
    ${best.length ? `<ul class="e3-list">${best.map((b, i) => `<li><span class="who"><b>${i + 1}. ${esc(b.name)}</b><small>${esc(teamName(teamOfName(b.name)))} · ${esc(cnt(b.count, '{n} sale', '{n} sales'))}</small></span><span class="num">${fmtShort(b.sold)}</span></li>`).join('')}</ul>` : `<p class="muted">${esc(t('No sales this week yet.'))}</p>`}
  </section>
  <section class="card" aria-label="${esc(t('Call time 2:30+ on 6 of 7 days'))}">
    ${cardHead('pause', esc(t('Call time 2:30+ on 6 of 7 days')), `<span class="muted">${esc(cnt(dialog.length, '{n} seller', '{n} sellers'))}</span>`)}
    ${dialog.length ? `<ul class="e3-list">${dialog.map(n => `<li><span class="who"><b>${esc(n)}</b><small>${esc(teamName(teamOfName(n)))}</small></span>${topNames.indexOf(n) !== -1 ? `<span class="pill ok">${esc(t('Top 3'))}</span>` : `<span class="muted">${esc(cnt(long[n], '{n} day', '{n} days'))}</span>`}</li>`).join('')}</ul>` : `<p class="muted">${esc(t('Nobody kept 2:30+ of call time on 6 days this week.'))}</p>`}
    <p class="e3-note">${esc(t('Hard work that did not turn into sales yet: worth a coaching talk.'))}</p>
  </section>`;
  const nav = `<div class="button-row" style="margin:0">${picker}</div>`;
  return pageHead(esc(t('Weekly report · {w}', { w: raceLabel(mon) })), esc(title), '', nav)
    + strip
    + `<div class="e3-cols"><div>${standings}${chart}</div><aside>${side}</aside></div>`;
}

function renderLeaderCard(m, team){
  team = team || curTeam();
  const lp = leaderPayFor(m, team);
  const tiers = (teamSlot(cfgFor(m), team).leader || {}).tiers || [];
  const title = multiTeam() ? t('Team leader bonus · {team}', { team: teamName(team) }) : t('Team leader bonus');
  if (!lp) return `<section class="card">${cardHead('crown', esc(title))}<p>${esc(t('Set the leader plan and bonus table in Settings → Plans & pay.'))}</p></section>`;
  const past = isPast(m);
  const ladder = tiers.map((tr, i) => {
    const pc = tierPayCells(tiers, i, lp.plan, 'leader', lp.total, lp.index);
    return `
    <tr class="${i === lp.index ? 'is-me' : ''}" data-tip="${pc.tip}">
      <td>${esc(tierRange(tiers, i))}<small class="sub ladder-phone num">${pctText(tr.pct)}${tr.bonus ? ' + ' + fmt(tr.bonus) : ''}</small></td>
      <td class="num ladder-wide">${pctText(tr.pct)}${tr.bonus ? `<small class="sub">+ ${fmt(tr.bonus)}</small>` : ''}</td>
      ${pc.cells}
    </tr>`; }).join('');
  return `
    <section class="card slash pay-card" aria-label="${esc(title)}">
      ${cardHead('crown', esc(title), `<span class="pill ok">${esc(tierRange(tiers, lp.index))}</span>`)}
      <div class="kicker">${esc(past ? t('Final for {month}', { month: monthLabel(m) }) : t('So far this month'))}</div>
      <div class="pay-total num">${money(lp.total)}</div>
      <div class="pay-break">${esc(t('{pct} of all team sales ({sold}) = {com}', { pct: pctText(lp.tier.pct), sold: fmt(lp.sold), com: fmt(lp.commission) }))}${lp.fixed ? ' + ' + esc(t('bonus {b}', { b: fmt(lp.fixed) })) : ''}</div>
      <div class="kicker" style="margin-top:6px">${esc(t('Team sold {p} of the leader plan ({plan})', { p: pctText(lp.pct), plan: fmtShort(lp.plan) }))}</div>
      ${!past && lp.next ? `<div class="next-tier">${icon('target')}<span>${esc(t('{amount} more team sales to reach {p}: {pct} of all sales{bonus}.', { amount: money(lp.toNext), p: pctText(lp.next.from), pct: pctText(lp.next.pct), bonus: lp.next.bonus ? ' + ' + t('bonus {b}', { b: fmt(lp.next.bonus) }) : '' }))}</span></div>` : ''}
      <div class="table-wrap free"><table class="ladder">
        <thead><tr><th scope="col">${esc(t('Plan completed'))}</th><th scope="col" class="ladder-wide">${esc(t('% of all sales + bonus'))}</th><th scope="col">${esc(t('Overall pay'))}</th><th scope="col">${esc(t('Extra when reached'))}</th></tr></thead>
        <tbody>${ladder}</tbody>
      </table></div>
    </section>`;
}

function extraTag(name, m){
  return isExtraSeller(name, m) ? ` <span class="pill extra-pill" title="${esc(t('Not in the team plan: their sales count as extra'))}">${esc(t('Extra'))}</span>` : '';
}
function renderLeaderboardCard(m){
  const board = monthLeaderboard(m);
  const showPlan = !!session;
  const rows = board.length ? board.slice(0, 8).map(l => {
    const me = isSeller() && session.name === l.name;
    return `
      <tr class="${me ? 'is-me' : ''}">
        <td class="rank-cell">${medal(l)}</td>
        <td>${personCell(l.name, { me, tag: extraTag(l.name, m) })}</td>
        <td class="amt-cell num">${fmt(l.amount)}</td>
        ${showPlan ? `<td class="hide-sm">${pctCell(l.amount, sellerInfo(l.name, m).plan)}</td>` : ''}
      </tr>`;
  }).join('') : `<tr class="empty-row"><td colspan="4">${esc(t('No sellers yet.'))}</td></tr>`;
  return `
    <section class="card slash" aria-label="${esc(t('Leaderboard'))}">
      ${cardHead('trophy', esc(t('Leaderboard')), `<a href="${hrefFor('leaderboard')}" class="view-all">${esc(t('Full ranking'))} →</a>`)}
      <div class="table-wrap free"><table>
        <thead><tr><th scope="col">#</th><th scope="col">${esc(t('Seller'))}</th><th scope="col">${esc(t("Sales (so'm)"))}</th>${showPlan ? `<th scope="col" class="hide-sm">${esc(t('Of plan'))}</th>` : ''}</tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
    </section>`;
}

function renderLatestSalesCard(monthList, m){
  const latest = newestFirst(monthList).slice(0, 8);
  const rows = latest.length ? latest.map(e => `
    <tr>
      <td class="date-cell">${esc(shortDay(e.date))}</td>
      <td>${personCell(e.seller || '—', { tab: 'entries' })}</td>
      <td>${classPill(e.cls)}</td>
      <td class="amt-cell num">${fmt(e.amount)}</td>
    </tr>`).join('') : `<tr class="empty-row"><td colspan="4">${esc(t('No sales logged in this month.'))}</td></tr>`;
  return `
    <section class="card" aria-label="${esc(t('Latest sales'))}">
      ${cardHead('receipt', esc(t('Latest sales')), isManager() ? `<a href="${hrefFor('entries')}" class="view-all">${esc(t('Manage all'))} →</a>` : (isSeller() ? `<a href="${hrefFor('myentries')}" class="view-all">${esc(t('My entries'))} →</a>` : ''))}
      <div class="table-wrap free"><table>
        <thead><tr><th scope="col">${esc(t('Date'))}</th><th scope="col">${esc(t('Seller'))}</th><th scope="col">${esc(t('Class'))}</th><th scope="col">${esc(t("Amount (so'm)"))}</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
    </section>`;
}

function viewLeaderboard(){
  const m = viewMonth();
  const board = monthLeaderboard(m);
  const total = board.reduce((s, b) => s + b.amount, 0);
  const past = isPast(m);
  const today = todayStr();
  const todayBy = {};
  if (!past) data.entries.forEach(e => { if (e.date === today) todayBy[e.seller] = (todayBy[e.seller] || 0) + e.amount; });
  const showPlan = !!session;
  const head = pageHead(esc(multiTeam() ? teamName(curTeam()) : t('Leaderboard')), esc(t('Sales ranking')), esc(t('Ranked by total sales in the month. Tied sellers share a rank.')), monthSwitch()) + teamTabs();
  if (!board.length) return head + `<section class="card"><p class="empty">${esc(t('No sellers yet.'))}</p></section>`;
  const rows = board.map(l => {
    const plan = sellerInfo(l.name, m).plan;
    const share = total > 0 ? l.amount / total * 100 : 0;
    const me = isSeller() && session.name === l.name;
    return `
      <tr class="${me ? 'is-me' : ''}">
        <td class="rank-cell">${medal(l)}</td>
        <td>${personCell(l.name, { me, tag: extraTag(l.name, m) })}</td>
        <td class="amt-cell num">${fmt(l.amount)}</td>
        ${past ? '' : `<td class="num hide-sm">${todayBy[l.name] ? fmt(todayBy[l.name]) : '<span class="muted">—</span>'}</td>`}
        ${showPlan ? `<td class="num hide-sm">${plan > 0 ? fmt(plan) : '<span class="muted">—</span>'}</td>
        <td>${pctCell(l.amount, plan)}</td>` : ''}
        <td class="num hide-sm">${share.toFixed(1)}%</td>
      </tr>`;
  }).join('');
  return head + pastBanner(m) + `
    <section class="card slash" aria-label="${esc(t('Sales ranking'))}">
      ${cardHead('trophy', esc(monthLabel(m)), `<span class="kicker num">${esc(t('Team total'))} ${money(total)}</span>`)}
      <div class="table-wrap free"><table>
        <thead><tr><th scope="col">#</th><th scope="col">${esc(t('Seller'))}</th><th scope="col">${esc(t("Sales (so'm)"))}</th>${past ? '' : `<th scope="col" class="hide-sm">${esc(t('Today'))}</th>`}${showPlan ? `<th scope="col" class="hide-sm">${esc(t('Plan'))}</th><th scope="col">${esc(t('Of plan'))}</th>` : ''}<th scope="col" class="hide-sm">${esc(t('Team share'))}</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
    </section>`;
}

/* ---------- login ---------- */

function viewLogin(){
  const ab = authBanner ? `<div class="banner banner-${authBanner.type}" role="${authBanner.type === 'error' ? 'alert' : 'status'}">${esc(authBanner.text)}</div>` : '';
  if (loaded && !data.adminExists){
    return `
      <div class="login-wrap">
        ${pageHead('Sales Pace', esc(t('Set up admin access')), esc(t('No admin account exists yet. You’re creating it now.')))}
        <section class="card slash">
          ${ab}
          <div class="field"><label for="setup-username">${esc(t('Username'))}</label><input type="text" id="setup-username" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false"></div>
          <div class="field"><label for="setup-password">${esc(t('Password'))}</label><input type="password" id="setup-password" autocomplete="new-password"></div>
          <div class="field"><label for="setup-password-confirm">${esc(t('Confirm password'))}</label><input type="password" id="setup-password-confirm" autocomplete="new-password" onkeydown="if(event.key==='Enter')attemptAdminSetup()"></div>
          <button type="button" class="btn btn-block" onclick="attemptAdminSetup()" ${authBusy ? 'disabled' : ''}>${esc(authBusy ? t('Creating…') : t('Create admin account'))}</button>
        </section>
      </div>`;
  }
  const demo = DEMO ? `
    <section class="card">
      ${cardHead('bolt', esc(t('Demo accounts')))}
      <p>${esc(t('Tap an account to log in instantly. Sellers use password 1234, the admin uses admin123.'))}</p>
      <div class="demo-accounts">
        ${window.SalesPaceDemo.accounts.map(a => `
          <button type="button" class="demo-acc ${a.role === 'admin' ? 'admin' : ''}" onclick="demoLogin(${jsArg(a.username)})" ${authBusy ? 'disabled' : ''}>
            <b>${a.role === 'admin' ? esc(t('Admin — full control')) : esc(a.name) + (a.role === 'leader' ? ' · ' + esc(t('Team leader')) : '')}</b>
            <span>${esc(a.username)}${a.note ? ' · ' + esc(t(a.note)) : ''}</span>
          </button>`).join('')}
      </div>
      ${window.SalesPaceDemo.storageOk() ? '' : `<p class="hint">${esc(t('This browser blocks storage here, so demo changes reset when you reload the page.'))}</p>`}
    </section>` : '';
  return `
    <div class="login-wrap">
      ${pageHead(DEMO ? esc(t('Sales Pace · demo')) : 'Sales Pace', esc(t('Log in')), esc(t('Sellers and the admin use the same login.')))}
      <section class="card slash">
        ${ab}
        <div class="field"><label for="login-username">${esc(t('Username'))}</label><input type="text" id="login-username" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false"></div>
        <div class="field"><label for="login-password">${esc(t('Password'))}</label><input type="password" id="login-password" autocomplete="current-password" onkeydown="if(event.key==='Enter')attemptLogin()"></div>
        <button type="button" class="btn btn-block" onclick="attemptLogin()" ${authBusy ? 'disabled' : ''}>${esc(authBusy ? t('Logging in…') : t('Log in'))}</button>
        <p class="hint">${esc(t('You’ll stay logged in on this device for 7 days, until you log out. No login yet? Ask your admin.'))}</p>
      </section>
      ${demo}
    </div>`;
}
function startSession(res){
  session = { token: res.token, role: res.role, name: res.name, exp: res.exp, leader: res.leader || '' };
  saveSession(session);
  authBanner = null;
}
async function attemptLogin(u, p){
  if (authBusy) return;
  u = (typeof u === 'string' ? u : val('login-username')).trim();
  p = typeof p === 'string' ? p : val('login-password');
  if (!u || !p){ authBanner = { type: 'error', text: t('Enter your username and password.') }; render(); return; }
  authBusy = true; authBanner = null; render();
  try{
    const res = await apiPost({ action: 'login', username: u, password: p });
    if (res.ok){
      startSession(res);
      authBusy = false;
      const target = afterLogin && canAccess(afterLogin.name) && !(isSeller() && afterLogin.name === 'dashboard') ? afterLogin : { name: homeFor(), params: {} };
      afterLogin = null;
      ui.openRiskLevel = 'auto';
      ui.month = currentMonthKey();
      await load(true);
      navigate(target.name, target.params);
      return;
    }
    authBanner = { type: 'error', text: trServer(res.error) || t('Login failed.') };
  }catch(err){
    authBanner = { type: 'error', text: networkErrorText() };
  }
  authBusy = false;
  render();
}
function demoLogin(username){
  if (!DEMO) return;
  const a = window.SalesPaceDemo.accounts.find(x => x.username === username);
  if (a) attemptLogin(a.username, a.password);
}
async function attemptAdminSetup(){
  if (authBusy) return;
  const u = val('setup-username').trim();
  const p = val('setup-password');
  const p2 = val('setup-password-confirm');
  if (!u){ authBanner = { type: 'error', text: t('Choose a username.') }; render(); return; }
  if (p.length < 4){ authBanner = { type: 'error', text: t('Password must be at least {n} characters.', { n: 4 }) }; render(); return; }
  if (p !== p2){ authBanner = { type: 'error', text: t('Passwords don’t match.') }; render(); return; }
  authBusy = true; authBanner = null; render();
  try{
    const res = await apiPost({ action: 'setupAdmin', username: u, password: p });
    if (res.ok){
      startSession(res);
      data.adminExists = true;
      authBusy = false;
      await load(true);
      navigate('team');
      return;
    }
    authBanner = { type: 'error', text: trServer(res.error) || t('Setup failed.') };
  }catch(err){
    authBanner = { type: 'error', text: networkErrorText() };
  }
  authBusy = false;
  render();
}
function logOut(){
  endSession(null);
  afterLogin = null;
  navigate('dashboard');
  load(true);
}

/* ---------- seller views (shared by the seller and the admin workspace) ---------- */

function notFoundCard(name){
  return `<section class="card"><p>${name ? esc(t('No seller named {name} was found.', { name })) : esc(t('Seller profile not found.'))} ${isManager() ? `<a href="${hrefFor('team')}">${esc(t('Open Team'))}</a>` : esc(t('Ask your admin to check the Team page.'))}</p></section>`;
}

function renderRankCard(name, m){
  const board = monthLeaderboard(m);
  const mine = board.find(l => l.name === name);
  if (!mine) return '';
  const leader = board[0];
  const gap = leader.amount - mine.amount;
  const tiedLead = mine.rank === 1 && board.filter(l => l.rank === 1).length > 1;
  return `
    <section class="card" aria-label="${esc(t('Team rank'))}">
      <div class="rank-line">
        <div>
          <div class="kicker">${esc(isPast(m) ? t('Team rank in {month}', { month: monthLabel(m) }) : t('Team rank this month'))}</div>
          <div class="big-number num">#${mine.rank} <span class="muted" style="font-size:16px">${esc(t('of {n}', { n: board.length }))}</span></div>
        </div>
        <div class="align-right">
          <div class="kicker">${esc(gap > 0 ? t('Behind {name}', { name: leader.name }) : (tiedLead ? t('Tied for the lead') : t('In the lead')))}${gap > 0 ? '' : ' 🏆'}</div>
          <div class="big-number num">${gap > 0 ? fmtShort(gap) : ''}</div>
        </div>
      </div>
    </section>`;
}

function renderWeekStrip(name, fullPlan, dim){
  const today = todayStr();
  const rest = sellerRestDow(name);
  const mk = today.slice(0, 7);
  const dimNow = dim || getMonthInfo(new Date()).daysInMonth;
  // Daily baseline over WORKING days when the seller has a weekly rest day.
  const baseDays = rest != null ? workDaysBetween(mk, 1, dimNow, rest) : dimNow;
  const baseline = fullPlan > 0 ? fullPlan / baseDays : 0;
  const days = [];
  for (let i = 6; i >= 0; i--) days.push(addDaysStr(today, -i));
  const byDay = {};
  data.entries.forEach(e => { if (e.seller === name && days.indexOf(e.date) !== -1) byDay[e.date] = (byDay[e.date] || 0) + e.amount; });
  const chips = days.map(d => {
    const amt = byDay[d] || 0;
    let cls = '';
    const isRest = isRestDate(d, rest);
    if (amt > 0 && (baseline === 0 || amt >= baseline)) cls = 'ok';
    else if (isRest) cls = 'rest';
    else if (d < today) cls = 'short';
    const mln = (Math.round(amt / 1e5) / 10).toString();
    return `<button type="button" class="day-chip ${cls}" onclick="openCalendar(${jsArg(name)}, '${d}')" title="${esc(dayLabel(d))}: ${esc(money(amt))}${isRest ? ' · ' + esc(t('Rest day')) : ''}">${esc(weekday(d))} ${parseYmd(d).getDate()}<b class="num">${amt ? mln : (isRest ? esc(t('rest')) : '0')}</b></button>`;
  }).join('');
  return `
    <section class="card week-card" aria-label="${esc(t('Last 7 days'))}">
      ${cardHead('calendar', esc(t('Last 7 days')), `<button type="button" class="view-all" onclick="openCalendar(${jsArg(name)}, '${today}')">${esc(t('Full calendar'))} →</button>`)}
      <div class="week-strip">${chips}</div>
      <p class="hint">${esc(t("in mln so'm"))}${baseline ? ' · ' + esc(rest != null ? t('Green = at or above {n}/day (plan ÷ working days in month)', { n: fmtShort(baseline) }) : t('Green = at or above {n}/day (plan ÷ days in month)', { n: fmtShort(baseline) })) : ''} · ${esc(t('Tap a day for details'))}</p>
    </section>`;
}

/* The pay card: what the seller earns, how, and what the next tier adds. */
function renderPayCard(name, m, stats, asAdmin){
  const info = sellerInfo(name, m);
  const past = isPast(m);
  if (!info.tiers){
    const fix = asAdmin && !past ? `
      ${errorHtml('ws-cat')}
      <div class="inline-form">
        <div class="field"><label for="ws-cat-quick">${esc(t('Category'))}</label>${categorySelect('ws-cat-quick', '', true)}</div>
        <button type="button" class="btn" onclick="saveCategoryQuick(${jsArg(name)})" ${busy ? 'disabled' : ''}>${esc(pendingKey === 'cat' ? t('Saving…') : t('Set category'))}</button>
      </div>` : `<p>${esc(asAdmin ? t('No category was set for this month.') : t('Your team leader hasn’t chosen your pay category yet. Your pay appears here once it’s set.'))}</p>`;
    return `<section class="card slash">${cardHead('wallet', esc(t('Pay')))}<p>${esc(t('Pay is calculated from the category: C · Demo class (plan 50 mln) or Other · G, O, A, B (plan 100 mln).'))}</p>${fix}</section>`;
  }
  const pay = computePay(stats.totalSold, info.plan, info.tiers, 'seller');
  const proj = past ? null : computePay(stats.forecastTotal, info.plan, info.tiers, 'seller');
  const ladder = info.tiers.map((tr, i) => {
    const pc = tierPayCells(info.tiers, i, info.plan, 'seller', pay.total, pay.index);
    return `
    <tr class="${i === pay.index ? 'is-me' : ''}" data-tip="${pc.tip}">
      <td>${esc(tierRange(info.tiers, i))}${i === pay.index ? ` <span class="pill role-seller">${esc(past ? t('Reached') : t('You are here'))}</span>` : ''}<small class="sub ladder-phone num">${fmt(tr.fix)} + ${pctText(tr.pct)}</small></td>
      <td class="num ladder-wide">${fmt(tr.fix)}<small class="sub">+ ${pctText(tr.pct)}</small></td>
      ${pc.cells}
    </tr>`; }).join('');
  const who = asAdmin ? name : null;
  return `
    <section class="card slash pay-card" aria-label="${esc(t('Pay'))}">
      ${cardHead('wallet', esc(past ? t('Pay for {month}', { month: monthLabel(m) }) : (who ? t('{name}’s pay this month', { name: who }) : t('Your pay this month'))), `<span class="pill ok">${esc(t('Tier {r}', { r: tierRange(info.tiers, pay.index) }))}</span>`)}
      <div class="pay-top">
        <div>
          <div class="kicker">${esc(past ? t('Final') : t('Earned so far'))}</div>
          <div class="pay-total num">${money(pay.total)}</div>
          <div class="pay-break">${esc(t('Fixed {fix} + {pct} of {sold} = {total}', { fix: fmt(pay.fixed), pct: pctText(pay.tier.pct), sold: fmt(pay.sold), total: fmt(pay.total) }))}</div>
        </div>
        ${proj ? `<div class="pay-proj">
          <div class="kicker">${esc(t('At this pace by month end'))}</div>
          <div class="big-number num">≈ ${fmtShort(proj.total)}</div>
          <div class="kicker">${esc(t('{p} of plan · tier {r}', { p: pctText(proj.pct), r: tierRange(info.tiers, proj.index) }))}</div>
        </div>` : ''}
      </div>
      ${!past && pay.next ? `<div class="next-tier">${icon('target')}<span>${esc(t('Sell {amount} more to reach {p}: fixed {fix} and {pct} of sales. Pay at that point ≈ {total}.', { amount: money(pay.toNext), p: pctText(pay.next.from), fix: fmt(pay.next.fix), pct: pctText(pay.next.pct), total: fmtShort(pay.nextTotal) }))}</span></div>` : ''}
      <div class="table-wrap free"><table class="ladder">
        <thead><tr><th scope="col">${esc(t('Plan completed'))}</th><th scope="col" class="ladder-wide">${esc(t('Fixed + % of sales'))}</th><th scope="col">${esc(t('Overall pay'))}</th><th scope="col">${esc(t('Extra when reached'))}</th></tr></thead>
        <tbody>${ladder}</tbody>
      </table></div>
      <p class="hint">${esc(t('{cat} · plan {plan}. The % of the tier you reach applies to all your sales in the month.', { cat: catLabel(info.cat), plan: fmt(info.plan) }))}${info.pf.prorated ? ' ' + esc(t('Plan prorated: {full} ÷ {m} days × {n} days worked. Fixed pay is not reduced.', { full: fmt(info.fullPlan), m: info.pf.dim, n: info.pf.days })) : ''}</p>
    </section>`;
}

/* ---------- layout helpers for the 12-column pages ---------- */
function span(n, html, cls){ return html ? `<div class="s${n}${cls ? ' ' + cls : ''}">${html}</div>` : ''; }
function sellerSwitch(on){
  if (!isSeller()) return '';
  return `<nav class="seg-nav" aria-label="${esc(t('View'))}"><a href="${hrefFor('mysales')}" class="${on === 'mysales' ? 'on' : ''}">${esc(t('My sales'))}</a><a href="${hrefFor('dashboard')}" class="${on === 'dashboard' ? 'on' : ''}">${esc(t('Team dashboard'))}</a></nav>`;
}
function sellerSubline(name, m){
  const s = sellerByName(name), info = sellerInfo(name, m);
  if (!s) return '';
  return [teamName(sellerTeam(s)), info.plan ? catLabel(info.cat) + ' · ' + t('plan {n}', { n: fmt(info.plan) }) : t('No plan'), s.restDay != null ? t('Rests: {d}', { d: weekdayName(s.restDay) }) : ''].filter(Boolean).join(' · ');
}
function tipRows(title, rows){
  return `<b>${esc(title)}</b>` + rows.map(([k, v]) => `<div class="tr2"><span>${esc(k)}</span><span class="num">${esc(v)}</span></div>`).join('');
}
function hm(min){ min = Math.max(0, Math.round(min)); return Math.floor(min / 60) + ':' + String(min % 60).padStart(2, '0'); }

/* ---------- what it takes to reach the goal ----------
   From the seller's last 6 working days (leads taken, call time) and the month's
   conversion as the RNP page counts it (sales ÷ leads taken), work out how many
   leads and how much dialogue a day each goal needs until month end. */
function goalInputs(name, m, stats, info){
  const today = todayStr(), rest = info.restDow;
  const mine = stats.entries;
  const leadsM = data.leads.filter(l => l.seller === name && l.date.slice(0, 7) === m);
  const callsM = data.calls.filter(c => c.seller === name && c.date.slice(0, 7) === m);
  const takenM = leadsM.reduce((a, l) => a + l.taken, 0);
  const minM = callsM.reduce((a, c) => a + c.minutes, 0);
  // last 6 working days before today (rest days and days before the start are skipped)
  const days = [];
  for (let d = today, guard = 0; days.length < 6 && guard < 40; guard++){
    d = addDaysStr(d, -1);
    if (rest != null && isRestDate(d, rest)) continue;
    const s = sellerByName(name);
    if (s && s.startDate && d < s.startDate) break;
    days.push(d);
  }
  const lead = d => (data.leads.find(l => l.seller === name && l.date === d) || {}).taken;
  const mins = d => (data.calls.find(c => c.seller === name && c.date === d) || {}).minutes;
  const rows = days.slice().reverse().map(d => ({ d, leads: lead(d), mins: mins(d) }));
  const logged = rows.filter(r => r.leads != null), loggedM = rows.filter(r => r.mins != null);
  return {
    rows, leadsAvg: logged.length ? logged.reduce((a, r) => a + r.leads, 0) / logged.length : null,
    minsAvg: loggedM.length ? loggedM.reduce((a, r) => a + r.mins, 0) / loggedM.length : null,
    conv: takenM ? mine.length / takenM : null, takenM, sales: mine.length,
    avg: mine.length ? stats.totalSold / mine.length : null, perMin: minM ? stats.totalSold / minM : null, minM,
  };
}
function setGoalPct(p){ ui.goalPct = Number(p); render(); }
function renderGoalCard(name, m, stats, info){
  const g = goalInputs(name, m, stats, info);
  const left = Math.max(stats.daysLeft, 1);
  const marks = Array.from(new Set((info.tiers || []).map(x => x.from).filter(x => x > 0).concat([100]))).sort((a, b) => a - b);
  const calc = k => {
    const money = Math.max(0, info.plan * k / 100 - stats.totalSold) / left;
    const sales = g.avg ? money / g.avg : null;
    return { k, money, sales, leads: sales != null && g.conv ? sales / g.conv : null, mins: g.perMin ? money / g.perMin : null, conv: sales != null && g.leadsAvg ? sales / g.leadsAvg : null, reached: stats.totalSold >= info.plan * k / 100 };
  };
  const goals = marks.map(calc);
  const okL = x => x.leads != null && g.leadsAvg != null && x.leads <= g.leadsAvg;
  const okM = x => x.mins != null && g.minsAvg != null && x.mins <= g.minsAvg;
  const def = goals.find(x => !(okL(x) && okM(x)) && !x.reached) || goals[goals.length - 1];
  const sel = goals.find(x => x.k === ui.goalPct) || goals.find(x => x.k === 100) || def;
  const ready = g.avg && g.conv && g.leadsAvg != null && g.minsAvg != null && g.perMin;
  const wd = d => `${weekday(d)} ${parseYmd(d).getDate()}`;
  const tile = (label, value, sub, tip) => `<div class="gtile" data-tip="${esc(tip)}"><div class="kl">${esc(label)}</div><div class="kv num">${value}</div><div class="kx">${esc(sub)}</div></div>`;
  const mineHtml = `
    <div class="gtiles">
      ${tile(t('Leads taken / day'), g.leadsAvg != null ? g.leadsAvg.toFixed(1) : '—', t('last 6 working days'), tipRows(t('Leads taken · last 6 working days'), g.rows.map(r => [wd(r.d), r.leads != null ? String(r.leads) : t('not logged')]).concat([[t('Average'), g.leadsAvg != null ? g.leadsAvg.toFixed(1) : '—']])))}
      ${tile(t('Dialogue time / day'), g.minsAvg != null ? hm(g.minsAvg) : '—', t('h:mm on calls · last 6 working days'), tipRows(t('Dialogue time · last 6 working days'), g.rows.map(r => [wd(r.d), r.mins != null ? hm(r.mins) : t('not logged')]).concat([[t('Average'), g.minsAvg != null ? hm(g.minsAvg) : '—']])))}
      ${tile(t('Conversion (RNP)'), g.conv != null ? (g.conv * 100).toFixed(1) + '%' : '—', t('{s} sales from {l} leads taken', { s: g.sales, l: g.takenM }), tipRows(t('Conversion, as RNP counts it'), [[t('Sales this month'), String(g.sales)], [t('Leads taken this month'), String(g.takenM)], [t('Leads → sales'), g.conv != null ? (g.conv * 100).toFixed(1) + '%' : '—']]))}
      ${tile(t('Average check'), g.avg ? fmt(g.avg) : '—', t("so'm per sale"), tipRows(t('Average check'), [[t('Sold this month'), fmt(stats.totalSold)], [t('Sales'), String(g.sales)]]))}
    </div>
    <div class="gspark">${g.rows.map(r => `<i data-tip="${esc(tipRows(wd(r.d), [[t('Leads taken'), r.leads != null ? String(r.leads) : '—'], [t('Dialogue'), r.mins != null ? hm(r.mins) : '—']]))}" style="height:${r.leads ? Math.min(100, r.leads / Math.max(...g.rows.map(x => x.leads || 0), 1) * 100) : 3}%"></i>`).join('')}</div>
    <div class="kx gsub"><span>${esc(t('Leads per day, last 6 working days'))}</span></div>
    <div class="gworth"><div class="kl">${esc(t('1 lead taken is worth'))}<b class="num">${g.conv && g.avg ? '≈ ' + fmt(g.conv * g.avg) : '—'}</b></div><div class="kl">${esc(t('1 minute of dialogue is worth'))}<b class="num">${g.perMin ? '≈ ' + fmt(g.perMin) : '—'}</b></div></div>`;
  if (!ready){
    return `<section class="card goal-card" aria-label="${esc(t('What it takes to reach your goal'))}">${cardHead('target', esc(t('What it takes to reach your goal')))}
      <div class="goal-wrap"><div>${mineHtml}</div><div class="empty">${esc(t('Not enough data yet. This fills in once there are sales, leads taken and call time logged this month.'))}</div></div></section>`;
  }
  const gauge = (label, now, need, f, unit, k) => {
    const scale = Math.max(now, need) * 1.15 || 1, diff = need - now;
    return `<div class="gauge-row" data-tip="${esc(tipRows(t('{label} for {p}% of plan', { label, p: k }), [[t('Now'), f(now) + unit], [t('Needed every day'), f(need) + unit], [t('Difference'), diff > 0 ? '+' + f(diff) + unit : t('already enough')], [t('Increase'), diff > 0 ? '+' + Math.round(diff / now * 100) + '%' : '—']]))}">
      <div class="gr-top"><span>${esc(label)}</span><span><span class="num muted">${f(now)}</span> <span class="muted">→</span> <b class="num">${f(need)}</b><span class="muted">${esc(unit)}</span></span></div>
      <div class="gauge"><i style="width:${(now / scale * 100).toFixed(1)}%"></i><b style="left:${(need / scale * 100).toFixed(1)}%"></b></div>
      <div class="gr-bot"><span class="muted">${esc(t('now'))}</span><span class="${diff > 0 ? 'warn-txt' : 'good-txt'}">${diff > 0 ? esc(t('+{v} a day · +{p}%', { v: f(diff) + unit, p: Math.round(diff / now * 100) })) : esc(t('already enough'))}</span><span class="accent-txt">${esc(t('needed'))}</span></div></div>`;
  };
  const chips = goals.map(x => `<button type="button" class="goal-chip ${x.k === sel.k ? 'on' : ''}" onclick="setGoalPct(${x.k})" aria-pressed="${x.k === sel.k}">${x.k}%${x.reached ? ' ✓' : okL(x) && okM(x) ? ' <span class="good-txt">✓</span>' : ''}</button>`).join('');
  const rows = goals.map(x => {
    const st = x.reached ? `<span class="pill ok">${esc(t('Reached'))}</span>` : okL(x) && okM(x) ? `<span class="pill ok">${esc(t('On track'))}</span>`
      : `<span class="pill warn">+${Math.max(0, Math.ceil(x.leads - g.leadsAvg))} ${esc(t('leads'))} · +${hm(Math.max(0, x.mins - g.minsAvg))}</span>`;
    return `<tr class="${x.k === sel.k ? 'is-me' : ''}" onclick="setGoalPct(${x.k})" style="cursor:pointer"><td><b class="num">${x.k}%</b> <span class="muted num">· ${fmtShort(info.plan * x.k / 100)}</span></td><td class="num align-right">${fmtShort(x.money)}</td><td class="num align-right">${x.sales.toFixed(1)}</td><td class="num align-right ${okL(x) ? 'good-txt' : ''}">${x.reached ? '—' : Math.ceil(x.leads)}</td><td class="num align-right ${okM(x) ? 'good-txt' : ''}">${x.reached ? '—' : hm(x.mins)}</td><td class="align-right">${st}</td></tr>`;
  }).join('');
  return `<section class="card goal-card" aria-label="${esc(t('What it takes to reach your goal'))}">
    ${cardHead('target', esc(t('What it takes to reach your goal')), `<span class="muted">${esc(t('from your last 6 working days and your RNP conversion · {d} left', { d: cnt(stats.daysLeft, '{n} day', '{n} days') }))}</span>`)}
    <div class="goal-wrap">
      <div><div class="goal-sub">${esc(t('Your numbers now'))}</div>${mineHtml}</div>
      <div>
        <div class="goal-head"><span class="goal-sub" style="margin:0">${esc(t('Goal'))}</span><div class="goal-chips">${chips}</div></div>
        ${gauge(t('Leads taken per day'), g.leadsAvg, sel.leads, v => String(Math.round(v)), ' ' + t('leads'), sel.k)}
        ${gauge(t('Dialogue time per day'), g.minsAvg, sel.mins, hm, ' h', sel.k)}
        <div class="goal-alt" data-tip="${esc(tipRows(t('Another way to reach {p}%', { p: sel.k }), [[t('Same leads, better conversion'), (sel.conv * 100).toFixed(1) + '%'], [t('Conversion now'), (g.conv * 100).toFixed(1) + '%']]))}"><b>${esc(t('Or raise conversion.'))}</b> <span class="muted">${esc(t('Keep taking {l} leads a day and close {c} of them, instead of {n}.', { l: Math.round(g.leadsAvg), c: (sel.conv * 100).toFixed(1) + '%', n: (g.conv * 100).toFixed(1) + '%' }))}</span></div>
      </div>
      <div>
        <div class="table-wrap free"><table class="goal-table"><thead><tr><th>${esc(t('Goal'))}</th><th class="align-right">${esc(t('Per day'))}</th><th class="align-right">${esc(t('Sales'))}</th><th class="align-right">${esc(t('Leads'))}</th><th class="align-right">${esc(t('Dialogue'))}</th><th class="align-right">${esc(t('Versus now'))}</th></tr></thead><tbody>${rows}</tbody></table></div>
        <p class="hint">${esc(t('Every number is per working day. Green means your current numbers already cover it. Leads = sales needed ÷ conversion. Dialogue = money needed ÷ what 1 minute of dialogue brings.'))}</p>
      </div>
    </div>
  </section>`;
}

/* Today's standards, calls and leads, at a glance, with a link to fill them in. */
function renderTodayStandards(name, asAdmin){
  const today = todayStr();
  const rest = isSellerRestDate(name, today);
  const call = data.calls.find(c => c.seller === name && c.date === today);
  const ld = data.leads.find(l => l.seller === name && l.date === today);
  const rows = data.standards.map(std => {
    const r = findActivity(today, name, std.name), v = r ? r.value : 0, ok = v >= std.minPerDay;
    return `<div class="std-row" data-tip="${esc(tipRows(std.name, [[t('Logged'), r ? String(v) : t('not logged')], [t('Daily goal'), String(std.minPerDay)], [t('Short by'), ok ? '0' : String(std.minPerDay - v)]]))}"><span>${esc(std.name)}</span><span class="num">${r ? v : '—'} / ${std.minPerDay}</span><div class="bar-track"><span style="width:${Math.min(100, std.minPerDay ? v / std.minPerDay * 100 : 0)}%;background:${ok ? 'var(--good)' : 'var(--warn)'}"></span></div></div>`;
  }).join('');
  const met = data.standards.filter(std => { const r = findActivity(today, name, std.name); return r && r.value >= std.minPerDay; }).length;
  const pill = rest ? `<span class="pill">${esc(t('Rest day'))}</span>` : `<span class="pill ${met === data.standards.length && data.standards.length ? 'ok' : 'warn'}">${esc(t('{m}/{n} reached', { m: met, n: data.standards.length }))}</span>`;
  return `<section class="card" aria-label="${esc(t('Today’s standards & calls'))}">
    ${cardHead('check', esc(t('Today’s standards & calls')), pill)}
    ${rows || `<p class="muted">${esc(t('Your admin hasn’t defined any daily standards yet.'))}</p>`}
    <div class="std-row" data-tip="${esc(tipRows(t('Calls today'), [[t('Calls'), call ? String(call.count) : '—'], [t('Call time'), call ? hm(call.minutes) : '—']]))}"><span>${esc(t('Calls · call time'))}</span><span class="num">${call ? call.count + ' · ' + hm(call.minutes) : '—'}</span><div class="bar-track"><span style="width:${call ? Math.min(100, call.minutes / 150 * 100) : 0}%"></span></div></div>
    <div class="std-foot"><span class="muted">${esc(t('Leads today'))}: <span class="num">${ld ? ld.taken : '—'}</span> ${esc(t('taken'))} · <span class="num">${ld ? ld.contacted : '—'}</span> ${esc(t('contacted'))}</span>
    <a class="btn btn-ghost btn-sm" href="${asAdmin ? hrefFor('seller', { name, tab: 'standards' }) : hrefFor('standards')}">${esc(t('Fill in today’s numbers'))}</a></div>
  </section>`;
}

/* The seller's own latest sales, newest first. */
function renderMyLatest(name, m, asAdmin){
  const list = data.entries.filter(e => e.seller === name && e.date.slice(0, 7) === m).slice().sort((a, b) => b.date < a.date ? -1 : b.date > a.date ? 1 : 0).slice(0, 7);
  return `<section class="card" aria-label="${esc(t('Latest sales'))}">
    ${cardHead('receipt', esc(asAdmin ? t('Latest sales') : t('My latest sales')), `<a class="view-all" href="${asAdmin ? hrefFor('seller', { name, tab: 'entries' }) : hrefFor('myentries')}">${esc(t('Edit in entries'))} →</a>`)}
    ${list.length ? `<div class="table-wrap free"><table class="nowrap-t"><thead><tr><th>${esc(t('Date'))}</th><th>${esc(t('Product'))}</th><th>${esc(t('Class'))}</th><th class="hide-m">${esc(t('Payment'))}</th><th class="align-right">${esc(t('Amount'))}</th></tr></thead><tbody>${list.map(e => `<tr><td class="muted">${esc(shortDay(e.date))}</td><td>${esc(e.product || '—')}</td><td>${classPill(e.cls)}</td><td class="muted hide-m">${esc(e.payment || '—')}</td><td class="num align-right">${fmt(e.amount)}</td></tr>`).join('')}</tbody></table></div>` : `<p class="empty">${esc(t('No sales yet this month.'))}</p>`}
  </section>`;
}

function renderSellerSales(name, asAdmin){
  const s = sellerByName(name);
  if (!s) return notFoundCard(name);
  const m = viewMonth();
  const past = isPast(m);
  const info = sellerInfo(name, m);
  const mine = data.entries.filter(e => e.seller === name);
  const stats = computeStats(mine, info.plan, m, { startDay: info.pf.startDay, restDow: info.restDow });
  const todaySold = sumAmounts(mine.filter(e => e.date === todayStr()));
  const quick = past ? '' : `
    <div class="quick-actions">
      <button type="button" class="btn" onclick="openSaleModal(${jsArg(name)})">${icon('plus')}<span>${esc(asAdmin ? t('Add sale for {name}', { name }) : t('Add sale'))}</span></button>
      <a class="btn btn-ghost" href="${asAdmin ? hrefFor('seller', { name, tab: 'standards' }) : hrefFor('standards')}">${icon('check')}<span>${esc(asAdmin ? t('Standards & calls') : t('Today’s standards & calls'))}</span></a>
      <a class="btn btn-ghost" href="${asAdmin ? hrefFor('seller', { name, tab: 'entries' }) : hrefFor('myentries')}">${icon('receipt')}<span>${esc(asAdmin ? t('Edit entries') : t('My entries'))}</span></a>
      ${asAdmin && isAdmin() ? `<a class="btn btn-ghost" href="${hrefFor('seller', { name, tab: 'account' })}">${icon('target')}<span>${esc(t('Category, plan & login'))}</span></a>` : ''}
    </div>`;
  const marks = info.tiers ? info.tiers.map(x => x.from) : [];
  const mix = renderClassMix(stats.entries, t('Sales by client class'));
  const calls = renderSalesCallsCard(asAdmin ? t('{name}: sales & call time', { name }) : t('Your sales & call time'), stats.entries, data.calls.filter(c => c.seller === name), m, info.pf.startDay);
  const week = past ? '' : renderWeekStrip(name, info.fullPlan, info.pf.dim);
  if (!info.plan){
    return quick + `<div class="e3-g">`
      + span(6, renderRankCard(name, m)) + span(6, week || mix)
      + span(12, calls) + (week ? span(12, mix) : '')
      + span(12, renderPayCard(name, m, stats, asAdmin)) + `</div>`;
  }
  const note = [info.own ? t('own plan') : '', startNote(info, m)].filter(Boolean).join(' · ');
  return quick + `<div class="e3-g">`
    + span(7, renderHero(t('Plan · {cat}', { cat: catLabel(info.cat) }), info.plan, stats, marks, note) + renderStatTiles(stats, todaySold, false), 'stk') + span(5, renderPayCard(name, m, stats, asAdmin))
    + (past ? '' : span(12, renderGoalCard(name, m, stats, info)))
    + span(12, renderTierNeeds(info, stats, m))
    + (week ? span(6, week) + span(6, renderTodayStandards(name, asAdmin)) : '')
    + span(8, calls) + span(4, renderRankCard(name, m) + mix, 'stk')
    + span(7, renderChartCard(stats, asAdmin ? t('{name}’s pace', { name }) : t('Your pace'), { reward: false, guides: marks })) + span(5, renderMyLatest(name, m, asAdmin))
    + `</div>`;
}

/* For every pay tier: how much to sell per day, from today to month end, to reach it. */
function renderTierNeeds(info, stats, m){
  if (!info.tiers || !(info.plan > 0)) return '';
  const past = isPast(m);
  const daysLeft = stats.daysLeft;
  const points = info.tiers.map((tr, i) => ({ tr, i })).filter(x => x.tr.from > 0);
  if (!points.length) return '';
  let nextMarked = false;
  const cards = points.map(({ tr, i }) => {
    const target = info.plan * tr.from / 100;
    const left = target - stats.totalSold;
    const reached = left <= 0;
    const payAt = (Number(tr.fix) || 0) + Math.max(target, stats.totalSold) * (Number(tr.pct) || 0) / 100;
    let cls = reached ? 'is-achieved' : (past ? 'is-missed' : '');
    if (!reached && !past && !nextMarked){ cls = 'is-active'; nextMarked = true; }
    let main, detail;
    if (reached){ main = '✓ ' + t('Reached'); detail = t('{a} over', { a: fmtShort(-left) }); }
    else if (past){ main = t('{a} short', { a: fmtShort(left) }); detail = t('Missed'); }
    else if (daysLeft > 0){ main = t('{a}/day', { a: fmtShort(left / daysLeft) }); detail = t('{a} left · {d}', { a: fmtShort(left), d: cnt(daysLeft, '{n} day', '{n} days') }); }
    else { main = t('{a} left', { a: fmtShort(left) }); detail = ''; }
    const pill = reached ? `<span class="pill ok">${esc(t('Reached'))}</span>` : (cls === 'is-active' ? `<span class="pill active">${esc(t('Next'))}</span>` : '');
    return `
      <div class="tier-need ${cls}">
        <div class="tn-head"><span class="tn-pct num">${pctText(tr.from)}</span>${pill}</div>
        <div class="tn-target num">${esc(fmtShort(target))} so'm</div>
        <div class="tn-main num">${esc(main)}</div>
        <div class="tn-detail">${esc(detail)}</div>
        <div class="tn-pay num">${esc(t('Pay ≈ {n}', { n: fmtShort(payAt) }))}</div>
      </div>`;
  }).join('');
  return `
    <section class="card slash" aria-label="${esc(t('Daily sales needed for each pay tier'))}">
      ${cardHead('target', esc(past ? t('Pay tiers in {month}', { month: monthLabel(m) }) : t('Daily sales needed for each pay tier')), past ? '' : `<span class="kicker">${esc(t('From today to month end · {d} left', { d: stats.restDow != null ? cnt(daysLeft, '{n} working day', '{n} working days') : cnt(daysLeft, '{n} day', '{n} days') }))}</span>`)}
      <div class="tier-needs">${cards}</div>
    </section>`;
}

/* Daily sales (bars) + call time (line) for one month. */
function salesCallsDays(entriesList, callsList, month){
  const info = monthInfoFor(month);
  const days = [];
  for (let d = 1; d <= info.daysInMonth; d++) days.push({ day: d, sales: 0, minutes: 0 });
  entriesList.forEach(e => { if (e.date.startsWith(month)) days[Number(e.date.slice(8, 10)) - 1].sales += e.amount; });
  callsList.forEach(c => { if (c.date.startsWith(month)) days[Number(c.date.slice(8, 10)) - 1].minutes += c.minutes; });
  return days;
}
function renderSalesCallsCard(title, entriesList, callsList, month, firstDay){
  const days = salesCallsDays(entriesList, callsList, month);
  const info = monthInfoFor(month);
  const lastDay = isPast(month) ? info.daysInMonth : getMonthInfo(new Date()).dayOfMonth;
  const totalSales = days.reduce((s, d) => s + d.sales, 0);
  const totalMin = days.reduce((s, d) => s + d.minutes, 0);
  const loggedDays = days.filter(d => d.minutes > 0).length;
  return `
    <section class="card slash" aria-label="${esc(title)}">
      ${cardHead('chart', esc(title), `<span class="kicker num">${esc(t("Sales {s} so'm · calls {c} h", { s: fmtShort(totalSales), c: fmtHM(totalMin) }))}${loggedDays ? ' · ' + esc(t('avg {c} h/day', { c: fmtHM(totalMin / loggedDays) })) : ''}</span>`)}
      ${buildSalesCallsChart(days, lastDay, firstDay)}
      <div class="legend">
        <span><i class="bar-swatch"></i>${esc(t('Sales'))}</span>
        <span><i style="border-color:var(--cc-line)"></i>${esc(t('Call time (h:mm)'))}</span>
      </div>
    </section>`;
}

function entriesTable(list, opts){
  if (!list.length) return `<p class="empty">${esc(opts.emptyText)}</p>`;
  const today = todayStr();
  const rows = list.map(e => {
    if (ui.editingEntryId === e.id){
      const sellerPick = opts.allowMove ? sellerSelect('edit-entry-seller', e.seller, 'input-sm', '', `aria-label="${esc(t('Seller'))}"`) : '';
      return `
        <tr class="sub-row">
          <td>
            <input type="date" id="edit-entry-date" class="input-sm" value="${esc(e.date)}" max="${today}" aria-label="${esc(t('Date'))}">
            ${!opts.showSeller && sellerPick ? `<div class="stack-gap">${sellerPick}</div>` : ''}
          </td>
          ${opts.showSeller ? `<td>${sellerPick || esc(e.seller)}</td>` : ''}
          <td>${classSelect('edit-entry-cls', e.cls || defaultClass(e.seller), 'input-sm', `aria-label="${esc(t('Class'))}"`)}
            <div class="stack-gap">${productSelect('edit-entry-product', e.product || defaultProduct(e.seller), 'input-sm')}</div>
            <div class="stack-gap">${paymentSelect('edit-entry-payment', e.payment || defaultPayment(e.seller), 'input-sm')}</div></td>
          <td><input type="text" inputmode="numeric" id="edit-entry-amount" class="input-sm" value="${fmt(e.amount)}" oninput="formatThousandsLive(this)" onkeydown="if(event.key==='Enter')saveEntry(${jsArg(e.id)});if(event.key==='Escape'){event.stopPropagation();cancelEditEntry()}" aria-label="${esc(t('Amount'))}"></td>
          <td class="actions-cell">
            <button type="button" class="btn btn-sm" onclick="saveEntry(${jsArg(e.id)})" ${busy ? 'disabled' : ''}>${esc(pendingKey === 'entry' ? t('Saving…') : t('Save'))}</button>
            <button type="button" class="btn btn-sm btn-ghost" onclick="cancelEditEntry()">${esc(t('Cancel'))}</button>
          </td>
        </tr>`;
    }
    return `
      <tr>
        <td class="date-cell" title="${esc(e.date)}">${esc(dayLabel(e.date))}</td>
        ${opts.showSeller ? `<td>${personCell(e.seller || '—', { tab: 'entries' })}</td>` : ''}
        <td>${classPill(e.cls)}${e.product || e.payment ? `<div class="sub-line muted">${esc([e.product, paymentLabel(e.payment)].filter(Boolean).join(' · '))}</div>` : ''}</td>
        <td class="amt-cell num">${fmt(e.amount)}</td>
        <td class="actions-cell">
          <button type="button" class="btn btn-sm btn-ghost" onclick="editEntry(${jsArg(e.id)})" aria-label="${esc(t('Edit'))} ${esc(fmt(e.amount))} · ${esc(e.date)}">${esc(t('Edit'))}</button>
          <button type="button" class="btn btn-sm btn-danger" onclick="deleteEntry(${jsArg(e.id)})" ${busy ? 'disabled' : ''} aria-label="${esc(t('Delete'))} ${esc(fmt(e.amount))} · ${esc(e.date)}">${esc(t('Delete'))}</button>
        </td>
      </tr>`;
  }).join('');
  return `
    <div class="table-wrap tall" data-scroll="${esc(opts.scrollKey || 'entries')}">
      <table>
        <thead><tr><th scope="col">${esc(t('Date'))}</th>${opts.showSeller ? `<th scope="col">${esc(t('Seller'))}</th>` : ''}<th scope="col">${esc(t('Class'))}</th><th scope="col">${esc(t("Amount (so'm)"))}</th><th scope="col"><span class="sr-only">${esc(t('Actions'))}</span></th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

function renderSellerEntries(name, asAdmin){
  const s = sellerByName(name);
  if (!s) return notFoundCard(name);
  const month = currentMonthKey();
  const today = todayStr();
  const mine = newestFirst(data.entries.filter(e => e.seller === name));
  const monthList = mine.filter(e => e.date.startsWith(month));
  const plan = sellerInfo(name, month).plan;
  return `
    <div class="two-col">
      <div class="sticky">
        <section class="card slash" aria-label="${esc(t('Add a sale'))}">
          ${cardHead('plus', esc(asAdmin ? t('Add a sale for {name}', { name }) : t('Add a sale')))}
          ${errorHtml('sale')}
          <div class="field"><label for="sale-amount">${esc(t("Amount (so'm)"))}</label><input type="text" inputmode="numeric" autocomplete="off" id="sale-amount" class="amount-input" placeholder="${esc(t('e.g. {n}', { n: '5 000 000' }))}" oninput="formatThousandsLive(this)" onkeydown="if(event.key==='Enter')submitSale(${jsArg(name)})"></div>
          <div class="field"><label for="sale-class">${esc(t('Client class'))}</label>${classSelect('sale-class', defaultClass(name))}</div>
          <div class="form-grid">${saleExtraFields('sale', name)}</div>
          <div class="field"><label for="sale-date">${esc(t('Date'))}</label><input type="date" id="sale-date" value="${today}" max="${today}"></div>
          <button type="button" class="btn btn-block" onclick="submitSale(${jsArg(name)})" ${busy ? 'disabled' : ''}>${esc(pendingKey === 'sale' ? t('Saving…') : t('Save sale'))}</button>
        </section>
        <section class="card">
          <div class="kicker">${esc(asAdmin ? t('{name}’s total for {month}', { name, month: monthLabel(month) }) : t('Your total for {month}', { month: monthLabel(month) }))}</div>
          <div class="big-number num">${money(sumAmounts(monthList))}</div>
          <div class="kicker">${esc(cnt(monthList.length, '{n} sale this month', '{n} sales this month'))}${plan ? ' · ' + esc(t('plan {n}', { n: fmtShort(plan) })) : ''}</div>
        </section>
      </div>
      <section class="card" aria-label="${esc(t('Sales entries'))}">
        ${cardHead('receipt', esc(asAdmin ? t('{name}’s sales', { name }) : t('Your sales')), `<span class="kicker">${esc(cnt(mine.length, '{n} entry', '{n} entries'))}</span>`)}
        ${errorHtml('entries')}
        ${entriesTable(mine, { showSeller: false, allowMove: asAdmin, scrollKey: 'seller-entries', emptyText: t('No sales logged yet. Use the form to add the first one.') })}
        ${asAdmin ? `<p class="hint">${esc(isAdmin() ? t('As admin you can also move a sale to another seller: press Edit and pick the seller.') : t('You can also move a sale to another seller in your team: press Edit and pick the seller.'))}</p>` : ''}
      </section>
    </div>`;
}

function goalText(std){ return t('goal: {n} {unit} a day', { n: std.minPerDay, unit: std.unit || '' }).replace(/\s{2,}/g, ' ').trim(); }
function renderSellerStandards(name, asAdmin){
  const s = sellerByName(name);
  if (!s) return notFoundCard(name);
  const today = todayStr();
  const date = ui.activityDate[name] || today;
  const total = data.standards.length;
  const metOn = (d) => data.standards.filter(std => { const r = findActivity(d, name, std.name); return r && r.value >= std.minPerDay; }).length;
  const loggedOn = (d) => data.standards.some(std => !!findActivity(d, name, std.name)) || callMinutes(d, name) !== null;
  let met = 0;
  const fields = data.standards.map((std, idx) => {
    const rec = findActivity(date, name, std.name);
    const ok = !!rec && rec.value >= std.minPerDay;
    if (ok) met++;
    return `
      <div class="field">
        <label for="act-${idx}">${esc(std.name)} <span class="muted">· ${esc(goalText(std))}</span></label>
        <input type="number" inputmode="decimal" id="act-${idx}" step="1" min="0" value="${rec ? rec.value : ''}" placeholder="0" onkeydown="if(event.key==='Enter')submitActivity(${jsArg(name)})">
        ${rec ? `<div class="field-note ${ok ? 'ok' : 'short'}">${esc(ok ? '✓ ' + t('Goal reached') : '✗ ' + t('{n} short of the goal', { n: +(std.minPerDay - rec.value).toFixed(2) }))}</div>` : ''}
      </div>`;
  }).join('');
  const cm = callMinutes(date, name);
  const callField = `
    <div class="field">
      <label for="call-h">${esc(t('Call time'))} <span class="muted">· ${esc(t('total talk time this day'))}</span></label>
      <div class="hm-input">
        <input type="number" inputmode="numeric" id="call-h" min="0" max="24" step="1" value="${cm !== null ? Math.floor(cm / 60) : ''}" placeholder="0" aria-label="${esc(t('Hours'))}" onkeydown="if(event.key==='Enter')submitActivity(${jsArg(name)})"><span>${esc(t('h'))}</span>
        <input type="number" inputmode="numeric" id="call-m" min="0" max="59" step="1" value="${cm !== null ? cm % 60 : ''}" placeholder="00" aria-label="${esc(t('Minutes'))}" onkeydown="if(event.key==='Enter')submitActivity(${jsArg(name)})"><span>${esc(t('m'))}</span>
      </div>
      ${cm !== null ? `<div class="field-note ok">${esc(t('Logged: {t} h', { t: fmtHM(cm) }))}</div>` : ''}
    </div>
    ${leadFields(name, date)}`;
  const days = [];
  for (let i = 6; i >= 0; i--) days.push(addDaysStr(today, -i));
  const chips = days.map(d => {
    const mm = metOn(d);
    const c = callMinutes(d, name);
    const restD = isSellerRestDate(name, d);
    const cls = total && mm === total ? 'ok' : (restD ? 'rest' : ((loggedOn(d) || d < today) ? 'short' : ''));
    return `<button type="button" class="day-chip ${total ? cls : (c !== null ? 'ok' : (d < today ? 'short' : ''))} ${d === date ? 'sel' : ''}" onclick="setActivityDate(${jsArg(name)}, '${d}')" aria-pressed="${d === date}" aria-label="${esc(dayLabel(d))}">${esc(weekday(d))} ${parseYmd(d).getDate()}<b class="num">${total ? `${mm}/${total}` : (c !== null ? fmtHM(c) : '—')}</b>${total ? `<small class="num">${c !== null ? fmtHM(c) : '—'}</small>` : ''}</button>`;
  }).join('');
  const history = [];
  for (let i = 0; i < 14; i++) history.push(addDaysStr(today, -i));
  const histRows = history.map(d => {
    const c = callMinutes(d, name);
    return `
    <tr class="clickable" onclick="setActivityDate(${jsArg(name)}, '${d}')">
      <td class="date-cell">${esc(dayLabel(d))}</td>
      <td class="num">${c !== null ? fmtHM(c) : '<span class="muted">—</span>'}</td>
      ${data.standards.map(std => {
        const r = findActivity(d, name, std.name);
        if (!r) return '<td class="compliance-cell none">—</td>';
        return `<td class="compliance-cell ${r.value >= std.minPerDay ? 'ok' : 'short'} num">${r.value}</td>`;
      }).join('')}
      ${total ? `<td><span class="pill ${metOn(d) === total ? 'ok' : (loggedOn(d) ? 'short' : '')}">${metOn(d)}/${total}</span></td>` : ''}
    </tr>`;
  }).join('');
  const noStd = total ? '' : `<p class="hint">${asAdmin && isAdmin()
    ? `${esc(t('No daily standards defined yet. Add some in'))} <a href="${hrefFor('settings')}" onclick="ui.settingsTab='standards'">${esc(t('Settings → Standards'))}</a>.`
    : esc(t('Your admin hasn’t defined any daily standards yet.'))}</p>`;
  return `
    <div class="two-col">
      <div class="sticky">
        <section class="card slash" aria-label="${esc(t('Daily standards & calls'))}">
          ${cardHead('check', esc(date === today ? t('Today’s standards & calls') : t('Standards & calls for {d}', { d: shortDay(date) })), isSellerRestDate(name, date) ? `<span class="pill plain rest-pill">${esc(t('Rest day'))}</span>` : (total ? `<span class="pill ${met === total ? 'ok' : 'short'}">${esc(t('{m}/{n} reached', { m: met, n: total }))}</span>` : ''))}
          ${isSellerRestDate(name, date) ? `<p class="hint" style="margin-top:0 !important">${esc(t('This is a rest day: no standards are expected. You can still log if you worked.'))}</p>` : ''}
          ${errorHtml('act')}
          <div class="field"><label for="activity-date">${esc(t('Date'))}</label><input type="date" id="activity-date" value="${esc(date)}" max="${today}" onchange="setActivityDate(${jsArg(name)}, this.value)"></div>
          ${callField}
          ${fields}
          ${noStd}
          <button type="button" class="btn btn-block" onclick="submitActivity(${jsArg(name)})" ${busy ? 'disabled' : ''}>${esc(pendingKey === 'act' ? t('Saving…') : (asAdmin ? t('Save for {name}', { name }) : t('Save')))}</button>
        </section>
      </div>
      <div>
        <section class="card" aria-label="${esc(t('Last 7 days'))}">
          ${cardHead('calendar', esc(t('Last 7 days')), `<button type="button" class="view-all" onclick="openCalendar(${jsArg(name)}, '${date}')">${esc(t('Full calendar'))} →</button>`)}
          <div class="week-strip">${chips}</div>
          <p class="hint">${esc(t('Tap a day to view or fix it'))}</p>
        </section>
        <section class="card" aria-label="${esc(t('Last 14 days'))}">
          ${cardHead('receipt', esc(t('Last 14 days')))}
          <div class="table-wrap free"><table>
            <thead><tr><th scope="col">${esc(t('Date'))}</th><th scope="col">${esc(t('Call time'))}</th>${data.standards.map(std => `<th scope="col">${esc(std.name)}<br><span class="th-sub">${esc(t('goal {n}', { n: std.minPerDay }))}</span></th>`).join('')}${total ? `<th scope="col">${esc(t('Reached'))}</th>` : ''}</tr></thead>
            <tbody>${histRows}</tbody>
          </table></div>
        </section>
      </div>
    </div>`;
}
function setActivityDate(name, v){
  if (!isDateStr(v)) return;
  if (v > todayStr()) v = todayStr();
  ui.activityDate[name] = v;
  delete errors.act;
  render({ fresh: true });
}

function viewMySales(){
  const m = viewMonth();
  return pageHead(esc(t('My sales & pay')), esc(t('Hi, {name}', { name: session.name.split(' ')[0] })), esc(sellerSubline(session.name, m)), sellerSwitch('mysales') + monthSwitch())
    + pastBanner(m) + renderSellerSales(session.name, false);
}
function viewMyEntries(){
  return pageHead(esc(t('My entries')), esc(t('Log and fix your sales')), esc(t('Added a wrong amount, date or class? Press Edit on that row.')))
    + renderSellerEntries(session.name, false);
}
function viewMyStandards(){
  return pageHead(esc(t('Daily standards')), esc(t('What you did today')), esc(t('Fill these in every day. Your team leader checks them.')))
    + renderSellerStandards(session.name, false);
}

/* ---------- admin: seller workspace ---------- */

function viewWorkspace(){
  const name = route.params.name || '';
  const s = canManage(name) ? sellerByName(name) : null; // leaders: their own team only
  if (!s){
    return pageHead(esc(t('Admin')), esc(t('Seller workspaces')), esc(t('Open any seller to see and edit their sales and pay — no seller password needed.'))) + `
      ${name ? notFoundCard(name) : ''}
      <div class="team-grid">${activeSellers().map(x => `
        <a class="seller-card" href="${hrefFor('seller', { name: x.name })}" style="text-decoration:none;color:inherit">
          <div class="top"><span class="avatar">${esc(initial(x.name))}</span><div class="who"><div class="name">${esc(x.name)}</div><div class="meta">${esc(catLabel(sellerInfo(x.name, currentMonthKey()).cat))}</div></div></div>
        </a>`).join('') || `<p class="empty">${esc(t('No sellers yet.'))}</p>`}</div>`;
  }
  const wsTabs = wsTabsFor();
  const tab = wsTabs.some(x => x[0] === route.params.tab) ? route.params.tab : 'sales';
  const snap = teamRisks()[name];
  const info = sellerInfo(name, currentMonthKey());
  const tabs = `<nav class="tab-row" aria-label="${esc(t('Workspace sections'))}">${wsTabs.map(([id, label]) =>
    `<a class="tab-btn ${tab === id ? 'active' : ''}" href="${hrefFor('seller', { name, tab: id })}" ${tab === id ? 'aria-current="page"' : ''}>${esc(t(label))}</a>`).join('')}</nav>`;
  let body;
  if (tab === 'entries') body = renderSellerEntries(name, true);
  else if (tab === 'standards') body = renderSellerStandards(name, true);
  else if (tab === 'account' && isAdmin()) body = renderSellerAccount(name);
  else body = (tab === 'sales' ? `<div class="toolbar">${monthSwitch()}</div>` + pastBanner(viewMonth()) : '') + renderSellerSales(name, true);
  return `
    <div class="banner banner-admin" role="note"><span><strong>${esc(isAdmin() ? t('Admin view') : t('Team leader view'))}</strong>${esc(isAdmin() ? t('You’re working inside {name}’s workspace. Everything you change is saved as “admin” in the audit log.', { name }) : t('You’re working inside {name}’s workspace. Everything you change is saved under your name in the audit log.', { name }))}</span></div>
    <section class="card slash ws-card" aria-label="${esc(t('Seller'))}">
      <div class="ws-head">
        <span class="avatar lg">${esc(initial(name))}</span>
        <div>
          <div class="ws-name">${esc(name)}</div>
          <div class="ws-meta">
            ${isDeactivated(s) ? `<span class="pill off-pill">${esc(t('Deactivated'))}${s.endDate ? ' · ' + esc(t('last day {d}', { d: shortDay(s.endDate) })) : ''}</span>` : riskPill(snap.risk)}
            ${multiTeam() ? `<span class="pill plain team-pill">${esc(teamName(sellerTeam(s)))}</span>` : ''}
            ${catPill(info.cat)}
            <span class="pill plain num">${info.plan ? esc(t('Plan {n}', { n: money(info.plan) })) : esc(t('No plan'))}</span>
            ${startNote(info, currentMonthKey()) ? `<span class="pill plain">${esc(startNote(info, currentMonthKey()))}</span>` : ''}
            ${s.restDay != null ? `<span class="pill plain rest-pill">${esc(t('Rests: {d}', { d: weekdayName(s.restDay) }))}</span>` : ''}
            ${s.leader ? `<span class="pill role-leader">${esc(t('Team leader'))}</span>` : ''}
            ${isAdmin() ? `<span class="pill plain">${s.hasLogin ? esc(t('Login: {u}', { u: s.username || '✓' })) : esc(t('No login'))}</span>` : ''}
          </div>
        </div>
        <div class="ws-switch">
          <label class="sr-only" for="ws-switch">${esc(t('Switch seller'))}</label>
          ${sellerSelect('ws-switch', name, '', '', 'data-fixed onchange="switchWorkspace(this.value)"')}
        </div>
      </div>
    </section>
    ${isDeactivated(s) ? `<div class="banner banner-off" role="note"><span>${esc(t('{name} is deactivated: hidden from the team, login blocked. Sales and pay up to the last working day stay on record.', { name }))}</span>${isAdmin() ? `<button type="button" class="btn btn-sm" onclick="reactivateSeller(${jsArg(name)})" ${busy ? 'disabled' : ''}>${esc(t('Reactivate'))}</button>` : ''}</div>` : ''}
    ${tabs}
    ${body}`;
}
/* Leaders don't get the Account tab (plans, logins, team moves are admin-only). */
function wsTabsFor(){ return isAdmin() ? WS_TABS : WS_TABS.filter(x => x[0] !== 'account'); }
function switchWorkspace(name){
  if (!name) return;
  const tab = wsTabsFor().some(x => x[0] === route.params.tab) ? route.params.tab : undefined;
  navigate('seller', { name, tab });
}

function categorySelect(id, selected, withLater, extra){
  const opts = [['C', t('C · Demo class (plan {n})', { n: fmtShort(defaultCatPlan('C')) })], ['OTHER', t('Other · G, O, A, B (plan {n})', { n: fmtShort(defaultCatPlan('OTHER')) })]];
  return `<select id="${id}" ${extra || ''}>
    ${withLater ? `<option value="" ${!selected ? 'selected' : ''}>${esc(t('Not set yet'))}</option>` : ''}
    ${opts.map(([v, l]) => `<option value="${v}" ${selected === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}
  </select>`;
}
function defaultCatPlan(cat){ const c = cfgFor(currentMonthKey()); return c.categories && c.categories[cat] ? c.categories[cat].plan : 0; }

function renderSellerAccount(name){
  const s = sellerByName(name);
  if (!s) return notFoundCard(name);
  const month = currentMonthKey();
  const a = (cfgFor(month).sellers || {})[name] || { cat: '', plan: 0 };
  return `
    <div class="grid-2">
      <section class="card" aria-label="${esc(t('Category & plan'))}">
        ${cardHead('target', esc(t('Category & plan')))}
        ${errorHtml('acct-plan')}
        <div class="field"><label for="acct-cat">${esc(t('Pay category'))}</label>${categorySelect('acct-cat', a.cat, true)}</div>
        <div class="field"><label for="acct-plan">${esc(t("Own plan (so'm)"))}</label><input type="text" inputmode="numeric" id="acct-plan" class="amount-input" value="${Number(a.plan) > 0 ? fmt(a.plan) : ''}" placeholder="${esc(t('Empty = category plan'))}" autocomplete="off" oninput="formatThousandsLive(this)" onkeydown="if(event.key==='Enter')saveSellerPlan(${jsArg(name)})"></div>
        <div class="field"><label for="acct-start">${esc(t('Start date'))}</label><input type="date" id="acct-start" value="${esc(s.startDate || '')}"></div>
        <p class="hint" style="margin-top:-6px !important;margin-bottom:12px !important">${esc(t('In the start month the plan is prorated: monthly plan ÷ days in month × days from the start date. Leave empty if they worked the whole month.'))}</p>
        ${multiTeam() ? `<div class="field"><label for="acct-team">${esc(t('Team'))}</label>${teamSelect('acct-team', sellerTeam(s))}</div>
        <p class="hint" style="margin-top:-6px !important;margin-bottom:12px !important">${esc(t('Moving a seller takes their sales history to the new team and removes them from the old team’s plan sum.'))}</p>` : ''}
        <div class="field"><label for="acct-rest">${esc(t('Weekly rest day'))}</label>${restDaySelect('acct-rest', s.restDay)}</div>
        <p class="hint" style="margin-top:-6px !important;margin-bottom:12px !important">${esc(t('Daily targets count only working days. No standards are expected on the rest day, and it never counts as a day without sales. A sale on a rest day still counts.'))}</p>
        <button type="button" class="btn" onclick="saveSellerPlan(${jsArg(name)})" ${busy ? 'disabled' : ''}>${esc(pendingKey === 'plan' ? t('Saving…') : t('Save'))}</button>
        <p class="hint">${esc(t('Applies from {month} on. Earlier months keep their own category and plan.', { month: monthLabel(month) }))}</p>
      </section>
      <section class="card" aria-label="${esc(t('Role'))}">
        ${cardHead('users', esc(t('Role')))}
        ${errorHtml('acct-role')}
        <label class="check"><input type="checkbox" id="acct-leader" ${s.leader ? 'checked' : ''} onchange="saveSellerRole(${jsArg(name)}, this.checked)" ${busy ? 'disabled' : ''}> ${esc(t('Team leader of {team}', { team: teamName(sellerTeam(s)) }))}</label>
        <p class="hint">${esc(t('A team leader keeps their own sales and pay, and also sees their team’s dashboard, RNP, compliance and salaries, and can add, fix or remove their team’s sales, leads and call time. Plans, pay rules, sellers and logins stay admin-only. They need a login (below).'))}</p>
      </section>
      <section class="card" aria-label="${esc(t('Name'))}">
        ${cardHead('user', esc(t('Name')))}
        ${errorHtml('acct-name')}
        <div class="field"><label for="acct-name">${esc(t('Seller name'))}</label><input type="text" id="acct-name" value="${esc(name)}" autocomplete="off" onkeydown="if(event.key==='Enter')renameSeller(${jsArg(name)})"></div>
        <button type="button" class="btn" onclick="renameSeller(${jsArg(name)})" ${busy ? 'disabled' : ''}>${esc(pendingKey === 'rename' ? t('Saving…') : t('Rename'))}</button>
        <p class="hint">${esc(t('Renames everywhere: sales, pay history, standards and the leaderboard. {name} logs in again with the same username.', { name }))}</p>
      </section>
    </div>
    <section class="card" aria-label="${esc(t('Login'))}">
      ${cardHead('key', esc(t('Login')), s.hasLogin ? `<span class="pill ok">${esc(t('Username: {u}', { u: s.username || '✓' }))}</span>` : `<span class="pill needsattention">${esc(t('No login yet'))}</span>`)}
      ${errorHtml('acct-login')}
      <div class="form-grid">
        <div class="field"><label for="acct-username">${esc(t('Username'))}</label><input type="text" id="acct-username" value="${esc(s.username || '')}" autocomplete="off" autocapitalize="none" spellcheck="false"></div>
        <div class="field"><label for="acct-password">${esc(t('New password'))}</label><input type="password" id="acct-password" autocomplete="new-password"></div>
        <div class="field"><label for="acct-password2">${esc(t('Confirm password'))}</label><input type="password" id="acct-password2" autocomplete="new-password" onkeydown="if(event.key==='Enter')saveLogin(${jsArg(name)})"></div>
      </div>
      <div class="button-row">
        <button type="button" class="btn" onclick="saveLogin(${jsArg(name)})" ${busy ? 'disabled' : ''}>${esc(pendingKey === 'login' ? t('Saving…') : (s.hasLogin ? t('Reset login') : t('Create login')))}</button>
        ${s.hasLogin ? `<button type="button" class="btn btn-danger" onclick="removeLogin(${jsArg(name)})" ${busy ? 'disabled' : ''}>${esc(t('Remove login'))}</button>` : ''}
      </div>
      <p class="hint">${esc(t('Passwords are stored hashed — nobody can read them, including you. Resetting logs {name} out on every device.', { name }))}</p>
    </section>
    ${deactivateCard(s)}
    <section class="card danger-zone" aria-label="${esc(t('Danger zone'))}">
      ${cardHead('alert', esc(t('Danger zone')))}
      <p>${esc(t('Remove {name} from the team. Their past sales stay on record and still count toward the team total; their login stops working immediately.', { name }))}</p>
      <button type="button" class="btn btn-danger-solid" onclick="deleteSeller(${jsArg(name)})" ${busy ? 'disabled' : ''}>${icon('trash')}<span>${esc(t('Remove {name}', { name }))}</span></button>
    </section>`;
}

/* ---------- admin: entries ---------- */

function viewEntries(){
  const tabs = [['list', 'All entries'], ['bulk', 'Bulk entry']];
  if (!tabs.some(x => x[0] === ui.entriesTab)) ui.entriesTab = 'list';
  const tabRow = `<div class="tab-row" role="tablist">${tabs.map(([id, label]) =>
    `<button type="button" role="tab" aria-selected="${ui.entriesTab === id}" class="tab-btn ${ui.entriesTab === id ? 'active' : ''}" onclick="setEntriesTab('${id}')">${esc(t(label))}</button>`).join('')}</div>`;
  const head = pageHead(esc(multiTeam() ? teamName(curTeam()) : t('Entries')), esc(t('Sales entries')), esc(t('Add, fix, move or remove any seller’s sales. Every change is recorded in the audit log.'))) + teamTabs();
  if (!data.sellers.length) return head + `<section class="card"><p>${esc(t('Add sellers in Team first.'))}</p></section>`;
  return head + tabRow + (ui.entriesTab === 'bulk' ? bulkCard() : quickAddCard() + entriesListCard());
}
function setEntriesTab(x){ ui.entriesTab = x; resetEditing(); errors = {}; render({ fresh: true }); }

function quickAddCard(){
  const today = todayStr();
  return `
    <section class="card slash" aria-label="${esc(t('Quick add a sale'))}">
      ${cardHead('plus', esc(t('Quick add a sale')), `<span class="kicker">${esc(t('Pick a seller, type the amount, press Enter'))}</span>`)}
      ${errorHtml('qa')}
      <div class="form-grid">
        <div class="field"><label for="qa-seller">${esc(t('Seller'))}</label>${sellerSelect('qa-seller', '', '', t('Choose a seller…'), 'onchange="qaSellerChange(this.value)"')}</div>
        <div class="field"><label for="qa-amount">${esc(t("Amount (so'm)"))}</label><input type="text" inputmode="numeric" autocomplete="off" id="qa-amount" class="amount-input" placeholder="${esc(t('e.g. {n}', { n: '5 000 000' }))}" oninput="formatThousandsLive(this)" onkeydown="if(event.key==='Enter')submitQuickAdd()"></div>
        <div class="field"><label for="qa-class">${esc(t('Client class'))}</label>${classSelect('qa-class', 'O')}</div>
        ${saleExtraFields('qa', '')}
        <div class="field"><label for="qa-date">${esc(t('Date'))}</label><input type="date" id="qa-date" value="${today}" max="${today}"></div>
        <div class="field"><button type="button" class="btn btn-block" onclick="submitQuickAdd()" ${busy ? 'disabled' : ''}>${esc(pendingKey === 'qa' ? t('Saving…') : t('Add sale'))}</button></div>
      </div>
    </section>`;
}
function qaSellerChange(v){
  const el = document.getElementById('qa-class');
  if (el && v) el.value = defaultClass(v);
  const pr = document.getElementById('qa-product'), pa = document.getElementById('qa-payment');
  if (pr && v) pr.value = defaultProduct(v);
  if (pa && v) pa.value = defaultPayment(v);
  const amt = document.getElementById('qa-amount');
  if (amt) amt.focus();
}

function entriesListCard(){
  const month = currentMonthKey();
  const prevKey = addMonths(month, -1);
  let list = teamEntries().slice();
  if (ui.entrySeller) list = list.filter(e => e.seller === ui.entrySeller);
  if (ui.entryPeriod === 'month') list = list.filter(e => e.date.startsWith(month));
  else if (ui.entryPeriod === 'last') list = list.filter(e => e.date.startsWith(prevKey));
  else if (ui.entryPeriod === 'today') list = list.filter(e => e.date === todayStr());
  list = newestFirst(list);
  const names = Array.from(new Set(teamMembers().map(s => s.name).concat(teamEntries().map(e => e.seller)).filter(Boolean)));
  const periodOpts = [['today', 'Today'], ['month', 'This month'], ['last', 'Last month'], ['all', 'All time']];
  return `
    <section class="card" aria-label="${esc(t('All entries'))}">
      <div class="filter-row">
        <div class="field"><label for="entry-seller-filter">${esc(t('Seller'))}</label>
          <select id="entry-seller-filter" onchange="setEntryFilter('seller', this.value)">
            <option value="">${esc(t('All sellers'))}</option>
            ${names.map(n => `<option value="${esc(n)}" ${ui.entrySeller === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}
          </select>
        </div>
        <div class="field"><label for="entry-period-filter">${esc(t('Period'))}</label>
          <select id="entry-period-filter" onchange="setEntryFilter('period', this.value)">
            ${periodOpts.map(([v, l]) => `<option value="${v}" ${ui.entryPeriod === v ? 'selected' : ''}>${esc(t(l))}</option>`).join('')}
          </select>
        </div>
        <div class="filter-summary"><strong class="num">${money(sumAmounts(list))}</strong>${esc(cnt(list.length, '{n} entry', '{n} entries'))}</div>
      </div>
      ${errorHtml('entries')}
      ${entriesTable(list, { showSeller: true, allowMove: true, scrollKey: 'all-entries', emptyText: t('No entries match these filters.') })}
    </section>`;
}
function setEntryFilter(kind, v){
  if (kind === 'seller') ui.entrySeller = v;
  else ui.entryPeriod = v;
  ui.editingEntryId = null;
  render({ fresh: true });
}

function bulkCard(){
  const today = todayStr();
  const date = ui.bulkDate && ui.bulkDate <= today ? ui.bulkDate : today;
  const month = currentMonthKey();
  const onDate = {}, monthBy = {};
  data.entries.forEach(e => {
    if (e.date === date) onDate[e.seller] = (onDate[e.seller] || 0) + e.amount;
    if (e.date.startsWith(month)) monthBy[e.seller] = (monthBy[e.seller] || 0) + e.amount;
  });
  const rows = teamMembers().filter(s => activeOn(s, date)).map((s, i) => `
    <tr class="bulk-row">
      <td>${personCell(s.name, { tab: 'entries' })}</td>
      <td class="num hide-sm">${fmt(monthBy[s.name] || 0)}</td>
      <td class="num hide-sm">${onDate[s.name] ? fmt(onDate[s.name]) : '<span class="muted">—</span>'}</td>
      <td>${classSelect('bulk-cls-' + i, defaultClass(s.name), 'input-sm bulk-cls', `aria-label="${esc(t('Class for {name}', { name: s.name }))}"`)}</td>
      <td class="hide-sm">${productSelect('bulk-pr-' + i, defaultProduct(s.name), 'input-sm')}</td>
      <td class="hide-sm">${paymentSelect('bulk-pa-' + i, defaultPayment(s.name), 'input-sm')}</td>
      <td><input type="text" inputmode="numeric" id="bulk-amt-${i}" data-seller="${esc(s.name)}" data-i="${i}" class="input-sm bulk-amt num" placeholder="0" autocomplete="off" oninput="formatThousandsLive(this);updateBulkTotal()" onkeydown="bulkKey(event, ${i})" aria-label="${esc(t('Amount for {name}', { name: s.name }))}"></td>
    </tr>`).join('');
  return `
    <section class="card slash" aria-label="${esc(t('Bulk entry'))}">
      ${cardHead('layers', esc(t('Bulk entry')), `<span class="kicker">${esc(t('One amount per seller · empty rows are skipped'))}</span>`)}
      <p>${esc(t('Type each seller’s sales for one day and save them all at once. Every amount is added as a new sale — sales already logged are not changed. Enter jumps to the next seller.'))}</p>
      ${errorHtml('bulk')}
      <div class="filter-row"><div class="field"><label for="bulk-date">${esc(t('Date'))}</label><input type="date" id="bulk-date" value="${date}" max="${today}" onchange="setBulkDate(this.value)"></div></div>
      <div class="table-wrap free"><table>
        <thead><tr><th scope="col">${esc(t('Seller'))}</th><th scope="col" class="hide-sm">${esc(t('This month'))}</th><th scope="col" class="hide-sm">${esc(t('Already on {d}', { d: shortDay(date) }))}</th><th scope="col">${esc(t('Class'))}</th><th scope="col" class="hide-sm">${esc(t('Product'))}</th><th scope="col" class="hide-sm">${esc(t('Payment method'))}</th><th scope="col" style="text-align:right">${esc(t("Add (so'm)"))}</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
      <div class="bulk-foot">
        <div>
          <div class="kicker">${esc(t('Total to add'))}</div>
          <div class="bulk-total num" id="bulk-total">0 so'm</div>
          <div class="kicker" id="bulk-count">${esc(t('No amounts yet'))}</div>
        </div>
        <div class="button-row" style="margin-top:0">
          <button type="button" class="btn btn-ghost" onclick="clearBulk()" ${busy ? 'disabled' : ''}>${esc(t('Clear'))}</button>
          <button type="button" class="btn" id="bulk-save" onclick="submitBulk()" ${busy ? 'disabled' : ''}>${esc(pendingKey === 'bulk' ? t('Saving…') : t('Save all'))}</button>
        </div>
      </div>
    </section>`;
}
function setBulkDate(v){ if (isDateStr(v)){ ui.bulkDate = v; render(); } }
function bulkInputs(){ return Array.prototype.slice.call(document.querySelectorAll('.bulk-amt')); }
function updateBulkTotal(){
  let total = 0, count = 0;
  bulkInputs().forEach(el => { const n = parseFormattedNumber(el.value); if (n > 0){ total += n; count++; } });
  const tt = document.getElementById('bulk-total');
  const c = document.getElementById('bulk-count');
  const b = document.getElementById('bulk-save');
  if (tt) tt.textContent = money(total);
  if (c) c.textContent = count ? cnt(count, '{n} sale will be added', '{n} sales will be added') : t('No amounts yet');
  if (b && !busy) b.textContent = count ? cnt(count, 'Save {n} sale', 'Save {n} sales') : t('Save all');
}
function bulkKey(event, i){
  if (event.key !== 'Enter') return;
  event.preventDefault();
  const next = document.getElementById('bulk-amt-' + (i + 1));
  if (next) next.focus(); else submitBulk();
}
function clearBulk(){
  bulkInputs().forEach(el => { el.value = ''; resetFields.add(el.id); });
  delete errors.bulk;
  render();
}

/* ---------- admin: team ---------- */

function viewTeam(){
  const map = teamRisks();
  const q = ui.teamQuery.trim().toLowerCase();
  const f = ui.teamFilter;
  const month = currentMonthKey();
  const matchesFilter = (s) => {
    if (f === 'deactivated') return isDeactivated(s);
    if (isDeactivated(s)) return false;
    if (f === 'all') return true;
    if (f === 'C' || f === 'OTHER') return map[s.name].info.cat === f;
    if (f === 'nocat') return !map[s.name].info.cat;
    if (f === 'nologin') return !s.hasLogin;
    const r = map[s.name].risk;
    return !!r && r.level === f;
  };
  const list = teamMembers().filter(s => (!q || s.name.toLowerCase().indexOf(q) !== -1 || (s.username || '').toLowerCase().indexOf(q) !== -1) && matchesFilter(s));
  const count = (fn) => activeSellers().filter(fn).length;
  const lvl = (l) => count(s => map[s.name].risk && map[s.name].risk.level === l);
  const goneN = teamMembers().filter(isDeactivated).length;
  const filterOpts = [
    ['all', 'All active sellers', activeSellers().length],
    ['critical', 'Critical', lvl('critical')], ['atrisk', 'At risk', lvl('atrisk')], ['needsattention', 'Need attention', lvl('needsattention')], ['ontrack', 'On track', lvl('ontrack')],
    ['C', 'C · Demo class', count(s => map[s.name].info.cat === 'C')], ['OTHER', 'Other · G, O, A, B', count(s => map[s.name].info.cat === 'OTHER')],
    ['nocat', 'No category', count(s => !map[s.name].info.cat)], ['nologin', 'No login', count(s => !s.hasLogin)],
  ].concat(goneN ? [['deactivated', 'Deactivated', goneN]] : []);
  const cards = list.map(s => {
    const x = map[s.name];
    const ws = hrefFor('seller', { name: s.name });
    const pay = payFor(s.name, month);
    return `
      <article class="seller-card">
        <div class="top">
          <span class="avatar">${esc(initial(s.name))}</span>
          <div class="who"><a class="name person" href="${ws}">${esc(s.name)}</a>${s.leader ? ` <span class="pill role-leader">${esc(t('Leader'))}</span>` : ''}<div class="meta">${esc(catLabel(x.info.cat))}${startNote(x.info, month) ? ' · ' + esc(startNote(x.info, month)) : ''}${s.restDay != null ? ' · ' + esc(t('rests {d}', { d: weekdayName(s.restDay) })) : ''}</div></div>
          ${isDeactivated(s) ? `<span class="pill off-pill">${esc(t('Deactivated'))}</span>` : riskPill(x.risk)}
        </div>
        ${isDeactivated(s) ? `<div class="kicker">${esc(t('Last working day: {d}', { d: s.endDate ? shortDay(s.endDate) : '—' }))}</div>` : ''}
        <div class="nums"><span>${esc(t('Sold'))} <strong class="num">${fmtShort(x.stats.totalSold)}</strong></span><span>${esc(t('Plan'))} <strong class="num">${x.info.plan ? fmtShort(x.info.plan) : '—'}</strong></span></div>
        ${x.info.plan ? pctCell(x.stats.totalSold, x.info.plan) : `<div class="kicker">${esc(t('No plan yet'))}</div>`}
        <div class="nums"><span>${esc(t('Today'))} <strong class="num">${fmtShort(x.todaySold)}</strong></span><span>${esc(t('Pay so far'))} <strong class="num">${pay ? fmtShort(pay.total) : '—'}</strong></span></div>
        <div class="card-actions">
          <a class="btn btn-sm" href="${ws}">${esc(t('Open workspace'))}</a>
          ${isDeactivated(s)
            ? (isAdmin() ? `<button type="button" class="btn btn-sm btn-ghost" onclick="reactivateSeller(${jsArg(s.name)})" ${busy ? 'disabled' : ''}>${icon('refresh')}<span>${esc(t('Reactivate'))}</span></button>` : '')
            : `<button type="button" class="btn btn-sm btn-ghost" onclick="openSaleModal(${jsArg(s.name)})">${icon('plus')}<span>${esc(t('Sale'))}</span></button>`}
        </div>
      </article>`;
  }).join('');
  return pageHead(esc(multiTeam() ? teamName(curTeam()) : t('Team')), esc(t('Sellers')), esc(isAdmin() ? t('Open a seller’s workspace to see and edit everything as admin.') : t('Your team. Open a seller’s workspace to see their pace, sales and standards.')),
      isAdmin() ? `<button type="button" class="btn" onclick="openAddSeller()">${icon('plus')}<span>${esc(t('Add seller'))}</span></button>` : '') + teamTabs() + `
    <section class="card">
      <div class="filter-row" style="margin-bottom:0">
        <div class="field" style="flex:1 1 240px"><label for="team-q">${esc(t('Search'))}</label><input type="search" id="team-q" value="${esc(ui.teamQuery)}" placeholder="${esc(t('Name or username…'))}" autocomplete="off" oninput="setTeamQuery(this.value)"></div>
        <div class="field"><label for="team-filter">${esc(t('Show'))}</label>
          <select id="team-filter" onchange="setTeamFilter(this.value)">
            ${filterOpts.map(([v, l, n]) => `<option value="${v}" ${f === v ? 'selected' : ''}>${esc(t(l))} (${n})</option>`).join('')}
          </select>
        </div>
        <div class="filter-summary"><strong class="num">${list.length}</strong>${esc(t('of {n}', { n: f === 'deactivated' ? goneN : activeSellers().length }))}</div>
      </div>
    </section>
    ${list.length ? `<div class="team-grid">${cards}</div>` : `<section class="card"><p class="empty">${esc(data.sellers.length ? t('No sellers match. Clear the search or filter.') : t('No sellers yet. Press “Add seller” to add your first one.'))}</p></section>`}`;
}
function setTeamQuery(v){ ui.teamQuery = v; render(); }
function setTeamFilter(v){ ui.teamFilter = v; render(); }

/* ---------- admin: salaries ---------- */

function viewSalaries(){
  const m = viewMonth();
  const past = isPast(m);
  let totFix = 0, totCom = 0, totAll = 0, totSold = 0;
  const rows = rosterFor(m).map(s => {
    const info = sellerInfo(s.name, m);
    const sold = sumAmounts(monthSales(m, s.name));
    totSold += sold;
    const pay = info.tiers ? computePay(sold, info.plan, info.tiers, 'seller') : null;
    if (pay){ totFix += pay.fixed; totCom += pay.commission; totAll += pay.total; }
    let proj = null;
    if (pay && !past){
      const st = computeStats(data.entries.filter(e => e.seller === s.name), info.plan, m, { startDay: info.pf.startDay, restDow: info.restDow });
      proj = computePay(st.forecastTotal, info.plan, info.tiers, 'seller');
    }
    return `
      <tr>
        <td>${personCell(s.name, { tab: 'sales' })}<div class="sub-line">${catPill(info.cat)}</div></td>
        <td class="num"><strong>${fmt(sold)}</strong><div class="sub-line muted">${info.plan ? esc(t('of {n}', { n: fmtShort(info.plan) })) : esc(t('No plan'))}${info.pf.prorated ? ' · ' + esc(t('{n}/{m} days', { n: info.pf.days, m: info.pf.dim })) : ''}</div></td>
        <td>${info.plan ? pctCell(sold, info.plan) : '—'}</td>
        <td class="num">${pay ? `${esc(tierRange(info.tiers, pay.index))}<div class="sub-line muted">${esc(t('{f} + {p}', { f: fmtShort(pay.tier.fix), p: pctText(pay.tier.pct) }))}</div>` : '—'}</td>
        <td class="num hide-sm">${pay ? fmt(pay.fixed) : '—'}</td>
        <td class="num hide-sm">${pay ? fmt(pay.commission) : '—'}</td>
        <td class="amt-cell num">${pay ? fmt(pay.total) : `<a href="${hrefFor('seller', { name: s.name, tab: 'account' })}">${esc(t('Set category'))}</a>`}</td>
        ${past ? '' : `<td class="num hide-sm">${proj ? '≈ ' + fmtShort(proj.total) : '—'}</td>`}
      </tr>`;
  }).join('');
  const team = curTeam();
  // Leader bonus per team; "All teams" adds every team's leader together.
  const leaderTeams = team === 'all' ? teamsList().map(x => x.id) : [team];
  const lps = leaderTeams.map(id => ({ id, lp: leaderPayFor(m, id) })).filter(x => x.lp);
  const lp = team === 'all' ? null : leaderPayFor(m, team);
  const lpTotal = lps.reduce((a, x) => a + x.lp.total, 0);
  return pageHead(esc(multiTeam() ? teamName(team) : t('Salaries')), esc(t('Pay for {month}', { month: monthLabel(m) })), esc(past ? t('Final pay for each seller, from the rules that month had.') : t('Pay earned so far this month, and where each seller is heading at the current pace.')), monthSwitch())
    + teamTabs() + pastBanner(m) + `
    <section class="stat-grid" aria-label="${esc(t('Totals'))}">
      <div class="stat-tile"><div class="stat-label">${esc(t('Team sales'))}</div><div class="stat-value num">${fmt(totSold)}</div><div class="stat-sub">${esc(lp ? t('Leader plan {p} done', { p: pctText(lp.pct) }) : (team === 'all' ? cnt(teamsList().length, '{n} team', '{n} teams') : t('Leader plan {p} done', { p: '—' })))}</div></div>
      <div class="stat-tile"><div class="stat-label">${esc(t('Sellers’ pay'))}</div><div class="stat-value num">${fmt(totAll)}</div><div class="stat-sub">${esc(t('Fixed {f} + % {c}', { f: fmtShort(totFix), c: fmtShort(totCom) }))}</div></div>
      <div class="stat-tile"><div class="stat-label">${esc(team === 'all' ? t('Team leaders') : t('Team leader'))}</div><div class="stat-value num">${lps.length ? fmt(lpTotal) : '—'}</div><div class="stat-sub">${lp ? esc(t('{pct} of all sales{bonus}', { pct: pctText(lp.tier.pct), bonus: lp.fixed ? ' + ' + t('bonus {b}', { b: fmtShort(lp.fixed) }) : '' })) : (team === 'all' ? esc(cnt(lps.length, '{n} leader', '{n} leaders')) : '')}</div></div>
      <div class="stat-tile"><div class="stat-label">${esc(t('Total payroll'))}</div><div class="stat-value num">${fmt(totAll + lpTotal)}</div><div class="stat-sub">${esc(totSold ? t('{p}% of team sales', { p: ((totAll + lpTotal) / totSold * 100).toFixed(1) }) : '—')}</div></div>
    </section>
    <section class="card slash" aria-label="${esc(t('Sellers’ pay'))}">
      ${cardHead('wallet', esc(t('Sellers’ pay')), isAdmin() ? `<a class="view-all" href="${hrefFor('settings')}" onclick="ui.settingsTab='pay'">${esc(t('Edit pay rules'))} →</a>` : '')}
      <div class="table-wrap free"><table>
        <thead><tr><th scope="col">${esc(t('Seller'))}</th><th scope="col">${esc(t('Sold'))}</th><th scope="col">${esc(t('Of plan'))}</th><th scope="col">${esc(t('Tier'))}</th><th scope="col" class="hide-sm">${esc(t('Fixed'))}</th><th scope="col" class="hide-sm">${esc(t('From sales'))}</th><th scope="col">${esc(t('Total'))}</th>${past ? '' : `<th scope="col" class="hide-sm">${esc(t('At this pace'))}</th>`}</tr></thead>
        <tbody>${rows || `<tr class="empty-row"><td colspan="8">${esc(t('No sellers yet.'))}</td></tr>`}</tbody>
      </table></div>
    </section>
    ${leaderTeams.map(id => renderLeaderCard(m, id)).join('')}`;
}

/* ---------- admin: RNP (sales report, modelled on the Englify ERP RNP page) ----------
   Board of every seller grouped by class with their % and a pace icon (the open
   team's sellers are highlighted), a seller card, the daily / weekly table
   (products, leads, calls, payment methods) and month totals. */

const RNP_CLASS_ORDER = ['O', 'G', 'A', 'B', 'C', 'X'];
/* A seller's class on the board: the class of most of their sales this month,
   else their latest sale's class, else C / X from the category. */
function rnpClassOf(name, m){
  const counts = {};
  data.entries.forEach(e => { if (e.seller === name && e.cls && e.date.startsWith(m)) counts[e.cls] = (counts[e.cls] || 0) + 1; });
  const top = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
  if (top) return top;
  const last = lastOf(name, 'cls');
  if (last) return last;
  return sellerInfo(name, m).cat === 'C' ? 'C' : 'X';
}
/* 🐟 ahead of the expected pace · 🐢 at least half of it · 🦐 below half. */
function rnpPace(name, m){
  const info = sellerInfo(name, m);
  if (!(info.plan > 0)) return null;
  const st = sellerStats(name, m);
  const mi = st.info;
  const from = Math.max(1, info.pf.startDay || 1);
  const to = info.pf.endDay && info.pf.endDay < mi.daysInMonth ? info.pf.endDay : mi.daysInMonth;
  const total = workDaysBetween(m, from, to, info.restDow) || 1;
  const done = isPast(m) ? total : workDaysBetween(m, from, Math.min(mi.dayOfMonth, to), info.restDow);
  const expected = done / total * 100;
  const pct = st.pctComplete;
  const ratio = expected > 0 ? pct / expected : (pct > 0 ? 1 : 0);
  const kind = ratio >= 1 ? 'fish' : ratio >= 0.5 ? 'turtle' : 'shrimp';
  return { pct, expected, kind };
}
const RNP_ICON = { fish: '🐟', turtle: '🐢', shrimp: '🦐' };
const RNP_ICON_LABEL = { fish: 'Ahead of pace', turtle: 'Behind pace', shrimp: 'Far behind pace' };
function setRnpSeller(name){ ui.rnpSeller = ui.rnpSeller === name ? '' : name; render({ fresh: true }); }
function setRnpWeekly(v){ ui.rnpWeekly = !!v; render({ fresh: true }); }

function rnpBoard(m, team){
  const roster = rosterFor(m, isLeader() ? session.leader : 'all'); // leaders: their own team only
  const groups = {};
  roster.forEach(s => { const c = rnpClassOf(s.name, m); (groups[c] = groups[c] || []).push(s); });
  const rows = RNP_CLASS_ORDER.filter(c => groups[c]).map(c => {
    const chips = groups[c].map(s => {
      const pc = rnpPace(s.name, m);
      return { s, pc, pct: pc ? pc.pct : -1 };
    }).sort((a, b) => b.pct - a.pct).map(({ s, pc }) => {
      const mine = team !== 'all' && sellerTeam(s) === team;
      const sel = ui.rnpSeller === s.name;
      return `<button type="button" class="rnp-chip ${mine ? 'big' : ''} ${sel ? 'sel' : ''}" onclick="setRnpSeller(${jsArg(s.name)})" aria-pressed="${sel}" title="${esc(teamName(sellerTeam(s)))}${pc ? ' · ' + esc(t(RNP_ICON_LABEL[pc.kind])) + ' · ' + esc(t('expected {p}%', { p: Math.round(pc.expected) })) : ''}">
        <span class="pill cls cls-${c === 'X' ? 'none' : c}">${esc(c)}</span>
        <span class="rnp-name">${esc(s.name)}</span>
        <span class="rnp-pct num">${pc ? Math.round(pc.pct) + '%' : '—'}</span>
        <span class="rnp-ico" aria-hidden="true">${pc ? RNP_ICON[pc.kind] : ''}</span>
      </button>`;
    }).join('');
    return `<div class="rnp-group"><div class="rnp-group-label">${esc(c === 'X' ? t('No class') : t('{c} class', { c }))}</div><div class="rnp-chips">${chips}</div></div>`;
  }).join('');
  return `
    <section class="card slash" aria-label="${esc(t('Sellers by class'))}">
      ${cardHead('users', esc(t('Sellers by class')), `<span class="kicker">${esc(t('🐟 ahead of pace · 🐢 behind · 🦐 far behind'))}${team !== 'all' ? ' · ' + esc(t('{team} highlighted', { team: teamName(team) })) : ''}</span>`)}
      ${rows || `<p class="empty">${esc(t('No sellers yet.'))}</p>`}
      <p class="hint">${esc(t('Tap a seller to see their card and their own RNP below. Tap again to go back to the team.'))}</p>
    </section>`;
}

function rnpSellerCard(name, m){
  const s = sellerByName(name);
  const info = sellerInfo(name, m);
  const st = sellerStats(name, m);
  const pay = payFor(name, m);
  const row = (k, v) => `<tr><th scope="row">${esc(k)}</th><td class="num">${v}</td></tr>`;
  return `
    <section class="card slash rnp-card" aria-label="${esc(name)}">
      ${cardHead('user', esc(name), `<a class="view-all" href="${hrefFor('seller', { name })}">${esc(t('Open workspace'))} →</a>`)}
      <div class="rnp-card-grid">
        <div class="table-wrap free"><table class="kv">
          <tbody>
            ${row(t('Progress'), info.plan ? `${pctCell(st.totalSold, info.plan)}` : '—')}
            ${row(t('Total sold'), money(st.totalSold))}
            ${row(t('Salary so far'), pay ? money(pay.total) : '—')}
            ${row(t('Plan'), info.plan ? money(info.plan) : esc(t('No plan')))}
            ${row(t('Category'), catPill(info.cat))}
            ${row(t('Rest day'), s && s.restDay != null ? esc(weekdayName(s.restDay)) : '—')}
            ${row(t('Team'), esc(teamName(sellerTeam(s))))}
            ${row(t('Start date'), s && s.startDate ? esc(shortDay(s.startDate)) : '—')}
          </tbody>
        </table></div>
        <div>${renderSalesCallsCard(t('{name}: sales & call time', { name }), data.entries.filter(e => e.seller === name), data.calls.filter(c => c.seller === name), m, info.pf.startDay)}</div>
      </div>
    </section>`;
}

/* Columns of the RNP table: days (newest first) or Sunday–Saturday weeks. */
function rnpColumns(m, weekly){
  const mi = monthInfoFor(m);
  const last = isPast(m) ? mi.daysInMonth : getMonthInfo(new Date()).dayOfMonth;
  const cols = [];
  if (!weekly){
    for (let d = last; d >= 1; d--){ const date = m + '-' + pad(d); cols.push({ from: date, to: date, label: `${pad(d)} · ${weekday(date)}` }); }
    return cols;
  }
  let d = 1;
  while (d <= last){
    const start = m + '-' + pad(d);
    const dow = parseYmd(start).getDay();
    const end = Math.min(d + (6 - dow), mi.daysInMonth);
    const endDate = m + '-' + pad(end);
    cols.push({ from: start, to: endDate, label: `${pad(d)} ${weekday(start)} – ${pad(end)} ${weekday(endDate)}`, weekly: true });
    d = end + 1;
  }
  return cols.reverse();
}

/* ---------- weekly team race (admin) ----------
   Every week (Monday–Sunday) the team that sold the most money wins the weekly
   bonus. Counts every sale of the team's sellers that week, extras included. */
function mondayOf(s){ const d = parseYmd(s); const dow = (d.getDay() + 6) % 7; d.setDate(d.getDate() - dow); return ymdOf(d); }
function raceWeeks(m){
  const out = [];
  const first = m + '-01';
  const last = m + '-' + pad(monthInfoFor(m).daysInMonth);
  for (let mon = mondayOf(first); mon <= last; mon = addDaysStr(mon, 7)) out.push(mon);
  return out;
}
function raceRows(mon){
  const sun = addDaysStr(mon, 6);
  const inWeek = (x) => x.date >= mon && x.date <= sun;
  // "No team" (sellers the ERP has in no team) is not in the race.
  const rows = teamsList().filter(tm => tm.name.trim().toLowerCase() !== 'no team').map(tm => {
    const ents = teamEntries(tm.id).filter(inWeek);
    const members = new Set(teamMembers(tm.id).map(s => s.name));
    return {
      id: tm.id, name: tm.name,
      sold: sumAmounts(ents), count: ents.length,
      minutes: teamCalls(tm.id).filter(inWeek).reduce((a, c) => a + c.minutes, 0),
      leads: data.leads.filter(l => members.has(l.seller) && inWeek(l)).reduce((a, l) => a + l.taken, 0)
    };
  });
  rows.sort((a, b) => b.sold - a.sold || b.count - a.count);
  return rows;
}
function raceTeams(){ return teamsList().filter(tm => tm.name.trim().toLowerCase() !== 'no team'); }
// Sales per team per day of the week starting on Monday `mon`: { teamId: [7 sums] }.
function raceDays(mon){
  const out = {};
  raceTeams().forEach(tm => {
    const sums = [0, 0, 0, 0, 0, 0, 0];
    teamEntries(tm.id).forEach(e => { const i = daysBetween(mon, e.date); if (i >= 0 && i < 7) sums[i] += e.amount; });
    out[tm.id] = sums;
  });
  return out;
}
function daysBetween(a, b){ return Math.round((parseYmd(b) - parseYmd(a)) / 86400000); }
function raceLabel(w){ return `${shortDay(w)} – ${shortDay(addDaysStr(w, 6))}`; }
function raceFirstWeek(){
  const first = data.entries.reduce((m, e) => (!m || e.date < m) ? e.date : m, '');
  return first ? mondayOf(first) : mondayOf(todayStr());
}
function setRaceWeek(mon){ ui.raceWeek = mon; render({ fresh: true }); }
function raceStep(n){
  const thisMon = mondayOf(todayStr());
  let w = addDaysStr(ui.raceWeek || thisMon, 7 * n);
  if (w > thisMon) w = thisMon;
  if (w < raceFirstWeek()) w = raceFirstWeek();
  setRaceWeek(w);
}
// Plain text of the week's standings, to paste into the team chat.
function raceText(mon){
  const rows = raceRows(mon);
  const today = todayStr(), sun = addDaysStr(mon, 6);
  const running = today >= mon && today <= sun;
  const medal = ['🥇', '🥈', '🥉'];
  const lines = [`🏆 ${t('Weekly team race')} · ${raceLabel(mon)}`, ''];
  rows.forEach((r, i) => lines.push(`${medal[i] || (i + 1) + '.'} ${r.name} — ${fmt(r.sold)} ${t('so‘m')} (${cnt(r.count, '{n} sale', '{n} sales')})`));
  lines.push('');
  const top = rows[0] && rows[0].sold > 0 ? rows[0] : null;
  if (top) lines.push(running
    ? t('{team} is leading. The week ends on {d}.', { team: top.name, d: shortDay(sun) })
    : t('{team} wins the weekly bonus!', { team: top.name }));
  return lines.join('\n');
}
async function copyRaceText(){
  const text = raceText(ui.raceWeek || mondayOf(todayStr()));
  try { await navigator.clipboard.writeText(text); }
  catch (e) {
    const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); } catch (e2) {} ta.remove();
  }
  showToast(t('Results copied. Paste them in the team chat.'));
}
/* ---------- Today: team car race + seller ranking for today ----------
   Each team is a car on a road. The road ends at the finish line the admin sets
   (Settings → Teams); a team that sells more than that moves the finish line to
   its own amount, so the leader sits on the line and everyone else behind it.
   A team with no sales today sits on the start line with smoke under the hood. */
const RACE_CARS = [
  { id: 'porsche', name: 'Porsche 911 GT3 RS', color: '#1f8bf2', ratio: 3.329, wheels: [[23.65, 73.31, 16.34], [79.0, 74.05, 16.03]] },
  { id: 'lambo', name: 'Lamborghini Revuelto', color: '#f5c400', ratio: 3.857, wheels: [[20.07, 69.54, 16.25], [76.64, 72.67, 14.56]] },
  { id: 'ferrari', name: 'Ferrari SF90', color: '#e3241b', ratio: 3.632, wheels: [[18.29, 68.33, 17.91], [76.83, 69.06, 17.51]] },
  { id: 'mclaren', name: 'McLaren 765LT', color: '#f7891e', ratio: 3.618, wheels: [[19.18, 70.91, 16.5], [77.25, 72.45, 15.54]] },
  { id: 'aston', name: 'Aston Martin Valkyrie', color: '#1f7a50', ratio: 4.078, wheels: [[20.87, 67.47, 16.27], [79.53, 68.85, 15.64]] },
  { id: 'gtr', name: 'Nissan GT-R Nismo', color: '#e9ecef', ratio: 3.139, wheels: [[20.72, 72.94, 17.04], [79.98, 72.99, 17.04]] },
  { id: 'm8', name: 'BMW M8 Competition', color: '#3d6fe0', ratio: 3.204, wheels: [[21.02, 72.2, 17.11], [80.96, 72.2, 16.95]] },
  { id: 'gt3rs-white', name: 'Porsche 911 GT3 RS · white', color: '#f1f1f1', ratio: 3.148, wheels: [[24.35, 71.01, 18.15], [79.04, 71.59, 17.65]] },
  { id: 'nsx', name: 'Honda NSX', color: '#d3202a', ratio: 3.335, wheels: [[17.67, 69.66, 18.09], [78.64, 69.94, 17.42]] },
  { id: 'db12', name: 'Aston Martin DB12', color: '#1f6a44', ratio: 3.18, wheels: [[20.65, 69.23, 19.07], [81.89, 70.0, 18.56]] },
  { id: 'mc20', name: 'Maserati MC20', color: '#e8e6e1', ratio: 3.302, wheels: [[18.38, 69.05, 18.1], [78.22, 69.39, 18.27]] },
  { id: '918', name: 'Porsche 918 Spyder', color: '#b9bec6', ratio: 3.309, wheels: [[18.55, 67.13, 19.53], [79.85, 67.62, 18.53]] },
  { id: 'amg-one', name: 'Mercedes-AMG ONE', color: '#14c4b4', ratio: 3.226, wheels: [[19.0, 68.55, 18.83], [78.8, 70.27, 18.17]] },
  { id: 'bolide', name: 'Bugatti Bolide', color: '#1d8fe8', ratio: 3.605, wheels: [[17.94, 67.07, 17.94], [77.04, 69.22, 16.78]] },
  { id: 'p1-gtr', name: 'McLaren P1 GTR', color: '#f5891f', ratio: 3.43, wheels: [[18.02, 67.56, 18.64], [76.58, 68.95, 17.63]] },
  { id: 'senna', name: 'McLaren Senna', color: '#1f5fd6', ratio: 3.25, wheels: [[19.23, 70.92, 17.39], [76.25, 71.74, 17.22]] },
  { id: 'laferrari', name: 'Ferrari LaFerrari', color: '#e0231b', ratio: 3.474, wheels: [[16.22, 66.76, 18.8], [75.96, 70.23, 18.3]] },
  { id: 'lykan', name: 'W Motors Lykan HyperSport', color: '#a3173a', ratio: 3.263, wheels: [[19.71, 66.54, 20.03], [79.2, 67.65, 19.52]] },
  { id: 'mustang-gtd', name: 'Ford Mustang GTD', color: '#1f53d6', ratio: 3.242, wheels: [[22.71, 70.77, 17.97], [80.34, 71.65, 17.29]] },
  { id: 'agera-rs', name: 'Koenigsegg Agera RS', color: '#f08020', ratio: 3.201, wheels: [[18.23, 67.88, 19.86], [80.56, 68.42, 19.52]] },
  { id: 'temerario', name: 'Lamborghini Temerario', color: '#6f8f35', ratio: 3.313, wheels: [[17.45, 66.65, 18.72], [77.52, 69.44, 18.21]] },
  { id: 'amg-gt-bs', name: 'Mercedes-AMG GT Black Series', color: '#b8bcc2', ratio: 3.163, wheels: [[23.06, 71.47, 17.87], [79.83, 71.9, 17.35]] },
  { id: '812', name: 'Ferrari 812 Superfast', color: '#b5121b', ratio: 3.166, wheels: [[19.75, 68.24, 19.59], [79.98, 69.57, 19.09]] },
  { id: '765lt-2', name: 'McLaren 765LT · v2', color: '#f58a1f', ratio: 3.244, wheels: [[17.96, 68.89, 18.49], [76.23, 70.39, 18.15]] },
  { id: '488-pista', name: 'Ferrari 488 Pista', color: '#e3201b', ratio: 3.223, wheels: [[15.7, 68.97, 19.06], [73.66, 69.13, 19.06]] },
  { id: 'chiron', name: 'Bugatti Chiron', color: '#7a26b5', ratio: 3.211, wheels: [[19.44, 70.81, 17.85], [80.89, 70.27, 18.35]] },
  { id: 'p1', name: 'McLaren P1', color: '#f7901f', ratio: 3.222, wheels: [[16.31, 69.35, 18.79], [76.43, 70.27, 18.12]] },
  { id: 'svj', name: 'Lamborghini Aventador SVJ', color: '#8fd61c', ratio: 3.344, wheels: [[20.8, 68.5, 18.77], [79.0, 69.67, 17.77]] },
  { id: 'gt4', name: 'Porsche 718 Cayman GT4', color: '#c2c6cc', ratio: 3.0, wheels: [[19.83, 71.85, 18.5], [77.47, 71.9, 18.5]] },
  { id: 'gt2rs', name: 'Porsche 911 GT2 RS', color: '#b7bcc3', ratio: 2.995, wheels: [[25.85, 71.24, 18.59], [80.84, 72.16, 18.24]] },
  { id: 'chiron-ss', name: 'Bugatti Chiron Super Sport', color: '#f07a1a', ratio: 3.322, wheels: [[22.56, 66.89, 19.4], [80.95, 69.06, 18.39]] },
  { id: 'r8', name: 'Audi R8 V10', color: '#d8221f', ratio: 3.021, wheels: [[17.6, 72.59, 18.01], [78.39, 71.5, 18.18]] },
  { id: 'fenyr', name: 'W Motors Fenyr SuperSport', color: '#d9b04a', ratio: 3.078, wheels: [[18.44, 68.75, 19.29], [78.73, 70.83, 18.78]] },
  { id: 'm3-gtr', name: 'BMW M3 GTR', color: '#c9ced6', ratio: 3.01, wheels: [[22.83, 74.97, 16.35], [82.31, 74.92, 16.35]] },
  { id: 'e63', name: 'Mercedes-AMG E63 S', color: '#7b8088', ratio: 2.945, wheels: [[22.38, 75.45, 16.47], [83.14, 74.05, 16.64]] },
  { id: 'rs7', name: 'Audi RS7 ABT', color: '#c8232a', ratio: 3.036, wheels: [[21.55, 72.41, 17.91], [81.5, 72.15, 18.07]] },
  { id: 'golf-r', name: 'Volkswagen Golf R', color: '#1f56d1', ratio: 2.748, wheels: [[17.44, 75.9, 16.98], [79.48, 75.29, 17.68]] }
];
let raceSeen = {}, raceSeenRoute = null, raceSeenDay = null;
function raceMotion(){ return ['a', 'b', 'c', 'd'].indexOf(ui.raceMotion) !== -1 ? ui.raceMotion : 'd'; }
/* Team → car. Cars the admin gave to a team first; every other team gets the next
   car nobody is driving yet (in list order), so two teams never share by accident. */
function carAssignments(){
  const out = {}, used = new Set();
  teamsList().forEach(tm => { if (tm.car && RACE_CARS.some(c => c.id === tm.car)) { out[tm.id] = tm.car; used.add(tm.car); } });
  let k = 0;
  teamsList().forEach(tm => {
    if (out[tm.id]) return;
    const free = RACE_CARS.filter(c => !used.has(c.id));
    const pick = free.length ? free[0] : RACE_CARS[k++ % RACE_CARS.length];
    out[tm.id] = pick.id; used.add(pick.id);
  });
  return out;
}
function raceCar(id){ const cid = carAssignments()[id]; return RACE_CARS.find(c => c.id === cid) || RACE_CARS[0]; }
function raceColor(id){ return raceCar(id).color; }
/* What the admin typed, or 0 = automatic. */
function raceGoalSet(m){ return Number(cfgFor(m || currentMonthKey()).raceGoal) || 0; }
/* Automatic finish line: the biggest team's daily share of its monthly plan. */
function raceGoalAuto(m){
  m = m || currentMonthKey();
  const dim = new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0).getDate();
  const daily = Math.max(0, ...raceTeams().map(x => teamPlanFor(m, x.id) / dim));
  if (!daily) return 20e6;
  const step = daily > 10e6 ? 5e6 : 1e6;
  return Math.ceil(daily / step) * step;
}
function raceGoal(m){ return raceGoalSet(m) || raceGoalAuto(m); }
/* The day the Today page shows: today, or a past day the admin picked. */
function raceDay(){ return isAdmin() && isDateStr(ui.raceDay || '') && ui.raceDay < todayStr() ? ui.raceDay : todayStr(); }
function raceFirstDay(){ return data.entries.reduce((m, e) => (e.date < m ? e.date : m), todayStr()); }
function setRaceDay(d){
  const today = todayStr(), first = raceFirstDay();
  ui.raceDay = isDateStr(d || '') && d < today ? (d < first ? first : d) : '';
  render();
}
function shiftRaceDay(n){ setRaceDay(addDaysStr(raceDay(), n)); }
function niceStep(max){
  const raw = max / 6, p = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
}
function todayTeamRows(day){
  const rows = raceTeams().map(tm => {
    const ents = teamEntries(tm.id).filter(e => e.date === day);
    const sellers = new Set(ents.map(e => e.seller));
    return { id: tm.id, name: tm.name, sold: sumAmounts(ents), count: ents.length, sellers: sellers.size, active: activeSellers(tm.id).filter(s => activeOn(s, day)).length };
  });
  const ranked = rows.slice().sort((a, b) => b.sold - a.sold || b.count - a.count);
  ranked.forEach((r, i) => { r.place = r.sold > 0 ? i + 1 : 0; });
  return rows;
}
/* A team car: body picture + two wheel pictures that spin on top of it. */
function carHtml(car, spin){
  return `<div class="car-img" style="aspect-ratio:${car.ratio}">
    <span class="exh"></span><span class="exh"></span><span class="exh"></span>
    <span class="wind"></span><span class="wind"></span><span class="wind"></span>
    <img class="car-body" src="cars/${car.id}.webp" alt="" draggable="false" loading="lazy">
    ${car.wheels.map((w, i) => `<img class="car-wheel" src="cars/${car.id}-w${i}.webp" alt="" draggable="false" loading="lazy" style="left:${w[0]}%;top:${w[1]}%;width:${w[2]}%${spin ? `;animation-duration:${spin.toFixed(3)}s` : ''}">`).join('')}
  </div>`;
}
function viewToday(){
  const day = raceDay(), past = day !== todayStr();
  if (raceSeenRoute !== route || raceSeenDay !== day){ raceSeen = {}; raceSeenRoute = route; raceSeenDay = day; }
  const rows = todayTeamRows(day);
  const goal = raceGoal(day.slice(0, 7));
  const maxSold = Math.max(0, ...rows.map(r => r.sold));
  const finish = Math.max(goal, maxSold);
  const stretched = maxSold > goal;
  const step = niceStep(finish);
  const ticks = [];
  for (let v = step; v <= finish - step * 0.6; v += step) ticks.push(v);   // no label crowding the finish
  const pos = (v) => Math.max(0, Math.min(1, v / finish));
  const mine = isSeller() && session ? teamOfName(session.name) : null;
  const totalSold = rows.reduce((a, r) => a + r.sold, 0), totalCount = rows.reduce((a, r) => a + r.count, 0);
  const leader = rows.filter(r => r.place === 1)[0] || null;

  const mark = (p, cls, label) => `<span class="rc-mark ${cls || ''}" style="--p:${p.toFixed(4)}">${label ? `<i>${label}</i>` : ''}</span>`;
  const scale = `<div class="rc-scale">${mark(0, 'start', esc(t('Start')))}${ticks.map((v, k) => mark(pos(v), (ticks.length >= 3 && k % 2 === 0 ? 'odd ' : '') + (1 - pos(v) < 0.26 ? 'near' : ''), esc(fmtShort(v)))).join('')}${mark(1, 'finish', esc(fmtShort(finish)))}</div>`;
  const lines = ticks.map(v => `<span class="rc-line" style="--p:${pos(v).toFixed(4)}"></span>`).join('') ;

  const lanes = rows.map((r, li) => {
    const p = pos(r.sold);
    const prev = raceSeen[r.id];
    const anim = prev == null ? 0 : pos(prev);
    const moving = prev == null ? r.sold > 0 : prev !== r.sold;
    raceSeen[r.id] = r.sold;
    const smoke = r.sold <= 0;
    // Speed: the leader drives at full speed, others in proportion to what they sold.
    const car = raceCar(r.id), f = maxSold > 0 ? r.sold / maxSold : 0;
    const roadPeriod = f > 0 ? Math.min(4, 0.24 / f) : 0;           // seconds per 40px of road
    const wheelPx = (car.wheels[0][2] / 100) * 150;
    const spin = f > 0 ? Math.PI * wheelPx / (40 / roadPeriod) : 0;  // wheel turn time that matches the road
    const tip = esc(tipRows(r.name, [
      [past ? t('Sold') : t('Sold today'), fmt(r.sold) + " so'm"], [t('Sales'), String(r.count)],
      [t('Sellers who sold'), r.sellers + ' / ' + r.active],
      [t('To the finish line'), r.sold >= finish ? '—' : fmt(finish - r.sold)],
      [t('Behind leader'), leader && leader.id !== r.id ? fmt(leader.sold - r.sold) : '—']]));
    return `
      <div class="rc-lane ${smoke ? 'smoke' : ''} ${r.place === 1 ? 'lead' : ''} ${mine === r.id ? 'mine' : ''}" style="--i:${li}${roadPeriod ? `;--rd:${roadPeriod.toFixed(3)}s` : ''}" data-tip="${tip}">
        <div class="rc-info">
          <span class="rc-place num">${r.place || '–'}</span>
          <span class="rc-dot" style="background:${raceColor(r.id)}"></span>
          <span class="rc-name">${esc(r.name)}${mine === r.id ? ` <span class="pill">${esc(t('Your team'))}</span>` : ''}</span>
          <span class="rc-amt num">${smoke ? `<span class="muted">${esc(past ? t('No sales') : t('No sales yet'))}</span>` : `${fmtShort(r.sold)} <small>· ${r.count}</small>`}</span>
        </div>
        <div class="rc-road">
          <div class="rc-asphalt"><i class="dash"></i><i class="streak"></i><i class="kerb top"></i><i class="kerb bot"></i></div>${lines}
          <div class="rc-car ${moving ? 'drive' : ''}" style="--p:${p.toFixed(4)};--from:${anim.toFixed(4)};--c:${car.color}">
            ${smoke ? '<span class="puff"></span><span class="puff"></span><span class="puff"></span><span class="puff"></span><span class="puff"></span>' : '<span class="trail"></span>'}
            ${r.place === 1 ? `<span class="rc-crown">${icon('crown')}</span>` : ''}
            <div class="car-move">${carHtml(car, spin)}</div>
          </div>
        </div>
      </div>`;
  }).join('');
  const goalNote = stretched
    ? t('{team} passed the {goal} target, so the finish line moved to its {n}.', { team: leader ? leader.name : '', goal: fmtShort(goal), n: fmtShort(finish) })
    : t('Finish line: {n} in a day{auto}.', { n: fmtShort(goal), auto: raceGoalSet(day.slice(0, 7)) || !isAdmin() ? '' : ' (' + t('automatic: biggest team plan ÷ days in month') + ')' });
  const race = rows.length ? `
    <section class="card today-race" aria-label="${esc(t('Today’s race'))}">
      ${cardHead('flag', esc(past ? t('Race of {d}', { d: dayLabel(day) }) : t('Today’s race')), `<span class="pill ${stretched ? 'ok' : ''}">${icon('flag')}${esc(t('Finish {n}', { n: fmtShort(finish) }))}</span>`)}
      ${isAdmin() ? `<div class="seg-nav motion-pick" role="group" aria-label="Motion preview">${['a', 'b', 'c', 'd'].map(k => `<a href="javascript:void 0" class="${raceMotion() === k ? 'on' : ''}" onclick="ui.raceMotion='${k}';render()">${{ a: 'A · Suspension + wake', b: 'B · Kerbs', c: 'C · Overtaking', d: 'D · All together' }[k]}</a>`).join('')}</div>` : ''}
      <div class="rc" data-motion="${raceMotion()}">${scale}${lanes}</div>
      <p class="hint">${esc(goalNote)} ${esc(past ? t('Cars start together; the more a team sold, the faster it drives. Smoke = no sales that day.') : t('Cars start together; the more a team sold, the faster it drives. Smoke = no sales yet today.'))}${isAdmin() ? ' ' + esc(t('Change the finish line in Settings → Teams.')) : ''}</p>
    </section>` : '';

  // seller ranking for today
  const fteam = multiTeam() && (ui.todayTeam === 'all' || teamById(ui.todayTeam)) ? (ui.todayTeam || 'all') : 'all';
  const pool = (fteam === 'all' ? data.sellers : teamMembers(fteam)).filter(s => activeOn(s, day));
  const ents = data.entries.filter(e => e.date === day);
  const by = {};
  ents.forEach(e => { const b = by[e.seller] = by[e.seller] || { sold: 0, count: 0, list: [] }; b.sold += e.amount; b.count++; b.list.push(e.amount); });
  const sold = pool.filter(s => by[s.name]).map(s => Object.assign({ name: s.name, team: sellerTeam(s) }, by[s.name])).sort((a, b) => b.sold - a.sold || b.count - a.count);
  const top = sold.length ? sold[0].sold : 1;
  const none = pool.filter(s => !by[s.name]);
  const resting = none.filter(s => isSellerRestDate(s.name, day)).map(s => s.name);
  const waiting = none.filter(s => !isSellerRestDate(s.name, day)).map(s => s.name);
  const me = session && session.name;
  const rankRows = sold.map((r, i) => `
      <div class="td-row ${r.name === me ? 'is-me' : ''} ${i === 0 ? 'lead' : ''}" data-tip="${esc(tipRows(r.name, [[past ? t('Sold') : t('Sold today'), fmt(r.sold) + " so'm"], [t('Sales'), String(r.count)], [t('Each sale'), r.list.map(fmtShort).join(' · ')]].concat(multiTeam() ? [[t('Team'), teamName(r.team)]] : [])))}">
        <span class="td-rank num">${i + 1}</span>
        <span class="td-name">${esc(r.name)}${multiTeam() ? `<small><span class="rc-dot" style="background:${raceColor(r.team)}"></span>${esc(teamName(r.team))}</small>` : ''}</span>
        <span class="td-bar"><i style="width:${(r.sold / top * 100).toFixed(1)}%;background:${raceColor(r.team)}"></i></span>
        <span class="td-count num">${r.count}</span>
        <span class="td-amt num">${fmt(r.sold)}</span>
      </div>`).join('');
  const chips = multiTeam() ? `<div class="seg-nav">${[{ id: 'all', name: t('All teams') }].concat(raceTeams()).map(x => `<a href="javascript:void 0" class="${fteam === x.id ? 'on' : ''}" onclick="ui.todayTeam=${esc(jsArg(x.id))};render()">${esc(x.name)}</a>`).join('')}</div>` : '';
  const ranking = `
    <section class="card today-rank" aria-label="${esc(t('Sellers today'))}">
      ${cardHead('trophy', esc(past ? t('Sellers that day') : t('Sellers today')), chips)}
      ${sold.length ? `<div class="td-head"><span>#</span><span>${esc(t('Seller'))}</span><span></span><span class="td-count">${esc(t('Sales'))}</span><span class="td-amt">${esc(t("So'm"))}</span></div><div class="td-list">${rankRows}</div>` : `<p class="empty">${esc(past ? t('No sales that day.') : t('No sales yet today.'))}</p>`}
      ${waiting.length ? `<p class="hint"><b>${esc(past ? t('No sales ({n}):', { n: waiting.length }) : t('No sales yet ({n}):', { n: waiting.length }))}</b> ${esc(waiting.join(', '))}</p>` : ''}
      ${resting.length ? `<p class="hint"><b>${esc(past ? t('Rest day:') : t('Resting today:'))}</b> ${esc(resting.join(', '))}</p>` : ''}
    </section>`;

  const sub = `${past ? '' : esc(dayLabel(day)) + ' · '}${esc(t('{n} sold', { n: fmtShort(totalSold) }))} · ${esc(cnt(totalCount, '{n} sale', '{n} sales'))}`;
  const today = todayStr();
  const dayNav = isAdmin() ? `<div class="day-nav">
      <button type="button" class="btn btn-sm btn-ghost" onclick="shiftRaceDay(-1)" ${day <= raceFirstDay() ? 'disabled' : ''} aria-label="${esc(t('Previous day'))}">‹</button>
      <input type="date" id="race-day" class="input-sm" data-fixed value="${day}" min="${raceFirstDay()}" max="${today}" onchange="setRaceDay(this.value)" aria-label="${esc(t('Day'))}">
      <button type="button" class="btn btn-sm btn-ghost" onclick="shiftRaceDay(1)" ${past ? '' : 'disabled'} aria-label="${esc(t('Next day'))}">›</button>
      ${past ? `<button type="button" class="btn btn-sm" onclick="setRaceDay('')">${esc(t('Today'))}</button>` : ''}
    </div>` : '';
  return pageHead(esc(past ? t('Past day') : t('Live')), esc(past ? dayLabel(day) : t('Today')), sub, dayNav) + race + ranking;
}
/* Give a car to a team. The team that drove it takes over the new team's old car
   (a swap). "No team": the team that drove it moves to a free car. */
async function setCarTeam(car, team){
  const asg = carAssignments(), next = Object.assign({}, asg);
  const holder = Object.keys(asg).find(id => asg[id] === car && raceTeams().some(x => x.id === id));
  if (team){
    if (holder && holder !== team) next[holder] = asg[team];
    next[team] = car;
  } else if (holder){
    const used = new Set(Object.values(asg));
    const free = RACE_CARS.find(c => !used.has(c.id));
    if (!free) { showToast(t('Every car has a team. Give this team another car instead.')); render(); return; }
    next[holder] = free.id;
  } else return;
  const name = (RACE_CARS.find(c => c.id === car) || {}).name || car;
  await runAction({ action: 'setTeamCars', cars: next }, team ? t('{car} now races for {team}.', { car: name, team: teamName(team) }) : t('{car} has no team now.', { car: name }), { pendingKey: 'car-' + car });
}
async function saveRaceGoal(){
  const raw = val('race-goal').trim();
  const amount = raw === '' ? 0 : numIn('race-goal');
  if (!(amount >= 0)) return fail('race', t('Enter an amount, or leave it empty for automatic.'));
  await runAction({ action: 'setRaceGoal', amount }, amount ? t('Finish line set to {n}.', { n: fmtShort(amount) }) : t('Finish line is automatic again.'), { formKey: 'race', pendingKey: 'race' });
}
function raceGoalCard(){
  const set = raceGoalSet();
  return `
    <section class="card" aria-label="${esc(t('Today’s race'))}">
      ${cardHead('flag', esc(t('Today’s race')))}
      <p>${esc(t('How much a team should sell in one day. The Today page draws the road up to this amount; if a team sells more, its amount becomes the finish line.'))}</p>
      ${errorHtml('race')}
      <div class="inline-form">
        <div class="field"><label for="race-goal">${esc(t("Finish line (so'm per day)"))}</label><input type="text" inputmode="numeric" id="race-goal" class="amount-input" value="${set ? fmt(set) : ''}" placeholder="${esc(t('Automatic: {n}', { n: fmt(raceGoalAuto()) }))}" oninput="formatThousandsLive(this)"></div>
        <button type="button" class="btn" onclick="saveRaceGoal()" ${busy ? 'disabled' : ''}>${esc(pendingKey === 'race' ? t('Saving…') : t('Save'))}</button>
      </div>
      <p class="hint">${esc(t('Empty = automatic (the biggest team plan ÷ days in the month).'))}</p>
      <h3 class="sub-head">${esc(t('Cars'))}</h3>
      <p class="hint">${esc(t('Choose which team drives each car. A team without a chosen car gets a free one automatically.'))}</p>
      <div class="car-pick">${(() => {
        const asg = carAssignments(), byCar = {};
        raceTeams().forEach(tm => { (byCar[asg[tm.id]] = byCar[asg[tm.id]] || []).push(tm); });
        return RACE_CARS.slice().sort((x, y) => (byCar[y.id] ? 1 : 0) - (byCar[x.id] ? 1 : 0)).map(c => {
          const drivers = byCar[c.id] || [];
          const cur = drivers[0] || null, chosen = cur && (teamById(cur.id) || {}).car === c.id;
          return `<div class="car-pick-card ${cur ? 'taken' : ''}">
            <div class="car-pick-img">${carHtml(c, 0)}</div>
            <div class="car-pick-name"><span class="rc-dot" style="background:${c.color}"></span>${esc(c.name)}</div>
            <div class="field"><label for="car-${c.id}">${esc(t('Team'))}</label>
              <select id="car-${c.id}" data-fixed onchange="setCarTeam('${c.id}', this.value)" ${busy ? 'disabled' : ''}>
                <option value="" ${cur ? '' : 'selected'}>${esc(t('No team'))}</option>
                ${raceTeams().map(tm => `<option value="${esc(tm.id)}" ${cur && cur.id === tm.id ? 'selected' : ''}>${esc(tm.name)}</option>`).join('')}
              </select></div>
            ${cur && !chosen ? `<p class="hint">${esc(t('Given automatically'))}</p>` : ''}
          </div>`;
        }).join('');
      })()}</div>
    </section>`;
}

function viewRace(){
  const teams = raceTeams();
  if (teams.length < 2) return pageHead(esc(t('Team race')), esc(t('Weekly team race')), '') + `<section class="card"><p class="empty">${esc(t('Add at least two teams to start the race.'))}</p></section>`;
  const today = todayStr();
  const thisMon = mondayOf(today);
  const first = raceFirstWeek();
  let mon = ui.raceWeek && ui.raceWeek <= thisMon && ui.raceWeek >= first ? ui.raceWeek : thisMon;
  ui.raceWeek = mon;
  const sun = addDaysStr(mon, 6);
  const running = today >= mon && today <= sun;
  const rows = raceRows(mon);
  const top = rows[0] && rows[0].sold > 0 ? rows[0] : null;
  const second = rows[1];
  const daysLeft = running ? daysBetween(today, sun) + 1 : 0;
  const maxSold = Math.max(1, ...rows.map(r => r.sold));

  const nav = `<div class="month-switch race-nav" role="group" aria-label="${esc(t('Week'))}">
      <button type="button" class="icon-btn" onclick="raceStep(-1)" ${mon <= first ? 'disabled' : ''} aria-label="${esc(t('Previous week'))}">${icon('chevL')}</button>
      <span class="race-nav-label">${esc(raceLabel(mon))}</span>
      <button type="button" class="icon-btn" onclick="raceStep(1)" ${mon >= thisMon ? 'disabled' : ''} aria-label="${esc(t('Next week'))}">${icon('chevR')}</button>
    </div>${mon !== thisMon ? `<button type="button" class="btn btn-ghost" onclick="setRaceWeek('${thisMon}')">${esc(t('This week'))}</button>` : ''}`;

  // headline
  const lead = top && second && second.sold ? top.sold - second.sold : 0;
  const hero = top ? `
    <section class="card race-hero ${running ? '' : 'done'}">
      <div class="race-hero-icon">${icon('crown')}</div>
      <div class="race-hero-main">
        <div class="kicker">${esc(running ? t('Leading this week') : t('Winner of the week'))}</div>
        <div class="race-hero-team">${esc(top.name)}</div>
        <div class="race-hero-sub"><strong class="num">${fmt(top.sold)}</strong> ${esc(t('so‘m'))}${lead ? ` · ${esc(t('ahead by {v}', { v: fmtShort(lead) }))}` : ''}</div>
      </div>
      <div class="race-hero-side">
        ${running
          ? `<div class="race-days num">${daysLeft}</div><div class="muted small">${esc(cnt(daysLeft, 'day left', 'days left'))}</div>`
          : `<span class="pill ok">${icon('check')}${esc(t('Week finished'))}</span>`}
      </div>
    </section>` : `<section class="card"><p class="empty">${esc(t('No sales in this week yet.'))}</p></section>`;

  // bars
  const bars = rows.map((r, i) => `
    <div class="race-bar-row ${top && r.id === top.id ? 'win' : ''}" data-tip="${esc(tipRows(r.name, [[t('Sold this week'), fmt(r.sold) + " so'm"], [t('Sales'), String(r.count)], [t('Call time'), r.minutes ? fmtHM(r.minutes) : '—'], [t('Behind leader'), top && r.id !== top.id ? fmt(top.sold - r.sold) : '—']]))}">
      <span class="race-rank num">${i + 1}</span>
      <span class="race-name">${esc(r.name)}${top && r.id === top.id ? ` ${icon('crown')}` : ''}</span>
      <span class="race-track"><span style="width:${(r.sold / maxSold * 100).toFixed(1)}%"></span></span>
      <span class="race-amt num">${fmt(r.sold)}</span>
      <span class="race-gap num muted small">${top && r.id !== top.id ? '−' + fmtShort(top.sold - r.sold) : ''}</span>
    </div>`).join('');
  const standings = `
    <section class="card race-card">
      ${cardHead('chart', esc(t('Standings')), `<button type="button" class="btn btn-sm" onclick="copyRaceText()">${icon('copy')}<span>${esc(t('Copy results'))}</span></button>`)}
      <div class="race-bars">${bars}</div>
      <div class="table-wrap"><table class="table">
        <thead><tr><th>${esc(t('Team'))}</th><th class="num">${esc(t('Sales (so‘m)'))}</th><th class="num">${esc(t('Sales count'))}</th><th class="num">${esc(t('Call time'))}</th><th class="num">${esc(t('Leads taken'))}</th></tr></thead>
        <tbody>${rows.map(r => `<tr><td><strong>${esc(r.name)}</strong></td><td class="num">${fmt(r.sold)}</td><td class="num">${fmt(r.count)}</td><td class="num">${r.minutes ? fmtHM(r.minutes) : '<span class="muted">—</span>'}</td><td class="num">${r.leads ? fmt(r.leads) : '<span class="muted">—</span>'}</td></tr>`).join('')}</tbody>
      </table></div>
      <p class="hint">${esc(t('Monday–Sunday. All sales of the team’s sellers count, new and extra sellers included. Sellers in “No team” are not in the race.'))}</p>
    </section>`;

  // day by day
  const days = raceDays(mon);
  const dates = [0, 1, 2, 3, 4, 5, 6].map(i => addDaysStr(mon, i));
  const dayTop = dates.map((d, i) => Math.max(0, ...rows.map(r => days[r.id][i])));
  const daily = `
    <section class="card">
      ${cardHead('calendar', esc(t('Day by day')))}
      <div class="table-wrap"><table class="table race-daily">
        <thead><tr><th>${esc(t('Team'))}</th>${dates.map(d => `<th class="num ${d === today ? 'today' : ''}">${esc(weekday(d).slice(0, 3))}<br><span class="muted small">${esc(shortDay(d))}</span></th>`).join('')}<th class="num">${esc(t('Total'))}</th></tr></thead>
        <tbody>${rows.map(r => `<tr><td><strong>${esc(r.name)}</strong></td>${days[r.id].map((v, i) => `<td class="num ${v && v === dayTop[i] ? 'race-daytop' : ''}">${v ? fmtShort(v) : (dates[i] > today ? '' : '<span class="muted">—</span>')}</td>`).join('')}<td class="num"><strong>${fmtShort(r.sold)}</strong></td></tr>`).join('')}</tbody>
      </table></div>
      <p class="hint">${esc(t('Green = the team that sold the most that day.'))}</p>
    </section>`;

  // winners history
  const past = [];
  for (let w = thisMon, i = 0; w >= first && i < 12; w = addDaysStr(w, -7), i++) past.push(w);
  const wins = {};
  const histRows = past.map(w => {
    const rr = raceRows(w); const win = rr[0] && rr[0].sold > 0 ? rr[0] : null;
    const live = today >= w && today <= addDaysStr(w, 6);
    if (win && !live) wins[win.id] = (wins[win.id] || 0) + 1;
    return `<tr class="${w === mon ? 'selected' : ''}" onclick="setRaceWeek('${w}')" style="cursor:pointer"><td>${esc(raceLabel(w))}${live ? ` <span class="muted small">· ${esc(t('in progress'))}</span>` : ''}</td><td>${win ? `${live ? '' : icon('crown') + ' '}<strong>${esc(win.name)}</strong>` : '<span class="muted">—</span>'}</td><td class="num">${win ? fmt(win.sold) : '—'}</td><td class="num muted">${win && rr[1] ? fmtShort(win.sold - rr[1].sold) : ''}</td></tr>`;
  }).join('');
  const tally = teams.map(tm => ({ name: tm.name, n: wins[tm.id] || 0 })).sort((a, b) => b.n - a.n)
    .map(x => `<span class="pill ${x.n ? 'ok' : ''}">${esc(x.name)} · ${esc(cnt(x.n, '{n} win', '{n} wins'))}</span>`).join(' ');
  const history = `
    <section class="card">
      ${cardHead('trophy', esc(t('Past winners')))}
      <div class="race-tally">${tally}</div>
      <div class="table-wrap"><table class="table">
        <thead><tr><th>${esc(t('Week'))}</th><th>${esc(t('Winner'))}</th><th class="num">${esc(t('Sales (so‘m)'))}</th><th class="num">${esc(t('Won by'))}</th></tr></thead>
        <tbody>${histRows}</tbody></table></div>
    </section>`;

  return pageHead(esc(t('Team race')), esc(t('Weekly team race')), esc(t('Monday–Sunday · the team that sells the most money wins the weekly bonus.')), nav)
    + hero + standings + daily + history;
}
// The ERP RNP's own month summary (from Sync from RNP) for these sellers, or null when
// a seller with sales or calls this month has none yet. The ERP counts a student who
// paid on two days (or a number called on two days) once, so its month counts are
// smaller than the sum of its day cells; showing them keeps the Month column equal to the ERP.
function erpMonthTotals(names, m, ents, calls){
  const rows = data.rnpTotals.filter(x => x.month === m && names.indexOf(x.seller) !== -1);
  if (!rows.length) return null;
  const have = new Set(rows.map(x => x.seller));
  const active = new Set(ents.map(e => e.seller).concat(calls.filter(c => c.minutes || c.count).map(c => c.seller)));
  for (const n of active) if (!have.has(n)) return null;
  const prod = {};
  rows.forEach(x => Object.keys(x.prod).forEach(k => { prod[k] = (prod[k] || 0) + (Number(x.prod[k]) || 0); }));
  return { count: rows.reduce((a, x) => a + x.count, 0), calls: rows.reduce((a, x) => a + x.calls, 0), prod };
}
function viewRnp(){
  const m = viewMonth();
  const team = curTeam();
  if (ui.rnpSeller && (!sellerByName(ui.rnpSeller) || !canManage(ui.rnpSeller))) ui.rnpSeller = '';
  const seller = ui.rnpSeller || '';
  const names = seller ? [seller] : teamMembers(team).map(s => s.name);
  const nameSet = new Set(names);
  const ents = (seller ? data.entries.filter(e => e.seller === seller) : teamEntries(team)).filter(e => e.date.startsWith(m));
  const calls = (seller ? data.calls.filter(c => c.seller === seller) : teamCalls(team)).filter(c => c.date.startsWith(m));
  const leads = data.leads.filter(l => nameSet.has(l.seller) && l.date.startsWith(m));
  const acts = data.activity.filter(a => nameSet.has(a.seller) && a.date.startsWith(m));
  const plan = seller ? sellerInfo(seller, m).plan : teamPlanFor(m, team);
  const erp = erpMonthTotals(names, m, ents, calls);
  const salesCount = erp ? erp.count : ents.length;
  const erpMark = erp ? ` <span class="erp-mark" title="${esc(t('ERP month total'))}">ERP</span>` : '';
  const weekly = ui.rnpWeekly;
  const cols = rnpColumns(m, weekly);
  const inCol = (date, c) => date >= c.from && date <= c.to;
  const sumIn = (list, c, f) => list.reduce((a, x) => a + (inCol(x.date, c) ? f(x) : 0), 0);
  const money0 = (v) => v ? fmt(v) : '<span class="muted">—</span>';
  const num0 = (v) => v ? fmt(v) : '<span class="muted">—</span>';
  const pctOf = (a, b) => b ? ` <span class="muted">(${(a / b * 100).toFixed(1)}%)</span>` : '';
  const rows = [];
  const add = (group, label, cell, total, always) => rows.push({ group, label, cells: cols.map(cell), total, always });
  // products
  productList().forEach(p => {
    const mine = ents.filter(e => e.product === p);
    add('products', t('{p} — amount', { p }), c => money0(sumIn(mine, c, e => e.amount)), money0(sumAmounts(mine)), false);
    const pn = erp ? (erp.prod[p] || 0) : mine.length;
    add('products', t('{p} — count', { p }), c => num0(sumIn(mine, c, () => 1)), pn ? fmt(pn) + erpMark : num0(0), false);
  });
  const noProd = ents.filter(e => !e.product);
  if (noProd.length) add('products', t('Product not set — amount'), c => money0(sumIn(noProd, c, e => e.amount)), money0(sumAmounts(noProd)), true);
  // totals, leads, calls
  add('totals', t('Total sales count'), c => num0(sumIn(ents, c, () => 1)), salesCount ? fmt(salesCount) + erpMark : num0(0), true);
  add('totals', t('Total amount'), c => `<strong>${money0(sumIn(ents, c, e => e.amount))}</strong>`, `<strong>${money0(sumAmounts(ents))}</strong>`, true);
  const takenTot = leads.reduce((a, l) => a + l.taken, 0), contTot = leads.reduce((a, l) => a + l.contacted, 0);
  add('totals', t('Leads taken'), c => { const n = sumIn(leads, c, l => l.taken); return n ? fmt(n) + pctOf(sumIn(ents, c, () => 1), n) : num0(0); }, takenTot ? fmt(takenTot) + pctOf(salesCount, takenTot) : num0(0), true);
  add('totals', t('Leads contacted'), c => { const n = sumIn(leads, c, l => l.contacted); return n ? fmt(n) + pctOf(sumIn(ents, c, () => 1), n) : num0(0); }, contTot ? fmt(contTot) + pctOf(salesCount, contTot) : num0(0), true);
  const callsTot = erp ? erp.calls : calls.reduce((a, x) => a + x.count, 0);
  const callsLabel = data.standards.some(std => std.name.trim().toLowerCase() === t('Calls').toLowerCase() || std.name.trim().toLowerCase() === 'calls') ? t('Calls (RNP)') : t('Calls');
  add('totals', callsLabel, c => num0(sumIn(calls, c, x => x.count)), callsTot ? fmt(callsTot) + erpMark : num0(0), true);
  add('totals', t('Call time'), c => { const v = sumIn(calls, c, x => x.minutes); return v ? fmtHM(v) : '<span class="muted">—</span>'; }, fmtHM(calls.reduce((a, x) => a + x.minutes, 0)), true);
  data.standards.forEach(std => {
    const mine = acts.filter(a => a.standard === std.name);
    add('totals', std.name, c => num0(sumIn(mine, c, a => a.value)), num0(mine.reduce((a, x) => a + x.value, 0)), true);
  });
  // weekly pay
  if (weekly){
    const payUpTo = (date) => names.reduce((a, n) => {
      const info = sellerInfo(n, m);
      if (!info.tiers) return a;
      const sold = data.entries.reduce((x, e) => x + (e.seller === n && e.date.startsWith(m) && e.date <= date ? e.amount : 0), 0);
      return a + computePay(sold, info.plan, info.tiers, 'seller').total;
    }, 0);
    const before = (date) => addDaysStr(date, -1) < m + '-01' ? 0 : payUpTo(addDaysStr(date, -1));
    add('pay', seller ? t('Salary earned') : t('Sellers’ salary earned'), c => money0(Math.round(payUpTo(c.to) - before(c.from))), money0(Math.round(payUpTo(m + '-31'))), true);
    if (!seller && team !== 'all'){
      const sl = teamSlot(cfgFor(m), team);
      const lpUpTo = (date) => { const sold = sumAmounts(teamEntries(team).filter(e => e.date.startsWith(m) && e.date <= date)); const lp = computePay(sold, leaderPlanFor(m, team), (sl.leader || {}).tiers, 'leader'); return lp ? lp.total : 0; };
      const lb = (date) => addDaysStr(date, -1) < m + '-01' ? 0 : lpUpTo(addDaysStr(date, -1));
      add('pay', t('Leader bonus'), c => money0(Math.round(lpUpTo(c.to) - lb(c.from))), money0(Math.round(lpUpTo(m + '-31'))), true);
    }
  }
  // payment methods
  paymentList().forEach(p => {
    const mine = ents.filter(e => e.payment === p);
    add('payments', t('{p} — received', { p: paymentLabel(p) }), c => money0(sumIn(mine, c, e => e.amount)), money0(sumAmounts(mine)), false);
  });
  const shown = rows.filter(r => r.always || ui.rnpEmpty || !/muted/.test(r.total));
  const groupName = { products: t('Products'), totals: t('Sales, leads & calls'), pay: t('Pay'), payments: t('Payment methods') };
  let lastGroup = '';
  const body = shown.map(r => {
    const head = r.group !== lastGroup ? `<tr class="rnp-group-row"><th scope="rowgroup" colspan="${cols.length + 2}">${esc(groupName[r.group])}</th></tr>` : '';
    lastGroup = r.group;
    return head + `<tr><th scope="row">${esc(r.label)}</th><td class="num rnp-total">${r.total}</td>${r.cells.map(c => `<td class="num">${c}</td>`).join('')}</tr>`;
  }).join('');
  const hidden = rows.length - shown.length;
  const title = seller ? seller : teamName(team);
  // totals panel
  const prodTotals = productList().map(p => ({ p, v: sumAmounts(ents.filter(e => e.product === p)), n: ents.filter(e => e.product === p).length })).filter(x => x.v > 0);
  const payTotals = paymentList().map(p => ({ p, v: sumAmounts(ents.filter(e => e.payment === p)) })).filter(x => x.v > 0).sort((a, b) => b.v - a.v);
  const sold = sumAmounts(ents);
  const bars = (list, label) => list.length ? list.map(x => `<div class="mix-row"><span class="mix-name">${esc(label(x))}</span><span class="mini-track"><span style="width:${Math.max(2, x.v / Math.max(sold, 1) * 100).toFixed(1)}%"></span></span><span class="mix-amt num">${fmtShort(x.v)}${x.n != null ? ` <span class="muted">· ${x.n}</span>` : ''}</span></div>`).join('') : `<p class="empty">${esc(t('Nothing yet this month.'))}</p>`;
  return pageHead(esc(t('RNP')), esc(t('Sales report')), esc(t('Daily sales by product and payment method, leads and calls — like the ERP RNP page.')), monthSwitch())
    + teamTabs() + pastBanner(m)
    + rnpBoard(m, team)
    + (seller ? rnpSellerCard(seller, m) : '')
    + `<section class="stat-grid" aria-label="${esc(t('Totals'))}">
        <div class="stat-tile"><div class="stat-label">${esc(t('Total amount'))}</div><div class="stat-value num">${fmt(sold)}</div><div class="stat-sub">${esc(cnt(salesCount, '{n} sale', '{n} sales'))}</div></div>
        <div class="stat-tile"><div class="stat-label">${esc(t('Target'))}</div><div class="stat-value num">${plan ? fmt(plan) : '—'}</div><div class="stat-sub">${esc(plan ? t('Progress {p}%', { p: Math.round(sold / plan * 100) }) : t('No plan'))}</div></div>
        <div class="stat-tile"><div class="stat-label">${esc(t('Leads → sales'))}</div><div class="stat-value num">${takenTot ? (salesCount / takenTot * 100).toFixed(1) + '%' : '—'}</div><div class="stat-sub">${esc(t('{n} leads taken', { n: fmt(takenTot) }))} · ${esc(t('contacted {p}', { p: contTot ? (salesCount / contTot * 100).toFixed(1) + '%' : '—' }))}</div></div>
        <div class="stat-tile"><div class="stat-label">${esc(t('Call time'))}</div><div class="stat-value num">${fmtHM(calls.reduce((a, x) => a + x.minutes, 0))}</div><div class="stat-sub">${esc(t('h:mm this month'))}${callsTot ? ' · ' + esc(cnt(callsTot, '{n} call', '{n} calls')) : ''}</div></div>
      </section>
      <div class="grid-2">
        <section class="card" aria-label="${esc(t('By product'))}">${cardHead('layers', esc(t('By product')))}<div class="mix">${bars(prodTotals, x => x.p)}</div></section>
        <section class="card" aria-label="${esc(t('By payment method'))}">${cardHead('wallet', esc(t('By payment method')))}<div class="mix">${bars(payTotals, x => paymentLabel(x.p))}</div></section>
      </div>
      <section class="card slash" aria-label="${esc(t('RNP table'))}">
        ${cardHead('table', esc(t('RNP · {name}', { name: title })), `<div class="seg" role="group" aria-label="${esc(t('Columns'))}"><button type="button" class="seg-btn ${!weekly ? 'on' : ''}" aria-pressed="${!weekly}" onclick="setRnpWeekly(false)">${esc(t('Daily'))}</button><button type="button" class="seg-btn ${weekly ? 'on' : ''}" aria-pressed="${weekly}" onclick="setRnpWeekly(true)">${esc(t('Weekly'))}</button></div>`)}
        <div class="table-wrap free rnp-wrap" data-scroll="rnp"><table class="rnp-table">
          <thead><tr><th scope="col">${esc(monthLabel(m))}</th><th scope="col">${esc(t('Month'))}</th>${cols.map(c => `<th scope="col">${esc(c.label)}</th>`).join('')}</tr></thead>
          <tbody>${body}</tbody>
        </table></div>
        ${erp ? `<p class="hint"><span class="erp-mark">ERP</span> ${esc(t('Month counts are the ERP’s own month totals. The ERP counts a student who paid on two days, or a number called on two days, once, so they can be smaller than the sum of the days.'))}</p>` : ''}
        <label class="check" style="margin-top:12px"><input type="checkbox" id="rnp-empty" ${ui.rnpEmpty ? 'checked' : ''} onchange="ui.rnpEmpty=this.checked;render({fresh:true})"> ${esc(t('Show empty product and payment rows'))}${hidden ? ` <span class="muted">(${esc(t('{n} hidden', { n: hidden }))})</span>` : ''}</label>
      </section>`;
}

/* ---------- admin: compliance ---------- */

function viewCompliance(){
  const today = todayStr();
  if (!ui.complianceDate || ui.complianceDate > today) ui.complianceDate = today;
  const date = ui.complianceDate;
  const head = pageHead(esc(multiTeam() ? teamName(curTeam()) : t('Compliance')), esc(t('Daily standards check')), esc(t('What each seller logged for the selected day, against the daily goals.'))) + teamTabs();
  if (!data.standards.length && !data.calls.length) return head + `<section class="card"><p>${esc(t('No daily standards defined yet. Add some in'))} <a href="${hrefFor('settings')}" onclick="ui.settingsTab='standards'">${esc(t('Settings → Standards'))}</a>.</p></section>`;
  if (!data.sellers.length) return head + `<section class="card"><p>${esc(t('Add sellers in Team first.'))}</p></section>`;
  const salesBySeller = {};
  data.entries.forEach(e => { if (e.date === date) salesBySeller[e.seller] = (salesBySeller[e.seller] || 0) + e.amount; });
  let metCells = 0;
  const roster = teamMembers().filter(s => activeOn(s, date));
  // Sellers on their weekly rest day aren't expected to hit standards that day.
  const resting = (s) => isSellerRestDate(s.name, date);
  const totalCells = roster.filter(s => !resting(s)).length * data.standards.length;
  const rows = roster.map(s => {
    let met = 0;
    const rest = resting(s);
    const cells = data.standards.map(std => {
      const rec = findActivity(date, s.name, std.name);
      if (rest) return `<td class="compliance-cell none num">${rec ? rec.value : esc(t('rest'))}</td>`;
      if (!rec) return `<td class="compliance-cell none">—</td>`;
      const ok = rec.value >= std.minPerDay;
      if (ok) met++;
      return `<td class="compliance-cell ${ok ? 'ok' : 'short'} num">${rec.value}</td>`;
    }).join('');
    if (!rest) metCells += met;
    const all = met === data.standards.length;
    return `
      <tr>
        <td>${personCell(s.name, { tab: 'standards' })}</td>
        <td class="num">${salesBySeller[s.name] ? fmt(salesBySeller[s.name]) : '<span class="muted">—</span>'}</td>
        <td class="num">${callMinutes(date, s.name) !== null ? fmtHM(callMinutes(date, s.name)) : '<span class="muted">—</span>'}</td>
        ${cells}
        <td>${rest ? `<span class="pill plain rest-pill">${esc(t('Rest day'))}</span>` : (data.standards.length ? `<span class="pill ${all ? 'ok' : 'short'}">${met}/${data.standards.length}</span>` : '—')}</td>
        <td class="actions-cell"><button type="button" class="btn btn-sm btn-ghost" onclick="openStandardsFor(${jsArg(s.name)}, '${date}')">${esc(all ? t('View') : t('Fill in'))}</button></td>
      </tr>`;
  }).join('');
  const teamPct = totalCells ? Math.round(metCells / totalCells * 100) : 0;
  const teamCallsTotal = teamCalls().filter(c => c.date === date).reduce((a, c) => a + c.minutes, 0);
  return head + `
    <section class="card slash" aria-label="${esc(t('Compliance'))}">
      <div class="filter-row">
        <div class="field"><label for="compliance-date">${esc(t('Date'))}</label><input type="date" id="compliance-date" value="${esc(date)}" max="${today}" onchange="onComplianceDateChange(this.value)"></div>
        <div class="filter-summary"><strong class="num">${teamPct}%</strong>${esc(t('{m} of {n} goals reached', { m: metCells, n: totalCells }))} · ${esc(t('team calls {c} h', { c: fmtHM(teamCallsTotal) }))}</div>
      </div>
      <div class="table-wrap free"><table>
        <thead><tr>
          <th scope="col">${esc(t('Seller'))}</th><th scope="col">${esc(t('Sales'))}</th><th scope="col">${esc(t('Call time'))}</th>
          ${data.standards.map(std => `<th scope="col">${esc(std.name)}<br><span class="th-sub">${esc(t('goal {n}', { n: std.minPerDay }))}${std.unit ? ' ' + esc(std.unit) : ''}</span></th>`).join('')}
          <th scope="col">${esc(t('Reached'))}</th><th scope="col"><span class="sr-only">${esc(t('Actions'))}</span></th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
    </section>`;
}
function onComplianceDateChange(v){ if (!isDateStr(v)) return; ui.complianceDate = v; render({ fresh: true }); }
function openStandardsFor(name, date){ ui.activityDate[name] = date; navigate('seller', { name, tab: 'standards' }); }

/* ---------- settings ---------- */

function viewSettings(){
  if (!isAdmin()) return pageHead(esc(t('Settings')), esc(t('Settings')), '') + appearanceCard() + accountCard() + (DEMO ? demoCard() : '');
  const tabs = [['pay', 'Plans & pay'], ['teams', 'Teams'], ['standards', 'Standards'], ['rnpsync', 'Sync from RNP'], ['audit', 'Audit log'], ['appearance', 'Appearance'], ['account', 'Account']];
  if (!tabs.some(x => x[0] === ui.settingsTab)) ui.settingsTab = 'pay';
  const tabRow = `<div class="tab-row" role="tablist">${tabs.map(([id, label]) =>
    `<button type="button" role="tab" aria-selected="${ui.settingsTab === id}" class="tab-btn ${ui.settingsTab === id ? 'active' : ''}" onclick="setSettingsTab('${id}')">${esc(t(label))}</button>`).join('')}</div>`;
  let body;
  if (ui.settingsTab === 'pay') body = payEditor();
  else if (ui.settingsTab === 'teams') body = teamsCard() + raceGoalCard();
  else if (ui.settingsTab === 'standards') body = standardsCard();
  else if (ui.settingsTab === 'audit') body = auditCard();
  else if (ui.settingsTab === 'rnpsync') body = rnpSyncCard();
  else if (ui.settingsTab === 'appearance') body = appearanceCard();
  else body = accountCard() + (DEMO ? demoCard() : '');
  return pageHead(esc(t('Settings')), esc(t('Settings')), '') + tabRow + body;
}
function setSettingsTab(x){ ui.settingsTab = x; ui.editingStandardName = null; ui.payDraft = null; errors = {}; render({ fresh: true }); }

/* --- plans & pay editor --- */

function payEditMonth(){
  const cur = currentMonthKey();
  if (!ui.payMonth || ui.payMonth > addMonths(cur, 1)) ui.payMonth = cur;
  return ui.payMonth;
}
/* The team whose plan / leader bonus the editor shows (seller pay tables are for everyone). */
function payEditTeam(){
  if (teamById(ui.payTeam)) return ui.payTeam;
  const cur = curTeam();
  ui.payTeam = cur !== 'all' && teamById(cur) ? cur : teamsList()[0].id;
  return ui.payTeam;
}
function setPayTeam(id){ syncPayDraft(); ui.payTeam = id; ui.payDraft = null; delete errors.pay; render({ fresh: true }); }
function draftFor(month){
  const team = payEditTeam();
  if (ui.payDraft && ui.payDraft.month === month && ui.payDraft.team === team) return ui.payDraft;
  const full = JSON.parse(JSON.stringify(cfgFor(month)));
  // Team-level fields come from this team's slot; categories and sellers are shared.
  const c = Object.assign({}, full, teamSlot(full, team));
  c.categories = full.categories; c.sellers = full.sellers;
  const def = { C: { plan: 50000000, tiers: [{ from: 0, fix: 0, pct: 0 }] }, OTHER: { plan: 100000000, tiers: [{ from: 0, fix: 0, pct: 0 }] } };
  ui.payDraft = {
    month,
    team,
    teamPlan: Number(c.teamPlan) || 0,
    teamMode: isSumPlan(c) ? 'sum' : 'manual',
    teamSellers: (c.teamSellers || []).filter(n => rosterFor(month, team).some(s => s.name === n)),
    sellersCfg: c.sellers || {},
    leaderPlan: Number(c.leaderPlan) || 0,
    categories: { C: (c.categories && c.categories.C) || def.C, OTHER: (c.categories && c.categories.OTHER) || def.OTHER },
    leader: { tiers: ((c.leader && c.leader.tiers) || [{ from: 0, pct: 0, bonus: 0 }]).map(x => Object.assign({}, x)) },
  };
  return ui.payDraft;
}
function setPayMonth(m){ syncPayDraft(); ui.payMonth = m; ui.payDraft = null; delete errors.pay; render({ fresh: true }); }
function numIn(id){ return parseFormattedNumber(val(id)); }
function decIn(id){ const v = val(id).replace(',', '.').trim(); return v === '' ? NaN : Number(v); }
/* Copies what is typed in the editor back into the draft (before add/remove/save). */
function syncPayDraft(){
  const d = ui.payDraft;
  if (!d || !document.getElementById('pc-leader')) return;
  const modeEl = document.querySelector('input[name="pc-mode"]:checked');
  if (modeEl) d.teamMode = modeEl.value;
  if (document.getElementById('pc-team')) d.teamPlan = numIn('pc-team');
  if (document.getElementById('pc-sellers')) d.teamSellers = [...document.querySelectorAll('#pc-sellers input[type=checkbox]:checked')].map(x => x.value);
  d.leaderPlan = val('pc-leader').trim() === '' ? 0 : numIn('pc-leader');
  CATS.forEach(k => {
    const c = d.categories[k];
    c.plan = numIn('pc-' + k + '-plan');
    c.tiers = c.tiers.map((x, i) => ({ from: decIn(`pc-${k}-from-${i}`), fix: numIn(`pc-${k}-fix-${i}`), pct: decIn(`pc-${k}-pct-${i}`) }));
  });
  d.leader.tiers = d.leader.tiers.map((x, i) => ({ from: decIn(`pc-L-from-${i}`), pct: decIn(`pc-L-pct-${i}`), bonus: numIn(`pc-L-bonus-${i}`) }));
}
/* Each seller's plan for the edited month, using the category plans typed in the draft. */
function draftSellerPlan(d, name){
  const base = sellerPayInfo({ sellers: d.sellersCfg, categories: d.categories }, name);
  return planForMonth(base.plan, d.month, sellerStartDate(name), sellerEndDate(name));
}
/* Counted in the team plan: ticked, worked from the 1st, and not a leader. */
function draftCountsInPlan(d, n){ return d.teamSellers.indexOf(n) !== -1 && fullMonthSellers([n], d.month).length > 0 && !(sellerByName(n) || {}).leader; }
function draftTeamSum(d){ return d.teamSellers.reduce((s, n) => s + (draftCountsInPlan(d, n) ? draftSellerPlan(d, n).plan : 0), 0); }
function payTeamChanged(){ syncPayDraft(); delete errors.pay; render({ fresh: true }); }
function teamPlanFields(d){
  const radio = (v, label) => `<label class="check mode-opt"><input type="radio" name="pc-mode" value="${v}" ${d.teamMode === v ? 'checked' : ''} onchange="payTeamChanged()"><span>${esc(label)}</span></label>`;
  const modeRow = `<div class="field"><span class="field-label">${esc(t('Team plan is'))}</span><div class="mode-row" role="radiogroup" aria-label="${esc(t('Team plan is'))}">${radio('manual', t('A number I type'))}${radio('sum', t('Sum of selected sellers'))}</div></div>`;
  if (d.teamMode !== 'sum'){
    return modeRow + `<div class="field"><label for="pc-team">${esc(t("Team plan (so'm)"))}</label><input type="text" inputmode="numeric" id="pc-team" class="amount-input" value="${d.teamPlan ? fmt(d.teamPlan) : ''}" oninput="formatThousandsLive(this)"></div>`;
  }
  const names = rosterFor(d.month, d.team).map(s => s.name);
  const rows = names.length ? names.map(n => {
    const on = d.teamSellers.indexOf(n) !== -1;
    const pf = draftSellerPlan(d, n);
    const note = pf.notStarted ? t('Starts later') : pf.prorated ? t('{n} of {m} days', { n: pf.days, m: pf.dim }) : '';
    const gone = isDeactivated(sellerByName(n)) ? ` <span class="pill off-pill">${esc(t('Deactivated'))}</span>` : '';
    return `<label class="team-pick ${on ? 'on' : ''}">
      <input type="checkbox" value="${esc(n)}" ${on ? 'checked' : ''} onchange="payTeamChanged()">
      <span class="tp-name">${esc(n)}${gone}</span>
      <span class="tp-plan num">${pf.plan > 0 ? fmt(pf.plan) : `<span class="muted">${esc(t('No plan'))}</span>`}${note ? ` <span class="muted small">· ${esc(note)}</span>` : ''}</span>
      ${!on ? `<span class="pill extra-pill">${esc(t('Extra'))}</span>`
        : leftInMonth(n, d.month) ? `<span class="pill extra-pill" title="${esc(t('Deactivated: not in the team plan from the month they left; their sales count as extra'))}">${esc(t('Deactivated · extra'))}</span>`
        : !fullMonthSellers([n], d.month).length ? `<span class="pill extra-pill" title="${esc(t('Started after the 1st: no plan this month, sales count as extra'))}">${esc(t('New · extra'))}</span>`
        : (sellerByName(n) || {}).leader ? `<span class="pill role-leader" title="${esc(t('A leader’s sales count for the team; their own plan is not added'))}">${esc(t('Leader · sales only'))}</span>`
        : `<span class="pill ok">${esc(t('In plan'))}</span>`}
    </label>`;
  }).join('') : `<p class="empty">${esc(t('No sellers yet.'))}</p>`;
  return modeRow + `
    <div class="field team-sum-field">
      <span class="field-label">${esc(t('Sellers in the team plan'))}</span>
      <div id="pc-sellers" class="team-picks">${rows}</div>
      <div class="team-sum"><span>${esc(t('Team plan = sum of {n} sellers', { n: d.teamSellers.filter(n => draftCountsInPlan(d, n)).length }))}</span><strong class="num">${money(draftTeamSum(d))}</strong></div>
      <p class="hint">${esc(t('Only ticked sellers’ sales count toward the team plan and its 10-day reward milestones. Unticked sellers are extra: their sales show separately as “+ extra”. Plans follow each seller’s category, own plan and start date.'))} ${esc(t('Sellers who started after the 1st are extra this month. Team leaders’ sales count for the team, but their own plan is not added.'))}</p>
    </div>`;
}
function addTier(kind){
  syncPayDraft();
  const d = ui.payDraft;
  const list = kind === 'L' ? d.leader.tiers : d.categories[kind].tiers;
  const last = list[list.length - 1] || { from: 0, pct: 0, fix: 0, bonus: 0 };
  const next = Object.assign({}, last, { from: (Number(last.from) || 0) + 20 });
  list.push(next);
  render({ fresh: true });
}
function removeTier(kind, i){
  syncPayDraft();
  const d = ui.payDraft;
  const list = kind === 'L' ? d.leader.tiers : d.categories[kind].tiers;
  if (list.length <= 1 || i === 0) return;
  list.splice(i, 1);
  render({ fresh: true });
}
function tierTable(kind, tiers){
  const leader = kind === 'L';
  const rows = tiers.map((x, i) => {
    const next = tiers[i + 1];
    const upto = next && isFinite(next.from) ? '→ ' + pctText(next.from - (Number.isInteger(next.from) && Number.isInteger(x.from) ? 1 : 0.1)) : esc(t('and above'));
    return `
      <tr>
        <td><div class="tier-from"><input type="text" inputmode="decimal" id="pc-${kind}-from-${i}" class="input-sm num" value="${isFinite(x.from) ? x.from : ''}" ${i === 0 ? 'readonly' : ''} aria-label="${esc(t('From % of plan'))}"><span class="muted">% ${upto}</span></div></td>
        ${leader ? '' : `<td><input type="text" inputmode="numeric" id="pc-${kind}-fix-${i}" class="input-sm num" value="${isFinite(x.fix) ? fmt(x.fix) : ''}" oninput="formatThousandsLive(this)" aria-label="${esc(t("Fixed (so'm)"))}"></td>`}
        <td><input type="text" inputmode="decimal" id="pc-${kind}-pct-${i}" class="input-sm num" value="${isFinite(x.pct) ? x.pct : ''}" aria-label="${esc(t('% of sales'))}"></td>
        ${leader ? `<td><input type="text" inputmode="numeric" id="pc-${kind}-bonus-${i}" class="input-sm num" value="${isFinite(x.bonus) ? fmt(x.bonus) : ''}" oninput="formatThousandsLive(this)" aria-label="${esc(t('Bonus'))}"></td>` : ''}
        <td class="actions-cell">${i === 0 ? '' : `<button type="button" class="icon-btn plain" onclick="removeTier('${kind}', ${i})" aria-label="${esc(t('Remove row'))}" title="${esc(t('Remove row'))}">${icon('trash')}</button>`}</td>
      </tr>`;
  }).join('');
  return `
    <div class="table-wrap free"><table class="tier-table">
      <thead><tr><th scope="col">${esc(t('Plan completed from'))}</th>${leader ? '' : `<th scope="col">${esc(t("Fixed (so'm)"))}</th>`}<th scope="col">${esc(t(leader ? '% of all sales' : '% of sales'))}</th>${leader ? `<th scope="col">${esc(t("Bonus (so'm)"))}</th>` : ''}<th scope="col"><span class="sr-only">${esc(t('Actions'))}</span></th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
    <button type="button" class="btn btn-sm btn-ghost" onclick="addTier('${kind}')">${icon('plus')}<span>${esc(t('Add row'))}</span></button>`;
}
function payEditor(){
  const month = payEditMonth();
  const cur = currentMonthKey();
  const d = draftFor(month);
  const own = data.payConfigs.some(r => r.month === month);
  const months = [addMonths(cur, 1)];
  for (let k = cur, i = 0; i < 13; i++, k = addMonths(k, -1)) months.push(k);
  const catCard = (k, title) => `
    <section class="card" aria-label="${esc(title)}">
      ${cardHead('wallet', esc(title))}
      <div class="field form-narrow"><label for="pc-${k}-plan">${esc(t("Monthly plan per seller (so'm)"))}</label><input type="text" inputmode="numeric" id="pc-${k}-plan" class="amount-input" value="${d.categories[k].plan ? fmt(d.categories[k].plan) : ''}" oninput="formatThousandsLive(this)"></div>
      ${tierTable(k, d.categories[k].tiers)}
    </section>`;
  return `
    <section class="card slash" aria-label="${esc(t('Plans & pay'))}">
      ${cardHead('target', esc(t('Plans & pay')), `<span class="pill ${own ? 'ok' : ''}">${esc(own ? t('Own rules for this month') : t('Using earlier rules'))}</span>`)}
      <p>${esc(t('Rules apply to the chosen month and every later month that has no rules of its own. Past months keep the rules they had, so their pay never changes by accident.'))}</p>
      ${errorHtml('pay')}
      <div class="form-grid">
        ${multiTeam() ? `<div class="field"><label for="pc-teamsel">${esc(t('Team'))}</label><select id="pc-teamsel" data-fixed onchange="setPayTeam(this.value)">${teamsList().map(x => `<option value="${esc(x.id)}" ${x.id === d.team ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>` : ''}
        <div class="field"><label for="pc-month">${esc(t('Rules for'))}</label><select id="pc-month" data-fixed onchange="setPayMonth(this.value)">${months.map(k => `<option value="${k}" ${k === month ? 'selected' : ''}>${esc(monthLabel(k))}${k === cur ? ' · ' + esc(t('this month')) : (k > cur ? ' · ' + esc(t('next month')) : '')}</option>`).join('')}</select></div>
        <div class="field"><label for="pc-leader">${esc(t("Leader plan (so'm)"))}</label><input type="text" inputmode="numeric" id="pc-leader" class="amount-input" value="${d.leaderPlan ? fmt(d.leaderPlan) : ''}" placeholder="${esc(t('Empty = same as team plan'))}" oninput="formatThousandsLive(this)"></div>
      </div>
      <div class="team-plan-box">${teamPlanFields(d)}</div>
      <p class="hint">${esc(t('The team plan drives the dashboard and the 25 / 55 / 80% reward milestones. The leader plan drives the team leader bonus.'))}${multiTeam() ? ' ' + esc(t('Team plan, leader plan and leader bonus are set per team; the seller pay tables below are the same for every team.')) : ''}</p>
    </section>
    ${catCard('C', t('C · Demo class — clients who used the demo app'))}
    ${catCard('OTHER', t('Other · G (Global), O (Organic), A and B (web application)'))}
    <section class="card" aria-label="${esc(t('Team leader bonus'))}">
      ${cardHead('crown', esc(multiTeam() ? t('Team leader bonus · {team}', { team: teamName(d.team) }) : t('Team leader bonus')))}
      <p>${esc(t('The team leader gets a % of ALL team sales. The row is chosen by how much of the leader plan the team has sold.'))}</p>
      ${tierTable('L', d.leader.tiers)}
    </section>
    <div class="save-bar">
      <button type="button" class="btn" onclick="savePayRules()" ${busy ? 'disabled' : ''}>${esc(pendingKey === 'pay' ? t('Saving…') : t('Save rules for {month}', { month: monthLabel(month) }))}</button>
      <button type="button" class="btn btn-ghost" onclick="resetPayDraft()">${esc(t('Undo changes'))}</button>
    </div>`;
}
function resetPayDraft(){ ui.payDraft = null; delete errors.pay; render({ fresh: true }); }
function checkTiers(list, leader){
  if (!list.length) return t('Each pay table needs at least one row.');
  for (let i = 0; i < list.length; i++){
    const x = list[i];
    if (!isFinite(x.from) || x.from < 0) return t('Each row needs a “from %” between 0 and 1000.');
    if (i > 0 && !(x.from > list[i - 1].from)) return t('Rows must go up: each “from %” must be bigger than the one above.');
    if (!isFinite(x.pct) || x.pct < 0 || x.pct > 100) return t('Each % of sales must be between 0 and 100.');
  }
  return null;
}
async function savePayRules(){
  if (busy) return;
  syncPayDraft();
  const d = ui.payDraft;
  if (!d) return;
  if (d.teamMode === 'sum'){
    if (!d.teamSellers.length) return fail('pay', t('Select at least one seller for the team plan.'));
  } else if (!(d.teamPlan > 0)) return fail('pay', t('Team plan must be a number greater than 0.'));
  for (const k of CATS){
    if (!(d.categories[k].plan > 0)) return fail('pay', t('Each category plan must be a number greater than 0.'));
    const e = checkTiers(d.categories[k].tiers, false);
    if (e) return fail('pay', catLabel(k) + ': ' + e);
  }
  const le = checkTiers(d.leader.tiers, true);
  if (le) return fail('pay', t('Team leader bonus') + ': ' + le);
  const month = d.month;
  await runAction({ action: 'savePayConfig', month, team: d.team, teamMode: d.teamMode, teamSellers: d.teamSellers, teamPlan: d.teamPlan > 0 ? d.teamPlan : 0, leaderPlan: d.leaderPlan, categories: d.categories, leader: d.leader },
    multiTeam() ? t('Pay rules saved for {team}, {month}.', { team: teamName(d.team), month: monthLabel(month) }) : t('Pay rules saved for {month}.', { month: monthLabel(month) }), {
      formKey: 'pay', pendingKey: 'pay',
      afterLoad: () => { ui.payDraft = null; },
    });
}

/* --- teams --- */

function teamsCard(){
  const m = currentMonthKey();
  const rows = teamsList().map(x => {
    const n = activeSellers(x.id).length;
    const gone = teamMembers(x.id).filter(isDeactivated).length;
    const editing = ui.editingTeamId === x.id;
    const plan = teamPlanFor(m, x.id);
    return `<tr>
      <td>${editing ? `<input type="text" id="tm-name-${esc(x.id)}" class="input-sm" value="${esc(x.name)}" maxlength="40" aria-label="${esc(t('Team name'))}">` : `<strong>${esc(x.name)}</strong>`}</td>
      <td class="num">${n}${gone ? ` <span class="muted">· ${esc(t('{n} deactivated', { n: gone }))}</span>` : ''}</td>
      <td class="num">${plan ? fmtShort(plan) : '—'}</td>
      <td class="actions-cell">${editing
        ? `<button type="button" class="btn btn-sm" onclick="saveTeamName(${jsArg(x.id)})" ${busy ? 'disabled' : ''}>${esc(t('Save'))}</button><button type="button" class="btn btn-sm btn-ghost" onclick="ui.editingTeamId=null;render()">${esc(t('Cancel'))}</button>`
        : `<button type="button" class="btn btn-sm btn-ghost" onclick="ui.editingTeamId=${jsArg(x.id)};render()">${esc(t('Rename'))}</button>${x.id === '1' ? '' : `<button type="button" class="btn btn-sm btn-danger" onclick="removeTeam(${jsArg(x.id)})" ${busy ? 'disabled' : ''}>${esc(t('Remove'))}</button>`}`}</td>
    </tr>`;
  }).join('');
  return `
    <section class="card slash" aria-label="${esc(t('Teams'))}">
      ${cardHead('users', esc(t('Teams')))}
      <p>${esc(t('Each seller belongs to one team. Each team has its own plan, dashboard and leader bonus; seller pay tables are shared. Move a seller in their workspace → Account.'))}</p>
      ${errorHtml('teams')}
      <div class="table-wrap free"><table>
        <thead><tr><th scope="col">${esc(t('Team'))}</th><th scope="col">${esc(t('Sellers'))}</th><th scope="col">${esc(t('Plan this month'))}</th><th scope="col"><span class="sr-only">${esc(t('Actions'))}</span></th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
      <div class="inline-form section-gap">
        <div class="field"><label for="tm-new">${esc(t('New team'))}</label><input type="text" id="tm-new" maxlength="40" placeholder="${esc(t('e.g. Titans'))}"></div>
        <button type="button" class="btn" onclick="addTeam()" ${busy ? 'disabled' : ''}>${icon('plus')}<span>${esc(t('Add team'))}</span></button>
      </div>
    </section>`;
}
async function addTeam(){
  const name = val('tm-new').trim();
  if (!name) return fail('teams', t('Team name is required.'));
  if (teamsList().some(x => x.name.toLowerCase() === name.toLowerCase())) return fail('teams', t('A team with that name already exists.'));
  await runAction({ action: 'addTeam', name }, t('Added team {name}.', { name }), { formKey: 'teams', pendingKey: 'teams', onSuccess: () => resetFields.add('tm-new') });
}
async function saveTeamName(id){
  const name = val('tm-name-' + id).trim();
  if (!name) return fail('teams', t('Team name is required.'));
  await runAction({ action: 'renameTeam', id, name }, t('Team renamed to {name}.', { name }), { formKey: 'teams', pendingKey: 'teams', afterLoad: () => { ui.editingTeamId = null; } });
}
function removeTeam(id){
  const n = teamMembers(id).length;
  if (n) return fail('teams', t('{team} still has {n} seller(s). Move them to another team first.', { team: teamName(id), n }));
  openConfirm({
    title: t('Remove {team}?', { team: teamName(id) }),
    text: t('The team has no sellers. Its plan settings stay in past months’ records.'),
    confirmLabel: t('Remove'), danger: true,
    run: () => runAction({ action: 'deleteTeam', id }, t('Team removed.'), { formKey: 'modal', pendingKey: 'confirm', closeModal: true, afterLoad: () => { if (ui.team === id) setTeamSilently('all'); } }),
  });
}
function setTeamSilently(id){ ui.team = id; storeSet('salesPace.team', id); }

/* --- standards --- */

function standardsCard(){
  const rows = data.standards.length ? data.standards.map(s => {
    const editing = ui.editingStandardName === s.name;
    return `
      <tr>
        <td><strong>${esc(s.name)}</strong></td>
        <td>${editing ? `<input type="text" id="edit-standard-unit" class="input-sm" value="${esc(s.unit)}" aria-label="${esc(t('Unit'))}">` : (s.unit ? esc(s.unit) : '<span class="muted">—</span>')}</td>
        <td class="num">${editing ? `<input type="number" id="edit-standard-min" class="input-sm" value="${s.minPerDay}" step="1" min="0" aria-label="${esc(t('Daily goal'))}" onkeydown="if(event.key==='Enter')saveStandard(${jsArg(s.name)})">` : s.minPerDay}</td>
        <td class="actions-cell">${editing ? `
          <button type="button" class="btn btn-sm" onclick="saveStandard(${jsArg(s.name)})" ${busy ? 'disabled' : ''}>${esc(pendingKey === 'std' ? t('Saving…') : t('Save'))}</button>
          <button type="button" class="btn btn-sm btn-ghost" onclick="cancelEditStandard()">${esc(t('Cancel'))}</button>` : `
          <button type="button" class="btn btn-sm btn-ghost" onclick="editStandard(${jsArg(s.name)})">${esc(t('Edit'))}</button>
          <button type="button" class="btn btn-sm btn-danger" onclick="deleteStandard(${jsArg(s.name)})" ${busy ? 'disabled' : ''}>${esc(t('Delete'))}</button>`}</td>
      </tr>`;
  }).join('') : `<tr class="empty-row"><td colspan="4">${esc(t('No standards yet. Add one below, e.g. “Calls”, goal 40 a day.'))}</td></tr>`;
  return `
    <section class="card" aria-label="${esc(t('Daily standards'))}">
      ${cardHead('check', esc(t('Daily standards')))}
      <p>${esc(t('What counts as a full day of activity. Sellers fill these in each day; you check them under Compliance.'))}</p>
      ${errorHtml('std')}
      <div class="table-wrap free"><table>
        <thead><tr><th scope="col">${esc(t('Name'))}</th><th scope="col">${esc(t('Unit'))}</th><th scope="col">${esc(t('Daily goal'))}</th><th scope="col"><span class="sr-only">${esc(t('Actions'))}</span></th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
      <h3 class="card-title section-gap" style="margin-bottom:12px">${esc(t('Add a standard'))}</h3>
      <div class="inline-form">
        <div class="field"><label for="new-standard-name">${esc(t('Name'))}</label><input type="text" id="new-standard-name" placeholder="${esc(t('e.g. {n}', { n: t('Calls') }))}" autocomplete="off"></div>
        <div class="field"><label for="new-standard-unit">${esc(t('Unit'))}</label><input type="text" id="new-standard-unit" placeholder="${esc(t('e.g. {n}', { n: t('calls') }))}" autocomplete="off"></div>
        <div class="field"><label for="new-standard-min">${esc(t('Daily goal'))}</label><input type="number" id="new-standard-min" placeholder="${esc(t('e.g. {n}', { n: 40 }))}" min="0" step="1" onkeydown="if(event.key==='Enter')addStandard()"></div>
        <button type="button" class="btn" onclick="addStandard()" ${busy ? 'disabled' : ''}>${esc(pendingKey === 'std-add' ? t('Saving…') : t('Add standard'))}</button>
      </div>
    </section>`;
}

const AUDIT_LABELS = {
  saleCreated: 'Sale added', saleEdited: 'Sale edited', saleDeleted: 'Sale deleted',
  sellerCreated: 'Seller added', sellerEdited: 'Category / plan changed', sellerRenamed: 'Seller renamed', sellerDeleted: 'Seller removed',
  sellerLoginSet: 'Login set', sellerStartChanged: 'Start date changed', sellerDeactivated: 'Seller deactivated', sellerReactivated: 'Seller reactivated', sellerRestChanged: 'Rest day changed', sellerTeamChanged: 'Team changed', teamCreated: 'Team added', teamRenamed: 'Team renamed', teamDeleted: 'Team removed', sellerLoginRemoved: 'Login removed', planChanged: 'Team plan changed', payPlanChanged: 'Pay rules changed', raceGoalChanged: 'Race finish line changed', teamCarChanged: 'Race car changed',
  standardCreated: 'Standard added', standardEdited: 'Standard edited', standardDeleted: 'Standard removed',
  activityLogged: 'Standards logged', rnpSync: 'Synced from RNP', sellerRoleChanged: 'Role changed', passwordChanged: 'Password changed', adminSetup: 'Admin created',
};
/* ---------- Sync from RNP (admin) ----------
   1) "Copy RNP data" bookmark on the ERP copies one month as text.
   2) Paste it here → Preview (the server compares, changes nothing).
   3) Apply → the server fixes the sheet in one request. */
let rnpBookmarkHref = '';
function loadRnpBookmark(){
  if (rnpBookmarkHref || DEMO) return;
  fetch('rnp-bookmarklet.js', { cache: 'no-cache' }).then(r => r.ok ? r.text() : '').then(code => {
    if (!code) return;
    rnpBookmarkHref = 'javascript:' + encodeURIComponent(code);
    if (route.name === 'settings' && ui.settingsTab === 'rnpsync') render();
  }).catch(() => {});
}
function rnpParsePasted(){
  const el = document.getElementById('rnp-text');
  const text = String(el ? el.value : ui.rnpText || '').trim();
  ui.rnpText = text;
  if (!text) return { error: t('Paste the data copied from the ERP first.') };
  let d;
  try { d = JSON.parse(text); } catch (e) { return { error: t('This is not the text from the “Copy RNP data” bookmark.') }; }
  if (!d || d.kind !== 'sales-pace-rnp' || !Array.isArray(d.sellers)) return { error: t('This is not the text from the “Copy RNP data” bookmark.') };
  return { data: d };
}
function rnpParts(){ return { sales: isChecked('rnp-sales'), leads: isChecked('rnp-leads'), calls: isChecked('rnp-calls'), sellers: isChecked('rnp-sellers'), teams: isChecked('rnp-teams') }; }
async function rnpPreview(){
  if (busy) return;
  const p = rnpParsePasted();
  ui.rnpPreview = null;
  if (p.error){ errors.rnpsync = p.error; render(); return; }
  ui.rnpParts = rnpParts();
  busy = true; delete errors.rnpsync; render();
  try{
    const res = await apiPost({ action: 'syncRnp', dryRun: true, month: p.data.month, data: { sellers: p.data.sellers }, parts: ui.rnpParts });
    if (res.ok) ui.rnpPreview = { month: p.data.month, at: p.data.at, summary: res.summary };
    else if (!res.authError) errors.rnpsync = trServer(res.error) || t('Could not save. Please try again.');
  }catch(e){ errors.rnpsync = networkErrorText(); }
  busy = false; render();
}
async function rnpApply(){
  const pv = ui.rnpPreview;
  const p = rnpParsePasted();
  if (!pv || p.error) return;
  const res = await runAction({ action: 'syncRnp', month: p.data.month, data: { sellers: p.data.sellers }, parts: ui.rnpParts },
    r => t('RNP {m} synced: +{a} sales, −{d} sales.', { m: p.data.month, a: r.summary.add, d: r.summary.del }), { formKey: 'rnpsync' });
  if (res && res.ok){ ui.rnpPreview = null; ui.rnpDone = res.summary; ui.rnpText = ''; render(); }
}
function rnpSyncCard(){
  loadRnpBookmark();
  const pv = ui.rnpPreview;
  const parts = Object.assign({ sales: true, leads: true, calls: true, sellers: true, teams: true }, ui.rnpParts || {});
  const s = pv && pv.summary;
  const nothing = s && !s.add && !s.del && !s.leads && !s.calls && !(s.newSellers || []).length && !(s.moves || []).length && !(s.links || []).length;
  const perRows = s ? s.perSeller.map(x => `
      <tr><td>${esc(x.name)}${x.erp !== x.name ? ` <span class="muted">(${esc(x.erp)})</span>` : ''}</td>
        <td class="num">${fmt(x.sheetTotal)} <span class="muted">· ${fmt(x.sheetCount || 0)}</span></td><td class="num">${fmt(x.erpTotal)} <span class="muted">· ${fmt(x.erpCount || 0)}</span></td>
        <td class="num">${x.add ? '+' + fmt(x.add) : '—'}</td><td class="num">${x.del ? '−' + fmt(x.del) : '—'}</td></tr>`).join('') : '';
  const preview = !s ? '' : `
    <section class="card" aria-label="${esc(t('Preview'))}">
      ${cardHead('check', esc(t('Preview · {m}', { m: pv.month })), `<span class="kicker">${esc(t('Copied {when}', { when: String(pv.at || '').slice(0, 16).replace('T', ' ') }))}</span>`)}
      ${nothing ? `<p><strong>${esc(t('Everything already matches the RNP. Nothing to change.'))}</strong></p>` : `
      <div class="stat-grid">
        <div class="stat-tile"><div class="stat-label">${esc(t('Sales to add'))}</div><div class="stat-value num">${s.add}</div><div class="stat-sub">${money(s.addSum)}</div></div>
        <div class="stat-tile"><div class="stat-label">${esc(t('Wrong sales to remove'))}</div><div class="stat-value num">${s.del}</div><div class="stat-sub">${money(s.delSum)}</div></div>
        <div class="stat-tile"><div class="stat-label">${esc(t('Lead days to update'))}</div><div class="stat-value num">${s.leads}</div></div>
        <div class="stat-tile"><div class="stat-label">${esc(t('Call-time days to update'))}</div><div class="stat-value num">${s.calls}</div></div>
      </div>
      ${perRows ? `<div class="table-wrap"><table class="table">
        <thead><tr><th>${esc(t('Seller'))}</th><th class="num">${esc(t('Sheet'))}</th><th class="num">RNP</th><th class="num">${esc(t('Add'))}</th><th class="num">${esc(t('Remove'))}</th></tr></thead>
        <tbody>${perRows}</tbody></table></div>` : ''}`}
      ${(s.newSellers || []).length ? `<p><strong>${esc(t('New sellers to add:'))}</strong> ${esc(s.newSellers.join(', '))}</p>` : ''}
      ${(s.moves || []).length ? `<p><strong>${esc(t('Team changes:'))}</strong> ${esc(s.moves.join(', '))}</p>` : ''}
      ${(s.links || []).length ? `<p><strong>${esc(t('Linked to their ERP name:'))}</strong> ${esc(s.links.join(', '))}</p>` : ''}
      ${s.unmatched.length ? `<p class="hint">${esc(t('In the RNP but not in Sales Pace (skipped): {names}. Add them as sellers, or type their ERP name in the sheet’s Sellers → ErpName column.', { names: s.unmatched.join(', ') }))}</p>` : ''}
      <p class="hint">${esc(t('{n} sellers matched. Sellers not in the RNP are not touched.', { n: s.sellers }))}</p>
      ${s.totals ? `<p class="hint">${esc(t('The ERP month totals (sales count, calls) of {n} sellers are saved too.', { n: s.totals }))}</p>` : ''}
      ${nothing && !s.totals ? '' : `<button type="button" class="btn" onclick="rnpApply()" ${busy ? 'disabled' : ''}>${icon('check')}<span>${esc(nothing ? t('Save ERP month totals') : t('Apply these changes'))}</span></button>`}
    </section>`;
  const done = ui.rnpDone && !pv ? `<div class="banner" role="status"><span>${esc(t('Last sync: {m} · +{a} sales, −{d} sales, {l} lead days, {c} call-time days.', { m: ui.rnpDone.month, a: ui.rnpDone.add, d: ui.rnpDone.del, l: ui.rnpDone.leads, c: ui.rnpDone.calls }))}</span></div>` : '';
  return `
    <section class="card" aria-label="${esc(t('Sync from RNP'))}">
      ${cardHead('refresh', esc(t('Sync from RNP')))}
      <p>${esc(t('Makes the sheet match the ERP RNP for one month: sellers and teams, sales (by product and payment), leads, calls and call time. You see a preview before anything changes.'))}</p>
      <ol class="steps">
        <li><strong>${esc(t('Once:'))}</strong> ${DEMO ? esc(t('(not in the demo)')) : rnpBookmarkHref
          ? `${esc(t('drag this button to your bookmarks bar:'))} <a class="btn btn-sm" href="${esc(rnpBookmarkHref)}" onclick="event.preventDefault(); showToast(t('Drag it to the bookmarks bar, then click it on the ERP page.'), 'info')">${icon('bolt')}<span>Copy RNP data</span></a>`
          : esc(t('loading the bookmark…'))}</li>
        <li>${esc(t('Open the ERP (logged in), click the “Copy RNP data” bookmark, choose the month, wait, then press Copy.'))}</li>
        <li>${esc(t('Paste it below and press Preview.'))}</li>
      </ol>
      ${errorHtml('rnpsync')}
      <div class="field"><label for="rnp-text">${esc(t('Pasted RNP data'))}</label>
        <textarea id="rnp-text" class="rnp-text" rows="3" spellcheck="false" placeholder="{&quot;kind&quot;:&quot;sales-pace-rnp&quot;, …}" oninput="ui.rnpText=this.value; ui.rnpPreview=null">${esc(ui.rnpText || '')}</textarea></div>
      <div class="button-row rnp-parts">
        <label class="check"><input type="checkbox" id="rnp-sales" ${parts.sales ? 'checked' : ''}> ${esc(t('Sales'))}</label>
        <label class="check"><input type="checkbox" id="rnp-leads" ${parts.leads ? 'checked' : ''}> ${esc(t('Leads'))}</label>
        <label class="check"><input type="checkbox" id="rnp-calls" ${parts.calls ? 'checked' : ''}> ${esc(t('Calls & call time'))}</label>
        <label class="check"><input type="checkbox" id="rnp-sellers" ${parts.sellers ? 'checked' : ''}> ${esc(t('Add missing sellers'))}</label>
        <label class="check"><input type="checkbox" id="rnp-teams" ${parts.teams ? 'checked' : ''}> ${esc(t('Update teams'))}</label>
      </div>
      <div class="button-row"><button type="button" class="btn btn-ghost" onclick="rnpPreview()" ${busy ? 'disabled' : ''}>${icon('eye')}<span>${esc(t('Preview'))}</span></button></div>
    </section>
    ${done}${preview}`;
}

function auditCard(){
  if (!data.auditLog.length) return `<section class="card">${cardHead('shield', esc(t('Audit log')))}<p>${esc(t('No changes recorded yet.'))}</p></section>`;
  const rows = data.auditLog.slice(0, 200).map(a => {
    const when = new Date(a.timestamp);
    const whenLabel = isNaN(when.getTime()) ? a.timestamp : `${shortDay(ymdOf(when))} ${when.getFullYear()}, ${pad(when.getHours())}:${pad(when.getMinutes())}`;
    const actor = String(a.actor || '');
    const actorHtml = actor.indexOf('admin:') === 0 ? `<span class="pill role-admin">${esc(t('Admin'))}</span>` : esc(actor.replace(/^seller:/, ''));
    return `
      <tr>
        <td class="date-cell">${esc(whenLabel)}</td>
        <td><strong>${esc(t(AUDIT_LABELS[a.action] || a.action))}</strong></td>
        <td class="clip" title="${esc(a.oldValue)}">${a.oldValue ? esc(a.oldValue) : '<span class="muted">—</span>'}</td>
        <td class="clip" title="${esc(a.newValue)}">${a.newValue ? esc(a.newValue) : '<span class="muted">—</span>'}</td>
        <td>${actorHtml}</td>
      </tr>`;
  }).join('');
  return `
    <section class="card" aria-label="${esc(t('Audit log'))}">
      ${cardHead('shield', esc(t('Audit log')), `<span class="kicker">${esc(t('{n} most recent, newest first', { n: Math.min(data.auditLog.length, 200) }))}</span>`)}
      <p>${esc(t('The “By” column is decided by the server from the login, so it can’t be faked from the browser.'))}</p>
      <div class="table-wrap tall" data-scroll="audit"><table>
        <thead><tr><th scope="col">${esc(t('When'))}</th><th scope="col">${esc(t('What'))}</th><th scope="col">${esc(t('Before'))}</th><th scope="col">${esc(t('After'))}</th><th scope="col">${esc(t('By'))}</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
    </section>`;
}

function appearanceCard(){
  const th = currentTheme();
  const opt = (id, label) => `
    <button type="button" class="theme-opt ${th === id ? 'sel' : ''}" onclick="setTheme('${id}')" aria-pressed="${th === id}">
      <span class="theme-swatch ${id}"></span><span>${esc(label)}</span>
    </button>`;
  const lopt = (id, label, sub) => `
    <button type="button" class="theme-opt lang-opt ${lang === id ? 'sel' : ''}" onclick="setLang('${id}')" aria-pressed="${lang === id}">
      <span class="lang-big">${id.toUpperCase()}</span><span>${esc(label)}</span><span class="muted">${esc(sub)}</span>
    </button>`;
  return `
    <section class="card" aria-label="${esc(t('Language'))}">
      ${cardHead('user', esc(t('Language')))}
      <p>${esc(t('Choose the language for this device. You can also switch with the UZ / EN button at the top.'))}</p>
      <div class="theme-grid">${lopt('en', 'English', 'English')}${lopt('uz', 'O‘zbekcha', 'Uzbek')}</div>
    </section>
    <section class="card" aria-label="${esc(t('Theme'))}">
      ${cardHead(th === 'dark' ? 'moon' : 'sun', esc(t('Theme')))}
      <div class="theme-grid">${opt('dark', t('Dark'))}${opt('light', t('Light'))}</div>
    </section>` + (typeof lookCardsHtml === 'function' ? lookCardsHtml() : '');
}

function accountCard(){
  return `
    <section class="card form-narrow" aria-label="${esc(t('Account'))}">
      ${cardHead('user', esc(t('Account')))}
      <p>${esc(t('Logged in as {name} ({role}). You stay logged in on this device for 7 days unless you log out.', { name: session.name, role: isAdmin() ? t('admin') : isLeader() ? t('team leader') : t('seller') }))}</p>
      ${errorHtml('pw')}
      <div class="field"><label for="pw-current">${esc(t('Current password'))}</label><input type="password" id="pw-current" autocomplete="current-password"></div>
      <div class="field"><label for="pw-new">${esc(t('New password'))}</label><input type="password" id="pw-new" autocomplete="new-password"></div>
      <div class="field"><label for="pw-confirm">${esc(t('Confirm new password'))}</label><input type="password" id="pw-confirm" autocomplete="new-password" onkeydown="if(event.key==='Enter')changePassword()"></div>
      <div class="button-row">
        <button type="button" class="btn" onclick="changePassword()" ${busy ? 'disabled' : ''}>${esc(pendingKey === 'pw' ? t('Saving…') : t('Change password'))}</button>
        <button type="button" class="btn btn-ghost" onclick="logOut()">${icon('logout')}<span>${esc(t('Log out'))}</span></button>
      </div>
    </section>`;
}
function demoCard(){
  return `
    <section class="card danger-zone form-narrow" aria-label="${esc(t('Demo data'))}">
      ${cardHead('refresh', esc(t('Demo data')))}
      <p>${esc(t('This is a demo: sample sellers, no Google Sheets. Changes stay in this browser. Reset to start again with a fresh sample team.'))}</p>
      <button type="button" class="btn btn-danger" onclick="confirmResetDemo()">${icon('refresh')}<span>${esc(t('Reset demo data'))}</span></button>
    </section>`;
}

/* ---------- modals ---------- */

function renderModal(){
  if (!modal) return '';
  let inner = '';
  if (modal.type === 'sale') inner = saleModalHtml();
  else if (modal.type === 'addSeller') inner = addSellerModalHtml();
  else if (modal.type === 'confirm') inner = confirmModalHtml();
  else if (modal.type === 'calendar') inner = calendarHtml();
  return `
    <div class="modal-layer" onclick="if(event.target===this)closeModal()">
      <div class="modal ${modal.type === 'calendar' ? 'modal-wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="modal-title">${inner}</div>
    </div>`;
}
function modalHead(title){
  return `<div class="modal-head"><h2 id="modal-title">${title}</h2><button type="button" class="icon-btn plain" onclick="closeModal()" aria-label="${esc(t('Close'))}">${icon('x')}</button></div>`;
}
function closeModal(){
  if (busy || !modal) return;
  modal = null;
  delete errors.modal;
  render();
}

function openSaleModal(seller, date){
  if (!session) return;
  if (!data.sellers.length && isAdmin()){ showToast(t('Add a seller first.'), 'error'); return; }
  let pre = typeof seller === 'string' ? seller : '';
  if (!pre && isManager() && route.name === 'seller' && sellerByName(route.params.name) && canManage(route.params.name)) pre = route.params.name;
  if (pre && !canManage(pre)) pre = '';
  const who = isAdmin() ? pre : isLeader() ? (pre || session.name) : session.name;
  modal = { type: 'sale', seller: who, cls: who ? defaultClass(who) : 'O', date: isDateStr(date || '') && date <= todayStr() ? date : '' };
  delete errors.modal;
  sidebarOpen = false;
  focusAfter = isAdmin() && !pre ? 'm-seller' : 'm-amount';
  render();
}
function modalSellerChange(v){
  if (!modal || modal.type !== 'sale') return;
  modal.seller = v;
  modal.cls = v ? defaultClass(v) : modal.cls;
  resetFields.add('m-class'); resetFields.add('m-product'); resetFields.add('m-payment');
  focusAfter = 'm-amount';
  render();
}
function saleModalHtml(){
  const admin = isManager();
  const today = todayStr();
  const seller = modal.seller;
  const month = currentMonthKey();
  let ctx = '';
  if (sellerByName(seller)){
    const snap = teamRisks()[seller];
    const pay = payFor(seller, month);
    ctx = `<p class="modal-context num">${esc(seller)}: ${esc(money(snap.stats.totalSold))}${snap.info.plan ? ' · ' + esc(t('{p}% of plan', { p: snap.stats.pctComplete.toFixed(0) })) : ''}${pay ? ' · ' + esc(t('pay so far {n}', { n: fmtShort(pay.total) })) : ''}</p>`;
  }
  return modalHead(esc(t('Add a sale'))) + `
    ${errorHtml('modal')}
    ${admin ? `<div class="field"><label for="m-seller">${esc(t('Seller'))}</label>${sellerSelect('m-seller', seller, '', t('Choose a seller…'), 'onchange="modalSellerChange(this.value)"')}</div>` : ''}
    ${ctx}
    <div class="field"><label for="m-amount">${esc(t("Amount (so'm)"))}</label><input type="text" inputmode="numeric" id="m-amount" class="amount-input" placeholder="${esc(t('e.g. {n}', { n: '5 000 000' }))}" autocomplete="off" oninput="formatThousandsLive(this)" onkeydown="if(event.key==='Enter')submitSaleModal()"></div>
    <div class="form-grid">
      <div class="field"><label for="m-class">${esc(t('Client class'))}</label>${classSelect('m-class', modal.cls)}</div>
      <div class="field"><label for="m-date">${esc(t('Date'))}</label><input type="date" id="m-date" value="${modal.date || today}" max="${today}"></div>
      ${saleExtraFields('m', seller)}
    </div>
    ${admin ? `<label class="check" style="margin-top:12px"><input type="checkbox" id="m-keep" ${ui.keepSaleOpen ? 'checked' : ''} onchange="ui.keepSaleOpen=this.checked"> ${esc(t('Keep open to add another sale'))}</label>` : ''}
    <div class="modal-actions">
      <button type="button" class="btn btn-ghost" onclick="closeModal()" ${busy ? 'disabled' : ''}>${esc(t('Cancel'))}</button>
      <button type="button" class="btn" id="m-save" onclick="submitSaleModal()" ${busy ? 'disabled' : ''}>${esc(pendingKey === 'modal' ? t('Saving…') : t('Save sale'))}</button>
    </div>`;
}

/* ---------- full calendar (opened from "Last 7 days") ---------- */

function openCalendar(name, date){
  if (!sellerByName(name)) return;
  const today = todayStr();
  const d = isDateStr(date || '') ? (date > today ? today : date) : today;
  modal = { type: 'calendar', seller: name, month: d.slice(0, 7), day: d };
  delete errors.modal;
  sidebarOpen = false;
  render();
}
function calMonth(n){
  if (!modal || modal.type !== 'calendar') return;
  const m = addMonths(modal.month, n);
  if (m > currentMonthKey() || m < firstMonth()) return;
  modal.month = m;
  modal.day = m === currentMonthKey() ? todayStr() : m + '-01';
  render();
}
function calDay(d){ if (modal && modal.type === 'calendar'){ modal.day = d; render(); } }
function calAddSale(){
  if (!modal || modal.type !== 'calendar') return;
  const name = modal.seller, d = modal.day;
  modal = null;
  openSaleModal(name, d);
}
function calLogDay(){
  if (!modal || modal.type !== 'calendar') return;
  const name = modal.seller, d = modal.day;
  modal = null;
  ui.activityDate[name] = d;
  if (isManager() && canManage(name) && (isAdmin() || name !== session.name)) navigate('seller', { name, tab: 'standards' });
  else navigate('standards');
}
function calendarHtml(){
  const name = modal.seller, month = modal.month;
  const today = todayStr();
  const mi = monthInfoFor(month);
  const dim = mi.daysInMonth;
  const s = sellerByName(name);
  const start = s ? s.startDate : '';
  const info = sellerInfo(name, month);
  const rest = info.restDow;
  const baseline = info.fullPlan > 0 ? info.fullPlan / (rest != null ? workDaysBetween(month, 1, dim, rest) : dim) : 0;
  const total = data.standards.length;
  const byDay = {};
  data.entries.forEach(e => { if (e.seller === name && e.date.startsWith(month)) (byDay[e.date] = byDay[e.date] || []).push(e); });
  const lead = (parseYmd(month + '-01').getDay() + 6) % 7; // weeks start on Monday
  const wd = [1, 2, 3, 4, 5, 6, 0].map(i => `<div class="cal-wd">${esc(WEEKDAYS[lang][i])}</div>`).join('');
  let cells = '';
  for (let i = 0; i < lead; i++) cells += '<div class="cal-blank"></div>';
  let sumSales = 0, sumMin = 0, salesDays = 0;
  for (let day = 1; day <= dim; day++){
    const d = month + '-' + pad(day);
    const list = byDay[d] || [];
    const amt = sumAmounts(list);
    const c = callMinutes(d, name);
    const met = data.standards.filter(std => { const r = findActivity(d, name, std.name); return r && r.value >= std.minPerDay; }).length;
    const logged = data.standards.some(std => !!findActivity(d, name, std.name));
    sumSales += amt; sumMin += c || 0; if (amt > 0) salesDays++;
    const future = d > today;
    const off = !!start && d < start;
    const isRest = isRestDate(d, rest);
    let cls = future ? 'future' : (off ? 'off' : (amt > 0 && (baseline === 0 || amt >= baseline) ? 'ok' : (isRest ? 'rest' : (d < today ? 'short' : ''))));
    if (isRest && future) cls += ' rest';
    if (d === modal.day) cls += ' sel';
    if (d === today) cls += ' today';
    const dot = total && logged ? `<span class="cd-dot ${met === total ? 'ok' : 'short'}" title="${esc(t('{m}/{n} reached', { m: met, n: total }))}"></span>` : '';
    cells += `<button type="button" class="cal-day ${cls}" ${future ? 'disabled' : `onclick="calDay('${d}')"`} aria-pressed="${d === modal.day}" aria-label="${esc(dayLabel(d))}: ${esc(money(amt))}${c !== null ? ', ' + esc(fmtHM(c)) : ''}">
      <span class="cd-top"><span class="cd-num">${day}</span>${dot}</span>
      <span class="cd-sales num">${amt ? (Math.round(amt / 1e5) / 10) : (isRest ? esc(t('rest')) : (future ? '' : '0'))}</span>
      <span class="cd-call num">${c !== null ? fmtHM(c) : ''}</span>
    </button>`;
  }
  // details of the chosen day
  const d = modal.day;
  const list = (byDay[d] || []).slice();
  const c = callMinutes(d, name);
  const canEdit = d <= today && canManage(name);
  const salesRows = list.length ? list.map(e => `<div class="cal-sale">${classPill(e.cls)}<span class="num">${esc(money(e.amount))}</span></div>`).join('') : `<p class="muted">${esc(t('No sales this day.'))}</p>`;
  const stdRows = data.standards.map(std => {
    const r = findActivity(d, name, std.name);
    return `<div class="cal-std"><span>${esc(std.name)}</span><span class="num ${r ? (r.value >= std.minPerDay ? 'ok' : 'short') : 'muted'}">${r ? r.value : '—'} / ${std.minPerDay}</span></div>`;
  }).join('');
  const first = firstMonth(), cur = currentMonthKey();
  return modalHead(esc(t('{name} · calendar', { name }))) + `
    <div class="cal-head">
      <button type="button" class="icon-btn" onclick="calMonth(-1)" ${month <= first ? 'disabled' : ''} aria-label="${esc(t('Previous month'))}">${icon('chevL')}</button>
      <div class="cal-title">${esc(monthLabel(month))}</div>
      <button type="button" class="icon-btn" onclick="calMonth(1)" ${month >= cur ? 'disabled' : ''} aria-label="${esc(t('Next month'))}">${icon('chevR')}</button>
    </div>
    <div class="cal-totals">
      <span>${esc(t('Sales'))} <strong class="num">${esc(money(sumSales))}</strong></span>
      <span>${esc(t('Call time'))} <strong class="num">${esc(fmtHM(sumMin))} ${esc(t('h'))}</strong></span>
      <span>${esc(t('Days with sales'))} <strong class="num">${salesDays}</strong></span>
    </div>
    <div class="cal-grid">${wd}${cells}</div>
    <p class="hint">${esc(t("Sales in mln so'm · call time in h:mm"))}${baseline ? ' · ' + esc(t('Green = at or above {n}/day (plan ÷ days in month)', { n: fmtShort(baseline) })) : ''}${start ? ' · ' + esc(t('Started {d}', { d: shortDay(start) })) : ''}</p>
    <div class="cal-detail">
      <div class="cal-detail-head"><strong>${esc(dayLabel(d))}${isRestDate(d, rest) ? ` <span class="pill plain rest-pill">${esc(t('Rest day'))}</span>` : ''}</strong><span class="num">${esc(money(sumAmounts(list)))}</span></div>
      <div class="cal-cols">
        <div><div class="kicker">${esc(t('Sales'))}</div>${salesRows}</div>
        <div>
          <div class="kicker">${esc(t('Call time'))}</div><div class="cal-callbig num">${c !== null ? esc(fmtHM(c)) + ' ' + esc(t('h')) : '<span class="muted">' + esc(t('Not logged')) + '</span>'}</div>
          ${stdRows ? `<div class="kicker" style="margin-top:10px">${esc(t('Daily standards'))}</div>${stdRows}` : ''}
        </div>
      </div>
      ${canEdit ? `<div class="modal-actions" style="justify-content:flex-start">
        <button type="button" class="btn btn-sm" onclick="calAddSale()">${icon('plus')}<span>${esc(t('Add sale on this day'))}</span></button>
        <button type="button" class="btn btn-sm btn-ghost" onclick="calLogDay()">${icon('check')}<span>${esc(t('Log standards & calls'))}</span></button>
      </div>` : ''}
    </div>`;
}

function openAddSeller(){
  modal = { type: 'addSeller' };
  delete errors.modal;
  focusAfter = 'm-name';
  render();
}
function toggleNewSellerLogin(on){ ui.newSellerLogin = !!on; render(); }
function addSellerModalHtml(){
  const login = ui.newSellerLogin;
  return modalHead(esc(t('Add a seller'))) + `
    ${errorHtml('modal')}
    <div class="field"><label for="m-name">${esc(t('Name'))}</label><input type="text" id="m-name" placeholder="${esc(t('e.g. {n}', { n: 'Aziz' }))}" autocomplete="off"></div>
    <div class="field"><label for="m-cat">${esc(t('Pay category'))}</label>
      <select id="m-cat">
        <option value="">${esc(t('Choose…'))}</option>
        <option value="C">${esc(t('C · Demo class (plan {n})', { n: fmtShort(defaultCatPlan('C')) }))}</option>
        <option value="OTHER">${esc(t('Other · G, O, A, B (plan {n})', { n: fmtShort(defaultCatPlan('OTHER')) }))}</option>
        <option value="later">${esc(t('Decide later'))}</option>
      </select>
    </div>
    <div class="field"><label for="m-start">${esc(t('Start date'))}</label><input type="date" id="m-start" value="${todayStr()}"></div>
    ${multiTeam() ? `<div class="field"><label for="m-team">${esc(t('Team'))}</label>${teamSelect('m-team', curTeam() === 'all' ? teamsList()[0].id : curTeam())}</div>` : ''}
    <div class="field"><label for="m-rest">${esc(t('Weekly rest day'))}</label>${restDaySelect('m-rest', null)}</div>
    <p class="hint" style="margin-top:-8px !important;margin-bottom:12px !important">${esc(t('The plan for the start month is prorated from this day. Clear it for someone who worked the whole month.'))}</p>
    <div class="field"><label for="m-new-target">${esc(t("Own plan (so'm, optional)"))}</label><input type="text" inputmode="numeric" id="m-new-target" class="amount-input" placeholder="${esc(t('Empty = category plan'))}" autocomplete="off" oninput="formatThousandsLive(this)"></div>
    <label class="check"><input type="checkbox" id="m-login" ${login ? 'checked' : ''} onchange="toggleNewSellerLogin(this.checked)"> ${esc(t('Create a login now'))}</label>
    ${login ? `
      <div class="form-grid" style="margin-top:12px">
        <div class="field"><label for="m-username">${esc(t('Username'))}</label><input type="text" id="m-username" autocomplete="off" autocapitalize="none" spellcheck="false"></div>
        <div class="field"><label for="m-password">${esc(t('Password'))}</label><input type="password" id="m-password" autocomplete="new-password" onkeydown="if(event.key==='Enter')submitAddSeller()"></div>
      </div>
      <p class="hint">${esc(t('Share the username and password with the seller. At least 4 characters.'))}</p>` : ''}
    <div class="modal-actions">
      <button type="button" class="btn btn-ghost" onclick="closeModal()" ${busy ? 'disabled' : ''}>${esc(t('Cancel'))}</button>
      <button type="button" class="btn" onclick="submitAddSeller()" ${busy ? 'disabled' : ''}>${esc(pendingKey === 'modal' ? t('Saving…') : t('Add seller'))}</button>
    </div>`;
}

function openConfirm(opts){
  modal = Object.assign({ type: 'confirm', confirmLabel: t('Confirm'), danger: false }, opts);
  delete errors.modal;
  focusAfter = 'm-confirm';
  render();
}
function confirmModalHtml(){
  return modalHead(esc(modal.title)) + `
    ${errorHtml('modal')}
    <p>${modal.html || esc(modal.text || '')}</p>
    <div class="modal-actions">
      <button type="button" class="btn btn-ghost" onclick="closeModal()" ${busy ? 'disabled' : ''}>${esc(t('Cancel'))}</button>
      <button type="button" class="btn ${modal.danger ? 'btn-danger-solid' : ''}" id="m-confirm" onclick="runConfirm()" ${busy ? 'disabled' : ''}>${esc(pendingKey === 'confirm' ? t('Working…') : modal.confirmLabel)}</button>
    </div>`;
}
function runConfirm(){ if (!modal || modal.type !== 'confirm' || busy) return; modal.run(); }

/* ---------- actions: sales ---------- */

function checkSale(key, seller, date, amount, cls){
  if (!seller) return fail(key, t('Choose a seller.'));
  if (!isDateStr(date)) return fail(key, t('Pick a date.'));
  if (date > todayStr()) return fail(key, t('Sales can’t be logged for a future date.'));
  if (!(amount > 0)) return fail(key, t('Enter an amount greater than 0.'));
  if (amount > AMOUNT_LIMIT) return fail(key, t('That amount is too large — check for extra zeros.'));
  if (CLASSES.indexOf(cls) === -1) return fail(key, t('Choose the client class: C, G, O, A or B.'));
  return true;
}
function whoText(seller){ return seller === session.name ? t('you') : seller; }

async function submitSaleModal(){
  if (busy || !modal || modal.type !== 'sale') return;
  const seller = isManager() ? val('m-seller') : session.name;
  const date = val('m-date');
  const amount = parseFormattedNumber(val('m-amount'));
  const cls = val('m-class');
  const product = val('m-product'), payment = val('m-payment');
  if (!checkSale('modal', seller, date, amount, cls)) return;
  const keep = isManager() && isChecked('m-keep');
  await runAction({ action: 'addEntry', seller, date, amount, cls, product, payment },
    t('Sale saved: {amount} ({cls}) for {who} on {date}.', { amount: money(amount), cls, who: whoText(seller), date: shortDay(date) }), {
      requestId: requestIdFor('sale-modal', [seller, date, amount, cls, product, payment].join('|')),
      requestKey: 'sale-modal', formKey: 'modal', pendingKey: 'modal',
      onSuccess: () => {
        if (keep && modal){ modal.seller = seller; modal.cls = cls; resetFields.add('m-amount'); focusAfter = 'm-amount'; }
        else modal = null;
      },
    });
}
async function submitSale(name){
  if (busy) return;
  const seller = canManage(name) ? name : session.name;
  const date = val('sale-date');
  const amount = parseFormattedNumber(val('sale-amount'));
  const cls = val('sale-class');
  const product = val('sale-product'), payment = val('sale-payment');
  if (!checkSale('sale', seller, date, amount, cls)) return;
  await runAction({ action: 'addEntry', seller, date, amount, cls, product, payment }, t('Sale saved: {amount} ({cls}) on {date}.', { amount: money(amount), cls, date: shortDay(date) }), {
    requestId: requestIdFor('sale', [seller, date, amount, cls, product, payment].join('|')),
    requestKey: 'sale', formKey: 'sale', pendingKey: 'sale',
    onSuccess: () => { resetFields.add('sale-amount'); focusAfter = 'sale-amount'; },
  });
}
async function submitQuickAdd(){
  if (busy) return;
  const seller = val('qa-seller');
  const date = val('qa-date');
  const amount = parseFormattedNumber(val('qa-amount'));
  const cls = val('qa-class');
  const product = val('qa-product'), payment = val('qa-payment');
  if (!checkSale('qa', seller, date, amount, cls)) return;
  await runAction({ action: 'addEntry', seller, date, amount, cls, product, payment }, t('Sale saved: {amount} ({cls}) for {who} on {date}.', { amount: money(amount), cls, who: seller, date: shortDay(date) }), {
    requestId: requestIdFor('qa', [seller, date, amount, cls, product, payment].join('|')),
    requestKey: 'qa', formKey: 'qa', pendingKey: 'qa',
    onSuccess: () => { resetFields.add('qa-amount'); focusAfter = 'qa-amount'; },
  });
}
async function submitBulk(){
  if (busy) return;
  const date = val('bulk-date');
  if (!isDateStr(date)) return fail('bulk', t('Pick a date.'));
  if (date > todayStr()) return fail('bulk', t('Sales can’t be logged for a future date.'));
  const rows = [];
  let tooBig = null;
  bulkInputs().forEach(el => {
    const amount = parseFormattedNumber(el.value);
    if (!(amount > 0)) return;
    const seller = el.getAttribute('data-seller');
    const i = el.getAttribute('data-i');
    const cls = val('bulk-cls-' + i);
    if (amount > AMOUNT_LIMIT) tooBig = seller;
    rows.push({ seller, amount, cls, product: val('bulk-pr-' + i), payment: val('bulk-pa-' + i) });
  });
  if (tooBig) return fail('bulk', tooBig + ': ' + t('That amount is too large — check for extra zeros.'));
  if (!rows.length) return fail('bulk', t('Enter at least one amount.'));
  if (rows.length > BULK_LIMIT) return fail('bulk', t('Too many rows in one save (max {n}).', { n: BULK_LIMIT }));
  const total = rows.reduce((s, r) => s + r.amount, 0);
  await runAction({ action: 'addEntriesBulk', date, rows }, t('Saved {n} · {total} on {date}.', { n: cnt(rows.length, '{n} sale', '{n} sales'), total: money(total), date: shortDay(date) }), {
    requestId: requestIdFor('bulk', date + JSON.stringify(rows)),
    requestKey: 'bulk', formKey: 'bulk', pendingKey: 'bulk',
    onSuccess: () => { bulkInputs().forEach(el => resetFields.add(el.id)); },
  });
}

function editEntry(id){ ui.editingEntryId = id; delete errors.entries; focusAfter = 'edit-entry-amount'; render(); }
function cancelEditEntry(){ ui.editingEntryId = null; delete errors.entries; render(); }
async function saveEntry(id){
  if (busy) return;
  const e = data.entries.find(x => x.id === id);
  if (!e) return fail('entries', t('That entry no longer exists. Refresh and try again.'));
  const amount = parseFormattedNumber(val('edit-entry-amount'));
  const date = val('edit-entry-date') || e.date;
  const sellerEl = document.getElementById('edit-entry-seller');
  const seller = sellerEl && sellerEl.value ? sellerEl.value : e.seller;
  const cls = val('edit-entry-cls');
  if (!checkSale('entries', seller, date, amount, cls)) return;
  const payload = { action: 'editEntry', id };
  if (amount !== e.amount) payload.amount = amount;
  if (date !== e.date) payload.date = date;
  if (seller !== e.seller) payload.seller = seller;
  if (cls !== e.cls) payload.cls = cls;
  const product = document.getElementById('edit-entry-product') ? val('edit-entry-product') : e.product;
  const payment = document.getElementById('edit-entry-payment') ? val('edit-entry-payment') : e.payment;
  if (product !== e.product) payload.product = product;
  if (payment !== e.payment) payload.payment = payment;
  if (Object.keys(payload).length === 2){ cancelEditEntry(); return; }
  await runAction(payload, seller !== e.seller ? t('Sale moved to {name}.', { name: seller }) : t('Sale updated.'), {
    formKey: 'entries', pendingKey: 'entry',
    onSuccess: () => { ui.editingEntryId = null; },
  });
}
function deleteEntry(id){
  const e = data.entries.find(x => x.id === id);
  if (!e) return;
  openConfirm({
    title: t('Delete this sale?'),
    html: `<strong class="num">${esc(money(e.amount))}</strong> · ${esc(dayLabel(e.date))}${isManager() ? ` · <strong>${esc(e.seller)}</strong>` : ''}. ${esc(t('This can’t be undone, but it stays in the audit log.'))}`,
    confirmLabel: t('Delete sale'), danger: true,
    run: () => runAction({ action: 'deleteEntry', id }, t('Sale deleted.'), {
      formKey: 'modal', pendingKey: 'confirm', closeModal: true,
      onSuccess: () => { if (ui.editingEntryId === id) ui.editingEntryId = null; },
    }),
  });
}

/* ---------- actions: standards activity ---------- */

async function submitActivity(name){
  if (busy) return;
  const date = ui.activityDate[name] || todayStr();
  if (date > todayStr()) return fail('act', t('Activity can’t be logged for a future date.'));
  const values = {};
  for (let idx = 0; idx < data.standards.length; idx++){
    const raw = val('act-' + idx).trim();
    if (raw === '') continue;
    const n = Number(raw);
    if (!isFinite(n) || n < 0) return fail('act', t('“{name}” must be a number, 0 or more.', { name: data.standards[idx].name }));
    if (n > 100000) return fail('act', t('“{name}” is too large.', { name: data.standards[idx].name }));
    values[data.standards[idx].name] = n;
  }
  const hRaw = val('call-h').trim(), mRaw = val('call-m').trim();
  let call = null;
  if (hRaw !== '' || mRaw !== ''){
    const h = hRaw === '' ? 0 : Number(hRaw), mm = mRaw === '' ? 0 : Number(mRaw);
    if (!Number.isInteger(h) || !Number.isInteger(mm) || h < 0 || mm < 0 || mm > 59) return fail('act', t('Call time: enter whole hours and 0–59 minutes.'));
    call = h * 60 + mm;
    if (call > 1440) return fail('act', t('Call time must be between 0:00 and 24:00.'));
  }
  const ltRaw = (val('lead-taken') || '').trim(), lcRaw = (val('lead-contacted') || '').trim();
  let leads = null;
  if (ltRaw !== '' || lcRaw !== ''){
    const lt = ltRaw === '' ? 0 : Number(ltRaw), lc = lcRaw === '' ? 0 : Number(lcRaw);
    if (!Number.isInteger(lt) || !Number.isInteger(lc) || lt < 0 || lc < 0) return fail('act', t('Leads must be whole numbers, 0 or more.'));
    leads = { taken: lt, contacted: lc };
  }
  if (!Object.keys(values).length && call === null && !leads) return fail('act', t('Enter at least one value.'));
  const payload = { action: 'logActivity', date, seller: name, values };
  if (call !== null) payload.callMinutes = call;
  if (leads){ payload.leadsTaken = leads.taken; payload.leadsContacted = leads.contacted; }
  await runAction(payload, t('Saved for {who} · {date}.', { who: isSeller() ? t('you') : name, date: shortDay(date) }), {
    requestId: requestIdFor('act|' + name, date + JSON.stringify(values) + '|' + call + '|' + JSON.stringify(leads)),
    requestKey: 'act|' + name, formKey: 'act', pendingKey: 'act',
  });
}

/* ---------- actions: sellers (admin) ---------- */

async function saveSellerPlan(name){
  if (busy) return;
  const cat = val('acct-cat');
  const raw = val('acct-plan').trim();
  const target = raw === '' ? 0 : parseFormattedNumber(raw);
  const start = val('acct-start').trim();
  if (target > AMOUNT_LIMIT) return fail('acct-plan', t('That plan is too large — check for extra zeros.'));
  if (start && !isDateStr(start)) return fail('acct-plan', t('Pick a valid start date.'));
  const payload = { action: 'updateSeller', name, category: cat, target };
  const s = sellerByName(name);
  if (start !== ((s && s.startDate) || '')) payload.startDate = start;
  const restRaw = val('acct-rest');
  const rest = restRaw === '' ? null : Number(restRaw);
  if (s && rest !== s.restDay) payload.restDay = rest == null ? '' : rest;
  const teamSel = document.getElementById('acct-team') ? val('acct-team') : '';
  if (s && teamSel && teamSel !== sellerTeam(s)) payload.team = teamSel;
  await runAction(payload, t('{name}: {cat}, plan {plan}.', { name, cat: catLabel(cat), plan: target ? fmt(target) : t('category default') }), {
    formKey: 'acct-plan', pendingKey: 'plan',
    onSuccess: () => { ['acct-plan', 'acct-cat', 'acct-start', 'acct-rest', 'acct-team'].forEach(id => resetFields.add(id)); },
  });
}
async function saveCategoryQuick(name){
  if (busy) return;
  const cat = val('ws-cat-quick');
  if (!cat) return fail('ws-cat', t('Choose the seller’s category: C or Other.'));
  await runAction({ action: 'updateSeller', name, category: cat }, t('{name} is now in {cat}.', { name, cat: catLabel(cat) }), { formKey: 'ws-cat', pendingKey: 'cat' });
}
async function saveSellerRole(name, on){
  if (busy) return;
  await runAction({ action: 'setLeader', name, leader: !!on }, on ? t('{name} is now a team leader.', { name }) : t('{name} is a seller again.', { name }), { formKey: 'acct-role', pendingKey: 'role' });
}
async function renameSeller(name){
  if (busy) return;
  const newName = val('acct-name').trim();
  if (!newName) return fail('acct-name', t('Enter the new name.'));
  if (newName === name) return fail('acct-name', t('That’s already the name.'));
  if (data.sellers.some(s => s.name.toLowerCase() === newName.toLowerCase() && s.name !== name)) return fail('acct-name', t('A seller with that name already exists.'));
  await runAction({ action: 'renameSeller', name, newName }, t('Renamed {a} to {b}.', { a: name, b: newName }), {
    formKey: 'acct-name', pendingKey: 'rename',
    onSuccess: () => { resetFields.add('acct-name'); if (ui.activityDate[name]) ui.activityDate[newName] = ui.activityDate[name]; },
    afterLoad: () => {
      route = { name: 'seller', params: { name: newName, tab: 'account' } };
      replaceHash(hrefFor('seller', route.params));
    },
  });
}
async function saveLogin(name){
  if (busy) return;
  const u = val('acct-username').trim();
  const p = val('acct-password');
  const p2 = val('acct-password2');
  if (!u) return fail('acct-login', t('Enter a username.'));
  if (p.length < 4) return fail('acct-login', t('Password must be at least {n} characters.', { n: 4 }));
  if (p !== p2) return fail('acct-login', t('Passwords don’t match.'));
  await runAction({ action: 'setSellerCredentials', name, username: u, password: p }, t('Login saved for {name}. Share the username and password with them.', { name }), {
    formKey: 'acct-login', pendingKey: 'login',
    onSuccess: () => { ['acct-username', 'acct-password', 'acct-password2'].forEach(id => resetFields.add(id)); },
  });
}
function removeLogin(name){
  openConfirm({
    title: t('Remove {name}’s login?', { name }),
    text: t('{name} is logged out everywhere and can’t log in until you create a new login. Their sales stay.', { name }),
    confirmLabel: t('Remove login'), danger: true,
    run: () => runAction({ action: 'setSellerCredentials', name, username: '' }, t('Login removed for {name}.', { name }), {
      formKey: 'modal', pendingKey: 'confirm', closeModal: true,
      onSuccess: () => { resetFields.add('acct-username'); },
    }),
  });
}
/* ---- deactivate / reactivate ---- */
function deactivateCard(s){
  const name = s.name;
  if (isDeactivated(s)){
    return `
    <section class="card" aria-label="${esc(t('Deactivated'))}">
      ${cardHead('pause', esc(t('Deactivated')), `<span class="pill off-pill">${esc(t('Last working day: {d}', { d: s.endDate ? shortDay(s.endDate) : '—' }))}</span>`)}
      <p>${esc(t('{name} is hidden from the team and can’t log in. Their sales and their pay up to the last working day stay on record.', { name }))}</p>
      <button type="button" class="btn" onclick="reactivateSeller(${jsArg(name)})" ${busy ? 'disabled' : ''}>${icon('refresh')}<span>${esc(pendingKey === 'react' ? t('Saving…') : t('Reactivate {name}', { name }))}</span></button>
    </section>`;
  }
  const today = todayStr();
  return `
    <section class="card" aria-label="${esc(t('Deactivate'))}">
      ${cardHead('pause', esc(t('Deactivate')))}
      <p>${esc(t('For someone who left. {name} disappears from the team, the sidebar and daily checks, and their login stops working. Sales stay on record; in the last month their plan counts only the days they worked. You can reactivate any time.', { name }))}</p>
      ${errorHtml('acct-deact')}
      <div class="form-grid form-narrow">
        <div class="field"><label for="acct-end">${esc(t('Last working day'))}</label><input type="date" id="acct-end" value="${today}" max="${today}" ${s.startDate ? `min="${s.startDate}"` : ''}></div>
        <div class="field"><button type="button" class="btn btn-danger" onclick="deactivateSeller(${jsArg(name)})" ${busy ? 'disabled' : ''}>${icon('pause')}<span>${esc(t('Deactivate {name}', { name }))}</span></button></div>
      </div>
    </section>`;
}
function deactivateSeller(name){
  const s = sellerByName(name);
  const end = val('acct-end') || todayStr();
  const today = todayStr();
  if (!isDateStr(end)) return fail('acct-deact', t('Invalid last working day.'));
  if (end > today) return fail('acct-deact', t('The last working day can’t be in the future.'));
  if (s && s.startDate && end < s.startDate) return fail('acct-deact', t('The last working day can’t be before the start date.'));
  delete errors['acct-deact'];
  openConfirm({
    title: t('Deactivate {name}?', { name }),
    text: t('Last working day: {d}. Their login stops working now. You can reactivate them later.', { d: shortDay(end) }),
    confirmLabel: t('Deactivate'), danger: true,
    run: () => runAction({ action: 'deactivateSeller', name, endDate: end }, t('{name} is deactivated.', { name }), {
      formKey: 'modal', pendingKey: 'confirm', closeModal: true,
    }),
  });
}
function reactivateSeller(name){
  openConfirm({
    title: t('Reactivate {name}?', { name }),
    text: t('{name} comes back to the team and can log in again with the same username and password.', { name }),
    confirmLabel: t('Reactivate'),
    run: () => runAction({ action: 'reactivateSeller', name }, t('{name} is active again.', { name }), {
      formKey: 'modal', pendingKey: 'confirm', closeModal: true,
    }),
  });
}
function deleteSeller(name){
  openConfirm({
    title: t('Remove {name} from the team?', { name }),
    text: t('Their past sales stay on record and still count toward the team total. Their login stops working immediately.'),
    confirmLabel: t('Remove seller'), danger: true,
    run: () => runAction({ action: 'deleteSeller', name }, t('Removed {name} from the team.', { name }), {
      formKey: 'modal', pendingKey: 'confirm', closeModal: true,
      afterLoad: () => { if (route.name === 'seller'){ route = { name: 'team', params: {} }; replaceHash(hrefFor('team')); } },
    }),
  });
}
async function submitAddSeller(){
  if (busy || !modal || modal.type !== 'addSeller') return;
  const name = val('m-name').trim();
  const catRaw = val('m-cat');
  const rawTarget = val('m-new-target').trim();
  const target = rawTarget === '' ? 0 : parseFormattedNumber(rawTarget);
  const withLogin = isChecked('m-login');
  const username = withLogin ? val('m-username').trim() : '';
  const password = withLogin ? val('m-password') : '';
  if (!name) return fail('modal', t('Enter a seller name.'));
  if (data.sellers.some(s => s.name.toLowerCase() === name.toLowerCase())) return fail('modal', t('A seller with that name already exists.'));
  if (!catRaw) return fail('modal', t('Choose a pay category, or “Decide later”.'));
  if (target > AMOUNT_LIMIT) return fail('modal', t('That plan is too large — check for extra zeros.'));
  if (withLogin && !username) return fail('modal', t('Enter a username, or untick “Create a login now”.'));
  if (withLogin && password.length < 4) return fail('modal', t('Password must be at least {n} characters.', { n: 4 }));
  const category = catRaw === 'later' ? '' : catRaw;
  const startDate = val('m-start').trim();
  if (startDate && !isDateStr(startDate)) return fail('modal', t('Pick a valid start date.'));
  const restDay = val('m-rest');
  const team = document.getElementById('m-team') ? val('m-team') : '';
  await runAction({ action: 'addSeller', name, category, target, username, password, startDate, restDay, team }, t('Added {name}.', { name }), {
    formKey: 'modal', pendingKey: 'modal', closeModal: true,
  });
}

/* ---------- actions: settings (admin) ---------- */

async function addStandard(){
  if (busy) return;
  const name = val('new-standard-name').trim();
  const unit = val('new-standard-unit').trim();
  const minRaw = val('new-standard-min').trim();
  const min = Number(minRaw);
  if (!name) return fail('std', t('Enter a standard name.'));
  if (minRaw === '' || !isFinite(min) || min < 0) return fail('std', t('Daily goal must be a number, 0 or greater.'));
  await runAction({ action: 'addStandard', name, unit, minPerDay: min }, t('Added “{name}”.', { name }), {
    formKey: 'std', pendingKey: 'std-add',
    onSuccess: () => { ['new-standard-name', 'new-standard-unit', 'new-standard-min'].forEach(id => resetFields.add(id)); },
  });
}
function editStandard(name){ ui.editingStandardName = name; delete errors.std; focusAfter = 'edit-standard-min'; render(); }
function cancelEditStandard(){ ui.editingStandardName = null; render(); }
async function saveStandard(name){
  if (busy) return;
  const unit = val('edit-standard-unit').trim();
  const minRaw = val('edit-standard-min').trim();
  const min = Number(minRaw);
  if (minRaw === '' || !isFinite(min) || min < 0) return fail('std', t('Daily goal must be a number, 0 or greater.'));
  await runAction({ action: 'updateStandard', name, unit, minPerDay: min }, t('Updated “{name}”.', { name }), {
    formKey: 'std', pendingKey: 'std', onSuccess: () => { ui.editingStandardName = null; },
  });
}
function deleteStandard(name){
  openConfirm({
    title: t('Delete “{name}”?', { name }),
    text: t('Sellers stop seeing this standard. Values already logged stay in the records.'),
    confirmLabel: t('Delete standard'), danger: true,
    run: () => runAction({ action: 'deleteStandard', name }, t('Deleted “{name}”.', { name }), { formKey: 'modal', pendingKey: 'confirm', closeModal: true }),
  });
}
async function changePassword(){
  if (busy) return;
  const cur = val('pw-current');
  const next = val('pw-new');
  const conf = val('pw-confirm');
  if (!cur) return fail('pw', t('Enter your current password.'));
  if (next.length < 4) return fail('pw', t('New password must be at least {n} characters.', { n: 4 }));
  if (next !== conf) return fail('pw', t('New passwords don’t match.'));
  await runAction({ action: 'changePassword', currentPassword: cur, newPassword: next }, t('Password changed. Other devices will need to log in again.'), {
    formKey: 'pw', pendingKey: 'pw',
    onSuccess: (res) => {
      if (res.token){ session.token = res.token; session.exp = res.exp; saveSession(session); }
      ['pw-current', 'pw-new', 'pw-confirm'].forEach(id => resetFields.add(id));
    },
  });
}
function confirmResetDemo(){
  if (!DEMO) return;
  openConfirm({
    title: t('Reset demo data?'),
    text: t('All demo changes are replaced with a fresh sample team, and you’ll be logged out.'),
    confirmLabel: t('Reset demo'), danger: true,
    run: resetDemo,
  });
}
function resetDemo(){
  if (!DEMO) return;
  window.SalesPaceDemo.reset();
  Object.keys(pendingRequests).forEach(k => delete pendingRequests[k]);
  endSession(null);
  authBanner = { type: 'success', text: t('Demo data reset to a fresh sample team. Log in with any demo account.') };
  ui.activityDate = {};
  ui.openRiskLevel = 'auto';
  ui.payDraft = null;
  afterLogin = null;
  navigate('login');
  load(true);
}

/* ---------- boot ---------- */

function init(){
  applyTheme(storeGet(THEME_KEY) === 'light' ? 'light' : 'dark');
  document.documentElement.setAttribute('lang', lang);
  renderToast();
  window.addEventListener('hashchange', onBrowserNav);
  window.addEventListener('popstate', onBrowserNav);
  document.addEventListener('click', onLinkClick);
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (modal) closeModal();
    else if (sidebarOpen) toggleSidebar(false);
  });
  if (!DEMO){
    document.addEventListener('visibilitychange', () => { if (!document.hidden && loaded) load(true); });
    setInterval(() => { if (!document.hidden) load(true); }, REFRESH_MS);
  }
  onRouteChange();
  load(false);
}
init();
