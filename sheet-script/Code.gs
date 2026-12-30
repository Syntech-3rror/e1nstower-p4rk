/**
 * Lookup service for the private registered-car sheet.
 *
 * Bound to the sheet. Deploy as a web app: execute as "Me", access "Anyone".
 * The sheet itself stays private. This script answers only phones that were
 * connected with the shared code. The last 4 digits alone get the plates that have them,
 * a whole plate only gets whether it is registered. Units and notes go to the owner's phone alone.
 * No unit or note is ever sent to another phone.
 * Any connected phone can register a visiting car, which is valid for a day.
 * Residents who gave the chat password can do the same in KakaoTalk, and can ask for a car to be put on the list.
 * It gets there only when the owner approves it on the owner's phone.
 * No plate, code or address is written in this file.
 *
 * A web app has no "active" spreadsheet, so the sheet is opened by its ID. That needs
 * the permission for spreadsheets in general, but only the one saved by setup() is opened.
 */

var VERSION = '20';
var APP_URL = 'https://syntech-3rror.github.io/e1nstower-p4rk/';
var TZ = 'Asia/Seoul';
var LIST = '명단', PHONES = '연결된 폰', LOG = '사용 기록', ALERTS = '알림', VISITORS = '미확인 차량', VISITS = '방문차량', CHATS = '카톡 사용자', ASKS = '입주민 신청';
var PHONE_HEAD = ['폰', '기기', '상태', '관리자', '연결한 때', '마지막 사용', '메모', '호수'];
var LOG_HEAD = ['날짜', '폰', '조회', '명단에 없던 조회', '처음', '마지막'];
var VISITOR_HEAD = ['날짜', '차량번호', '상태', '내용'];
var VISIT_HEAD = ['등록한 때', '차량번호', '호수', '등록한 곳', '만료'];
var CHAT_HEAD = ['이름', '호수', '상태', '확인한 때', '메모'];
var ASK_HEAD = ['신청한 때', '차량번호', '호수', '신청한 곳', '상태', '처리한 때'];
var ALERT_HEAD = ['시각', '폰', '내용', '확인함'];
var NO_END = '9999-12-31 23:59';
var LIMIT = {
  codeFails: 10,       // wrong codes in 10 minutes, all phones together
  lockSeconds: 1800,
  codeFailsDay: 20,    // wrong codes in a day, which stop new connections until midnight
  phones: 100,         // connected phones
  burst: 40,           // lookups in 10 minutes, per phone
  day: 300,            // lookups in a day, per phone
  warnBurst: 15,       // lookups in 10 minutes that raise an alert
  warnMisses: 20,      // unlisted lookups in a row that raise an alert
  warnDay: 60,
  visitHours: 24,      // how long a visiting car stays valid
  visits: 10,          // visiting cars registered in a day, per phone
  chatFails: 5,        // wrong chat passwords, per KakaoTalk user, which stop that user for 6 hours
  chatFailsDay: 30,    // wrong chat passwords in a day, all users together
  chats: 200,          // KakaoTalk users
  unitCars: 2,         // cars on the list and waiting for it, per unit
  asks: 5,             // cars asked for in a day, per KakaoTalk user
  keepDays: 90,
  visitKeepDays: 365   // registered visiting cars
};

var FUNCTIONS = [
  'book_', 'setup', 'fingerprint_', 'checkApp', 'doGet', 'doPost', 'json_', 'login_', 'who_', 'find_', 'memo_', 'memos_', 'key_', 'visit_', 'saveVisit_', 'visits_', 'visitors_', 'cars_',
  'props_', 'tokens_', 'isOwner_', 'phone_', 'unit_', 'known_', 'home_', 'tab_', 'pick_', 'yes_', 'phonesSheet_', 'cleanCode_', 'hash_',
  'random_', 'kind_', 'stamp_', 'todayRows_', 'log_', 'add_', 'prune_', 'end_', 'alert_', 'alertOnce_', 'alerts_', 'seen_', 'pending_', 'onOpen',
  'ask_', 'say_', 'link_', 'menuUrl', 'menuCode', 'changeCode', 'codeProblem_', 'saveCode_', 'menuLink', 'menuSeen',
  'esc_', 'field_', 'box_', 'chat_', 'chatUser_', 'chatLogin_', 'chatPlate_', 'chatOpen_', 'chatCars_', 'chatCancel_', 'applyCar_', 'asks_', 'requests_', 'decide_', 'push_', 'menuChat', 'changeChat', 'chatProblem_', 'saveChat_'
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
  tab_(CHATS, CHAT_HEAD);
  tab_(ASKS, ASK_HEAD);
  var sheet = phonesSheet_();
  if (!sheet.getRange(1, 8).getDisplayValue()) sheet.getRange(1, 8).setValue(PHONE_HEAD[7]); // sheets made before units were asked
  // Connections that were interrupted before the phone was written to the sheet.
  for (var id in tokens_()) if (!phone_(id)) p.deleteProperty('p_' + id);
  var list = cars_(), visitors = memos_();
  var owners = sheet.getDataRange().getDisplayValues().slice(1).filter(function (r) { return isOwner_(r); }).map(function (r) { return r[0]; });
  console.log(VERSION + '판 준비 완료. 호수가 보이는 폰: ' + (owners.join(', ') || '없음') + '. 명단 ' + list.cars.length + '대, 읽지 못한 줄 ' + list.broken + '개, 미확인 차량 ' + (visitors ? visitors.length + '줄' : '탭의 첫 줄이 다름') + ', 유효한 방문차량 ' + (visits_() ? visitors_().length + '대' : '탭의 첫 줄이 다름') + ', 공용 코드 ' + (p.getProperty('code') ? '있음' : '없음') + ', 챗봇 비밀번호 ' + (p.getProperty('chat_code') ? '있음' : '없음') + ', 챗봇 중계 키 ' + (p.getProperty('chat_key') ? '있음' : '없음') + ', 챗봇 설치 링크 ' + (link_() ? '있음' : '없음') + ', 가이드 이미지 ' + (p.getProperty('guide') ? '있음' : '없음') + ', 신청 탭 ' + (asks_() ? '정상' : '첫 줄이 다름') + ', 코드 지문 ' + fingerprint_());
}

// A short mark of the pasted code: a missing or changed function gives a different one.
function fingerprint_() {
  var text = FUNCTIONS.map(function (name) {
    var fn = globalThis[name];
    if (typeof fn !== 'function') throw new Error('Code.gs에 ' + name + ' 함수가 없습니다. 파일 전체를 다시 붙여 넣어 주세요.');
    return String(fn);
  }).join('') + JSON.stringify([VERSION, NO_END, LIMIT, PHONE_HEAD, LOG_HEAD, ALERT_HEAD, VISITORS, VISITOR_HEAD, VISITS, VISIT_HEAD, CHATS, CHAT_HEAD, ASKS, ASK_HEAD]);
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
        out = req.action === 'login' ? login_(req) : req.action === 'find' ? find_(req) : req.action === 'memo' ? memo_(req) : req.action === 'visit' ? visit_(req) : req.action === 'seen' ? seen_(req) : req.action === 'home' ? home_(req) : req.action === 'chat' ? chat_(req) : req.action === 'requests' || req.action === 'decide' ? decide_(req) : req.action === 'push' ? push_(req) : { error: 'bad_request' };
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
  // The owner patrols with this app: only the daily limit applies to that phone.
  if (!phone.owner && recent.length >= LIMIT.burst || today >= LIMIT.day) {
    alertOnce_(id, 'limit', '조회 한도(10분 ' + LIMIT.burst + '번, 하루 ' + LIMIT.day + '번)를 넘어 조회를 막았습니다.');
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
      return c.visitor ? { unit: c.unit, plate: c.plate, visitor: true, until: c.until === NO_END ? '' : c.until, times: c.times } : { unit: c.unit, plate: c.plate, note: c.note };
    }),
    requests: requests_(),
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
  return saveVisit_(phone.id, unit, car);
}
function saveVisit_(from, unit, car) {
  if (cars_().cars.some(function (c) { return key_(c) === key_(car); })) return { error: 'listed' };
  tab_(VISITS, VISIT_HEAD);
  var rows = visits_();
  if (!rows) return { error: 'visit_tab' };
  var time = function (ms) { return Utilities.formatDate(new Date(Date.now() + ms), TZ, 'yyyy-MM-dd HH:mm'); };
  // The same car sent twice in a row, for example after a lost answer, is one registration.
  var again = rows.filter(function (r) { return key_(r) === key_(car) && r.unit === unit && r.from === from && r.at >= time(-600000) && r.until !== '취소' && r.until > time(0); })[0];
  if (again) return { until: again.until };
  if (rows.filter(function (r) { return r.from === from && r.at.slice(0, 10) === stamp_('yyyy-MM-dd'); }).length >= LIMIT.visits) return { error: 'visit_limit' };
  var sheet = tab_(VISITS, VISIT_HEAD), until = time(LIMIT.visitHours * 36e5);
  add_(sheet, [time(0), (car.region ? car.region + ' ' : '') + car.num + car.letter + ' ' + car.last4, unit, from, until]);
  prune_(sheet, LIMIT.visitKeepDays, rows);
  return { until: until };
}
// Every row that can be read. null: the columns are not the expected ones.
function visits_() {
  var sheet = book_().getSheetByName(VISITS), out = [];
  if (!sheet) return out;
  var rows = sheet.getDataRange().getDisplayValues();
  if (VISIT_HEAD.some(function (h, i) { return String(rows[0][i] || '').trim() !== h; })) return null;
  rows.slice(1).forEach(function (r, i) {
    var m = r[1].normalize('NFC').replace(/[\s·.\-]/g, '').match(/^([가-힣]{2,})?(\d+)([가-힣])(\d{4})$/);
    if (m) out.push({ row: i + 2, at: r[0].trim(), plate: r[1].trim(), unit: r[2].trim().replace(/호$/, ''), from: r[3].trim(), until: end_(r[4]), region: m[1] || '', num: m[2], letter: m[3], last4: m[4] });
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
    cars[k].times = rows.filter(function (r) { return key_(r) === k && r.until !== '취소'; }).length;
    return cars[k];
  });
}

// ---- KakaoTalk: the relay sends the text of one message and the user's opaque key ----
// Only the menu choice is remembered, for 10 minutes: the plate that follows needs no second question. The answer is { text, pick: [[label, message]], buttons: [[label, message]], link: [label, address], linkMore: [label, message], images: [address] }.
function chat_(req) {
  var all = props_().getProperties(), key = all.chat_key;
  if (!key || req.key !== key || !req.user) return { error: 'auth' };
  var text = String(req.text || '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, 200);
  var hash = hash_('kakao ' + req.user), user = chatUser_(hash, all), car = chatPlate_(text);
  // The guide's picture addresses with spaces between. Kakao shows 3 in one answer, the next ones follow by a button. The button is there once they are set.
  var guide = (all.guide || '').split(/\s+/).filter(function (u) { return /^https:\/\//.test(u); });
  var result = ['차량 등록 결과', '차량 등록 결과'], cancel = ['등록·신청 취소', '등록·신청 취소'], home = ['처음으로', '처음으로'];
  // "pick" is up to 3 large buttons inside the bubble, "buttons" the row under it. KakaoTalk shows only 3 or 4 of the row without scrolling,
  // so a row stays short: its last button goes back to the first screen, which has everything else.
  var first = function (text) {
    return { text: text + '\n\n아래에서 원하시는 항목을 골라 주세요.', pick: [['방문차량 등록', '방문차량 등록'], ['입주민 차량 등록 신청', '입주민 차량 등록 신청'], ['내 차량 확인', '내 차량 확인']],
      buttons: [result].concat(after().slice(0, -1), [['앱 설치', '앱 설치']], guide.length ? [['이용 가이드', '이용 가이드']] : []) };
  };
  // A visiting car is registered at once (등록), a resident's car waits for approval (등록 신청). Older names, also in the guide people have, still work when typed.
  // Cancelling is offered only when there is something to cancel.
  var after = function (visits, asks) { return (user && chatOpen_(user, visits, asks).length ? [cancel] : []).concat([home]); };
  if (user && user.state !== '사용') return { text: '관리자가 이용을 막았습니다. 관리자에게 문의해 주세요.' };
  // "804호 1234" also reads as a rental car's plate: from someone not confirmed yet it is a unit and a password.
  var login = (!car || !user) && text.match(/^(\d{3,4}) ?호?[ ,]+(\S.*)$/);
  if (login) return chatLogin_(hash, user, login[1], login[2], first);
  if (!user) return { text: '아인스타워 입주민만 쓸 수 있습니다.\n\n처음 한 번만 호수와 비밀번호를 띄어 써서 보내 주세요.\n예: 101 비밀번호' };

  if (/취소/.test(text)) return chatCancel_(user, car, text, after);
  var visit = /방문/.test(text), listed = /입주민/.test(text), cache = CacheService.getScriptCache();
  if (!car && !/\d{4}/.test(text)) visit !== listed ? cache.put('w_' + hash, visit ? '방문' : '입주민', 600) : cache.remove('w_' + hash);
  if (car && !visit && !listed) { var chosen = cache.get('w_' + hash); visit = chosen === '방문'; listed = chosen === '입주민'; }
  if (/결과/.test(text)) {
    var mine = (asks_() || []).filter(function (a) { return a.from === user.id; }).slice(-3).reverse();
    return { text: mine.length ? '입주민 차량 등록 결과입니다.\n\n' + mine.map(function (a) { return a.plate + ': ' + (a.state === '대기' ? '승인을 기다리는 중' : a.state); }).join('\n') : '등록을 신청한 입주민 차량이 없습니다.', buttons: after() };
  }
  if (!car && /(내|본인|등록된) ?차량/.test(text)) return chatCars_(user, after);
  if (!car && guide.length && /가이드|사용법/.test(text)) {
    var part = Math.max(1, Number((text.match(/(\d+)$/) || [])[1]) || 1), next = part * 3 < guide.length;
    if ((part - 1) * 3 >= guide.length) part = 1, next = guide.length > 3;
    return { text: '이용 가이드입니다.', images: guide.slice(part * 3 - 3, part * 3), buttons: (next ? [['가이드 다음 쪽', '이용 가이드 ' + (part + 1)]] : []).concat([home]) };
  }
  // The link lets nobody in without the app's code, which is never sent here.
  // Kakao has no copy button, so the address alone comes in a bubble that can be pressed long.
  if (!car && /링크/.test(text) && link_()) return { text: link_(), buttons: [home] };
  if (!car && /설치|어플|앱/.test(text)) return link_() ? { text: '아인스타워 차량 확인 앱입니다.\n\n1. 아래 "앱 열기"를 눌러 주세요. (Chrome 또는 Safari 권장)\n2. 화면 안내대로 설치합니다.\n3. 확인 코드와 호수를 넣습니다. 확인 코드는 관리자에게 받아 주세요. 챗봇 비밀번호와 다릅니다.', link: ['앱 열기', link_()], linkMore: ['앱 링크 받기', '앱 링크 받기'], buttons: [home] } : { text: '설치 링크가 아직 준비되지 않았습니다. 관리자에게 알려 주세요.', buttons: [home] };
  if (!car) {
    if (/\d{4}/.test(text)) return { text: '차량번호를 읽지 못했습니다. 앞자리와 한글까지 번호 전체를 보내 주세요.\n예: 123가 4567', buttons: [home] };
    if (visit || listed) return { text: (visit ? '24시간 동안 방문차량으로 등록합니다.' : '입주민 차량 등록을 신청합니다. 관리자가 승인하면 명단에 들어갑니다.') + '\n\n차량번호 전체를 보내 주세요.\n예: 123가 4567', buttons: [home] };
    return first(user.unit + '호로 확인됐습니다.');
  }
  var plate = (car.region ? car.region + ' ' : '') + car.num + car.letter + ' ' + car.last4;
  var asVisit = ['방문차량 등록 (24시간)', plate + ' 방문차량 등록'], asListed = ['입주민 차량 등록 신청', plate + ' 입주민 차량 등록 신청'];
  if (visit === listed) return { text: plate + '\n\n번호가 맞으면 어떻게 등록할지 골라 주세요. 틀리면 번호를 다시 보내 주세요.', pick: [asVisit, asListed], buttons: [home] };
  var d = visit ? saveVisit_(user.id, user.unit, car) : applyCar_(user, car, plate);
  if (d.until) return { text: plate + '\n방문차량으로 등록했습니다.\n\n' + user.unit + '호 방문, ' + d.until.replace(/^\d+-0?(\d+)-0?(\d+) /, '$1월 $2일 ') + '까지', buttons: [cancel, home] };
  // The relay wakes the owner's phone with "push" after the answer. KakaoTalk never gets it.
  if (d.asked) return { push: d.fresh && all.push ? JSON.parse(all.push) : null, text: plate + '\n입주민 차량 등록을 신청했습니다.\n\n관리자가 승인하면 명단에 들어갑니다. 결과는 "차량 등록 결과"를 눌러 확인해 주세요. 그 전에 주차하면 방문차량으로도 등록해 주세요.', pick: [asVisit, result, cancel], buttons: [home] };
  return { text: d.error === 'listed' ? plate + '\n이미 등록된 입주민 차량입니다.' :
    d.error === 'full' ? '입주민 차량은 한 호수에 ' + LIMIT.unitCars + '대까지 등록을 신청할 수 있습니다. ' + user.unit + '호는 등록됐거나 승인을 기다리는 차량이 이미 ' + LIMIT.unitCars + '대입니다.\n\n바꿔야 하는 차량이 있으면 관리자에게 알려 주세요.' :
    /_limit$/.test(d.error) ? '오늘 보낼 수 있는 수를 넘었습니다. 내일 다시 하거나 관리자에게 알려 주세요.' :
    '등록하지 못했습니다. 관리자에게 알려 주세요.', buttons: [home] };
}
// The user's own visiting cars that are still valid and cars still waiting for approval, newest first.
function chatOpen_(user, visits, asks) {
  var now = stamp_('yyyy-MM-dd HH:mm'), open = [];
  (visits || visits_() || []).forEach(function (r) { if (r.from === user.id && /^\d{4}-/.test(r.until) && r.until > now) open.push({ at: r.at, row: r.row, key: key_(r), plate: r.plate, visit: true }); });
  (asks || asks_() || []).forEach(function (a) { var c = chatPlate_(a.plate); if (a.from === user.id && a.state === '대기' && c) open.push({ at: a.at, row: a.row, key: key_(c), plate: a.plate, visit: false }); });
  return open.sort(function (a, b) { return a.at < b.at ? 1 : a.at > b.at ? -1 : b.row - a.row; });
}
// Cars of the user's unit. The unit is only what the user typed, so a neighbour could name another one:
// plates that this user did not send in KakaoTalk come without the last two digits.
function chatCars_(user, after) {
  var visits = visits_() || [], asks = asks_() || [], now = stamp_('yyyy-MM-dd HH:mm'), mine = {}, soon = {};
  asks.forEach(function (a) { var c = chatPlate_(a.plate); if (c && a.from === user.id && a.state === '승인') mine[key_(c)] = 1; });
  var hide = function (plate) { return plate.replace(/\d\d$/, '••'); };
  var listed = cars_().cars.filter(function (c) { return c.unit === user.unit; }).map(function (c) { return mine[key_(c)] ? c.plate : hide(c.plate); });
  visits.forEach(function (v) {
    if (v.unit !== user.unit || !/^\d{4}-/.test(v.until) || v.until <= now) return;
    var k = key_(v), own = v.from === user.id, old = soon[k];
    if (!old || old.until < v.until) soon[k] = { plate: v.plate, until: v.until, own: own || !!old && old.own };
    else if (own) old.own = true;
  });
  var guests = Object.keys(soon).map(function (k) {
    var v = soon[k];
    return (v.own ? v.plate : hide(v.plate)) + (v.until === NO_END ? '' : ' (' + v.until.replace(/^\d+-0?(\d+)-0?(\d+) /, '$1월 $2일 ') + '까지)');
  });
  return { text: user.unit + '호 차량입니다.\n\n[입주민 차량]\n' + (listed.join('\n') || '등록된 차량이 없습니다.') + '\n\n[방문차량]\n' + (guests.join('\n') || '등록된 차량이 없습니다.') +
    '\n\n' + (/••/.test(listed.concat(guests).join()) ? '직접 카카오톡으로 등록한 차량만 번호가 모두 보입니다. ' : '') + '빠졌거나 잘못된 차량이 있으면 관리자에게 알려 주세요.', buttons: after(visits, asks) };
}
// The user picks which one to cancel.
// The row stays with "취소" in it, so a car cannot be registered and wiped from the record.
function chatCancel_(user, car, text, after) {
  var now = stamp_('yyyy-MM-dd HH:mm'), open = chatOpen_(user), seen = {};
  if (car) {
    var gone = open.filter(function (o) { return o.key === key_(car) && o.visit === /방문/.test(text); });
    // The same car can have several rows when it was registered again to extend it.
    gone.forEach(function (o) {
      if (o.visit) book_().getSheetByName(VISITS).getRange(o.row, 5).setValue('취소');
      else book_().getSheetByName(ASKS).getRange(o.row, 5, 1, 2).setValues([['취소', now]]);
    });
    if (gone.length) return { text: gone[0].plate + '\n' + (gone[0].visit ? '방문차량 등록을' : '입주민 차량 등록 신청을') + ' 취소했습니다.', buttons: after() };
  }
  var cars = open.filter(function (o) { var k = o.key + o.visit; return !seen[k] && (seen[k] = true); }).slice(0, 9);
  var none = car ? '이미 취소됐거나 끝난 등록 또는 신청입니다.' : '';
  if (!cars.length) return { text: none || '취소할 등록이나 신청이 없습니다.', buttons: after() };
  // A button holds 14 letters, so what each car is stands in the text. A car that is both keeps the two apart on the buttons.
  var kind = function (o) { return o.visit ? '방문차량 등록' : '입주민 차량 등록 신청'; };
  var list = cars.map(function (o) { return o.plate + ': ' + kind(o); }).join('\n');
  cars = cars.map(function (o) { return [o.plate + (!seen[o.key + !o.visit] ? ' 취소' : o.visit ? ' 방문' : ' 신청'), o.plate + ' ' + kind(o) + ' 취소']; });
  return { text: (none ? none + '\n\n' : '') + '취소할 차량을 골라 주세요.\n\n' + list, pick: cars.slice(0, 3), buttons: cars.slice(3).concat([['처음으로', '처음으로']]) };
}
function chatUser_(hash, all) {
  var id = '';
  for (var k in all) if (k.indexOf('k_') === 0 && all[k] === hash) id = k.slice(2);
  if (!id) return null;
  var rows = tab_(CHATS, CHAT_HEAD).getDataRange().getDisplayValues();
  for (var i = 1; i < rows.length; i++) if (rows[i][0] === id) return { id: id, row: i + 1, unit: unit_(rows[i][1]), state: rows[i][2].trim() };
  props_().deleteProperty('k_' + id); // a deleted row means giving the password again
  return null;
}
// The unit is what the resident typed. The password shows only that the resident was told it.
function chatLogin_(hash, user, unit, code, first) {
  var cache = CacheService.getScriptCache(), p = props_(), day = stamp_('yyyy-MM-dd');
  var fails = Number(cache.get('c_' + hash) || 0), wrong = (p.getProperty('chat_wrong') || '').split(' ');
  var today = wrong[0] === day ? Number(wrong[1]) : 0, locked = { text: '비밀번호가 여러 번 틀려 잠시 막았습니다. 내일 다시 하거나 관리자에게 문의해 주세요.' };
  if (fails >= LIMIT.chatFails || today >= LIMIT.chatFailsDay) return locked;
  if (!p.getProperty('chat_code')) return { text: '아직 비밀번호가 정해지지 않았습니다. 관리자에게 알려 주세요.' };
  if (hash_('chat ' + cleanCode_(code)) !== p.getProperty('chat_code')) {
    cache.put('c_' + hash, String(fails + 1), 21600);
    p.setProperty('chat_wrong', day + ' ' + (today + 1));
    if (today + 1 >= LIMIT.chatFailsDay) alertOnce_('', 'chat', '틀린 챗봇 비밀번호가 오늘 ' + LIMIT.chatFailsDay + '번 들어와 새 확인을 내일까지 막았습니다.');
    if (fails + 1 >= LIMIT.chatFails) return locked;
    return { text: '비밀번호가 맞지 않습니다. 호수와 비밀번호를 다시 보내 주세요.\n예: 101 비밀번호\n\n' + LIMIT.chatFails + '번 틀리면 잠시 막힙니다. (지금 ' + (fails + 1) + '번)' };
  }
  cache.remove('c_' + hash);
  var sheet = tab_(CHATS, CHAT_HEAD);
  if (user) { if (user.unit !== unit) { sheet.getRange(user.row, 2).setNumberFormat('@').setValue(unit); alert_(user.id, '카톡 사용자가 호수를 ' + user.unit + '호에서 ' + unit + '호로 바꿨습니다.'); } }
  else {
    if (sheet.getLastRow() > LIMIT.chats) return { text: '이용할 수 있는 인원을 넘었습니다. 관리자에게 알려 주세요.' };
    var n = Number(p.getProperty('lastChat') || 0) + 1, id = '톡 ' + n;
    p.setProperty('lastChat', String(n));
    add_(sheet, [id, unit, '사용', stamp_('yyyy-MM-dd HH:mm'), '']);
    sheet.getRange(sheet.getLastRow(), 3).setDataValidation(pick_(['사용', '차단']));
    p.setProperty('k_' + id, hash);
    alert_(id, '새 카톡 사용자가 확인됐습니다. ' + unit + '호로 적었습니다.' + (known_(unit) ? '' : ' 명단에 없는 호수입니다.'));
  }
  return first(unit + '호 입주민으로 확인됐습니다. 다음부터는 비밀번호를 묻지 않습니다.');
}
function chatPlate_(text) {
  var s = text.replace(/입주민|방문|차량|차|등록|신청|취소|번호/g, '').replace(/[\s·.,\-]/g, '');
  var m = s.match(/^(서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주)?(\d{1,3})([가-힣])(\d{4})$/);
  return m && (m[1] || m[2].length > 1) ? { region: m[1] || '', num: m[2], letter: m[3], last4: m[4] } : null;
}
// ---- Cars that residents asked to have on the list ----
function applyCar_(user, car, plate) {
  var list = cars_().cars, ofUnit = function (c) { return c.unit === user.unit; };
  if (list.some(function (c) { return key_(c) === key_(car); })) return { error: 'listed' };
  var sheet = tab_(ASKS, ASK_HEAD), all = asks_();
  if (!all) return { error: 'ask_tab' };
  if (all.some(function (a) { return a.state === '대기' && a.plate === plate && a.unit === user.unit; })) return { asked: true }; // sent twice
  // Two rows of one unit that differ only in the leading digits are one car whose plate is still being checked.
  var known = {};
  list.filter(ofUnit).forEach(function (c) { known[c.letter + c.last4] = 1; });
  if (Object.keys(known).length + all.filter(function (a) { return a.state === '대기' && ofUnit(a); }).length >= LIMIT.unitCars) return { error: 'full' };
  if (all.filter(function (a) { return a.from === user.id && a.at.slice(0, 10) === stamp_('yyyy-MM-dd'); }).length >= LIMIT.asks) return { error: 'ask_limit' };
  add_(sheet, [stamp_('yyyy-MM-dd HH:mm'), plate, user.unit, user.id, '대기', '']);
  prune_(sheet, LIMIT.visitKeepDays, all);
  return { asked: true, fresh: true };
}
function asks_() {
  var sheet = book_().getSheetByName(ASKS);
  if (!sheet) return [];
  var rows = sheet.getDataRange().getDisplayValues();
  if (ASK_HEAD.some(function (h, i) { return String(rows[0][i] || '').trim() !== h; })) return null;
  return rows.map(function (r, i) { return { row: i + 1, at: r[0], plate: r[1], unit: r[2], from: r[3], state: r[4].trim() }; }).slice(1).filter(function (a) { return a.at; });
}
function requests_() {
  return (asks_() || []).filter(function (a) { return a.state === '대기'; }).map(function (a) { return { at: a.at, plate: a.plate, unit: a.unit, from: a.from }; });
}
// Only the owner's phone sees the waiting cars and decides. "requests" only reads them, and the alerts, when the app opens.
function decide_(req) {
  var phone = who_(req.token), r = req.request || {};
  if (phone.error) return phone;
  if (!phone.owner) return { error: 'bad_request' };
  if (req.action === 'decide') {
    var hit = (asks_() || []).filter(function (a) { return a.state === '대기' && a.at === r.at && a.plate === r.plate && a.unit === r.unit && a.from === r.from; })[0];
    if (hit) {
      var car = chatPlate_(hit.plate), list = cars_();
      if (req.ok === true) {
        if (!car || !unit_(hit.unit)) return { error: 'bad_request' };
        if (!list.cars.some(function (c) { return key_(c) === key_(car); })) {
          var sheet = book_().getSheetByName(LIST), ho = /호$/.test(sheet.getRange(2, 1).getDisplayValue().trim());
          add_(sheet, [hit.unit + (ho ? '호' : ''), hit.plate]);
        }
      }
      tab_(ASKS, ASK_HEAD).getRange(hit.row, 5, 1, 2).setValues([[req.ok === true ? '승인' : '거절', stamp_('yyyy-MM-dd HH:mm')]]);
    }
  }
  return { requests: requests_(), alerts: pending_(phone), alertList: alerts_().map(function (a) { return { at: a.at, phone: a.phone, text: a.text }; }) };
}

// Where the owner's phone takes notifications, and the key made on that phone for signing them. One phone: the latest.
function push_(req) {
  var phone = who_(req.token), at = String(req.endpoint || ''), key = req.key || {};
  if (phone.error) return phone;
  if (!phone.owner || !/^https:\/\/[^\s"]{10,900}$/.test(at) || ['x', 'y', 'd', 'pub'].some(function (k) { return !/^[\w-]{40,100}$/.test(String(key[k] || '')); })) return { error: 'bad_request' };
  props_().setProperty('push', JSON.stringify({ endpoint: at, key: { x: key.x, y: key.y, d: key.d, pub: key.pub } }));
  return { ok: true };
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
// Rows older than the limit are deleted, except visiting cars without an end.
// "known" are the rows read a moment ago: without an old one there, the sheet is not read again. KakaoTalk waits only 5 seconds.
function prune_(sheet, days, known) {
  var limit = Utilities.formatDate(new Date(Date.now() - (days || LIMIT.keepDays) * 864e5), TZ, 'yyyy-MM-dd');
  if (known && !known.some(function (r) { return r.at.slice(0, 10) < limit && r.until !== NO_END; })) return;
  var rows = sheet.getDataRange().getDisplayValues();
  for (var i = rows.length - 1; i > 0; i--)
    if (/^\d{4}-\d\d-\d\d/.test(rows[i][0]) && rows[i][0].slice(0, 10) < limit && !(sheet.getName() === VISITS && end_(rows[i][4]) === NO_END)) sheet.deleteRows(i + 1, 1);
}
// "무기한" typed in the sheet means no end. In the app and in older rows it is a date that never comes.
function end_(s) { s = String(s || '').trim(); return s === '무기한' ? NO_END : s; }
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
    .addItem('③ 챗봇 비밀번호 정하기 (바꾸기)', 'menuChat')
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
// The chat password is never the app's code: residents type it in a chat that others may see.
function chatProblem_(code) {
  var c = cleanCode_(code);
  if (c.length < 4 || /^(.)\1+$/.test(c)) return '너무 짧거나 쉬운 비밀번호입니다. 같은 글자만 반복하지 말고 4자 이상으로 넣어 주세요.';
  return hash_(c) === props_().getProperty('code') ? '앱의 공용 코드와 같습니다. 다른 비밀번호를 넣어 주세요.' : '';
}
// Only new users need the new password. One who moved out is stopped with "차단" in the sheet, which no password undoes.
function saveChat_(code) { props_().setProperty('chat_code', hash_('chat ' + cleanCode_(code))); }
function menuChat() {
  var code = ask_('챗봇 비밀번호 정하기', '카카오톡에서 입주민인지 확인할 비밀번호를 4자 이상으로 넣어 주세요. 앱의 공용 코드와 달라야 합니다. 바꿔도 이미 확인된 사람은 그대로 쓰고, 새로 들어오는 사람만 새 비밀번호를 넣습니다. 이사 간 사람은 "카톡 사용자" 탭에서 상태를 "차단"으로 바꿔 주세요.');
  if (!code) return;
  var problem = chatProblem_(code);
  if (!problem) saveChat_(code);
  say_(problem || '저장했습니다.');
}
// The same from the editor: add a script property "new_chat_code" first.
function changeChat() {
  var p = props_(), code = p.getProperty('new_chat_code');
  p.deleteProperty('new_chat_code');
  if (!code) throw new Error('스크립트 속성 new_chat_code에 새 비밀번호를 먼저 넣어 주세요.');
  var problem = chatProblem_(code);
  if (problem) throw new Error(problem);
  saveChat_(code);
  console.log('챗봇 비밀번호를 저장했습니다.');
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
