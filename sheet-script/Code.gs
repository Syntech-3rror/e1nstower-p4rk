/**
 * Lookup service for the private registered-car sheet.
 *
 * Bound to the sheet. Deploy as a web app: execute as "Me", access "Anyone".
 * The sheet itself stays private. This script answers only phones that were
 * connected with the shared code. The last 4 digits alone get the plates that have them,
 * a whole plate only gets whether it is registered. Units and notes go to the owner's phone alone.
 * No unit or note is ever sent to another phone.
 * Any connected phone can register a visiting car, which is valid for a day.
 * No plate, code or address is written in this file.
 *
 * A web app has no "active" spreadsheet, so the sheet is opened by its ID. That needs
 * the permission for spreadsheets in general, but only the one saved by setup() is opened.
 */

var VERSION = '14';
var APP_URL = 'https://syntech-3rror.github.io/e1nstower-p4rk/';
var TZ = 'Asia/Seoul';
var LIST = '명단', PHONES = '연결된 폰', LOG = '사용 기록', ALERTS = '알림', VISITORS = '미확인 차량', VISITS = '방문차량';
var PHONE_HEAD = ['폰', '기기', '상태', '관리자', '연결한 때', '마지막 사용', '메모', '호수'];
var LOG_HEAD = ['날짜', '폰', '조회', '명단에 없던 조회', '처음', '마지막'];
var VISITOR_HEAD = ['날짜', '차량번호', '상태', '내용'];
var VISIT_HEAD = ['등록한 때', '차량번호', '호수', '등록한 곳', '만료'];
var ALERT_HEAD = ['시각', '폰', '내용', '확인함'];
var LIMIT = {
  codeFails: 10,       // wrong codes in 10 minutes, all phones together
  lockSeconds: 1800,
  codeFailsDay: 20,    // wrong codes in a day, which stop new connections until midnight
  phones: 100,         // connected phones
  burst: 40,           // lookups in 10 minutes, per phone
  day: 300,            // lookups in a day, per phone
  allDay: 600,         // lookups in a day, all residents' phones together
  warnBurst: 15,       // lookups in 10 minutes that raise an alert
  warnMisses: 20,      // unlisted lookups in a row that raise an alert
  warnDay: 60,
  visitHours: 24,      // how long a visiting car stays valid
  visits: 10,          // visiting cars registered in a day, per phone
  keepDays: 90,
  visitKeepDays: 365   // registered visiting cars
};

var FUNCTIONS = [
  'book_', 'setup', 'fingerprint_', 'checkApp', 'doGet', 'doPost', 'json_', 'login_', 'who_', 'find_', 'memo_', 'memos_', 'key_', 'visit_', 'visits_', 'visitors_', 'cars_',
  'props_', 'tokens_', 'isOwner_', 'phone_', 'unit_', 'known_', 'home_', 'tab_', 'pick_', 'yes_', 'phonesSheet_', 'cleanCode_', 'hash_',
  'random_', 'kind_', 'stamp_', 'todayRows_', 'log_', 'add_', 'prune_', 'alert_', 'alertOnce_', 'alerts_', 'seen_', 'pending_', 'onOpen',
  'ask_', 'say_', 'link_', 'menuUrl', 'menuCode', 'changeCode', 'codeProblem_', 'saveCode_', 'menuLink', 'menuSeen',
  'esc_', 'field_', 'box_'
];

// ---- The one sheet this script works with ----
var book = null;
function book_() {
  if (book) return book;
  var id = props_().getProperty('sheet');
  if (!id) throw new Error('setup() has not been run');
  book = SpreadsheetApp.openById(id);
  return book;
}
/**
 * Run from the script editor after every change of this file.
 * A script project made inside the sheet finds the sheet by itself. A separate project
 * needs the sheet's ID in the script property "sheet".
 */
function setup() {
  var p = props_(), active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) p.setProperty('sheet', active.getId());
  if (!p.getProperty('sheet')) throw new Error('스크립트 속성 sheet에 명단 시트의 ID를 먼저 넣어 주세요.');
  book = null;
  tab_(LOG, LOG_HEAD);
  tab_(ALERTS, ALERT_HEAD);
  tab_(VISITS, VISIT_HEAD);
  var sheet = phonesSheet_();
  if (!sheet.getRange(1, 8).getDisplayValue()) sheet.getRange(1, 8).setValue(PHONE_HEAD[7]); // sheets made before units were asked
  // Connections that were interrupted before the phone was written to the sheet.
  for (var id in tokens_()) if (!phone_(id)) p.deleteProperty('p_' + id);
  var list = cars_(), visitors = memos_();
  var owners = sheet.getDataRange().getDisplayValues().slice(1).filter(function (r) { return isOwner_(r); }).map(function (r) { return r[0]; });
  console.log(VERSION + '판 준비 완료. 호수가 보이는 폰: ' + (owners.join(', ') || '없음') + '. 명단 ' + list.cars.length + '대, 읽지 못한 줄 ' + list.broken + '개, 미확인 차량 ' + (visitors ? visitors.length + '줄' : '탭의 첫 줄이 다름') + ', 유효한 방문차량 ' + (visits_() ? visitors_().length + '대' : '탭의 첫 줄이 다름') + ', 공용 코드 ' + (p.getProperty('code') ? '있음' : '없음') + ', 코드 지문 ' + fingerprint_());
}

// A short mark of the pasted code: a missing or changed function gives a different one.
function fingerprint_() {
  var text = FUNCTIONS.map(function (name) {
    var fn = globalThis[name];
    if (typeof fn !== 'function') throw new Error('Code.gs에 ' + name + ' 함수가 없습니다. 파일 전체를 다시 붙여 넣어 주세요.');
    return String(fn);
  }).join('') + JSON.stringify([VERSION, LIMIT, PHONE_HEAD, LOG_HEAD, ALERT_HEAD, VISITORS, VISITOR_HEAD, VISITS, VISIT_HEAD]);
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text.replace(/\s/g, ''), Utilities.Charset.UTF_8)
    .slice(0, 4).map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
}
/** Lookups as the owner's phone and as a resident's, through the same path as the app. Run before deploying. No plate is written to the log. */
function checkApp() {
  var row = phonesSheet_().getDataRange().getDisplayValues().slice(1).filter(isOwner_)[0], tokens = tokens_, owner = isOwner_, car = cars_().cars[0];
  if (!row) throw new Error('호수가 보이는 폰이 없습니다.');
  if (!car) throw new Error('명단에 차가 없습니다.');
  var ask = function (front) {
    return JSON.parse(doPost({ postData: { contents: JSON.stringify({ action: 'find', token: 'check', last4: car.last4, front: front }) } }).getContent());
  };
  var say = function (r) { return r.cars ? r.cars.length + '대' + (r.cars.some(function (c) { return 'unit' in c || 'note' in c; }) ? '(호수 포함)' : '') : r.result === 'match' ? '등록' : r.result === 'none' ? '미등록' : r.error || r.result; };
  var all = function () {
    return '전체 번호 ' + say(ask({ region: car.region, num: car.num, letter: car.letter })) +
      ', 앞자리만 다른 번호 ' + say(ask({ region: car.region, num: '00', letter: car.letter })) + ', 뒤 4자리만 ' + say(ask(null));
  };
  tokens_ = function () { var o = {}; o[row[0]] = hash_('check'); return o; }; // only for this run
  try {
    var mine = all();
    isOwner_ = function () { return false; };
    console.log('점검 결과: 본인 폰은 ' + mine + '. 입주민 폰은 ' + all() + '.');
  } finally { tokens_ = tokens; isOwner_ = owner; }
}

// ---- Web app ----
// Opening the address in a browser shows which version is live and whether it reaches the sheet.
function doGet() {
  var state;
  try { state = book_().getSheetByName(LIST) ? '정상' : '명단 탭 없음'; }
  catch (err) { console.error(err); state = '열지 못함'; }
  return ContentService.createTextOutput('아인스타워 차량 확인 조회용 주소입니다. 앱의 연결 링크로 열어 주세요. (조회 프로그램 ' + VERSION + '판, 명단 시트 ' + state + ')');
}

function doPost(e) {
  var out;
  try {
    var req = JSON.parse(e.postData.contents);
    try { book_(); } catch (err) {
      console.error(err);
      return json_({ error: 'sheet' });
    }
    var lock = LockService.getScriptLock();
    if (!lock.tryLock(15000)) out = { error: 'busy' };
    else {
      try {
        out = req.action === 'login' ? login_(req) : req.action === 'find' ? find_(req) : req.action === 'memo' ? memo_(req) : req.action === 'visit' ? visit_(req) : req.action === 'seen' ? seen_(req) : req.action === 'home' ? home_(req) : { error: 'bad_request' };
        SpreadsheetApp.flush();
      } finally { lock.releaseLock(); }
    }
  } catch (err) {
    console.error(err);
    out = { error: 'server' };
  }
  return json_(out);
}
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function login_(req) {
  var cache = CacheService.getScriptCache(), p = props_();
  var day = stamp_('yyyy-MM-dd'), wrong = (p.getProperty('wrong') || '').split(' ');
  var wrongToday = wrong[0] === day ? Number(wrong[1]) : 0;
  if (cache.get('locked') || wrongToday >= LIMIT.codeFailsDay) return { error: 'locked' };
  var code = p.getProperty('code');
  if (!code) return { error: 'no_code' };
  var unit = unit_(req.unit);
  if (req.unit !== undefined && !unit) return { error: 'bad_unit' }; // not counted as a wrong code
  if (hash_(cleanCode_(req.code)) !== code) {
    var fails = Number(cache.get('fails') || 0) + 1;
    cache.put('fails', String(fails), 600);
    p.setProperty('wrong', day + ' ' + (wrongToday + 1));
    if (wrongToday + 1 >= LIMIT.codeFailsDay) {
      alert_('', '틀린 확인 코드가 오늘 ' + LIMIT.codeFailsDay + '번 들어와 새 연결을 내일까지 막았습니다.');
      return { error: 'locked' };
    }
    if (fails < LIMIT.codeFails) return { error: 'bad_code' };
    cache.put('locked', '1', LIMIT.lockSeconds);
    cache.remove('fails');
    alert_('', '틀린 확인 코드가 ' + LIMIT.codeFails + '번 들어와 새 연결을 30분 동안 막았습니다.');
    return { error: 'locked' };
  }
  var connected = Object.keys(tokens_()).length;
  if (connected >= LIMIT.phones) {
    alertOnce_('', 'phones', '연결된 폰이 ' + LIMIT.phones + '대를 넘어 새 연결을 막았습니다.');
    return { error: 'too_many_phones' };
  }
  var n = Number(p.getProperty('lastPhone') || 0) + 1, id = '폰 ' + n, token = random_(40);
  p.setProperty('lastPhone', String(n));
  // The first phone after a code is set belongs to the owner: it sees units and receives the alerts.
  var sheet = phonesSheet_();
  add_(sheet, [id, kind_(req.device), '사용', !connected ? '예' : '', stamp_('yyyy-MM-dd HH:mm'), '', '', unit]);
  sheet.getRange(sheet.getLastRow(), 3).setDataValidation(pick_(['사용', '차단']));
  sheet.getRange(sheet.getLastRow(), 4).setDataValidation(yes_());
  p.setProperty('p_' + id, hash_(token)); // last, so a failure above leaves no half-connected phone
  if (connected) alert_(id, '새 폰이 연결됐습니다. 아는 입주민의 폰인지 확인해 주세요.' + (unit && !known_(unit) ? ' 명단에 없는 호수입니다.' : ''));
  return { token: token, name: id, unit: unit, alerts: pending_(phone_(id)) };
}

// The unit is what the resident typed. It tells the owner whose phone it is and proves nothing.
function unit_(s) { var m = String(s || '').trim().match(/^(\d{3,4})\s*호?$/); return m ? m[1] : ''; }
function known_(unit) { return cars_().cars.some(function (c) { return c.unit === unit; }); }
// A phone connected before units were asked adds its own once. Later changes are made in the sheet.
function home_(req) {
  var phone = who_(req.token), unit = unit_(req.unit);
  if (phone.error) return phone;
  if (phone.unit) return { unit: phone.unit };
  if (!unit) return { error: 'bad_unit' };
  phonesSheet_().getRange(phone.row, 8).setNumberFormat('@').setValue(unit);
  if (!phone.owner && !known_(unit)) alert_(phone.id, '명단에 없는 호수를 적었습니다. 아는 입주민의 폰인지 확인해 주세요.');
  return { unit: unit };
}

// The connected phone that a request comes from, or an error.
function who_(token) {
  var hash = hash_(String(token || '')), all = tokens_(), id = '';
  for (var k in all) if (all[k] === hash) id = k;
  if (!id) return { error: 'auth' };
  var phone = phone_(id);
  return phone && phone.state === '사용' ? phone : { error: 'blocked' };
}

function find_(req) {
  var last4 = String(req.last4 || '');
  var front = req.front || {}, region = String(front.region || ''), num = String(front.num || ''), letter = String(front.letter || '');
  if (!/^\d{4}$/.test(last4)) return { error: 'bad_request' };
  var whole = /^\d{1,3}$/.test(num) && /^[가-힣]$/.test(letter);
  var phone = who_(req.token);
  if (phone.error) return phone;
  var id = phone.id;

  var cache = CacheService.getScriptCache(), now = Date.now();
  var recent = JSON.parse(cache.get('r_' + id) || '[]').filter(function (t) { return now - t < 600000; });
  var rows = todayRows_(), mine = rows.filter(function (r) { return r.id === id; })[0], today = mine ? mine.count : 0;
  // The owner patrols with this app: only the daily limit applies to that phone, and it does not use up the residents' total.
  if (!phone.owner && recent.length >= LIMIT.burst || today >= LIMIT.day) {
    alertOnce_(id, 'limit', '조회 한도(10분 ' + LIMIT.burst + '번, 하루 ' + LIMIT.day + '번)를 넘어 조회를 막았습니다.');
    return { error: 'limit' };
  }
  var owners = phonesSheet_().getDataRange().getDisplayValues().slice(1).filter(isOwner_).map(function (r) { return r[0]; });
  if (!phone.owner && rows.reduce(function (n, r) { return n + (owners.indexOf(r.id) < 0 ? r.count : 0); }, 0) >= LIMIT.allDay) {
    alertOnce_('', 'all', '입주민 폰의 하루 조회가 ' + LIMIT.allDay + '번을 넘어 오늘 조회를 막았습니다.');
    return { error: 'limit' };
  }
  recent.push(now);
  cache.put('r_' + id, JSON.stringify(recent), 600);

  var list = cars_();
  // Only apps that tell visiting cars apart get them. A car on the list is never shown as a visitor.
  var all = req.visit !== 1 ? list.cars : list.cars.concat(visitors_().filter(function (v) { return !list.cars.some(function (c) { return key_(c) === key_(v); }); }));
  var same = all.filter(function (c) { return c.last4 === last4 && (!whole || c.num === num && c.letter === letter); });
  var match = same.filter(function (c) { return !whole || c.region === region; });
  // Everything but the region was given: the app asks for the region instead of saying "not registered".
  var noRegion = !match.length && same.length > 0 && !region;
  // A list that cannot be read in full must not be used to call a car unregistered.
  if (!list.cars.length || (!match.length && !noRegion && list.broken)) return { error: 'list_error' };

  var miss = !match.length && !noRegion;
  log_(phone, mine, miss);
  var misses = miss ? Number(cache.get('m_' + id) || 0) + 1 : 0;
  cache.put('m_' + id, String(misses), 3600);
  if (!phone.owner) {
    if (recent.length >= LIMIT.warnBurst) alertOnce_(id, 'burst', '10분 안에 ' + LIMIT.warnBurst + '번 이상 조회했습니다.');
    if (misses >= LIMIT.warnMisses) alertOnce_(id, 'misses', '명단에 없는 번호를 ' + LIMIT.warnMisses + '번 잇달아 조회했습니다.');
    if (today + 1 >= LIMIT.warnDay) alertOnce_(id, 'day', '하루에 ' + LIMIT.warnDay + '번 이상 조회했습니다.');
  }

  if (phone.owner) return {
    cars: (noRegion ? same : match).map(function (c) { 
      return c.visitor ? { unit: c.unit, plate: c.plate, visitor: true, until: c.until, times: c.times } : { unit: c.unit, plate: c.plate, note: c.note };
    }),
    alerts: pending_(phone),
    alertList: alerts_().map(function (a) { return { at: a.at, phone: a.phone, text: a.text }; }),
    memos: whole && miss ? memos_(region, num, letter, last4) : null
  };
  // Residents: plates to compare by eye, or one word. Sorted, so the order says nothing about the units.
  if (!whole) return {
    cars: match.map(function (c) { return c.visitor ? { plate: c.plate, visitor: true } : { plate: c.plate }; })
      .sort(function (a, b) { return a.plate < b.plate ? -1 : 1; })
  };
  return { result: match.length ? match[0].visitor ? 'visitor' : 'match' : noRegion ? 'region' : 'none' };
}

// ---- Unregistered cars that the owner wrote down. Only the owner's phone can read, add or delete them. ----
function memo_(req) {
  var phone = who_(req.token);
  if (phone.error) return phone;
  var front = req.front || {}, region = String(front.region || ''), num = String(front.num || ''), letter = String(front.letter || ''), last4 = String(req.last4 || '');
  if (!phone.owner || !/^([가-힣]{2,})?\d{1,3}[가-힣]\d{4}$/.test(region + num + letter + last4) || !/^\d{4}$/.test(last4)) return { error: 'bad_request' };
  var old = memos_(region, num, letter, last4);
  if (!old) return { error: 'memo_tab' };
  if (req.op === 'add') {
    // A leading "=" would turn the text into a formula.
    var text = String(req.text || '').replace(/\s+/g, ' ').replace(/^[=\s]+/, '').trim().slice(0, 200);
    add_(tab_(VISITORS, VISITOR_HEAD), [stamp_('yyyy-MM-dd'), (region ? region + ' ' : '') + num + letter + ' ' + last4, '미확인', text]);
  } else if (req.op === 'delete') {
    var gone = req.memo || {}, at = -1;
    old.forEach(function (m, i) { if (at < 0 && m.date === gone.date && m.state === gone.state && m.text === gone.text) at = i; });
    if (at >= 0) book_().getSheetByName(VISITORS).deleteRows(old[at].row, 1);
  } else return { error: 'bad_request' };
  return { memos: memos_(region, num, letter, last4) };
}
// Rows of one plate, or all rows without a plate. null: the columns are not the expected ones.
function memos_(region, num, letter, last4) {
  var sheet = book_().getSheetByName(VISITORS);
  if (!sheet) return [];
  var rows = sheet.getDataRange().getDisplayValues();
  if (VISITOR_HEAD.some(function (h, i) { return String(rows[0][i] || '').trim() !== h; })) return null;
  return rows.map(function (r, i) {
    return { row: i + 1, plate: r[1].normalize('NFC').replace(/[\s·.\-]/g, ''), date: r[0], state: r[2], text: r[3] };
  }).slice(1).filter(function (m) { return m.plate && (!last4 || m.plate === region + num + letter + last4); });
}

// ---- Visiting cars: registered by any connected phone, valid for a day ----
function key_(c) { return c.region + c.num + c.letter + c.last4; }
function visit_(req) {
  var phone = who_(req.token);
  if (phone.error) return phone;
  var front = req.front || {}, car = { region: String(front.region || ''), num: String(front.num || ''), letter: String(front.letter || ''), last4: String(req.last4 || '') };
  var unit = String(req.unit || '');
  if (!/^([가-힣]{2,4})?\d{1,3}[가-힣]\d{4}$/.test(key_(car)) || !/^\d{4}$/.test(car.last4) || !/^\d{3,4}$/.test(unit)) return { error: 'bad_request' };
  if (cars_().cars.some(function (c) { return key_(c) === key_(car); })) return { error: 'listed' };
  tab_(VISITS, VISIT_HEAD);
  var rows = visits_();
  if (!rows) return { error: 'visit_tab' };
  var time = function (ms) { return Utilities.formatDate(new Date(Date.now() + ms), TZ, 'yyyy-MM-dd HH:mm'); };
  // The same car sent twice in a row, for example after a lost answer, is one registration.
  var again = rows.filter(function (r) { return key_(r) === key_(car) && r.unit === unit && r.from === phone.id && r.at >= time(-600000) && r.until > time(0); })[0];
  if (again) return { until: again.until };
  if (rows.filter(function (r) { return r.from === phone.id && r.at.slice(0, 10) === stamp_('yyyy-MM-dd'); }).length >= LIMIT.visits) return { error: 'visit_limit' };
  var sheet = tab_(VISITS, VISIT_HEAD), until = time(LIMIT.visitHours * 36e5);
  add_(sheet, [time(0), (car.region ? car.region + ' ' : '') + car.num + car.letter + ' ' + car.last4, unit, phone.id, until]);
  prune_(sheet, LIMIT.visitKeepDays);
  return { until: until };
}
// Every row that can be read. null: the columns are not the expected ones.
function visits_() {
  var sheet = book_().getSheetByName(VISITS), out = [];
  if (!sheet) return out;
  var rows = sheet.getDataRange().getDisplayValues();
  if (VISIT_HEAD.some(function (h, i) { return String(rows[0][i] || '').trim() !== h; })) return null;
  rows.slice(1).forEach(function (r) {
    var m = r[1].normalize('NFC').replace(/[\s·.\-]/g, '').match(/^([가-힣]{2,})?(\d+)([가-힣])(\d{4})$/);
    if (m) out.push({ at: r[0].trim(), plate: r[1].trim(), unit: r[2].trim().replace(/호$/, ''), from: r[3].trim(), until: r[4].trim(), region: m[1] || '', num: m[2], letter: m[3], last4: m[4] });
  });
  return out;
}
// Cars that are valid now, once each, with the latest end and how often they were registered.
function visitors_() {
  var now = stamp_('yyyy-MM-dd HH:mm'), rows = visits_() || [], cars = {};
  rows.forEach(function (r) {
    if (!/^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(r.until) || r.until <= now) return;
    var k = key_(r);
    if (!cars[k] || cars[k].until < r.until) cars[k] = r;
  });
  return Object.keys(cars).map(function (k) {
    cars[k].visitor = true;
    cars[k].times = rows.filter(function (r) { return key_(r) === k; }).length;
    return cars[k];
  });
}

// ---- Registered cars ----
function cars_() {
  var sheet = book_().getSheetByName(LIST), cars = [], broken = 0;
  if (!sheet) return { cars: cars, broken: 1 };
  sheet.getDataRange().getDisplayValues().slice(1).forEach(function (r) {
    var raw = String(r[1] || '').trim();
    if (!raw) return; // a unit without a car
    var m = raw.normalize('NFC').replace(/[\s·.\-]/g, '').match(/^([가-힣]{2,})?(\d+)([가-힣])(\d{4})$/);
    if (m && String(r[0]).trim()) cars.push({ unit: String(r[0]).trim().replace(/호$/, ''), plate: raw, region: m[1] || '', num: m[2], letter: m[3], last4: m[4], note: String(r[2] || '').trim() });
    else broken++;
  });
  return { cars: cars, broken: broken };
}

// ---- Phones: state in the sheet, token hashes in the script properties ----
function props_() { return PropertiesService.getScriptProperties(); }
function tokens_() {
  var all = props_().getProperties(), out = {};
  for (var k in all) if (k.indexOf('p_') === 0) out[k.slice(2)] = all[k];
  return out;
}
// "받음" is what older sheets hold in this column.
function isOwner_(row) { return /^(예|받음)$/.test(String(row[3] || '').trim()); }
function phone_(id) {
  var rows = phonesSheet_().getDataRange().getDisplayValues();
  for (var i = 1; i < rows.length; i++) if (rows[i][0] === id)
    return { id: id, row: i + 1, state: rows[i][2].trim(), owner: isOwner_(rows[i]), unit: unit_(rows[i][7]) };
  return null; // a deleted row blocks the phone
}
function tab_(name, head) {
  var ss = book_(), sheet = ss.getSheetByName(name);
  if (sheet) return sheet;
  sheet = ss.insertSheet(name, ss.getNumSheets());
  sheet.getRange(1, 1, sheet.getMaxRows(), head.length).setNumberFormat('@');
  sheet.getRange(1, 1, 1, head.length).setValues([head]).setFontWeight('bold').setBackground('#0a4da3').setFontColor('#ffffff');
  sheet.setFrozenRows(1);
  return sheet;
}
function pick_(list) { return SpreadsheetApp.newDataValidation().requireValueInList(list, true).build(); }
function yes_() { return pick_(['예']); }
function phonesSheet_() { return tab_(PHONES, PHONE_HEAD); }

function cleanCode_(s) { return String(s || '').normalize('NFC').replace(/[\s\-]/g, '').toUpperCase(); }
function hash_(s) {
  var p = props_(), salt = p.getProperty('salt');
  if (!salt) { salt = Utilities.getUuid() + Utilities.getUuid(); p.setProperty('salt', salt); }
  return Utilities.base64Encode(Utilities.computeHmacSha256Signature(s, salt, Utilities.Charset.UTF_8));
}
// Letters and digits that are not mistaken for each other.
function random_(n) {
  var set = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', out = '';
  while (out.length < n) {
    Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Utilities.getUuid())
      .forEach(function (b) { if (out.length < n) out += set[b & 31]; });
  }
  return out;
}
function kind_(s) { return s === 'Android' ? '안드로이드' : s === 'iPhone' ? '아이폰' : '기타 기기'; }

// ---- Usage log: counts only. Looked-up plates are never written. ----
function stamp_(f) { return Utilities.formatDate(new Date(), TZ, f); }
function todayRows_() {
  var day = stamp_('yyyy-MM-dd');
  return tab_(LOG, LOG_HEAD).getDataRange().getDisplayValues().map(function (r, i) {
    return { row: i + 1, day: r[0], id: r[1], count: Number(r[2]), misses: Number(r[3]) };
  }).filter(function (r) { return r.day === day; });
}
function log_(phone, mine, miss) {
  var sheet = tab_(LOG, LOG_HEAD), time = stamp_('HH:mm');
  if (mine) {
    sheet.getRange(mine.row, 3, 1, 2).setValues([[mine.count + 1, mine.misses + (miss ? 1 : 0)]]);
    sheet.getRange(mine.row, 6).setValue(time);
  } else {
    add_(sheet, [stamp_('yyyy-MM-dd'), phone.id, 1, miss ? 1 : 0, time, time]);
    prune_(sheet);
    prune_(tab_(ALERTS, ALERT_HEAD));
  }
  phonesSheet_().getRange(phone.row, 6).setValue(stamp_('yyyy-MM-dd HH:mm'));
}
function add_(sheet, row) {
  var at = sheet.getLastRow() + 1;
  if (at > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), 100);
  sheet.getRange(at, 1, 1, row.length).setNumberFormat('@').setValues([row]);
}
function prune_(sheet, days) {
  var limit = Utilities.formatDate(new Date(Date.now() - (days || LIMIT.keepDays) * 864e5), TZ, 'yyyy-MM-dd');
  var rows = sheet.getDataRange().getDisplayValues(), n = 0;
  while (n + 1 < rows.length && rows[n + 1][0].slice(0, 10) < limit) n++;
  if (n) sheet.deleteRows(2, n);
}
function alert_(id, text) {
  var phone = id && phone_(id);
  add_(tab_(ALERTS, ALERT_HEAD), [stamp_('yyyy-MM-dd HH:mm'), id + (phone && phone.unit ? ' (' + phone.unit + '호)' : ''), text, '']);
}
function alertOnce_(id, kind, text) {
  var key = 'a_' + kind + '_' + id, day = stamp_('yyyy-MM-dd'), p = props_();
  if (p.getProperty(key) === day) return;
  p.setProperty(key, day);
  alert_(id, text);
}
// Alerts not checked yet. Only the owner's phone gets them.
function alerts_() {
  return tab_(ALERTS, ALERT_HEAD).getDataRange().getDisplayValues().map(function (r, i) {
    return { row: i + 1, at: r[0], phone: r[1], text: r[2], seen: String(r[3] || '').trim() };
  }).slice(1).filter(function (a) { return a.at && !a.seen; });
}
function pending_(phone) { return phone.owner ? alerts_().length : 0; }
// The owner checked one alert: its row is deleted. Already gone is fine.
function seen_(req) {
  var phone = who_(req.token), gone = req.alert || {};
  if (phone.error) return phone;
  if (!phone.owner) return { error: 'bad_request' };
  var hit = alerts_().filter(function (a) { return a.at === gone.at && a.phone === gone.phone && a.text === gone.text; })[0];
  if (hit) tab_(ALERTS, ALERT_HEAD).deleteRows(hit.row, 1);
  return { alertList: alerts_().map(function (a) { return { at: a.at, phone: a.phone, text: a.text }; }) };
}

// ---- Sheet menu ----
function onOpen() {
  SpreadsheetApp.getUi().createMenu('차량 확인 앱')
    .addItem('① 웹 앱 주소 넣기', 'menuUrl')
    .addItem('② 공용 코드 정하기 (바꾸기)', 'menuCode')
    .addSeparator()
    .addItem('연결 링크 보기', 'menuLink')
    .addItem('알림 모두 확인함으로 표시', 'menuSeen')
    .addToUi();
}
function ask_(title, text) {
  var ui = SpreadsheetApp.getUi(), r = ui.prompt(title, text, ui.ButtonSet.OK_CANCEL);
  return r.getSelectedButton() === ui.Button.OK ? r.getResponseText().trim() : null;
}
function say_(text) { SpreadsheetApp.getUi().alert(text); }
function link_() {
  var id = props_().getProperty('deployment');
  return id ? APP_URL + '#' + id : '';
}
function menuUrl() {
  var v = ask_('웹 앱 주소 넣기', '배포가 끝난 창의 "웹 앱" URL을 붙여 넣어 주세요. /exec 로 끝나는 주소입니다.');
  if (v === null) return;
  var m = v.match(/\/s\/(AKfy[\w-]+)\/exec/);
  if (!m) return say_('주소가 맞지 않습니다. https://script.google.com/ 으로 시작하고 /exec 로 끝나는 주소를 넣어 주세요.');
  props_().setProperty('deployment', m[1]);
  say_('저장했습니다. 이제 "② 공용 코드 정하기 (바꾸기)"를 눌러 주세요.');
}
function menuCode() {
  if (!link_()) return say_('먼저 "① 웹 앱 주소 넣기"를 해 주세요.');
  var p = props_(), old = p.getProperty('code'), code;
  for (;;) {
    code = ask_(old ? '공용 코드 바꾸기' : '공용 코드 정하기', (old ? '바꾸면 지금 연결된 폰이 모두 끊기고, 새 코드를 넣어야 다시 쓸 수 있습니다.\n' : '') +
      '쓰고 싶은 코드를 4자 이상으로 넣어 주세요. 길고 글자가 섞일수록 안전합니다. 비워 두면 추측하기 어려운 코드를 자동으로 만듭니다.');
    if (code === null) return;
    if (!code) { var r = random_(10); code = r.slice(0, 5) + '-' + r.slice(5); }
    var problem = codeProblem_(code);
    if (!problem) break;
    say_(problem);
  }
  saveCode_(code);
  box_('연결 정보', '<p>이 창을 닫으면 코드는 다시 볼 수 없습니다. 먼저 내 폰을 연결한 뒤, 입주민에게 링크와 코드를 따로 보내 주세요.</p>' + field_('연결 링크', link_()) + field_('공용 확인 코드', code));
}
/**
 * The same without the sheet menu, for browsers that only show the mobile sheet:
 * add a script property "new_code" in the project settings, then run this from the editor.
 */
function changeCode() {
  var p = props_(), code = p.getProperty('new_code');
  p.deleteProperty('new_code');
  if (!code) throw new Error('스크립트 속성 new_code에 새 코드를 먼저 넣어 주세요.');
  var problem = codeProblem_(code);
  if (problem) throw new Error(problem);
  saveCode_(code);
  console.log('공용 코드를 바꿨습니다. 연결된 폰은 모두 끊겼습니다.');
}
function codeProblem_(code) {
  var c = cleanCode_(code);
  if (c.length < 4 || /^(.)\1+$/.test(c)) return '너무 짧거나 쉬운 코드입니다. 같은 글자만 반복하지 말고 4자 이상으로 넣어 주세요.';
  return hash_(c) === props_().getProperty('code') ? '지금 쓰는 코드와 같습니다. 다른 코드를 넣어 주세요.' : '';
}
function saveCode_(code) {
  var p = props_();
  // Every phone connected with the old code stops working at once.
  for (var id in tokens_()) p.deleteProperty('p_' + id);
  p.setProperty('code', hash_(cleanCode_(code)));
  var sheet = phonesSheet_();
  if (sheet.getLastRow() > 1) sheet.getRange(2, 1, sheet.getLastRow() - 1, PHONE_HEAD.length).clearContent();
}
function menuLink() {
  if (!link_()) return say_('먼저 "① 웹 앱 주소 넣기"를 해 주세요.');
  box_('연결 링크', '<p>입주민에게만 보내 주세요. 확인 코드가 있어야 열립니다.</p>' + field_('연결 링크', link_()));
}
function menuSeen() {
  var sheet = tab_(ALERTS, ALERT_HEAD), n = sheet.getLastRow() - 1;
  if (n > 0) sheet.getRange(2, 4, n, 1).setValue('확인');
  say_('알림을 모두 확인함으로 표시했습니다.');
}
function esc_(s) { return String(s).replace(/[&<>"]/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
function field_(label, value) {
  return '<label>' + label + '<textarea readonly rows="3" onclick="this.select()">' + esc_(value) + '</textarea></label>';
}
function box_(title, html) {
  SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutput(
    '<style>body{font:15px sans-serif}textarea{display:block;width:100%;box-sizing:border-box;margin:4px 0 14px;font:15px monospace}</style>' + html
  ).setWidth(420).setHeight(330), title);
}
