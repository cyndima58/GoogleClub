/**
 * 星辰聯盟｜AI 時代人生探索講座 報名後端（Google Apps Script）
 *
 * 用法：在「報名用的 Google 試算表」開啟 擴充功能 → Apps Script，把本檔貼進去，
 * 依《部署說明.md》設定 CONFIG 後，部署為網頁應用程式。
 *
 * 安全重點：前端傳來的 Email 不可信；本程式一律以 Google 簽發的 ID token 向 Google 驗證，
 * 驗證通過才採用其中的 Email。名額、截止、重複報名也都在這裡判斷。
 */

const CONFIG = {
  // Google Cloud 的 OAuth「網頁應用程式」用戶端 ID（與網頁 event-config 的 googleClientId 相同）
  CLIENT_ID: '497218074417-mu8p1qmvtpodgo462cfgn39v29vuabs7.apps.googleusercontent.com',
  SESSION_ID: '2026-12-13-TC',          // 要與網頁 event-config 的 sessionId 相同
  SHEET_NAME: '報名',
  STATE: 'open',                        // open＝開放；closed＝手動截止
  CAPACITY: 0,                          // 名額；0＝不限（待確認後再填）
  DEADLINE: '',                         // 報名截止，例：'2026-12-11T23:59:00+08:00'；空白＝不設
  FEE: 600,
  EVENT_TITLE: 'AI 時代，找到自己的可能性',
  EVENT_WHEN: '2026/12/13（日）14:00–17:30',
  EVENT_PLACE: '沃茲新創《站前館》藝文展間（臺中市東區富仁里自由二街91號）',
  ORGANIZER: '谷哥創業俱樂部 RE:START',
  CONTACT_EMAIL: 'iwillstar58@gmail.com',                    // 回覆信箱；空白則不設
  NOTIFY_ADMIN: '',                     // 有新報名時通知的管理者 Email；空白＝不通知
  ADMIN_EMAILS: ['cyndi.ma58@gmail.com'] // 可使用後台（admin.html）的 Google 帳號
};

const HEADERS = ['報名編號', '報名時間', 'Email', '姓名', '職涯狀態', '付款方式', '想探索的發展方向', '想釐清的問題／期待', '狀態', '已寄通知', '核款備註', '梯次', 'Google ID', '手機'];
const COL = { ID: 1, TIME: 2, EMAIL: 3, NAME: 4, CAREER: 5, PAY: 6, DIRECTION: 7, NOTE: 8, STATUS: 9, MAILED: 10, ADMIN_NOTE: 11, SESSION: 12, SUB: 13, PHONE: 14 };
const CAREERS = ['上班族', '自由工作者 / 接案者', '創業者 / 企業經營者', '學生', '待業 / 轉職中', '其他 / 不便透露'];
const DIRECTIONS = ['職涯升級，提升自己的工作價值', '經營興趣型自媒體', '發展副業，增加第二收入', '專業接案與自由工作', '自主創業，建立自己的事業', '還不確定，想先探索自己'];
const ST = { PENDING: '待核款', CONFIRMED: '已確認', CANCELLED: '已取消' };

/* ===================== Web app 入口 ===================== */

function doGet(e) {
  const p = (e && e.parameter) || {};
  if (p.action === 'status') return json_({ ok: true, state: currentState_(), remaining: remaining_() });
  return json_({ ok: true, service: 'registration-api' });
}

function doPost(e) {
  let req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, code: 'BAD_REQUEST', message: '資料格式錯誤。' }); }
  try {
    if (req.session && req.session !== CONFIG.SESSION_ID) return json_({ ok: false, code: 'BAD_REQUEST', message: '梯次不符。' });
    const user = verifyIdToken_(req.credential);
    if (!user) return json_({ ok: false, code: 'AUTH', message: '登入驗證失敗，請重新登入。' });
    if (req.action === 'lookup') return json_(lookup_(user));
    if (String(req.action).indexOf('admin') === 0) {
      if (!isAdmin_(user.email)) return json_({ ok: false, code: 'FORBIDDEN', message: '此帳號沒有後台權限。' });
      if (req.action === 'adminList') return json_(adminList_());
      if (req.action === 'adminUpdate') return json_(adminUpdate_(req));
      return json_({ ok: false, code: 'BAD_REQUEST', message: '未知的操作。' });
    }
    if (req.action === 'register') return json_(register_(user, req));
    return json_({ ok: false, code: 'BAD_REQUEST', message: '未知的操作。' });
  } catch (err) {
    console.error(err && err.stack || err);
    return json_({ ok: false, code: 'SERVER', message: '系統忙碌，請稍後再試。' });
  }
}

/* ===================== 核心邏輯 ===================== */

function verifyIdToken_(token) {
  if (!token || typeof token !== 'string' || token.length > 4096) return null;
  const res = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(token), { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) return null;
  const t = JSON.parse(res.getContentText());
  const okIss = t.iss === 'accounts.google.com' || t.iss === 'https://accounts.google.com';
  if (t.aud !== CONFIG.CLIENT_ID || !okIss) return null;
  if (String(t.email_verified) !== 'true' || !t.email) return null;
  if (Number(t.exp) * 1000 < Date.now()) return null;
  return { email: String(t.email).toLowerCase(), sub: String(t.sub), name: t.name || '' };
}

function currentState_() {
  if (CONFIG.STATE !== 'open') return 'closed';
  if (CONFIG.DEADLINE && Date.now() > new Date(CONFIG.DEADLINE).getTime()) return 'closed';
  if (CONFIG.CAPACITY > 0 && activeCount_() >= CONFIG.CAPACITY) return 'full';
  return 'open';
}

function remaining_() {
  return CONFIG.CAPACITY > 0 ? Math.max(0, CONFIG.CAPACITY - activeCount_()) : null;
}

function activeCount_() {
  return rows_().filter(r => r[COL.SESSION - 1] === CONFIG.SESSION_ID && r[COL.STATUS - 1] !== ST.CANCELLED).length;
}

function lookup_(user) {
  const r = findByEmail_(user.email);
  return { ok: true, registered: !!r, reg: r ? publicReg_(r) : null, state: currentState_() };
}

function register_(user, req) {
  if (req.website) return { ok: false, code: 'BAD_REQUEST', message: '送出失敗。' }; // honeypot
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const existing = findByEmail_(user.email);
    if (existing) return { ok: false, code: 'DUPLICATE', message: '你已經報名過了。', reg: publicReg_(existing) };

    const state = currentState_();
    if (state === 'closed') return { ok: false, code: 'CLOSED', message: '報名已截止。' };
    if (state === 'full') return { ok: false, code: 'FULL', message: '名額已滿。' };

    const v = validate_(req);
    if (v.error) return { ok: false, code: 'INVALID', message: v.error };

    const id = 'R' + Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyMMdd') + '-' + Utilities.getUuid().slice(0, 4).toUpperCase();
    const row = [];
    row[COL.ID - 1] = id;
    row[COL.TIME - 1] = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd HH:mm:ss');
    row[COL.EMAIL - 1] = safe_(user.email);
    row[COL.NAME - 1] = safe_(v.name);
    row[COL.CAREER - 1] = v.career;
    row[COL.PAY - 1] = '待線上付款';
    row[COL.DIRECTION - 1] = v.direction;
    row[COL.NOTE - 1] = safe_(v.note);
    row[COL.STATUS - 1] = ST.PENDING;
    row[COL.MAILED - 1] = '';
    row[COL.ADMIN_NOTE - 1] = '';
    row[COL.SESSION - 1] = CONFIG.SESSION_ID;
    row[COL.SUB - 1] = "'" + user.sub;
    row[COL.PHONE - 1] = "'" + v.phone; // 保留開頭 0
    sheet_().appendRow(row);
    SpreadsheetApp.flush();

    mailReceived_(user.email, v.name, id);
    if (CONFIG.NOTIFY_ADMIN) {
      try { MailApp.sendEmail(CONFIG.NOTIFY_ADMIN, '【新報名】' + v.name + '（' + id + '）', '姓名：' + v.name + '\nEmail：' + user.email + '\n手機：' + v.phone + '\n職涯狀態：' + v.career + '\n想探索：' + v.direction); } catch (e) {}
    }
    return { ok: true, reg: { id: id, name: v.name, status: ST.PENDING } };
  } finally {
    lock.releaseLock();
  }
}

function validate_(req) {
  const name = String(req.name || '').trim();
  const phone = String(req.phone || '').replace(/[\s-]/g, '');
  const career = String(req.career || '').trim();
  const direction = String(req.direction || '').trim();
  const note = String(req.note || '').trim();
  if (!name || name.length > 40) return { error: '請填寫姓名（40 字內）。' };
  if (!/^09\d{8}$/.test(phone)) return { error: '請填寫 10 碼手機號碼。' };
  if (CAREERS.indexOf(career) < 0) return { error: '請選擇目前的職涯狀態。' };
  if (DIRECTIONS.indexOf(direction) < 0) return { error: '請選擇最想探索的發展方向。' };
  if (note.length > 500) return { error: '想釐清的問題請在 500 字內。' };
  if (req.consent !== true) return { error: '請先同意資料處理與退款規則。' };
  return { name: name, phone: phone, career: career, direction: direction, note: note };
}

/* ===================== 後台（僅 ADMIN_EMAILS 可用） ===================== */

function isAdmin_(email) {
  return CONFIG.ADMIN_EMAILS.map(e => String(e).toLowerCase()).indexOf(String(email).toLowerCase()) !== -1;
}

function adminRow_(r) {
  return {
    id: r[COL.ID - 1], time: String(r[COL.TIME - 1]), email: r[COL.EMAIL - 1], name: r[COL.NAME - 1],
    phone: String(r[COL.PHONE - 1] || ''), career: String(r[COL.CAREER - 1]), pay: r[COL.PAY - 1], direction: String(r[COL.DIRECTION - 1]), note: r[COL.NOTE - 1],
    status: r[COL.STATUS - 1], mailed: r[COL.MAILED - 1], adminNote: r[COL.ADMIN_NOTE - 1]
  };
}

function adminList_() {
  const all = rows_().filter(r => r[COL.SESSION - 1] === CONFIG.SESSION_ID).map(adminRow_);
  const count = st => all.filter(r => r.status === st).length;
  return {
    ok: true, rows: all,
    stats: { total: all.length, pending: count(ST.PENDING), confirmed: count(ST.CONFIRMED), cancelled: count(ST.CANCELLED), remaining: remaining_() },
    config: { capacity: CONFIG.CAPACITY, fee: CONFIG.FEE, state: currentState_(), session: CONFIG.SESSION_ID, event: CONFIG.EVENT_TITLE }
  };
}

function adminUpdate_(req) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = sheet_();
    const all = rows_();
    let idx = -1;
    for (let i = 0; i < all.length; i++) if (all[i][COL.ID - 1] === req.id) { idx = i; break; }
    if (idx < 0) return { ok: false, code: 'NOT_FOUND', message: '找不到這筆報名。' };
    const rowNo = idx + 2;
    const cur = all[idx];
    let mailNote = '';
    if (typeof req.adminNote === 'string') sh.getRange(rowNo, COL.ADMIN_NOTE).setValue(safe_(req.adminNote.slice(0, 300)));
    if (req.status) {
      if ([ST.PENDING, ST.CONFIRMED, ST.CANCELLED].indexOf(req.status) < 0) return { ok: false, code: 'INVALID', message: '狀態不正確。' };
      sh.getRange(rowNo, COL.STATUS).setValue(req.status);
      if (req.status === ST.CONFIRMED && cur[COL.MAILED - 1] !== '成功信') {
        try {
          mailConfirmed_(cur[COL.EMAIL - 1], cur[COL.NAME - 1], cur[COL.ID - 1]);
          sh.getRange(rowNo, COL.MAILED).setValue('成功信');
          mailNote = '已寄出報名成功通知。';
        } catch (e) { mailNote = '狀態已更新，但寄信失敗：' + e; }
      }
    }
    SpreadsheetApp.flush();
    const fresh = sh.getRange(rowNo, 1, 1, HEADERS.length).getValues()[0];
    return { ok: true, row: adminRow_(fresh), message: mailNote };
  } finally {
    lock.releaseLock();
  }
}

/* ===================== 試算表工具 ===================== */

function sheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(CONFIG.SHEET_NAME);
  if (!sh) { sh = ss.insertSheet(CONFIG.SHEET_NAME); sh.appendRow(HEADERS); sh.setFrozenRows(1); }
  return sh;
}

function rows_() {
  const sh = sheet_();
  const n = sh.getLastRow();
  return n < 2 ? [] : sh.getRange(2, 1, n - 1, HEADERS.length).getValues();
}

function findByEmail_(email) {
  const all = rows_();
  for (let i = 0; i < all.length; i++) {
    const r = all[i];
    if (String(r[COL.EMAIL - 1]).toLowerCase() === email && r[COL.SESSION - 1] === CONFIG.SESSION_ID && r[COL.STATUS - 1] !== ST.CANCELLED) return r;
  }
  return null;
}

function publicReg_(r) {
  return { id: r[COL.ID - 1], name: r[COL.NAME - 1], status: r[COL.STATUS - 1] };
}

// 避免試算表公式注入：以 = + - @ 開頭的內容前面加單引號
function safe_(s) {
  s = String(s);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/* ===================== 通知信 ===================== */

function esc_(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

function mail_(to, subject, html) {
  const opt = { to: to, subject: subject, htmlBody: html, name: CONFIG.ORGANIZER };
  if (CONFIG.CONTACT_EMAIL) opt.replyTo = CONFIG.CONTACT_EMAIL;
  MailApp.sendEmail(opt);
}

function eventBlock_() {
  return '<p>活動：' + esc_(CONFIG.EVENT_TITLE) + '<br>時間：' + esc_(CONFIG.EVENT_WHEN) + '<br>地點：' + esc_(CONFIG.EVENT_PLACE) + '</p>';
}

function mailReceived_(to, name, id) {
  try {
    mail_(to, '【已收到報名】' + CONFIG.EVENT_TITLE,
      '<p>' + esc_(name) + ' 你好，</p><p>我們已收到你的報名資料（編號 <b>' + esc_(id) + '</b>）。' + '主辦方會另寄線上付款連結（NT$' + CONFIG.FEE + '）給你，完成付款後才確認入場資格。' + '</p>' +
      eventBlock_() + '<p>這封信只代表已收到資料，尚不代表已確認入場資格。</p><p>' + esc_(CONFIG.ORGANIZER) + '</p>');
  } catch (e) { console.error('mailReceived_ failed', e); }
}

function mailConfirmed_(to, name, id) {
  mail_(to, '【報名成功】' + CONFIG.EVENT_TITLE,
    '<p>' + esc_(name) + ' 你好，</p><p>你的款項已核對完成，報名成功（編號 <b>' + esc_(id) + '</b>）。</p>' + eventBlock_() +
    '<p>期待在現場見到你。若無法出席，請依活動公告的退款規則聯絡主辦方。</p><p>' + esc_(CONFIG.ORGANIZER) + '</p>');
}

/* ===================== 管理者選單（在試算表使用） ===================== */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('報名管理')
    .addItem('核款通過並寄「報名成功」信（選取的列）', 'confirmSelected')
    .addItem('標記為已取消（選取的列，不寄信）', 'cancelSelected')
    .addSeparator()
    .addItem('初始化報名工作表', 'setup')
    .addToUi();
}

function setup() {
  const sh = sheet_();
  sh.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
  sh.setFrozenRows(1);
  sh.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
  const rule = SpreadsheetApp.newDataValidation().requireValueInList([ST.PENDING, ST.CONFIRMED, ST.CANCELLED], true).build();
  sh.getRange(2, COL.STATUS, 1000, 1).setDataValidation(rule);
  SpreadsheetApp.getUi().alert('已初始化。第一次也請執行一次 authorize 完成授權。');
}

// 第一次部署前，手動執行一次以完成「外部連線」與「寄信」的授權
function authorize() {
  UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=test', { muteHttpExceptions: true });
  MailApp.getRemainingDailyQuota();
}

function selectedRows_() {
  const sh = SpreadsheetApp.getActiveSheet();
  if (sh.getName() !== CONFIG.SHEET_NAME) { SpreadsheetApp.getUi().alert('請在「' + CONFIG.SHEET_NAME + '」工作表選取要處理的列。'); return []; }
  const rng = SpreadsheetApp.getActiveRange();
  const out = [];
  for (let r = rng.getRow(); r < rng.getRow() + rng.getNumRows(); r++) if (r >= 2) out.push(r);
  return out;
}

function confirmSelected() {
  const sh = sheet_();
  let ok = 0, skip = 0;
  selectedRows_().forEach(r => {
    const v = sh.getRange(r, 1, 1, HEADERS.length).getValues()[0];
    if (v[COL.STATUS - 1] === ST.CANCELLED || v[COL.MAILED - 1] === '成功信') { skip++; return; }
    sh.getRange(r, COL.STATUS).setValue(ST.CONFIRMED);
    try {
      mailConfirmed_(v[COL.EMAIL - 1], v[COL.NAME - 1], v[COL.ID - 1]);
      sh.getRange(r, COL.MAILED).setValue('成功信');
      ok++;
    } catch (e) { sh.getRange(r, COL.ADMIN_NOTE).setValue('寄信失敗：' + e); skip++; }
  });
  SpreadsheetApp.getUi().alert('已核款並寄信 ' + ok + ' 筆；略過 ' + skip + ' 筆（已取消、已寄過或寄信失敗）。');
}

function cancelSelected() {
  const sh = sheet_();
  const rows = selectedRows_();
  rows.forEach(r => sh.getRange(r, COL.STATUS).setValue(ST.CANCELLED));
  SpreadsheetApp.getUi().alert('已標記 ' + rows.length + ' 筆為已取消（未寄信）。');
}
