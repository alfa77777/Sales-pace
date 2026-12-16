/**
 * Sales Pace — Google Sheets backend
 *
 * SETUP / UPDATING
 * 1. Open your Google Sheet → Extensions → Apps Script.
 * 2. Replace everything in Code.gs with this file and save.
 * 3. Deploy → Manage deployments → ✏️ (edit) → Version: "New version" → Deploy.
 *    Saving alone does NOT update the live /exec URL.
 * 4. The /exec URL goes in ONE place now: index.html (window.SALES_PACE_SCRIPT_URL).
 *
 * TABS (created automatically when missing)
 *   Config    A1 "Monthly Plan", B1 = all teams' plan this month (kept in sync; PlanConfig is the source)
 *   Sellers   Name | Target | Username | PasswordHash | Salt | Category | StartDate | EndDate | RestDay | Team | Role | ErpName
 *             (Target = this seller's own plan, 0 = the category's default;
 *              Category = C or OTHER. Shown for reading — PlanConfig is the source;
 *              Role = "leader" for a team leader: sells, and manages their team's
 *              sales, leads and call time. Empty = seller;
 *              ErpName = the seller's full name in the ERP if it differs, for "Sync from RNP")
 *   Entries   Date | Seller | Amount | ID | Class | Product | Payment
 *             (Class: C, G, O, A or B; Product and Payment from the RNP lists)
 *   PlanConfig Month | Config   one JSON row per month that has its own pay rules:
 *             team plan, leader plan, C and OTHER plans + pay tiers, leader tiers,
 *             and each seller's category / own plan. A month without a row uses
 *             the latest earlier row, so past months keep the rules they had.
 *   Standards Name | Unit | MinPerDay
 *   Activity  Date | Seller | Standard | Value
 *   CallTime  Date | Seller | Minutes | Calls   (call time and number of calls per seller per day; sellers log
 *             their own, the admin can correct anyone's)
 *   Leads     Date | Seller | Taken | Contacted   (leads per seller per day, for RNP)
 *   RnpTotals Month | Seller | Sales | Calls | Products   (the ERP RNP's own month summary per seller,
 *             written by Sync from RNP. The ERP counts a student who paid on two days, or a number
 *             called on two days, once, so these differ from the sum of the daily cells.)
 *   Teams     Id | Name   (Sellers → Team holds the Id; team 1 always exists)
 *   Admin     Username | PasswordHash | Salt
 *   AuditLog  Timestamp | Action | RecordType | RecordId | OldValue | NewValue | Actor
 *   Never type passwords into the sheet — set them from the app.
 *
 * LOGIN / SESSIONS
 *   One "login" action for the admin and for sellers. On success the server
 *   returns a signed token (HMAC-SHA256, secret kept in Script Properties)
 *   that is valid for 7 days. Every write must carry that token, and the
 *   server — not the browser — decides who you are and what you may do.
 *   A token stops working early if that account's password is changed or
 *   reset, its login is removed, or the seller is deleted.
 *   To log EVERYONE out at once: Project Settings → Script Properties →
 *   delete SESSION_SECRET.
 *   Reading dashboard data (GET) stays public, by request. The audit log and
 *   seller usernames are only included for a valid admin token.
 *
 * ADMIN POWERS (server-enforced): plans and pay tables, sellers (add / rename /
 *   category / plan / login / delete), standards, bulk sale entry, and editing
 *   or deleting any seller's sales and daily activity. Every change lands in AuditLog with
 *   the admin's name as the actor.
 */

/* ---------- settings ---------- */

const SESSION_DAYS = 7;
const SESSION_MS = SESSION_DAYS * 24 * 60 * 60 * 1000;
const IDEMPOTENCY_TTL_SEC = 600;      // a retried request within 10 min is answered from cache
const MAX_AMOUNT = 1e12;              // anything above is almost certainly a typo
const MAX_ACTIVITY_VALUE = 100000;
const MAX_CALL_MINUTES = 24 * 60;
const MIN_PASSWORD = 4;
const AUDIT_CAP = 200;
const BAD_LOGIN = 'Incorrect username or password.';

const PUBLIC_ACTIONS = { login: true, setupAdmin: true };
const MAX_BULK_ROWS = 200;
const ADMIN_ACTIONS = {
  setPlan: true, savePayConfig: true, setLeader: true, syncRnp: true, setRaceGoal: true,
  addSeller: true, updateSeller: true, deactivateSeller: true, reactivateSeller: true, renameSeller: true, deleteSeller: true, setSellerCredentials: true,
  addStandard: true, updateStandard: true, deleteStandard: true,
  addTeam: true, renameTeam: true, deleteTeam: true, setTeamCars: true,
};

/* Client classes recorded on every sale. */
const SALE_CLASSES = ['C', 'G', 'O', 'A', 'B'];
/* Seller pay categories: C = demo-class clients, OTHER = G, O, A, B clients. */
const CATEGORIES = ['C', 'OTHER'];
const MAX_TIERS = 12;
/* RNP: what was sold and how it was paid (same lists as the Englify ERP RNP page). */
const PRODUCTS = ['Prepayment', "Bo'talog'im", "Jo'shqin", 'Uchqun', 'Math', 'Milliy sertifikat', "Speaking jo'shqin"];
const PAYMENTS = ['Payme', 'Click', 'Uzum_pay', 'Paynet', 'Octo', 'Open bank', 'Bank', 'Uzcard', 'Paylov', 'Uzum_nasiya', 'Alif mobile', 'Anor nasiya', 'Paylater', 'Variant', 'Yandex split', 'Tozamoliya'];
const MAX_LEADS = 100000;
const DEFAULT_TEAM = '1';
// Sellers whose ERP team is "Not Set": the ERP counts them in no team, so Sync from RNP
// puts them in this team (created when first needed) and it is left out of the weekly race.
const NO_TEAM_NAME = 'No team';
const NO_TEAM_NEW = 'new:no-team';
const MAX_TEAMS = 20;

/* Starting pay rules. The admin changes them in the app (Settings → Plans & pay). */
function payDefaults_() {
  return {
    teamPlan: 0,
    leaderPlan: 0, // 0 = same as the team plan
    categories: {
      C: { plan: 50000000, tiers: [
        { from: 0, fix: 1000000, pct: 4 }, { from: 40, fix: 1500000, pct: 5 }, { from: 70, fix: 2000000, pct: 6 },
        { from: 100, fix: 3000000, pct: 7 }, { from: 130, fix: 4000000, pct: 7 }] },
      OTHER: { plan: 100000000, tiers: [
        { from: 0, fix: 1000000, pct: 4 }, { from: 40, fix: 2000000, pct: 5 }, { from: 60, fix: 2500000, pct: 5.5 },
        { from: 80, fix: 3500000, pct: 6 }, { from: 100, fix: 4000000, pct: 7 }, { from: 120, fix: 4000000, pct: 8 },
        { from: 140, fix: 4000000, pct: 9 }] },
    },
    leader: { tiers: [
      { from: 0, pct: 1, bonus: 0 }, { from: 60, pct: 1.5, bonus: 0 }, { from: 80, pct: 1.8, bonus: 0 },
      { from: 100, pct: 2, bonus: 1000000 }] },
    sellers: {},
  };
}

/* ---------- sheet access ---------- */

function getSheet_(name) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(name);
  if (!sheet) sheet = ss.insertSheet(name);
  return sheet;
}
function ensureSheet_(name, header) {
  const sheet = getSheet_(name);
  if (sheet.getLastRow() === 0) sheet.appendRow(header);
  return sheet;
}
function ensureConfigSheet_() {
  const sheet = getSheet_('Config');
  if (!sheet.getRange('A1').getValue()) sheet.getRange('A1').setValue('Monthly Plan');
  return sheet;
}
/* Older sheets get the new column headers added in place. */
function ensureHeader_(sheet, col, title) {
  if (sheet.getRange(1, col).getValue() === '') sheet.getRange(1, col).setValue(title);
  return sheet;
}
function ensureSellersSheet_()   {
  const sh = ensureSheet_('Sellers', ['Name', 'Target', 'Username', 'PasswordHash', 'Salt', 'Category', 'StartDate', 'EndDate', 'RestDay']);
  ensureHeader_(sh, 6, 'Category');
  ensureHeader_(sh, 7, 'StartDate');
  // EndDate: last working day of a deactivated seller (empty = active).
  ensureHeader_(sh, 8, 'EndDate');
  // RestDay: weekly day off, 0 = Sunday … 6 = Saturday (empty = none).
  ensureHeader_(sh, 9, 'RestDay');
  // Team: the team's Id from the Teams tab (empty = the first team, "1").
  ensureHeader_(sh, 10, 'Team');
  // Role: "leader" = team leader (sells, plus manages their own team). Empty = seller.
  ensureHeader_(sh, 11, 'Role');
  // ErpName: this seller's full name in the ERP when it differs from Name (for "Sync from RNP").
  return ensureHeader_(sh, 12, 'ErpName');
}
/* Teams tab: Id, Name, Car. The first team (Id 1) always exists; it holds everyone
   who was on the team before teams were added. Car = the race car picture the
   Today page draws for the team (empty = picked by team order). */
function ensureTeamsSheet_() {
  const sh = ensureHeader_(ensureSheet_('Teams', ['Id', 'Name', 'Car']), 3, 'Car');
  if (sh.getLastRow() < 2) {
    const r = sh.getRange(2, 1, 1, 2);
    r.setNumberFormat('@');
    r.setValues([[DEFAULT_TEAM, 'Team 1']]);
  }
  return sh;
}
function readTeams_() {
  const sh = ensureTeamsSheet_();
  const out = [];
  sh.getRange(2, 1, sh.getLastRow() - 1, 3).getValues().forEach(function (r) {
    const id = String(r[0] === '' || r[0] == null ? '' : r[0]).replace(/\.0+$/, '').trim();
    if (id) out.push({ id: id, name: String(r[1] || '').trim() || ('Team ' + id), car: String(r[2] || '').trim() });
  });
  if (!out.some(function (t) { return t.id === DEFAULT_TEAM; })) out.unshift({ id: DEFAULT_TEAM, name: 'Team 1' });
  return out;
}
function teamCell_(v, teams) {
  const id = String(v === '' || v == null ? '' : v).replace(/\.0+$/, '').trim();
  return id && teams.some(function (t) { return t.id === id; }) ? id : DEFAULT_TEAM;
}
function ensureRnpTotalsSheet_() { return ensureSheet_('RnpTotals', ['Month', 'Seller', 'Sales', 'Calls', 'Products']); }
function ensureCallTimeSheet_()  { return ensureHeader_(ensureSheet_('CallTime', ['Date', 'Seller', 'Minutes', 'Calls']), 4, 'Calls'); }
function ensureEntriesSheet_()   {
  const sh = ensureHeader_(ensureSheet_('Entries', ['Date', 'Seller', 'Amount', 'ID', 'Class', 'Product', 'Payment']), 5, 'Class');
  ensureHeader_(sh, 6, 'Product');
  return ensureHeader_(sh, 7, 'Payment');
}
/* Leads per seller per day: taken (assigned) and contacted. */
function ensureLeadsSheet_()     { return ensureSheet_('Leads', ['Date', 'Seller', 'Taken', 'Contacted']); }
function validProduct_(v) { return PRODUCTS.indexOf(String(v)) !== -1; }
function validPayment_(v) { return PAYMENTS.indexOf(String(v)) !== -1; }
/* '' = not set; returns null when invalid. */
function saleExtra_(body) {
  const product = body.product == null ? '' : String(body.product);
  const payment = body.payment == null ? '' : String(body.payment);
  if (product && !validProduct_(product)) return { error: 'Choose a product from the list.' };
  if (payment && !validPayment_(payment)) return { error: 'Choose a payment method from the list.' };
  return { product: product, payment: payment };
}
function ensurePlanConfigSheet_() { return ensureSheet_('PlanConfig', ['Month', 'Config']); }
function ensureStandardsSheet_() { return ensureSheet_('Standards', ['Name', 'Unit', 'MinPerDay']); }
function ensureActivitySheet_()  { return ensureSheet_('Activity', ['Date', 'Seller', 'Standard', 'Value']); }
function ensureAdminSheet_()     { return ensureSheet_('Admin', ['Username', 'PasswordHash', 'Salt']); }
function ensureAuditLogSheet_()  { return ensureSheet_('AuditLog', ['Timestamp', 'Action', 'RecordType', 'RecordId', 'OldValue', 'NewValue', 'Actor']); }

/* Dates typed into the sheet are midnight in the SPREADSHEET's time zone, so
   read and compare them in that zone (it can differ from the script's). */
let TZ_CACHE_ = null;
function tz_() {
  if (TZ_CACHE_) return TZ_CACHE_;
  try { TZ_CACHE_ = SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone() || Session.getScriptTimeZone(); }
  catch (err) { TZ_CACHE_ = Session.getScriptTimeZone(); }
  return TZ_CACHE_;
}
function formatDate_(value) {
  if (value instanceof Date) return Utilities.formatDate(value, tz_(), 'yyyy-MM-dd');
  return String(value);
}
function dateOffsetStr_(days) {
  return Utilities.formatDate(new Date(Date.now() + days * 86400000), tz_(), 'yyyy-MM-dd');
}
function currentMonth_() { return dateOffsetStr_(0).slice(0, 7); }
function isValidMonth_(m) { return typeof m === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(m); }
function nextMonth_(m) {
  const p = m.split('-').map(Number);
  return p[1] === 12 ? (p[0] + 1) + '-01' : p[0] + '-' + String(p[1] + 1).padStart(2, '0');
}
function jsonOutput_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
function fail_(msg) { return jsonOutput_({ ok: false, error: msg }); }
function authFail_() { return jsonOutput_({ ok: false, error: 'Please log in again.', authError: true }); }

/* Row (1-indexed) whose column exactly matches value, skipping the header. -1 if none. */
function findRow_(sheet, col, value) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return -1;
  const values = sheet.getRange(2, col, lastRow - 1, 1).getValues();
  for (let i = 0; i < values.length; i++) {
    if (String(values[i][0]) === String(value)) return i + 2;
  }
  return -1;
}

/* Usernames are matched case-insensitively and ignoring surrounding spaces,
   so a phone that auto-capitalises "Aziz" still logs in as "aziz". */
function normUser_(u) { return String(u == null ? '' : u).trim().toLowerCase(); }
function findUsernameRow_(sheet, col, username) {
  const target = normUser_(username);
  if (!target) return -1;
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return -1;
  const values = sheet.getRange(2, col, lastRow - 1, 1).getValues();
  for (let i = 0; i < values.length; i++) {
    if (normUser_(values[i][0]) === target) return i + 2;
  }
  return -1;
}

/* ---------- validation ---------- */

function isNonEmptyString_(v) { return typeof v === 'string' && v.trim().length > 0; }
function isFiniteNumber_(v) {
  if (v === '' || v === null || v === undefined || typeof v === 'boolean') return false;
  const n = Number(v);
  return !isNaN(n) && isFinite(n);
}
function isPositiveNumber_(v) { return isFiniteNumber_(v) && Number(v) > 0; }
function isNonNegativeNumber_(v) { return isFiniteNumber_(v) && Number(v) >= 0; }
function isValidDateStr_(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const p = v.split('-').map(Number);
  const d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  return p[0] >= 2000 && d.getUTCFullYear() === p[0] && d.getUTCMonth() === p[1] - 1 && d.getUTCDate() === p[2];
}
/* Returns an error message, or null when the sale is valid. */
function validateSale_(date, amount) {
  if (!isValidDateStr_(date)) return 'Invalid date.';
  if (date > dateOffsetStr_(1)) return 'Sales can’t be logged for a future date.';
  if (!isPositiveNumber_(amount)) return 'Amount must be a number greater than 0.';
  if (Number(amount) > MAX_AMOUNT) return 'That amount is too large — check for extra zeros.';
  return null;
}
/* A deactivated seller can't get sales dated after their last working day. */
function afterEndError_(seller, date) {
  const sheet = ensureSellersSheet_();
  const row = findRow_(sheet, 1, seller);
  if (row === -1) return null;
  const end = cellDate_(sheet.getRange(row, 8).getValue());
  return end && date > end ? seller + ' was deactivated after ' + end + '. Sales after that day can’t be added.' : null;
}
const REST_DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/* '' = no rest day, else an integer 0–6. Returns null when invalid. */
function parseRestDay_(v) {
  if (v === '' || v == null) return '';
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= 6 ? n : null;
}
function restDayCell_(v) { const r = parseRestDay_(v); return r === null ? '' : r; }
function validateAmount_(amount) {
  if (!isPositiveNumber_(amount)) return 'Amount must be a number greater than 0.';
  if (Number(amount) > MAX_AMOUNT) return 'That amount is too large — check for extra zeros.';
  return null;
}
function validateTarget_(target) {
  if (!isNonNegativeNumber_(target)) return 'Plan must be a number, 0 or greater.';
  if (Number(target) > MAX_AMOUNT) return 'That plan is too large — check for extra zeros.';
  return null;
}
function validClass_(c) { return SALE_CLASSES.indexOf(String(c)) !== -1; }
function validCategory_(c) { return c === '' || CATEGORIES.indexOf(String(c)) !== -1; }

/* ---------- pay plans (versioned per month) ---------- */

function readPlanRows_() {
  const sheet = ensurePlanConfigSheet_();
  const out = [];
  const last = sheet.getLastRow();
  if (last < 2) return out;
  sheet.getRange(2, 1, last - 1, 2).getValues().forEach(function (r, i) {
    // Google Sheets turns a typed "2026-10" into a date; read either form back.
    const month = r[0] instanceof Date ? Utilities.formatDate(r[0], tz_(), 'yyyy-MM') : String(r[0] || '').trim();
    if (!month) return;
    let cfg = null;
    try { cfg = JSON.parse(String(r[1] || '')); } catch (err) { cfg = null; }
    if (cfg && typeof cfg === 'object') out.push({ month: month, config: cfg, row: i + 2 });
  });
  out.sort(function (a, b) { return a.month < b.month ? -1 : a.month > b.month ? 1 : 0; });
  return out;
}
/* Rules before anything was saved in PlanConfig: the defaults plus the old
   team plan (Config B1). Old per-seller "Target" values are NOT carried over:
   a seller's plan now comes from their category unless the admin sets an own plan.
   A Category already typed into the Sellers sheet is respected. */
function legacyBase_() {
  const cfg = payDefaults_();
  cfg.teamPlan = Number(ensureConfigSheet_().getRange('B1').getValue()) || 0;
  const sheet = ensureSellersSheet_();
  if (sheet.getLastRow() > 1) {
    sheet.getRange(2, 1, sheet.getLastRow() - 1, 6).getValues().forEach(function (row) {
      if (row[0] === '') return;
      const cat = CATEGORIES.indexOf(String(row[5])) !== -1 ? String(row[5]) : '';
      cfg.sellers[String(row[0])] = { cat: cat, plan: cat ? Number(row[1]) || 0 : 0 };
    });
  }
  return cfg;
}
function effectiveFrom_(rows, month) {
  let found = null;
  rows.forEach(function (r) { if (r.month <= month) found = r; });
  return found ? found.config : null;
}
/* Writes one PlanConfig row as plain text, so Sheets never turns "2026-10"
   into a date or touches the JSON. row = -1 appends. */
function writePlanRow_(sheet, row, month, cfg) {
  if (row === -1) row = sheet.getLastRow() + 1;
  const range = sheet.getRange(row, 1, 1, 2);
  range.setNumberFormat('@');
  range.setValues([[month, JSON.stringify(cfg)]]);
}
/* Change the rules of one month. The first change ever also pins the old
   rules as a base row, so months before it keep showing what they had. */
function updateMonthConfig_(month, mutate) {
  const sheet = ensurePlanConfigSheet_();
  let rows = readPlanRows_();
  if (!rows.length) {
    writePlanRow_(sheet, -1, '0000-00', legacyBase_());
    rows = readPlanRows_();
  }
  const existing = rows.filter(function (r) { return r.month === month; })[0];
  const cfg = JSON.parse(JSON.stringify(existing ? existing.config : (effectiveFrom_(rows, month) || legacyBase_())));
  if (!cfg.sellers || typeof cfg.sellers !== 'object') cfg.sellers = {};
  mutate(cfg);
  writePlanRow_(sheet, existing ? existing.row : -1, month, cfg);
  return cfg;
}
/* Returns an error message, or null. Normalises the tiers in place. */
function validateTiers_(tiers, kind) {
  if (!Array.isArray(tiers) || !tiers.length) return 'Each pay table needs at least one row.';
  if (tiers.length > MAX_TIERS) return 'A pay table can have at most ' + MAX_TIERS + ' rows.';
  for (let i = 0; i < tiers.length; i++) {
    const t = tiers[i] || {};
    if (!isNonNegativeNumber_(t.from) || Number(t.from) > 1000) return 'Each row needs a “from %” between 0 and 1000.';
    if (i === 0 && Number(t.from) !== 0) return 'The first row of each pay table must start at 0%.';
    if (i > 0 && Number(t.from) <= Number(tiers[i - 1].from)) return 'Rows must go up: each “from %” must be bigger than the one above.';
    if (!isNonNegativeNumber_(t.pct) || Number(t.pct) > 100) return 'Each % of sales must be between 0 and 100.';
    const money = kind === 'leader' ? t.bonus : t.fix;
    if (!isNonNegativeNumber_(money) || Number(money) > MAX_AMOUNT) return kind === 'leader' ? 'Each bonus must be 0 or more.' : 'Each fixed pay must be 0 or more.';
    tiers[i] = kind === 'leader'
      ? { from: Number(t.from), pct: Number(t.pct), bonus: Number(t.bonus) }
      : { from: Number(t.from), fix: Number(t.fix), pct: Number(t.pct) };
  }
  return null;
}
/* ---------- team plan: typed number, or the sum of selected sellers ----------
   cfg.teamMode = 'sum' → the team plan is the sum of cfg.teamSellers' plans for
   that month (prorated for mid-month starters, like the app does). Sales by
   sellers who are not selected show as "extra". Anything else = typed cfg.teamPlan. */
function isSumMode_(cfg) { return !!cfg && cfg.teamMode === 'sum'; }
/* Per-team settings inside one month's config. Team 1 keeps them at the top
   level (as before teams existed); every other team lives in cfg.teams[id]:
   { teamPlan, leaderPlan, teamMode, teamSellers, leader: { tiers } }.
   create = true makes the slot (for writing). */
function teamSlot_(cfg, teamId, create) {
  if (!teamId || teamId === DEFAULT_TEAM) return cfg;
  if (!cfg.teams || typeof cfg.teams !== 'object') { if (!create) return emptySlot_(cfg); cfg.teams = {}; }
  if (!cfg.teams[teamId]) { if (!create) return emptySlot_(cfg); cfg.teams[teamId] = emptySlot_(cfg); }
  return cfg.teams[teamId];
}
function emptySlot_(cfg) {
  const tiers = cfg && cfg.leader && Array.isArray(cfg.leader.tiers) ? cfg.leader.tiers : payDefaults_().leader.tiers;
  return { teamPlan: 0, leaderPlan: 0, teamMode: 'manual', teamSellers: [], leader: { tiers: JSON.parse(JSON.stringify(tiers)) } };
}
/* Every team slot in a config (for renames / removals). */
function eachSlot_(cfg, fn) {
  fn(cfg, DEFAULT_TEAM);
  if (cfg.teams && typeof cfg.teams === 'object') Object.keys(cfg.teams).forEach(function (id) { fn(cfg.teams[id], id); });
}
function daysInMonth_(month) {
  const p = month.split('-');
  return new Date(Number(p[0]), Number(p[1]), 0).getDate();
}
/* Same rule as planForMonth() in pace-lib.js: plan ÷ days in month × days worked
   (from the start date, up to the end date of a deactivated seller). */
function proratedPlan_(plan, month, startDate, endDate) {
  const dim = daysInMonth_(month);
  let from = 1, to = dim;
  if (startDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
    const sm = startDate.slice(0, 7);
    if (sm > month) return 0;
    if (sm === month) from = Math.max(1, Number(startDate.slice(8, 10)));
  }
  if (endDate && /^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    const em = endDate.slice(0, 7);
    if (em < month) return 0;
    if (em === month) to = Math.min(dim, Number(endDate.slice(8, 10)));
  }
  if (to < from) return 0;
  if (from === 1 && to === dim) return plan;
  return Math.round(plan * (to - from + 1) / dim);
}
/* Same rule as sellerPayInfo() in pace-lib.js. */
function sellerPlanIn_(cfg, name) {
  const a = (cfg && cfg.sellers && cfg.sellers[name]) || { cat: '', plan: 0 };
  if (Number(a.plan) > 0) return Number(a.plan);
  const c = cfg && cfg.categories && cfg.categories[a.cat];
  return c ? Number(c.plan) || 0 : 0;
}
function teamPlanIn_(cfg, month, dates, teamId) {
  const slot = teamSlot_(cfg, teamId, false);
  if (!isSumMode_(slot)) return Number(slot && slot.teamPlan) || 0;
  // Plan = ticked sellers who worked from the 1st of the month, without team
  // leaders (a leader's sales count for the team, their own plan doesn't).
  // Sellers who started later in the month are extra: no plan, sales shown apart.
  return planSellers_(slot.teamSellers || [], month, dates).reduce(function (sum, name) {
    if (dates.leader && dates.leader[name]) return sum;
    return sum + proratedPlan_(sellerPlanIn_(cfg, name), month, dates.start[name] || '', dates.end[name] || '');
  }, 0);
}
/* Ticked sellers who count for the team plan this month: started on or before the 1st. */
/* Deactivated sellers leave the plan from the month of their last working day. */
function planSellers_(names, month, dates) {
  const first = month + '-01';
  return names.filter(function (n) {
    const st = dates.start[n] || '';
    if (st && st > first) return false;
    const end = String(dates.end[n] || '');
    return !end || end.slice(0, 7) > month;
  });
}
/* { name: teamId } for every seller on the roster. */
function readSellerTeams_(teams) {
  const out = {};
  const sheet = ensureSellersSheet_();
  if (sheet.getLastRow() < 2) return out;
  sheet.getRange(2, 1, sheet.getLastRow() - 1, 10).getValues().forEach(function (row) {
    if (row[0] !== '') out[String(row[0])] = teamCell_(row[9], teams || readTeams_());
  });
  return out;
}
/* { start: {name: date}, end: {name: date} } for every seller on the roster. */
function readSellerDates_() {
  const out = { start: {}, end: {}, leader: {} };
  const sheet = ensureSellersSheet_();
  if (sheet.getLastRow() < 2) return out;
  sheet.getRange(2, 1, sheet.getLastRow() - 1, 11).getValues().forEach(function (row) {
    if (row[0] === '') return;
    out.start[String(row[0])] = cellDate_(row[6]);
    out.end[String(row[0])] = cellDate_(row[7]);
    if (isLeaderCell_(row[10])) out.leader[String(row[0])] = true;
  });
  return out;
}
function cellDate_(v) {
  const d = v === '' || v == null ? '' : formatDate_(v);
  return isValidDateStr_(d) ? d : '';
}
/* Keeps Config B1 equal to this month's plan of all teams together (handy when reading the sheet). */
function syncConfigPlan_() {
  const month = currentMonth_();
  const rows = readPlanRows_();
  const cfg = effectiveFrom_(rows, month) || legacyBase_();
  const dates = readSellerDates_();
  const total = readTeams_().reduce(function (s, t) { return s + teamPlanIn_(cfg, month, dates, t.id); }, 0);
  ensureConfigSheet_().getRange('B1').setValue(total);
}

/* Takes a seller out of every team's plan sum from this month on (and planned
   months). Past months keep their plan as it was. Returns true if any plan rules exist. */
function removeFromSums_(name) {
  const month = currentMonth_();
  const rows = readPlanRows_();
  const has = function (cfg) { let f = false; eachSlot_(cfg, function (sl) { if ((sl.teamSellers || []).indexOf(name) !== -1) f = true; }); return f; };
  const strip = function (cfg) { eachSlot_(cfg, function (sl) { if (Array.isArray(sl.teamSellers)) sl.teamSellers = sl.teamSellers.filter(function (n) { return n !== name; }); }); };
  const eff = effectiveFrom_(rows, month);
  if (eff && has(eff)) updateMonthConfig_(month, strip);
  const sheet = ensurePlanConfigSheet_();
  readPlanRows_().forEach(function (r) {
    if (r.month > month && has(r.config)) { strip(r.config); writePlanRow_(sheet, r.row, r.month, r.config); }
  });
  return rows.length > 0;
}

/* A seller's category / own plan applies from this month on, including any
   later month that already has its own rules (planned ahead). */
function setSellerAssignment_(name, cat, plan, session) {
  const month = currentMonth_();
  const value = { cat: cat, plan: Number(plan) || 0 };
  updateMonthConfig_(month, function (cfg) { cfg.sellers[name] = value; });
  const planSheet = ensurePlanConfigSheet_();
  readPlanRows_().forEach(function (r) {
    if (r.month <= month) return;
    if (!r.config.sellers || typeof r.config.sellers !== 'object') r.config.sellers = {};
    r.config.sellers[name] = value;
    writePlanRow_(planSheet, r.row, r.month, r.config);
  });
  const sheet = ensureSellersSheet_();
  const row = findRow_(sheet, 1, name);
  if (row !== -1) {
    sheet.getRange(row, 2).setValue(Number(plan) || 0);
    sheet.getRange(row, 6).setValue(cat);
  }
}

/* ---------- passwords ---------- */

function makeSalt_() { return Utilities.getUuid(); }
function hashPassword_(password, salt) {
  // Must stay byte-for-byte identical to the previous version, or existing passwords stop working.
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + ':' + password);
  return bytes.map(function (b) { return ((b < 0 ? b + 256 : b)).toString(16).padStart(2, '0'); }).join('');
}
function verifyPassword_(password, salt, hash) {
  if (!salt || !hash) return false;
  return safeEqual_(hashPassword_(String(password), String(salt)), String(hash));
}
function safeEqual_(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

/* ---------- session tokens ---------- */

function tokenSecret_() {
  const props = PropertiesService.getScriptProperties();
  let secret = props.getProperty('SESSION_SECRET');
  if (!secret) {
    secret = Utilities.getUuid() + Utilities.getUuid();
    props.setProperty('SESSION_SECRET', secret);
  }
  return secret;
}
function sign_(text) {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(text, tokenSecret_()));
}
/* The token carries a short fingerprint of the account's current salt, so a
   password change/reset (which writes a new salt) invalidates old tokens. */
function versionOf_(salt) { return String(salt || '').slice(0, 12); }
function makeToken_(role, name, salt, exp) {
  const payload = Utilities.base64EncodeWebSafe(JSON.stringify({ r: role, n: name, v: versionOf_(salt), e: exp }), Utilities.Charset.UTF_8);
  return payload + '.' + sign_(payload);
}
function verifyToken_(token) {
  if (typeof token !== 'string' || token.length > 4000) return null;
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  if (!safeEqual_(sign_(parts[0]), parts[1])) return null;
  let p;
  try {
    p = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0], Utilities.Charset.UTF_8)).getDataAsString('UTF-8'));
  } catch (err) { return null; }
  if (!p || typeof p.e !== 'number' || p.e < Date.now()) return null;
  if (p.r !== 'admin' && p.r !== 'seller') return null;
  return p;
}
/* Returns { role, name } for a valid token whose account still exists, else null. */
function readSession_(token) {
  const p = verifyToken_(token);
  if (!p) return null;
  if (p.r === 'admin') {
    const sheet = ensureAdminSheet_();
    const row = findRow_(sheet, 1, p.n);
    if (row === -1) return null;
    if (versionOf_(sheet.getRange(row, 3).getValue()) !== p.v) return null;
    return { role: 'admin', name: String(p.n) };
  }
  const sheet = ensureSellersSheet_();
  const row = findRow_(sheet, 1, p.n);
  if (row === -1) return null;
  const vals = sheet.getRange(row, 1, 1, 11).getValues()[0];
  if (!vals[2] || versionOf_(vals[4]) !== p.v) return null;
  if (cellDate_(vals[7])) return null; // deactivated: every open session stops at once
  const out = { role: 'seller', name: String(p.n) };
  // Team leaders: read on every request, so the admin's change applies at once.
  if (isLeaderCell_(vals[10])) out.leader = teamCell_(vals[9], readTeams_());
  return out;
}
function sessionResponse_(role, name, salt, extra) {
  const exp = Date.now() + SESSION_MS;
  const out = { ok: true, token: makeToken_(role, name, salt, exp), role: role, name: name, exp: exp };
  if (extra) Object.keys(extra).forEach(function (k) { out[k] = extra[k]; });
  return jsonOutput_(out);
}
function actor_(session) { return session ? (session.leader ? 'leader' : session.role) + ':' + session.name : 'system'; }
function isLeaderCell_(v) { return String(v || '').trim().toLowerCase() === 'leader'; }
/* Team of a seller by name ('' if unknown). */
function sellerTeamOf_(name) {
  const sheet = ensureSellersSheet_();
  const row = findRow_(sheet, 1, String(name || ''));
  if (row === -1) return '';
  return teamCell_(sheet.getRange(row, 10).getValue(), readTeams_());
}
/* May this session record/change data for this seller?
   Admin: anyone. Team leader: anyone in their own team. Seller: only themselves. */
function canActFor_(session, seller) {
  if (!session) return false;
  if (session.role === 'admin') return true;
  if (String(seller) === session.name) return true;
  return !!session.leader && sellerTeamOf_(seller) === session.leader;
}
/* Seller named in the request: sellers always act for themselves; admin and
   leaders name the seller (a leader defaults to themselves). */
function targetSeller_(body, session) {
  if (session.role === 'admin') return String(body.seller || '').trim();
  if (session.leader) return String(body.seller || '').trim() || session.name;
  return session.name;
}

/* ---------- audit log ---------- */

// Text that starts with = + - @ would be read by Sheets as a formula ("+12 sales…" → #ERROR!).
// A leading apostrophe keeps it plain text; Sheets hides it and getValues() doesn't return it.
function auditText_(v) {
  const t = String(v == null ? '' : v);
  return /^[=+\-@]/.test(t) ? "'" + t : t;
}
function logAudit_(action, recordType, recordId, oldValue, newValue, actor) {
  try {
    ensureAuditLogSheet_().appendRow([
      new Date(), action, recordType, auditText_(recordId),
      auditText_(oldValue), auditText_(newValue), auditText_(actor || 'unknown'),
    ]);
  } catch (err) {
    // Never let audit logging break the actual operation.
  }
}

/* ---------- idempotency (double-submit / retry protection) ---------- */

function withIdempotency_(clientRequestId, fn) {
  if (typeof clientRequestId !== 'string' || !clientRequestId || clientRequestId.length > 100) return fn();
  const cache = CacheService.getScriptCache();
  const key = 'req_' + clientRequestId;
  const cached = cache.get(key);
  if (cached) return ContentService.createTextOutput(cached).setMimeType(ContentService.MimeType.JSON);
  const result = fn();
  try { cache.put(key, result.getContent(), IDEMPOTENCY_TTL_SEC); } catch (err) { /* cache is best-effort */ }
  return result;
}

/* ---------- GET: read everything ---------- */

/* Guests see team plans only. In sum mode they also see WHO is in the plan
   (names are already on the public leaderboard), never anyone's own plan:
   the summed team plan comes precomputed per month in doGet's teamPlans. */
function publicSlot_(slot) {
  const sum = isSumMode_(slot);
  return { teamPlan: Number(slot.teamPlan) || 0, leaderPlan: 0, leader: { tiers: [] }, teamMode: sum ? 'sum' : 'manual', teamSellers: sum ? (slot.teamSellers || []).slice() : [] };
}
function publicConfig_(cfg) {
  const out = publicSlot_(cfg);
  out.categories = {}; out.sellers = {};
  if (cfg.teams && typeof cfg.teams === 'object') {
    out.teams = {};
    Object.keys(cfg.teams).forEach(function (id) { out.teams[id] = publicSlot_(cfg.teams[id]); });
  }
  return out;
}

function doGet(e) {
  const session = readSession_(e && e.parameter ? e.parameter.token : null);
  // Nothing about sales, sellers, teams or plans leaves the server without a
  // login: guests only learn whether an admin account exists (for first setup).
  if (!session) return jsonOutput_({ locked: true, adminExists: ensureAdminSheet_().getLastRow() > 1, me: null });
  const isAdmin = session.role === 'admin';

  const planRows = readPlanRows_();
  const payBase = planRows.length ? null : legacyBase_();
  const current = effectiveFrom_(planRows, currentMonth_()) || payBase || payDefaults_();
  const dates = { start: {}, end: {}, leader: {} };
  const teams = readTeams_();

  const sellers = [];
  const sellersSheet = ensureSellersSheet_();
  if (sellersSheet.getLastRow() > 1) {
    sellersSheet.getRange(2, 1, sellersSheet.getLastRow() - 1, 11).getValues().forEach(function (row) {
      if (row[0] === '') return;
      const a = (current.sellers || {})[String(row[0])] || { cat: '', plan: 0 };
      const s = { name: String(row[0]), hasLogin: !!row[2], team: teamCell_(row[9], teams) };
      if (isLeaderCell_(row[10])) { s.leader = true; dates.leader[s.name] = true; }
      dates.start[s.name] = cellDate_(row[6]);
      dates.end[s.name] = cellDate_(row[7]);
      // Deactivated sellers: everyone sees the month they left (to hide them
      // from later months); only logged-in users see the exact last day.
      if (dates.end[s.name]) s.endMonth = dates.end[s.name].slice(0, 7);
      if (session) {
        s.target = Number(a.plan) || 0; s.category = a.cat || '';
        s.startDate = dates.start[s.name];
        s.endDate = dates.end[s.name];
        s.restDay = restDayCell_(row[8]);
      }
      if (isAdmin) s.username = String(row[2] || '');
      sellers.push(s);
    });
  }

  const entries = [];
  const entriesSheet = ensureEntriesSheet_();
  if (entriesSheet.getLastRow() > 1) {
    entriesSheet.getRange(2, 1, entriesSheet.getLastRow() - 1, 7).getValues().forEach(function (row, i) {
      if (row[0] === '' || row[2] === '' || row[2] == null) return;
      const id = row[3] ? String(row[3]) : '__row' + (i + 2); // legacy rows without an ID
      const en = { id: id, date: formatDate_(row[0]), seller: String(row[1] || ''), amount: Number(row[2]) || 0, cls: validClass_(row[4]) ? String(row[4]) : '' };
      // Product and payment method are for logged-in users (RNP); the public board needs amounts only.
      if (session) { en.product = validProduct_(row[5]) ? String(row[5]) : ''; en.payment = validPayment_(row[6]) ? String(row[6]) : ''; }
      entries.push(en);
    });
  }

  const leads = [];
  const teamOfSeller = {};
  sellers.forEach(function (s) { teamOfSeller[s.name] = s.team; });
  if (session) {
    const leadSheet = ensureLeadsSheet_();
    if (leadSheet.getLastRow() > 1) {
      leadSheet.getRange(2, 1, leadSheet.getLastRow() - 1, 4).getValues().forEach(function (row) {
        if (row[0] === '' || row[1] === '') return;
        const ld = { date: formatDate_(row[0]), seller: String(row[1]), taken: Number(row[2]) || 0, contacted: Number(row[3]) || 0 };
        if (isAdmin || ld.seller === session.name || (session.leader && teamOfSeller[ld.seller] === session.leader)) leads.push(ld);
      });
    }
  }

  const standards = [];
  const standardsSheet = ensureStandardsSheet_();
  if (standardsSheet.getLastRow() > 1) {
    standardsSheet.getRange(2, 1, standardsSheet.getLastRow() - 1, 3).getValues().forEach(function (row) {
      if (row[0] !== '') standards.push({ name: String(row[0]), unit: String(row[1] || ''), minPerDay: Number(row[2]) || 0 });
    });
  }

  const activity = [];
  const activitySheet = ensureActivitySheet_();
  if (activitySheet.getLastRow() > 1) {
    activitySheet.getRange(2, 1, activitySheet.getLastRow() - 1, 4).getValues().forEach(function (row) {
      if (row[0] !== '' && row[1] !== '' && row[2] !== '') {
        activity.push({ date: formatDate_(row[0]), seller: String(row[1]), standard: String(row[2]), value: Number(row[3]) || 0 });
      }
    });
  }

  const calls = [];
  const callSheet = ensureCallTimeSheet_();
  if (callSheet.getLastRow() > 1) {
    callSheet.getRange(2, 1, callSheet.getLastRow() - 1, 4).getValues().forEach(function (row) {
      if (row[0] !== '' && row[1] !== '') calls.push({ date: formatDate_(row[0]), seller: String(row[1]), minutes: Number(row[2]) || 0, count: Number(row[3]) || 0 });
    });
  }

  // ERP month summaries (Sync from RNP): { month, seller, count, calls, prod: { product: count } }.
  const rnpTotals = [];
  const rtSheet = ensureRnpTotalsSheet_();
  if (rtSheet.getLastRow() > 1) {
    rtSheet.getRange(2, 1, rtSheet.getLastRow() - 1, 5).getValues().forEach(function (row) {
      if (row[0] === '' || row[1] === '') return;
      let prod = {};
      try { prod = JSON.parse(String(row[4] || '{}')) || {}; } catch (e) { prod = {}; }
      rnpTotals.push({ month: row[0] instanceof Date ? formatDate_(row[0]).slice(0, 7) : String(row[0]), seller: String(row[1]), count: Number(row[2]) || 0, calls: Number(row[3]) || 0, prod: prod });
    });
  }

  const auditLog = [];
  if (isAdmin) {
    const auditSheet = ensureAuditLogSheet_();
    const last = auditSheet.getLastRow();
    if (last > 1) {
      const start = Math.max(2, last - AUDIT_CAP + 1);
      auditSheet.getRange(start, 1, last - start + 1, 7).getValues().forEach(function (row) {
        auditLog.push({
          timestamp: row[0] instanceof Date ? row[0].toISOString() : String(row[0]),
          action: String(row[1]), recordType: String(row[2]), recordId: String(row[3]),
          oldValue: String(row[4]), newValue: String(row[5]), actor: String(row[6]),
        });
      });
      auditLog.reverse(); // newest first
    }
  }

  // Team plan per month where it is a sum of sellers' plans: from the first month
  // with sales up to next month. Guests need it (they never see sellers' plans).
  // Shape: { teamId: { 'YYYY-MM': plan } }.
  const teamPlans = {};
  const cur = currentMonth_();
  let first = cur;
  entries.forEach(function (en) { const m = en.date.slice(0, 7); if (m < first) first = m; });
  for (let m = first, n = 0; m <= nextMonth_(cur) && n < 120; m = nextMonth_(m), n++) {
    const cfg = effectiveFrom_(planRows, m) || payBase;
    teams.forEach(function (t) {
      if (!isSumMode_(teamSlot_(cfg, t.id, false))) return;
      (teamPlans[t.id] = teamPlans[t.id] || {})[m] = teamPlanIn_(cfg, m, dates, t.id);
    });
  }

  return jsonOutput_({
    plan: teamPlanIn_(current, cur, dates, DEFAULT_TEAM),
    teamPlans: teamPlans,
    teams: teams,
    sellers: sellers,
    entries: entries,
    standards: standards,
    activity: activity,
    calls: calls,
    rnpTotals: rnpTotals,
    leads: leads,
    products: PRODUCTS,
    payments: PAYMENTS,
    adminExists: ensureAdminSheet_().getLastRow() > 1,
    auditLog: auditLog,
    // Pay rules and seller categories are for logged-in team members only;
    // the public dashboard just needs each month's team plan.
    payConfigs: planRows.map(function (r) { return { month: r.month, config: session ? r.config : publicConfig_(r.config) }; }),
    payBase: payBase && !session ? publicConfig_(payBase) : payBase,
    me: session,
  });
}

/* ---------- POST: writes ---------- */

function doPost(e) {
  let body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return fail_('Malformed request.');
  }
  if (!body || typeof body !== 'object') return fail_('Malformed request.');
  const handler = ACTIONS[body.action];
  if (!handler) return fail_('Unknown action.');

  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
  } catch (err) {
    return fail_('The server is busy. Please try again in a moment.');
  }
  try {
    let session = null;
    if (!PUBLIC_ACTIONS[body.action]) {
      session = readSession_(body.token);
      if (!session) return authFail_();
      if (ADMIN_ACTIONS[body.action] && session.role !== 'admin') return fail_('Only the admin can do that.');
    }
    return withIdempotency_(body.clientRequestId, function () { return handler(body, session); });
  } catch (err) {
    return fail_('Server error: ' + String(err && err.message ? err.message : err));
  } finally {
    lock.releaseLock();
  }
}


/* ---------- Sync from RNP (admin) ----------
   The ERP RNP page is the source of truth for the sellers it lists. The admin
   copies one month of it with the "Copy RNP data" bookmark and pastes it into
   Settings → Sync from RNP. One request compares it with the sheet (dryRun) or
   applies it:
   - sellers the ERP has and Sales Pace doesn't (with sales that month) are added;
   - sellers whose ERP team differs are moved;
   - each day's sales get the same total AND the same number of sales as the ERP
     (one row per sale; a product sold n times is split using the day's payments);
   - leads and call time / number of calls per day are set to the ERP values.
   Sellers the ERP doesn't list are never touched. */
const MAX_SYNC_SELLERS = 150;
const UZ_DAYS = { yakshanba: 0, dushanba: 1, seshanba: 2, chorshanba: 3, payshanba: 4, juma: 5, shanba: 6 };
const EN_MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
function rnpNum_(v) { const n = Math.round(Number(v)); return isFinite(n) && n > 0 ? n : 0; }
/* ERP "21.Nov 2025" → "2025-11-21" ('' if unreadable). */
function rnpHireDate_(v) {
  const m = String(v || '').match(/^(\d{1,2})\.([A-Za-z]{3})\w*\s+(\d{4})$/);
  if (!m || !EN_MONTHS[m[2].toLowerCase()]) return '';
  const d = m[3] + '-' + ('0' + EN_MONTHS[m[2].toLowerCase()]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
  return isValidDateStr_(d) ? d : '';
}
function rnpRestDay_(v) { const k = String(v || '').trim().toLowerCase(); return UZ_DAYS.hasOwnProperty(k) ? UZ_DAYS[k] : ''; }
/* Split one product-day (sum over cnt sales) into cnt sales. Uses the day's
   payment amounts when cnt of them add up exactly; otherwise equal parts. */
function rnpSplit_(sum, cnt, pays) {
  cnt = Math.max(1, Math.min(cnt || 1, 50));
  const free = pays.filter(function (p) { return p.a > 0; });
  if (cnt === 1) {
    const q = free.filter(function (x) { return x.a === sum; })[0] || free.slice().sort(function (a, b) { return b.a - a.a; })[0];
    if (q) q.a -= Math.min(q.a, sum);
    return [{ amount: sum, pay: q ? q.k : '' }];
  }
  if (free.length >= cnt && free.length <= 16) {
    let hit = null;
    const pick = function (start, left, total, chosen) {
      if (hit) return;
      if (left === 0) { if (total === sum) hit = chosen.slice(); return; }
      for (let i = start; i <= free.length - left; i++) { chosen.push(free[i]); pick(i + 1, left - 1, total + free[i].a, chosen); chosen.pop(); }
    };
    pick(0, cnt, 0, []);
    if (hit) return hit.map(function (q) { const a = q.a; q.a = 0; return { amount: a, pay: q.k }; });
  }
  const main = free.slice().sort(function (a, b) { return b.a - a.a; })[0];
  if (main) main.a -= Math.min(main.a, sum);
  const part = Math.floor(sum / cnt / 100) * 100;
  const out = [];
  for (let i = 0; i < cnt; i++) out.push({ amount: i === cnt - 1 ? sum - part * (cnt - 1) : part, pay: main ? main.k : '' });
  return out;
}
// The ERP's month summary for one seller, cleaned: { cnt, calls, prod: { product: count } } or null.
function rnpTot_(t) {
  if (!t || typeof t !== 'object') return null;
  const prod = {};
  Object.keys(t.prod || {}).slice(0, 30).forEach(function (k) { const n = rnpNum_(t.prod[k]); if (n && validProduct_(k)) prod[k] = n; });
  return { cnt: rnpNum_(t.cnt), calls: rnpNum_(t.calls), prod: prod };
}
function rnpPlan_(body) {
  const month = String(body.month || '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return { error: 'Choose a month (YYYY-MM).' };
  const list = body.data && Array.isArray(body.data.sellers) ? body.data.sellers : null;
  if (!list || !list.length) return { error: 'Paste the data copied from the ERP first.' };
  if (list.length > MAX_SYNC_SELLERS) return { error: 'Too many sellers in the pasted data.' };
  const parts = body.parts || {};
  const doSales = parts.sales !== false, doLeads = parts.leads !== false, doCalls = parts.calls !== false;
  const doAdd = parts.sellers !== false, doMove = parts.teams !== false;
  const today = formatDate_(new Date());
  const inMonth = function (d) { return d.slice(0, 7) === month && d <= today; };
  const teams = readTeams_();
  const teamByName = {};
  teams.forEach(function (t) { teamByName[String(t.name).trim().toLowerCase()] = t.id; });

  // ERP name → Sales Pace seller (by Name, or by the ErpName column).
  const ssh = ensureSellersSheet_();
  const byKey = {}, teamOf = {};
  if (ssh.getLastRow() > 1) {
    ssh.getRange(2, 1, ssh.getLastRow() - 1, 12).getValues().forEach(function (r) {
      if (r[0] === '') return;
      const n = String(r[0]);
      byKey[n.trim().toLowerCase()] = n;
      teamOf[n] = teamCell_(r[9], teams);
      if (String(r[11] || '').trim()) byKey[String(r[11]).trim().toLowerCase()] = n;
    });
  }
  const matched = {}, unmatched = [], newSellers = [], moves = [], links = [];
  const noTeam = teamByName[NO_TEAM_NAME.toLowerCase()] || NO_TEAM_NEW;
  const erpTeamOf = function (x) {
    const tn = String(x && x.team || '').trim().toLowerCase();
    if (!tn || tn === 'not set') return noTeam;
    return teamByName[tn] || '';
  };
  // A seller kept under a short name ("Shaxboz") and never linked to the ERP: link them
  // to the one ERP seller with that first name instead of adding a duplicate.
  const hasErp = {};
  if (ssh.getLastRow() > 1) ssh.getRange(2, 1, ssh.getLastRow() - 1, 12).getValues().forEach(function (r) { if (r[0] !== '' && String(r[11] || '').trim()) hasErp[String(r[0])] = 1; });
  const exact = {};
  list.forEach(function (x) { const e = String(x && x.erp || '').trim().toLowerCase(); if (byKey[e]) exact[byKey[e]] = 1; });
  const first = function (n) { return String(n).trim().split(/\s+/)[0].toLowerCase(); };
  const firstCount = {};
  list.forEach(function (x) { const e = String(x && x.erp || '').trim(); if (e && !byKey[e.toLowerCase()]) firstCount[first(e)] = (firstCount[first(e)] || 0) + 1; });
  const shortOf = {};
  Object.keys(teamOf).forEach(function (n) {
    if (hasErp[n] || exact[n] || /\s/.test(n.trim())) return;
    const k = n.trim().toLowerCase();
    shortOf[k] = shortOf[k] ? '' : n; // '' = two sellers share the name: don't guess
  });
  const hasSales = function (days) {
    return Object.keys(days || {}).some(function (d) { return inMonth(d) && Object.keys((days[d] || {}).p || {}).some(function (k) { return rnpNum_((days[d].p[k] || [])[0]) > 0; }); });
  };
  list.forEach(function (x) {
    const erp = String(x && x.erp || '').trim();
    if (!erp) return;
    const days = x.days && typeof x.days === 'object' ? x.days : {};
    const cls = SALE_CLASSES.indexOf(String(x.cls || '')) !== -1 ? String(x.cls) : '';
    const erpTeam = erpTeamOf(x);
    let name = byKey[erp.toLowerCase()];
    if (!name && firstCount[first(erp)] === 1 && shortOf[first(erp)]) {
      name = shortOf[first(erp)];
      links.push({ name: name, erp: erp });
      if (doMove && erpTeam && teamOf[name] && erpTeam !== teamOf[name]) moves.push({ name: name, from: teamOf[name], to: erpTeam });
    } else if (!name) {
      // Not in Sales Pace: add them if they sold something this month.
      if (doAdd && hasSales(days) && erp.length <= 60) {
        newSellers.push({ name: erp, team: erpTeam || DEFAULT_TEAM, start: rnpHireDate_(x.hired), rest: rnpRestDay_(x.rest) });
        name = erp;
      } else { unmatched.push(erp); return; }
    } else if (doMove && erpTeam && teamOf[name] && erpTeam !== teamOf[name]) {
      moves.push({ name: name, from: teamOf[name], to: erpTeam });
    }
    matched[name] = { erp: erp, cls: cls, days: days, tot: rnpTot_(x.tot) };
  });

  // ---- sales: same total and same number of sales per seller per day ----
  const esh = ensureEntriesSheet_();
  const eRows = esh.getLastRow() > 1 ? esh.getRange(2, 1, esh.getLastRow() - 1, 7).getValues() : [];
  const sheetDays = {};
  eRows.forEach(function (r, i) {
    const name = String(r[1]); if (!matched[name]) return;
    const d = cellDate_(r[0]); if (!d || !inMonth(d)) return;
    (sheetDays[name + '|' + d] = sheetDays[name + '|' + d] || []).push({ i: i, amount: Number(r[2]) || 0, used: false });
  });
  const adds = [], dels = [], per = {};
  const bump = function (name, k, v) {
    const o = per[name] = per[name] || { name: name, erp: matched[name].erp, erpTotal: 0, sheetTotal: 0, erpCount: 0, sheetCount: 0, add: 0, del: 0 };
    o[k] += v;
  };
  if (doSales) Object.keys(matched).forEach(function (name) {
    const m = matched[name];
    const days = {};
    Object.keys(m.days).forEach(function (d) { if (isValidDateStr_(d) && inMonth(d)) days[d] = 1; });
    Object.keys(sheetDays).forEach(function (k) { if (k.indexOf(name + '|') === 0) days[k.slice(name.length + 1)] = 1; });
    Object.keys(days).sort().forEach(function (d) {
      const e = m.days[d] || {};
      const prods = [];
      Object.keys(e.p || {}).forEach(function (pk) {
        const sum = rnpNum_((e.p[pk] || [])[0]); const cnt = rnpNum_((e.p[pk] || [])[1]) || 1;
        if (sum) prods.push([pk, sum, cnt]);
      });
      prods.sort(function (a, b) { return b[1] - a[1]; });
      const rows = sheetDays[name + '|' + d] || [];
      const erpT = prods.reduce(function (s2, p) { return s2 + p[1]; }, 0);
      const erpN = prods.reduce(function (s2, p) { return s2 + p[2]; }, 0);
      const shT = rows.reduce(function (s2, r) { return s2 + r.amount; }, 0);
      bump(name, 'erpTotal', erpT); bump(name, 'sheetTotal', shT);
      bump(name, 'erpCount', erpN); bump(name, 'sheetCount', rows.length);
      if (erpT === shT && erpN === rows.length) return;
      // (Day cells count every payment; the month summary in RnpTotals is the ERP's own count.)
      // The ERP's sales for the day, one per sale; keep sheet rows with the same
      // amount (sellers' own entries keep their class), add the rest, remove leftovers.
      const pays = Object.keys(e.pay || {}).map(function (k) { return { k: k, a: rnpNum_(e.pay[k]) }; });
      prods.forEach(function (p) {
        rnpSplit_(p[1], p[2], pays).forEach(function (sale) {
          const hit = rows.find(function (r) { return !r.used && r.amount === sale.amount; });
          if (hit) { hit.used = true; return; }
          adds.push([d, name, sale.amount, Utilities.getUuid(), m.cls, validProduct_(p[0]) ? p[0] : '', validPayment_(sale.pay) ? sale.pay : '']);
          bump(name, 'add', sale.amount);
        });
      });
      rows.forEach(function (r) { if (!r.used) { dels.push(r.i); bump(name, 'del', r.amount); } });
    });
  });

  // ---- leads / call time: one row per seller per day, set to the ERP values ----
  const dayTable = function (sheet, valueOf, width) {
    const rows = sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, width).getValues() : [];
    const at = {};
    rows.forEach(function (r, i) { const d = cellDate_(r[0]); if (d) at[String(r[1]) + '|' + d] = i; });
    const set = [], add = [];
    Object.keys(matched).forEach(function (name) {
      const keys = {};
      Object.keys(matched[name].days).forEach(function (d) { if (isValidDateStr_(d) && inMonth(d)) keys[d] = 1; });
      Object.keys(at).forEach(function (k) { if (k.indexOf(name + '|') === 0 && inMonth(k.slice(name.length + 1))) keys[k.slice(name.length + 1)] = 1; });
      Object.keys(keys).forEach(function (d) {
        const v = valueOf(matched[name].days[d] || {});
        const i = at[name + '|' + d];
        if (i === undefined) { if (v.some(function (x) { return x > 0; })) add.push([d, name].concat(v)); return; }
        const old = rows[i].slice(2, 2 + v.length).map(function (x) { return Number(x) || 0; });
        if (old.join() !== v.join()) set.push({ i: i, v: v });
      });
    });
    return { sheet: sheet, set: set, add: add };
  };
  const leads = doLeads ? dayTable(ensureLeadsSheet_(), function (e) { return [rnpNum_(e.lt), rnpNum_(e.lc)]; }, 4) : null;
  const calls = doCalls ? dayTable(ensureCallTimeSheet_(), function (e) { return [Math.min(rnpNum_(e.min), MAX_CALL_MINUTES), rnpNum_(e.calls)]; }, 4) : null;

  return {
    month: month, matched: matched, unmatched: unmatched, newSellers: newSellers, moves: moves, links: links, teams: teams,
    adds: adds, dels: dels, eRows: eRows, esh: esh, leads: leads, calls: calls,
    per: Object.keys(per).map(function (k) { return per[k]; }).filter(function (o) { return o.add || o.del; })
  };
}
function rnpSummary_(p) {
  const tn = function (id) { if (id === NO_TEAM_NEW) return NO_TEAM_NAME; const t = p.teams.filter(function (x) { return x.id === id; })[0]; return t ? t.name : id; };
  return {
    month: p.month, sellers: Object.keys(p.matched).length, unmatched: p.unmatched,
    newSellers: p.newSellers.map(function (s) { return s.name + ' → ' + tn(s.team); }),
    moves: p.moves.map(function (m) { return m.name + ': ' + tn(m.from) + ' → ' + tn(m.to); }),
    links: p.links.map(function (l) { return l.name + ' = ' + l.erp; }),
    add: p.adds.length, addSum: p.adds.reduce(function (s, r) { return s + r[2]; }, 0),
    del: p.dels.length, delSum: p.dels.reduce(function (s, i) { return s + (Number(p.eRows[i][2]) || 0); }, 0),
    leads: p.leads ? p.leads.set.length + p.leads.add.length : 0,
    calls: p.calls ? p.calls.set.length + p.calls.add.length : 0,
    totals: Object.keys(p.matched).filter(function (n) { return p.matched[n].tot; }).length,
    perSeller: p.per
  };
}
function rnpApplyTable_(t, width) {
  if (!t) return;
  t.set.forEach(function (x) { t.sheet.getRange(x.i + 2, 3, 1, x.v.length).setValues([x.v]); });
  if (t.add.length) {
    const start = t.sheet.getLastRow() + 1;
    t.sheet.getRange(start, 1, t.add.length, 1).setNumberFormat('@');
    t.sheet.getRange(start, 1, t.add.length, width).setValues(t.add);
  }
}
// Replace this month's ERP summaries of the synced sellers.
function rnpApplyTotals_(p) {
  const names = Object.keys(p.matched).filter(function (n) { return p.matched[n].tot; });
  if (!names.length) return;
  const sh = ensureRnpTotalsSheet_();
  const set = {}; names.forEach(function (n) { set[n] = 1; });
  const old = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 5).getValues() : [];
  const monthOf = function (v) { return v instanceof Date ? formatDate_(v).slice(0, 7) : String(v); };
  const keep = old.filter(function (r) { return r[0] !== '' && !(monthOf(r[0]) === p.month && set[String(r[1])]); });
  const rows = keep.concat(names.map(function (n) { const t = p.matched[n].tot; return [p.month, n, t.cnt, t.calls, JSON.stringify(t.prod)]; }));
  sh.getRange(2, 1, rows.length, 1).setNumberFormat('@');
  sh.getRange(2, 1, rows.length, 5).setValues(rows);
  if (old.length > rows.length) sh.getRange(2 + rows.length, 1, old.length - rows.length, 5).setValues(old.slice(rows.length).map(function () { return ['', '', '', '', '']; }));
}
function rnpApplySellers_(p) {
  const sheet = ensureSellersSheet_();
  // Create the "No team" team when a seller needs it.
  const needs = p.newSellers.some(function (s) { return s.team === NO_TEAM_NEW; }) || p.moves.some(function (m) { return m.to === NO_TEAM_NEW; });
  if (needs) {
    const teams = readTeams_();
    let t = teams.filter(function (x) { return x.name.toLowerCase() === NO_TEAM_NAME.toLowerCase(); })[0];
    if (!t) {
      const id = String(teams.reduce(function (m, x) { return Math.max(m, Number(x.id) || 0); }, 0) + 1);
      const tsh = ensureTeamsSheet_();
      const r = tsh.getRange(tsh.getLastRow() + 1, 1, 1, 2); r.setNumberFormat('@'); r.setValues([[id, NO_TEAM_NAME]]);
      t = { id: id };
    }
    p.newSellers.forEach(function (s) { if (s.team === NO_TEAM_NEW) s.team = t.id; });
    p.moves.forEach(function (m) { if (m.to === NO_TEAM_NEW) m.to = t.id; });
  }
  p.links.forEach(function (l) {
    const row = findRow_(sheet, 1, l.name);
    if (row !== -1) sheet.getRange(row, 12).setValue(l.erp);
  });
  p.newSellers.forEach(function (s) {
    if (findRow_(sheet, 1, s.name) !== -1) return;
    sheet.appendRow([s.name, 0, '', '', '', 'OTHER', s.start, '', s.rest, s.team]);
    sheet.getRange(sheet.getLastRow(), 10).setNumberFormat('@').setValue(s.team);
    setSellerAssignment_(s.name, 'OTHER', 0, null);
  });
  p.moves.forEach(function (m) {
    const row = findRow_(sheet, 1, m.name);
    if (row === -1) return;
    sheet.getRange(row, 10).setNumberFormat('@').setValue(m.to);
    removeFromSums_(m.name); // the old team's plan no longer counts them
  });
}

const ACTIONS = {

  /* ---- auth ---- */

  login: function (body) {
    const username = String(body.username || '').trim();
    const password = String(body.password || '');
    if (!username || !password) return fail_('Enter your username and password.');

    const adminSheet = ensureAdminSheet_();
    const aRow = findUsernameRow_(adminSheet, 1, username);
    if (aRow !== -1) {
      const a = adminSheet.getRange(aRow, 1, 1, 3).getValues()[0];
      if (!verifyPassword_(password, a[2], a[1])) return fail_(BAD_LOGIN);
      return sessionResponse_('admin', String(a[0]), a[2]);
    }

    const sellersSheet = ensureSellersSheet_();
    const sRow = findUsernameRow_(sellersSheet, 3, username);
    if (sRow !== -1) {
      const s = sellersSheet.getRange(sRow, 1, 1, 8).getValues()[0];
      if (!verifyPassword_(password, s[4], s[3])) return fail_(BAD_LOGIN);
      if (cellDate_(s[7])) return fail_('This account is deactivated. Ask your team leader.');
      const lead = sellersSheet.getRange(sRow, 10, 1, 2).getValues()[0];
      const extra = { target: Number(s[1]) || 0 };
      if (isLeaderCell_(lead[1])) extra.leader = teamCell_(lead[0], readTeams_());
      return sessionResponse_('seller', String(s[0]), s[4], extra);
    }
    return fail_(BAD_LOGIN);
  },

  setupAdmin: function (body) {
    const sheet = ensureAdminSheet_();
    if (sheet.getLastRow() > 1) return fail_('An admin account already exists. Log in instead.');
    const username = String(body.username || '').trim();
    const password = String(body.password || '');
    if (!username) return fail_('Choose a username.');
    if (password.length < MIN_PASSWORD) return fail_('Password must be at least ' + MIN_PASSWORD + ' characters.');
    if (findUsernameRow_(ensureSellersSheet_(), 3, username) !== -1) return fail_('That username is already used by a seller.');
    const salt = makeSalt_();
    sheet.appendRow([username, hashPassword_(password, salt), salt]);
    logAudit_('adminSetup', 'Admin', username, '', 'account created', 'admin:' + username);
    return sessionResponse_('admin', username, salt);
  },

  changePassword: function (body, session) {
    const current = String(body.currentPassword || '');
    const next = String(body.newPassword || '');
    if (!current) return fail_('Enter your current password.');
    if (next.length < MIN_PASSWORD) return fail_('New password must be at least ' + MIN_PASSWORD + ' characters.');

    if (session.role === 'admin') {
      const sheet = ensureAdminSheet_();
      const row = findRow_(sheet, 1, session.name);
      if (row === -1) return authFail_();
      const a = sheet.getRange(row, 1, 1, 3).getValues()[0];
      if (!verifyPassword_(current, a[2], a[1])) return fail_('Current password is incorrect.');
      const salt = makeSalt_();
      sheet.getRange(row, 2, 1, 2).setValues([[hashPassword_(next, salt), salt]]);
      logAudit_('passwordChanged', 'Admin', session.name, '', '', actor_(session));
      return sessionResponse_('admin', session.name, salt);
    }

    const sheet = ensureSellersSheet_();
    const row = findRow_(sheet, 1, session.name);
    if (row === -1) return authFail_();
    const s = sheet.getRange(row, 1, 1, 5).getValues()[0];
    if (!verifyPassword_(current, s[4], s[3])) return fail_('Current password is incorrect.');
    const salt = makeSalt_();
    sheet.getRange(row, 4, 1, 2).setValues([[hashPassword_(next, salt), salt]]);
    logAudit_('passwordChanged', 'Seller', session.name, '', '', actor_(session));
    return sessionResponse_('seller', session.name, salt, { target: Number(s[1]) || 0 });
  },

  /* Admin: set or reset a seller's login. An empty username removes the login. */
  setSellerCredentials: function (body, session) {
    const sheet = ensureSellersSheet_();
    const row = findRow_(sheet, 1, body.name);
    if (row === -1) return fail_('Seller not found.');

    const username = String(body.username || '').trim();
    if (!username) {
      sheet.getRange(row, 3, 1, 3).setValues([['', '', '']]);
      logAudit_('sellerLoginRemoved', 'Seller', body.name, 'had login', 'login removed', actor_(session));
      return jsonOutput_({ ok: true });
    }
    const password = String(body.password || '');
    if (password.length < MIN_PASSWORD) return fail_('Password must be at least ' + MIN_PASSWORD + ' characters.');

    const taken = findUsernameRow_(sheet, 3, username);
    if (taken !== -1 && taken !== row) return fail_('That username is already taken.');
    if (findUsernameRow_(ensureAdminSheet_(), 1, username) !== -1) return fail_('That username is already taken.');

    const salt = makeSalt_();
    sheet.getRange(row, 3, 1, 3).setValues([[username, hashPassword_(password, salt), salt]]);
    logAudit_('sellerLoginSet', 'Seller', body.name, '', 'username: ' + username, actor_(session));
    return jsonOutput_({ ok: true });
  },

  /* ---- plan ---- */

  setPlan: function (body, session) {
    if (!isPositiveNumber_(body.plan)) return fail_('Plan must be a number greater than 0.');
    if (Number(body.plan) > MAX_AMOUNT) return fail_('That plan is too large — check for extra zeros.');
    const month = isValidMonth_(body.month) ? body.month : currentMonth_();
    if (month > nextMonth_(currentMonth_())) return fail_('You can plan at most one month ahead.');
    const teamId = body.team == null || body.team === '' ? DEFAULT_TEAM : String(body.team);
    if (!readTeams_().some(function (t) { return t.id === teamId; })) return fail_('Team not found.');
    let oldVal = 0;
    // A typed team plan means "manual": it replaces a sum-of-sellers plan for that month.
    updateMonthConfig_(month, function (cfg) {
      const slot = teamSlot_(cfg, teamId, true);
      oldVal = slot.teamPlan || 0; slot.teamPlan = Number(body.plan);
      if (isSumMode_(slot)) slot.teamMode = 'manual';
    });
    if (month === currentMonth_()) syncConfigPlan_();
    logAudit_('planChanged', 'Config', 'plan ' + month + (teamId === DEFAULT_TEAM ? '' : ' · team ' + teamId), oldVal, Number(body.plan), actor_(session));
    return jsonOutput_({ ok: true });
  },

  /* Admin: plans and pay tables for one month (that month onward, until a later month has its own). */
  savePayConfig: function (body, session) {
    const month = isValidMonth_(body.month) ? body.month : null;
    if (!month) return fail_('Choose a month.');
    if (month > nextMonth_(currentMonth_())) return fail_('You can plan at most one month ahead.');
    // Team plan, leader plan and leader table belong to one team; seller pay tables are for everyone.
    const teams = readTeams_();
    const teamId = body.team == null || body.team === '' ? DEFAULT_TEAM : String(body.team);
    const teamRow = teams.filter(function (t) { return t.id === teamId; })[0];
    if (!teamRow) return fail_('Team not found.');
    const leader = body.leaderPlan === '' || body.leaderPlan == null ? 0 : body.leaderPlan;
    // teamMode missing = an older app version: keep the month's current mode and selection.
    const hasMode = body.teamMode !== undefined && body.teamMode !== null;
    if (hasMode && body.teamMode !== 'sum' && body.teamMode !== 'manual') return fail_('Choose how the team plan is set.');
    const sumMode = hasMode && body.teamMode === 'sum';
    let picked = null;
    if (hasMode) {
      if (body.teamSellers != null && !Array.isArray(body.teamSellers)) return fail_('Choose the sellers for the team plan.');
      const roster = readSellerDates_().start;
      const teamOf = readSellerTeams_(teams);
      picked = [];
      const list = body.teamSellers || [];
      for (let i = 0; i < list.length; i++) {
        const n = String(list[i]);
        if (!Object.prototype.hasOwnProperty.call(roster, n)) return fail_('Unknown seller: ' + n + '.');
        if (teamOf[n] !== teamId) return fail_(n + ' is not in ' + teamRow.name + '.');
        if (picked.indexOf(n) === -1) picked.push(n);
      }
      if (sumMode && !picked.length) return fail_('Select at least one seller for the team plan.');
    }
    // In sum mode the typed plan is optional (kept for switching back); 0 / empty keeps the old one.
    let team = body.teamPlan;
    if (sumMode && !(isPositiveNumber_(team) && Number(team) <= MAX_AMOUNT)) team = null;
    else if (!isPositiveNumber_(team) || Number(team) > MAX_AMOUNT) return fail_('Team plan must be a number greater than 0.');
    if (!isNonNegativeNumber_(leader) || Number(leader) > MAX_AMOUNT) return fail_('Leader plan must be 0 or more.');
    const cats = body.categories || {};
    const clean = {};
    for (let i = 0; i < CATEGORIES.length; i++) {
      const k = CATEGORIES[i];
      const c = cats[k] || {};
      if (!isPositiveNumber_(c.plan) || Number(c.plan) > MAX_AMOUNT) return fail_('Each category plan must be a number greater than 0.');
      const tiers = Array.isArray(c.tiers) ? c.tiers.slice() : null;
      const err = validateTiers_(tiers, 'seller');
      if (err) return fail_(err);
      clean[k] = { plan: Number(c.plan), tiers: tiers };
    }
    const lt = body.leader && Array.isArray(body.leader.tiers) ? body.leader.tiers.slice() : null;
    const lerr = validateTiers_(lt, 'leader');
    if (lerr) return fail_(lerr);
    let slotSaved = null;
    updateMonthConfig_(month, function (cfg) {
      cfg.categories = clean;
      const slot = teamSlot_(cfg, teamId, true);
      if (team !== null) slot.teamPlan = Number(team);
      slot.leaderPlan = Number(leader);
      slot.leader = { tiers: lt };
      if (hasMode) { slot.teamMode = sumMode ? 'sum' : 'manual'; slot.teamSellers = picked; }
      slotSaved = JSON.parse(JSON.stringify(slot));
    });
    if (month === currentMonth_()) syncConfigPlan_();
    const teamText = (teams.length > 1 ? teamRow.name + ': ' : '') + (isSumMode_(slotSaved)
      ? 'team = sum of ' + slotSaved.teamSellers.length + ' sellers (' + slotSaved.teamSellers.join(', ') + ')'
      : 'team ' + Number(slotSaved.teamPlan));
    logAudit_('payPlanChanged', 'PlanConfig', month, '', teamText + ', C ' + clean.C.plan + ', OTHER ' + clean.OTHER.plan, actor_(session));
    return jsonOutput_({ ok: true });
  },

  /* ---- entries ---- */

  addEntry: function (body, session) {
    const seller = targetSeller_(body, session);
    if (!seller) return fail_('Choose a seller.');
    if (!canActFor_(session, seller)) return fail_('You can only add sales for your own team.');
    const err = validateSale_(body.date, body.amount);
    if (err) return fail_(err);
    const cls = body.cls == null || body.cls === '' ? '' : String(body.cls);
    if (cls && !validClass_(cls)) return fail_('Choose the client class: C, G, O, A or B.');
    if (findRow_(ensureSellersSheet_(), 1, seller) === -1) return fail_('Unknown seller.');
    const endErr = afterEndError_(seller, body.date);
    if (endErr) return fail_(endErr);
    const ex = saleExtra_(body);
    if (ex.error) return fail_(ex.error);

    const id = Utilities.getUuid();
    ensureEntriesSheet_().appendRow([body.date, seller, Number(body.amount), id, cls, ex.product, ex.payment]);
    logAudit_('saleCreated', 'Entry', id, '', seller + ' / ' + body.date + ' / ' + Number(body.amount) + (cls ? ' / ' + cls : '') + (ex.product ? ' / ' + ex.product : '') + (ex.payment ? ' / ' + ex.payment : ''), actor_(session));
    return jsonOutput_({ ok: true, id: id });
  },

  /* Change an entry's amount, date and (admin only) seller. Send only what changes. */
  editEntry: function (body, session) {
    const hasAmount = body.amount !== undefined && body.amount !== null;
    const hasDate = body.date !== undefined && body.date !== null;
    const hasSeller = body.seller !== undefined && body.seller !== null;
    const hasCls = body.cls !== undefined && body.cls !== null;
    const hasProduct = body.product !== undefined && body.product !== null;
    const hasPayment = body.payment !== undefined && body.payment !== null;
    if (!hasAmount && !hasDate && !hasSeller && !hasCls && !hasProduct && !hasPayment) return fail_('Nothing to change.');
    if (hasProduct && body.product !== '' && !validProduct_(body.product)) return fail_('Choose a product from the list.');
    if (hasPayment && body.payment !== '' && !validPayment_(body.payment)) return fail_('Choose a payment method from the list.');
    if (hasCls && !validClass_(body.cls)) return fail_('Choose the client class: C, G, O, A or B.');
    if (hasAmount) { const err = validateAmount_(body.amount); if (err) return fail_(err); }
    if (hasDate) {
      if (!isValidDateStr_(body.date)) return fail_('Invalid date.');
      if (body.date > dateOffsetStr_(1)) return fail_('Sales can’t be logged for a future date.');
    }
    const sheet = ensureEntriesSheet_();
    const row = findEntryRow_(sheet, body.id);
    if (row === -1) return fail_('That entry no longer exists. Refresh and try again.');
    const vals = sheet.getRange(row, 1, 1, 7).getValues()[0];
    if (!canActFor_(session, String(vals[1]))) return fail_(session.leader ? 'You can only edit sales of your own team.' : 'You can only edit your own entries.');

    let seller = String(vals[1]);
    if (hasSeller) {
      if (session.role !== 'admin' && !session.leader) return fail_('Only the admin can move a sale to another seller.');
      seller = String(body.seller).trim();
      if (!seller || findRow_(ensureSellersSheet_(), 1, seller) === -1) return fail_('Unknown seller.');
      if (!canActFor_(session, seller)) return fail_('You can only move sales within your own team.');
    }
    const date = hasDate ? body.date : formatDate_(vals[0]);
    if (hasDate || hasSeller) { const endErr = afterEndError_(seller, date); if (endErr) return fail_(endErr); }
    const amount = hasAmount ? Number(body.amount) : Number(vals[2]);
    const cls = hasCls ? String(body.cls) : String(vals[4] || '');
    const product = hasProduct ? String(body.product) : String(vals[5] || '');
    const payment = hasPayment ? String(body.payment) : String(vals[6] || '');
    sheet.getRange(row, 1, 1, 3).setValues([[date, seller, amount]]);
    sheet.getRange(row, 5, 1, 3).setValues([[cls, product, payment]]);
    const tail = function (c, pr, pa) { return (c ? ' / ' + c : '') + (pr ? ' / ' + pr : '') + (pa ? ' / ' + pa : ''); };
    logAudit_('saleEdited', 'Entry', body.id,
      vals[1] + ' / ' + formatDate_(vals[0]) + ' / ' + vals[2] + tail(vals[4], vals[5], vals[6]),
      seller + ' / ' + date + ' / ' + amount + tail(cls, product, payment), actor_(session));
    return jsonOutput_({ ok: true });
  },

  /* Admin: add several sales for one date in a single request.
     body.rows = [{ seller, amount }, ...]. All rows are checked before anything is written. */
  addEntriesBulk: function (body, session) {
    if (session.role !== 'admin' && !session.leader) return fail_('Only the admin can do that.');
    const err = isValidDateStr_(body.date) ? null : 'Invalid date.';
    if (err) return fail_(err);
    if (body.date > dateOffsetStr_(1)) return fail_('Sales can’t be logged for a future date.');
    if (!Array.isArray(body.rows) || !body.rows.length) return fail_('Enter at least one amount.');
    if (body.rows.length > MAX_BULK_ROWS) return fail_('Too many rows in one save (max ' + MAX_BULK_ROWS + ').');

    const sellersSheet = ensureSellersSheet_();
    const seen = {};
    for (let i = 0; i < body.rows.length; i++) {
      const r = body.rows[i] || {};
      const seller = String(r.seller || '').trim();
      if (!seller || findRow_(sellersSheet, 1, seller) === -1) return fail_('Unknown seller: ' + (seller || '(blank)') + '.');
      if (seen[seller]) return fail_(seller + ' appears twice. Combine the amounts into one row.');
      if (!canActFor_(session, seller)) return fail_(seller + ' is not in your team.');
      const endErr = afterEndError_(seller, body.date);
      if (endErr) return fail_(endErr);
      seen[seller] = true;
      const aErr = validateAmount_(r.amount);
      if (aErr) return fail_(seller + ': ' + aErr);
      if (r.cls != null && r.cls !== '' && !validClass_(r.cls)) return fail_(seller + ': choose the client class: C, G, O, A or B.');
      const ex = saleExtra_(r);
      if (ex.error) return fail_(seller + ': ' + ex.error.charAt(0).toLowerCase() + ex.error.slice(1));
    }
    const sheet = ensureEntriesSheet_();
    const ids = [];
    body.rows.forEach(function (r) {
      const id = Utilities.getUuid();
      const seller = String(r.seller).trim();
      const cls = r.cls ? String(r.cls) : '';
      const ex = saleExtra_(r);
      sheet.appendRow([body.date, seller, Number(r.amount), id, cls, ex.product, ex.payment]);
      logAudit_('saleCreated', 'Entry', id, '', seller + ' / ' + body.date + ' / ' + Number(r.amount) + (cls ? ' / ' + cls : '') + ' (bulk)', actor_(session));
      ids.push(id);
    });
    return jsonOutput_({ ok: true, ids: ids, count: ids.length });
  },

  deleteEntry: function (body, session) {
    const sheet = ensureEntriesSheet_();
    const row = findEntryRow_(sheet, body.id);
    if (row === -1) return fail_('That entry no longer exists. Refresh and try again.');
    const vals = sheet.getRange(row, 1, 1, 4).getValues()[0];
    if (!canActFor_(session, String(vals[1]))) return fail_(session.leader ? 'You can only delete sales of your own team.' : 'You can only delete your own entries.');
    sheet.deleteRow(row);
    logAudit_('saleDeleted', 'Entry', body.id, vals[1] + ' / ' + formatDate_(vals[0]) + ' / ' + vals[2], '', actor_(session));
    return jsonOutput_({ ok: true });
  },

  /* ---- sellers ---- */

  /* Admin: add a seller. Username + password are optional; if given, the login is created too. */
  addSeller: function (body, session) {
    const name = String(body.name || '').trim();
    if (!name) return fail_('Name is required.');
    const target = body.target === '' || body.target === undefined || body.target === null ? 0 : body.target;
    const err = validateTarget_(target);
    if (err) return fail_(err);
    const cat = body.category == null ? '' : String(body.category);
    if (!validCategory_(cat)) return fail_('Choose the seller’s category: C or Other.');
    const start = body.startDate == null ? '' : String(body.startDate);
    if (start && !isValidDateStr_(start)) return fail_('Invalid start date.');
    const rest = parseRestDay_(body.restDay);
    if (rest === null) return fail_('Choose a rest day from Sunday to Saturday.');
    const teams = readTeams_();
    const teamId = body.team == null || body.team === '' ? DEFAULT_TEAM : String(body.team);
    const teamRow = teams.filter(function (t) { return t.id === teamId; })[0];
    if (!teamRow) return fail_('Team not found.');
    const sheet = ensureSellersSheet_();
    if (findRow_(sheet, 1, name) !== -1) return fail_('A seller with that name already exists.');

    const username = String(body.username || '').trim();
    let login = ['', '', ''];
    if (username) {
      const password = String(body.password || '');
      if (password.length < MIN_PASSWORD) return fail_('Password must be at least ' + MIN_PASSWORD + ' characters.');
      if (findUsernameRow_(sheet, 3, username) !== -1 || findUsernameRow_(ensureAdminSheet_(), 1, username) !== -1) {
        return fail_('That username is already taken.');
      }
      const salt = makeSalt_();
      login = [username, hashPassword_(password, salt), salt];
    }
    sheet.appendRow([name, Number(target) || 0].concat(login, [cat, start, '', rest, teamId]));
    sheet.getRange(sheet.getLastRow(), 10).setNumberFormat('@').setValue(teamId);
    setSellerAssignment_(name, cat, target, session);
    logAudit_('sellerCreated', 'Seller', name, '', (teams.length > 1 ? 'team: ' + teamRow.name + ', ' : '') + 'category: ' + (cat || '—') + ', own plan: ' + (Number(target) || 'default') + (start ? ', starts ' + start : '') + (rest !== '' ? ', rests ' + REST_DAY_NAMES[rest] : '') + (username ? ', username: ' + username : ''), actor_(session));
    return jsonOutput_({ ok: true });
  },

  /* Admin: rename a seller everywhere (roster, sales, activity). Their old
     session ends; they log in again with the same username. */
  renameSeller: function (body, session) {
    const oldName = String(body.name || '').trim();
    const newName = String(body.newName || '').trim();
    if (!newName) return fail_('Enter the new name.');
    if (newName === oldName) return fail_('That’s already the name.');
    const sheet = ensureSellersSheet_();
    const row = findRow_(sheet, 1, oldName);
    if (row === -1) return fail_('Seller not found.');
    if (findRow_(sheet, 1, newName) !== -1) return fail_('A seller with that name already exists.');
    sheet.getRange(row, 1).setValue(newName);

    let moved = 0;
    [[ensureEntriesSheet_(), 2], [ensureActivitySheet_(), 2], [ensureCallTimeSheet_(), 2], [ensureLeadsSheet_(), 2], [ensureRnpTotalsSheet_(), 2]].forEach(function (pair) {
      const sh = pair[0], col = pair[1];
      const last = sh.getLastRow();
      if (last < 2) return;
      const vals = sh.getRange(2, col, last - 1, 1).getValues();
      for (let i = 0; i < vals.length; i++) {
        if (String(vals[i][0]) === oldName) { sh.getRange(i + 2, col).setValue(newName); moved++; }
      }
    });
    const planSheet = ensurePlanConfigSheet_();
    readPlanRows_().forEach(function (r) {
      let changed = false;
      if (r.config.sellers && Object.prototype.hasOwnProperty.call(r.config.sellers, oldName)) {
        r.config.sellers[newName] = r.config.sellers[oldName];
        delete r.config.sellers[oldName];
        changed = true;
      }
      eachSlot_(r.config, function (slot) {
        const ts = Array.isArray(slot.teamSellers) ? slot.teamSellers : [];
        if (ts.indexOf(oldName) !== -1) {
          slot.teamSellers = ts.map(function (n) { return n === oldName ? newName : n; });
          changed = true;
        }
      });
      if (changed) writePlanRow_(planSheet, r.row, r.month, r.config);
    });
    logAudit_('sellerRenamed', 'Seller', newName, oldName, newName + ' (' + moved + ' records updated)', actor_(session));
    return jsonOutput_({ ok: true, updated: moved });
  },

  /* Admin: compare one month of ERP RNP data with the sheet (dryRun) or apply it.
     Sales are written in one block: rows that no longer match are dropped and the
     new ones added at the end. One audit line per sync. */
  syncRnp: function (body, session) {
    const p = rnpPlan_(body);
    if (p.error) return fail_(p.error);
    const sum = rnpSummary_(p);
    if (body.dryRun === true || body.dryRun === 'true') return jsonOutput_({ ok: true, dryRun: true, summary: sum });
    rnpApplySellers_(p);
    if (p.adds.length || p.dels.length) {
      const drop = {};
      p.dels.forEach(function (i) { drop[i] = 1; });
      const all = p.eRows.filter(function (r, i) { return !drop[i]; }).concat(p.adds);
      if (all.length) p.esh.getRange(2, 1, all.length, 7).setValues(all);
      const gone = p.eRows.length - all.length;
      if (gone > 0) {
        const blank = [];
        for (let i = 0; i < gone; i++) blank.push(['', '', '', '', '', '', '']);
        p.esh.getRange(2 + all.length, 1, gone, 7).setValues(blank);
      }
    }
    rnpApplyTable_(p.leads, 4);
    rnpApplyTable_(p.calls, 4);
    rnpApplyTotals_(p);
    logAudit_('rnpSync', 'Month', p.month, '',
      '+' + sum.add + ' sales (' + sum.addSum + '), -' + sum.del + ' sales (' + sum.delSum + '), ' +
      sum.leads + ' lead days, ' + sum.calls + ' call days, ' + sum.sellers + ' sellers' +
      (sum.newSellers.length ? '; new: ' + sum.newSellers.join(', ') : '') + (sum.moves.length ? '; moved: ' + sum.moves.join(', ') : '') +
      (sum.links.length ? '; linked: ' + sum.links.join(', ') : ''), actor_(session));
    return jsonOutput_({ ok: true, summary: sum });
  },


  /* Admin: make a seller their team's leader (body.leader = true) or a plain seller again.
     A leader keeps their own sales and pay, and can also see and manage the
     sales, leads and call time of their own team. Applies on their next request. */
  /* Admin: the Today race finish line (so'm a team should sell in a day).
     Saved in this month's rules, so it carries on to later months. 0 = automatic. */
  setRaceGoal: function (body, session) {
    const v = body.amount === '' || body.amount == null ? 0 : body.amount;
    if (!isNonNegativeNumber_(v) || Number(v) > MAX_AMOUNT) return fail_('The finish line must be 0 or more.');
    let old = 0;
    updateMonthConfig_(currentMonth_(), function (cfg) { old = Number(cfg.raceGoal) || 0; cfg.raceGoal = Math.round(Number(v)); });
    logAudit_('raceGoalChanged', 'PlanConfig', currentMonth_(), String(old), String(Math.round(Number(v))), actor_(session));
    return jsonOutput_({ ok: true });
  },

  setLeader: function (body, session) {
    const sheet = ensureSellersSheet_();
    const row = findRow_(sheet, 1, body.name);
    if (row === -1) return fail_('Seller not found.');
    const on = body.leader === true || body.leader === 'true';
    const old = isLeaderCell_(sheet.getRange(row, 11).getValue());
    if (old === on) return jsonOutput_({ ok: true });
    sheet.getRange(row, 11).setValue(on ? 'leader' : '');
    logAudit_('sellerRoleChanged', 'Seller', body.name, old ? 'team leader' : 'seller', on ? 'team leader' : 'seller', actor_(session));
    return jsonOutput_({ ok: true });
  },

  /* Admin: a seller's category and/or own plan (0 = category default), from this month on. */
  updateSeller: function (body, session) {
    const hasTarget = body.target !== undefined && body.target !== null && body.target !== '';
    const hasCat = body.category !== undefined && body.category !== null;
    const hasStart = body.startDate !== undefined && body.startDate !== null;
    const hasRest = body.restDay !== undefined && body.restDay !== null;
    const hasTeam = body.team !== undefined && body.team !== null && body.team !== '';
    if (!hasTarget && !hasCat && !hasStart && !hasRest && !hasTeam) return fail_('Nothing to change.');
    if (hasTeam) {
      const teams = readTeams_();
      const teamId = String(body.team);
      const teamRow = teams.filter(function (t) { return t.id === teamId; })[0];
      if (!teamRow) return fail_('Team not found.');
      const tsheet = ensureSellersSheet_();
      const trow = findRow_(tsheet, 1, body.name);
      if (trow === -1) return fail_('Seller not found.');
      const oldTeam = teamCell_(tsheet.getRange(trow, 10).getValue(), teams);
      if (oldTeam !== teamId) {
        tsheet.getRange(trow, 10).setNumberFormat('@').setValue(teamId);
        // They leave the old team's plan sum from this month on; the new team adds them when it wants.
        if (removeFromSums_(String(body.name))) syncConfigPlan_();
        const oldName = (teams.filter(function (t) { return t.id === oldTeam; })[0] || {}).name || oldTeam;
        logAudit_('sellerTeamChanged', 'Seller', body.name, oldName, teamRow.name, actor_(session));
      }
      if (!hasTarget && !hasCat && !hasStart && !hasRest) return jsonOutput_({ ok: true });
    }
    const rest = hasRest ? parseRestDay_(body.restDay) : '';
    if (rest === null) return fail_('Choose a rest day from Sunday to Saturday.');
    if (hasTarget) { const err = validateTarget_(body.target); if (err) return fail_(err); }
    if (hasCat && !validCategory_(String(body.category))) return fail_('Choose the seller’s category: C or Other.');
    if (hasStart && body.startDate !== '' && !isValidDateStr_(String(body.startDate))) return fail_('Invalid start date.');
    const sheet = ensureSellersSheet_();
    const row = findRow_(sheet, 1, body.name);
    if (row === -1) return fail_('Seller not found.');
    if (hasRest) {
      const oldRest = restDayCell_(sheet.getRange(row, 9).getValue());
      sheet.getRange(row, 9).setValue(rest);
      logAudit_('sellerRestChanged', 'Seller', body.name, oldRest === '' ? '—' : REST_DAY_NAMES[oldRest], rest === '' ? '—' : REST_DAY_NAMES[rest], actor_(session));
      if (!hasTarget && !hasCat && !hasStart) return jsonOutput_({ ok: true });
    }
    if (hasStart) {
      const oldStart = sheet.getRange(row, 7).getValue();
      const cell = sheet.getRange(row, 7);
      cell.setValue(String(body.startDate));
      logAudit_('sellerStartChanged', 'Seller', body.name, oldStart === '' ? '—' : formatDate_(oldStart), body.startDate || '—', actor_(session));
      if (!hasTarget && !hasCat) return jsonOutput_({ ok: true });
    }
    const cur = (effectiveFrom_(readPlanRows_(), currentMonth_()) || legacyBase_()).sellers || {};
    const old = cur[body.name] || { cat: '', plan: 0 };
    const cat = hasCat ? String(body.category) : (old.cat || '');
    const plan = hasTarget ? Number(body.target) : (Number(old.plan) || 0);
    setSellerAssignment_(body.name, cat, plan, session);
    logAudit_('sellerEdited', 'Seller', body.name,
      'category: ' + (old.cat || '—') + ', own plan: ' + (Number(old.plan) || 'default'),
      'category: ' + (cat || '—') + ', own plan: ' + (plan || 'default'), actor_(session));
    return jsonOutput_({ ok: true });
  },

  /* Admin: deactivate = hide from the team and block their login, but keep their
     sales and their plan up to the last working day (endDate, default today). */
  deactivateSeller: function (body, session) {
    const sheet = ensureSellersSheet_();
    const row = findRow_(sheet, 1, body.name);
    if (row === -1) return fail_('Seller not found.');
    const today = dateOffsetStr_(0);
    const end = body.endDate == null || body.endDate === '' ? today : String(body.endDate);
    if (!isValidDateStr_(end)) return fail_('Invalid last working day.');
    if (end > today) return fail_('The last working day can’t be in the future.');
    const start = cellDate_(sheet.getRange(row, 7).getValue());
    if (start && end < start) return fail_('The last working day can’t be before the start date.');
    // Sales dated after the last day would sit outside their working time: refuse.
    const es = ensureEntriesSheet_();
    if (es.getLastRow() > 1) {
      let latest = '';
      es.getRange(2, 1, es.getLastRow() - 1, 2).getValues().forEach(function (r) {
        if (String(r[1]) === String(body.name) && r[0] !== '') { const d = formatDate_(r[0]); if (d > latest) latest = d; }
      });
      if (latest > end) return fail_(body.name + ' has sales up to ' + latest + '. Choose that day or later, or move those sales first.');
    }
    const old = cellDate_(sheet.getRange(row, 8).getValue());
    const cell = sheet.getRange(row, 8);
    cell.setNumberFormat('@');
    cell.setValue(end);
    if (sheet.getLastRow() > 1 && ensurePlanConfigSheet_().getLastRow() > 1) syncConfigPlan_();
    logAudit_('sellerDeactivated', 'Seller', body.name, old ? 'last day ' + old : 'active', 'last day ' + end, actor_(session));
    return jsonOutput_({ ok: true, endDate: end });
  },

  reactivateSeller: function (body, session) {
    const sheet = ensureSellersSheet_();
    const row = findRow_(sheet, 1, body.name);
    if (row === -1) return fail_('Seller not found.');
    const old = cellDate_(sheet.getRange(row, 8).getValue());
    if (!old) return fail_('This seller is already active.');
    sheet.getRange(row, 8).setValue('');
    if (ensurePlanConfigSheet_().getLastRow() > 1) syncConfigPlan_();
    logAudit_('sellerReactivated', 'Seller', body.name, 'last day ' + old, 'active', actor_(session));
    return jsonOutput_({ ok: true });
  },

  /* ---- teams (admin) ---- */
  addTeam: function (body, session) {
    const name = String(body.name || '').trim();
    if (!name) return fail_('Team name is required.');
    if (name.length > 40) return fail_('Team name is too long.');
    const teams = readTeams_();
    if (teams.length >= MAX_TEAMS) return fail_('You can have at most ' + MAX_TEAMS + ' teams.');
    if (teams.some(function (t) { return t.name.toLowerCase() === name.toLowerCase(); })) return fail_('A team with that name already exists.');
    const id = String(teams.reduce(function (m, t) { return Math.max(m, Number(t.id) || 0); }, 0) + 1);
    const sh = ensureTeamsSheet_();
    const r = sh.getRange(sh.getLastRow() + 1, 1, 1, 2);
    r.setNumberFormat('@');
    r.setValues([[id, name]]);
    logAudit_('teamCreated', 'Team', name, '', 'id ' + id, actor_(session));
    return jsonOutput_({ ok: true, id: id });
  },
  renameTeam: function (body, session) {
    const id = String(body.id || '');
    const name = String(body.name || '').trim();
    if (!name) return fail_('Team name is required.');
    if (name.length > 40) return fail_('Team name is too long.');
    const teams = readTeams_();
    const team = teams.filter(function (t) { return t.id === id; })[0];
    if (!team) return fail_('Team not found.');
    if (teams.some(function (t) { return t.id !== id && t.name.toLowerCase() === name.toLowerCase(); })) return fail_('A team with that name already exists.');
    if (team.name === name) return jsonOutput_({ ok: true });
    const sh = ensureTeamsSheet_();
    const row = findRow_(sh, 1, id);
    if (row === -1) {
      const r = sh.getRange(sh.getLastRow() + 1, 1, 1, 2); r.setNumberFormat('@'); r.setValues([[id, name]]);
    } else sh.getRange(row, 2).setValue(name);
    logAudit_('teamRenamed', 'Team', name, team.name, name, actor_(session));
    return jsonOutput_({ ok: true });
  },
  /* Admin: which race car each team drives on the Today page.
     body.cars = { teamId: carId }; the app sends every team, so a swap is one save. */
  setTeamCars: function (body, session) {
    const cars = body.cars && typeof body.cars === 'object' ? body.cars : null;
    if (!cars) return fail_('Unknown car.');
    const teams = readTeams_();
    const ids = Object.keys(cars);
    for (let i = 0; i < ids.length; i++) {
      if (!teams.some(function (t) { return t.id === ids[i]; })) return fail_('Team not found.');
      if (!/^[a-z0-9-]{0,40}$/.test(String(cars[ids[i]] || ''))) return fail_('Unknown car.');
    }
    const sh = ensureTeamsSheet_();
    teams.forEach(function (t) {
      if (!Object.prototype.hasOwnProperty.call(cars, t.id)) return;
      const want = String(cars[t.id] || '');
      if (want === t.car) return;
      const row = findRow_(sh, 1, t.id);
      if (row === -1) {
        const r = sh.getRange(sh.getLastRow() + 1, 1, 1, 3); r.setNumberFormat('@'); r.setValues([[t.id, t.name, want]]);
      } else sh.getRange(row, 3).setNumberFormat('@').setValue(want);
      logAudit_('teamCarChanged', 'Team', t.name, t.car || 'auto', want || 'auto', actor_(session));
    });
    return jsonOutput_({ ok: true });
  },
  deleteTeam: function (body, session) {
    const id = String(body.id || '');
    if (id === DEFAULT_TEAM) return fail_('The first team can’t be removed. Rename it instead.');
    const teams = readTeams_();
    const team = teams.filter(function (t) { return t.id === id; })[0];
    if (!team) return fail_('Team not found.');
    const teamOf = readSellerTeams_(teams);
    const members = Object.keys(teamOf).filter(function (n) { return teamOf[n] === id; });
    if (members.length) return fail_(team.name + ' still has ' + members.length + ' seller(s). Move them to another team first.');
    const sh = ensureTeamsSheet_();
    const row = findRow_(sh, 1, id);
    if (row !== -1) sh.deleteRow(row);
    logAudit_('teamDeleted', 'Team', team.name, 'id ' + id, '', actor_(session));
    return jsonOutput_({ ok: true });
  },

  deleteSeller: function (body, session) {
    const sheet = ensureSellersSheet_();
    const row = findRow_(sheet, 1, body.name);
    if (row === -1) return fail_('Seller not found.');
    sheet.deleteRow(row);
    if (removeFromSums_(body.name)) syncConfigPlan_();
    logAudit_('sellerDeleted', 'Seller', body.name, 'removed from roster', '', actor_(session));
    return jsonOutput_({ ok: true });
  },

  /* ---- standards ---- */

  addStandard: function (body, session) {
    const name = String(body.name || '').trim();
    if (!name) return fail_('Name is required.');
    if (!isNonNegativeNumber_(body.minPerDay) || Number(body.minPerDay) > MAX_ACTIVITY_VALUE) return fail_('Daily goal must be a number, 0 or greater.');
    const sheet = ensureStandardsSheet_();
    if (findRow_(sheet, 1, name) !== -1) return fail_('A standard with that name already exists.');
    const unit = String(body.unit || '').trim();
    sheet.appendRow([name, unit, Number(body.minPerDay)]);
    logAudit_('standardCreated', 'Standard', name, '', 'min ' + Number(body.minPerDay) + ' ' + unit, actor_(session));
    return jsonOutput_({ ok: true });
  },

  updateStandard: function (body, session) {
    if (!isNonNegativeNumber_(body.minPerDay) || Number(body.minPerDay) > MAX_ACTIVITY_VALUE) return fail_('Daily goal must be a number, 0 or greater.');
    const sheet = ensureStandardsSheet_();
    const row = findRow_(sheet, 1, body.name);
    if (row === -1) return fail_('Standard not found.');
    const old = sheet.getRange(row, 2, 1, 2).getValues()[0];
    const unit = String(body.unit || '').trim();
    sheet.getRange(row, 2, 1, 2).setValues([[unit, Number(body.minPerDay)]]);
    logAudit_('standardEdited', 'Standard', body.name, 'min ' + old[1] + ' ' + old[0], 'min ' + Number(body.minPerDay) + ' ' + unit, actor_(session));
    return jsonOutput_({ ok: true });
  },

  deleteStandard: function (body, session) {
    const sheet = ensureStandardsSheet_();
    const row = findRow_(sheet, 1, body.name);
    if (row === -1) return fail_('Standard not found.');
    sheet.deleteRow(row);
    logAudit_('standardDeleted', 'Standard', body.name, 'removed', '', actor_(session));
    return jsonOutput_({ ok: true });
  },

  /* ---- activity ---- */

  /* body.values = { standardName: value, ... } — upserts one row per seller/date/standard. */
  logActivity: function (body, session) {
    if (!isValidDateStr_(body.date)) return fail_('Invalid date.');
    if (body.date > dateOffsetStr_(1)) return fail_('Activity can’t be logged for a future date.');
    const seller = targetSeller_(body, session);
    if (!seller) return fail_('Choose a seller.');
    if (findRow_(ensureSellersSheet_(), 1, seller) === -1) return fail_('Unknown seller.');
    if (!canActFor_(session, seller)) return fail_('You can only log activity for your own team.');
    const hasCall = body.callMinutes !== undefined && body.callMinutes !== null && body.callMinutes !== '';
    if (hasCall && (!isNonNegativeNumber_(body.callMinutes) || Number(body.callMinutes) > MAX_CALL_MINUTES || Math.floor(Number(body.callMinutes)) !== Number(body.callMinutes))) {
      return fail_('Call time must be between 0:00 and 24:00.');
    }
    // Leads taken / contacted for the day (RNP). Send both or neither.
    const hasLeads = (body.leadsTaken !== undefined && body.leadsTaken !== null && body.leadsTaken !== '')
      || (body.leadsContacted !== undefined && body.leadsContacted !== null && body.leadsContacted !== '');
    const leadNum = function (v) { return v === undefined || v === null || v === '' ? 0 : v; };
    if (hasLeads) {
      const lt = leadNum(body.leadsTaken), lc = leadNum(body.leadsContacted);
      const okInt = function (v) { return isNonNegativeNumber_(v) && Math.floor(Number(v)) === Number(v) && Number(v) <= MAX_LEADS; };
      if (!okInt(lt) || !okInt(lc)) return fail_('Leads must be whole numbers, 0 or more.');
    }
    const values = body.values == null ? {} : body.values;
    if (typeof values !== 'object' || Array.isArray(values)) return fail_('No values provided.');
    if (!hasCall && !hasLeads && !Object.keys(values).length) return fail_('No values provided.');

    const known = {};
    const stSheet = ensureStandardsSheet_();
    if (stSheet.getLastRow() > 1) {
      stSheet.getRange(2, 1, stSheet.getLastRow() - 1, 1).getValues().forEach(function (r) { if (r[0] !== '') known[String(r[0])] = true; });
    }

    const sheet = ensureActivitySheet_();
    const lastRow = sheet.getLastRow();
    const existing = lastRow > 1 ? sheet.getRange(2, 1, lastRow - 1, 4).getValues() : [];
    const saved = {};
    const skipped = [];

    Object.keys(values).forEach(function (standardName) {
      const raw = values[standardName];
      if (!known[standardName] || !isNonNegativeNumber_(raw) || Number(raw) > MAX_ACTIVITY_VALUE) {
        skipped.push(standardName);
        return;
      }
      const value = Number(raw);
      let foundRow = -1;
      for (let i = 0; i < existing.length; i++) {
        if (formatDate_(existing[i][0]) === body.date && String(existing[i][1]) === seller && String(existing[i][2]) === standardName) {
          foundRow = i + 2;
          break;
        }
      }
      if (foundRow !== -1) sheet.getRange(foundRow, 4).setValue(value);
      else sheet.appendRow([body.date, seller, standardName, value]);
      saved[standardName] = value;
    });

    let callSaved = null;
    if (hasCall) {
      const cSheet = ensureCallTimeSheet_();
      const cLast = cSheet.getLastRow();
      const cRows = cLast > 1 ? cSheet.getRange(2, 1, cLast - 1, 2).getValues() : [];
      let cRow = -1;
      for (let i = 0; i < cRows.length; i++) {
        if (formatDate_(cRows[i][0]) === body.date && String(cRows[i][1]) === seller) { cRow = i + 2; break; }
      }
      callSaved = Number(body.callMinutes);
      if (cRow !== -1) cSheet.getRange(cRow, 3).setValue(callSaved);
      else cSheet.appendRow([body.date, seller, callSaved]);
    }

    let leadsSaved = null;
    if (hasLeads) {
      const lSheet = ensureLeadsSheet_();
      const lLast = lSheet.getLastRow();
      const lRows = lLast > 1 ? lSheet.getRange(2, 1, lLast - 1, 2).getValues() : [];
      let lRow = -1;
      for (let i = 0; i < lRows.length; i++) {
        if (formatDate_(lRows[i][0]) === body.date && String(lRows[i][1]) === seller) { lRow = i + 2; break; }
      }
      leadsSaved = { taken: Number(leadNum(body.leadsTaken)), contacted: Number(leadNum(body.leadsContacted)) };
      if (lRow !== -1) lSheet.getRange(lRow, 3, 1, 2).setValues([[leadsSaved.taken, leadsSaved.contacted]]);
      else lSheet.appendRow([body.date, seller, leadsSaved.taken, leadsSaved.contacted]);
    }

    if (!Object.keys(saved).length && callSaved === null && leadsSaved === null) return fail_('No valid values to save.');
    const logged = Object.assign({}, saved);
    if (callSaved !== null) logged.callMinutes = callSaved;
    if (leadsSaved) { logged.leadsTaken = leadsSaved.taken; logged.leadsContacted = leadsSaved.contacted; }
    logAudit_('activityLogged', 'Activity', seller + ' / ' + body.date, '', JSON.stringify(logged), actor_(session));
    return jsonOutput_({ ok: true, saved: saved, skipped: skipped, callMinutes: callSaved, leads: leadsSaved });
  },
};

function findEntryRow_(sheet, id) {
  id = String(id || '');
  if (id.indexOf('__row') === 0) {
    const row = Number(id.replace('__row', ''));
    return row >= 2 && row <= sheet.getLastRow() ? row : -1;
  }
  return findRow_(sheet, 4, id);
}
