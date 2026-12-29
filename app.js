/* Registered-car check. No plates, codes or sheet addresses are kept in this file. */
{
const $ = id => document.getElementById(id);
const out = $('result'), front = $('front'), last4 = $('last4');
let turn = 0;             // goes up with every new question, so late answers are dropped
let found = null;         // answer being shown: { key, result, cars }
let photoUrl = '';
let taken = null;         // photo from this app's camera that has no answer yet
let timer = 0;

// ---- DOM helper: every value goes in as text, never as markup ----
const el = (tag, cls, ...kids) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  n.append(...kids.filter(k => k != null && k !== ''));
  return n;
};
const btn = (text, fn, cls = '') => {
  const b = el('button', 'btn ' + cls, text);
  b.type = 'button';
  b.onclick = fn;
  return b;
};
const plate = text => el('div', 'plate', el('i'), el('b', '', text));
const show = (kind, ...kids) => {
  out.replaceChildren(el('section', 'card ' + kind, el('div', 'in', ...kids)));
  out.scrollIntoView({ block: 'nearest' });
};
const shot = () => {
  if (!photoUrl) return null;
  const i = el('img', 'shot');
  i.src = photoUrl;
  i.alt = '찍은 번호판 사진';
  return i;
};

// ---- Plate parsing and comparison ----
const squash = s => String(s ?? '').normalize('NFC').replace(/[\s·.-]/g, '');
const parsePlate = s => {
  const m = squash(s).match(/^([가-힣]{2,})?(\d+)([가-힣])(\d{4})$/);
  return m && { region: m[1] || '', num: m[2], letter: m[3], last4: m[4] };
};
const plateText = p => (p.region ? p.region + ' ' : '') + p.num + p.letter + ' ' + p.last4;
// Region, digits, letter and last 4 digits must all be there. Only plates with a region have a single leading digit.
const wholePlate = (a, b) => {
  const p = parsePlate(a + b);
  return p && p.num.length <= 3 && (p.num.length > 1 || p.region) ? p : null;
};

// ---- Private list: the owner's phone gets the matching car, other phones only yes or no ----
const store = {
  get: k => { try { return localStorage.getItem(k) || ''; } catch { return ''; } },
  set: (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch {} }
};
const askSheet = async body => {
  const ctl = new AbortController(), wait = setTimeout(() => ctl.abort(), 25000);
  try {
    // Plain text keeps this a simple request, which Apps Script can answer.
    const r = await fetch(`https://script.google.com/macros/s/${store.get('api')}/exec`, {
      method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      credentials: 'omit', signal: ctl.signal
    });
    const d = await r.json();
    return d && typeof d === 'object' ? d : { error: 'server' };
  } catch { return { error: navigator.onLine === false ? 'offline' : 'network' }; }
  finally { clearTimeout(wait); }
};
// Registered means that the whole plate is the same. The last 4 digits alone only give plates to compare.
// Units and notes come to the owner's phone only.
const find = async p => {
  const ask = () => askSheet({ action: 'find', visit: 1, token: store.get('token'), last4: p.last4, front: { region: p.region, num: p.num, letter: p.letter } });
  const began = Date.now();
  let d = await ask();
  // Google sometimes answers with an error page once: ask again, unless it was a timeout.
  if (d.error === 'network' && Date.now() - began < 10000) {
    await new Promise(ok => setTimeout(ok, 1500));
    d = await ask();
  }
  if (!p.num && d.error === 'bad_request') d = { result: 'full' }; // an older lookup service
  if (d.error) throw d.error;
  if (!Array.isArray(d.cars)) {
    if (!d.result) throw 'server';
    if (!p.num) return { result: 'full', cars: [] };
    return { result: ['match', 'visitor', 'region'].includes(d.result) ? d.result : 'none', cars: [] };
  }
  const same = d.cars.map(c => ({ unit: String(c.unit || ''), note: String(c.note || ''), visitor: c.visitor === true, until: String(c.until || ''), times: Number(c.times) || 0, ...parsePlate(c.plate) })).filter(c => c.last4 === p.last4);
  if (!p.num) {
    showAlerts(d.alerts, d.alertList, d.requests);
    return { result: same.length ? 'pick' : 'none', cars: same };
  }
  const near = same.filter(c => c.num === p.num && c.letter === p.letter);
  const cars = near.filter(c => c.region === p.region);
  showAlerts(d.alerts, d.alertList, d.requests);
  return { result: cars.length ? cars[0].visitor ? 'visitor' : 'match' : near.length && !p.region ? 'region' : 'none', cars, memos: Array.isArray(d.memos) ? d.memos : null };
};

// ---- Result screens ----
const showFull = fromPhoto => {
  show('ask', el('h2', '', '번호 전체를 넣어 주세요'), fromPhoto ? shot() : null,
    el('p', '', '뒤 4자리만으로는 확인하지 않습니다. 앞자리 숫자와 한글까지 넣어 주세요. 예: 123가'));
};
// Every registered car with these last 4 digits. Registered only after the whole plate was compared by eye.
const showPick = (got, p, fromPhoto) => {
  const many = got.cars.length > 1;
  show('ask', el('h2', '', many ? `뒤 4자리가 같은 차가 ${got.cars.length}대입니다` : '이 번호가 맞나요?'), fromPhoto ? shot() : null,
    el('p', '', '실제 번호판과 전체 번호가 같은지 봐 주세요.'),
    ...got.cars.map(c => el('div', 'cand', el('div', 'row', plate(plateText(c)), c.unit && el('strong', '', c.unit + '호')), c.visitor ? el('p', 'note', '방문차량') : null, c.note && el('p', 'note', c.note),
      btn('맞아요', () => {
        front.value = plateText(c).slice(0, -5);
        found = { key: plateText(c), result: c.visitor ? 'visitor' : 'match', cars: [c] };
        showResult(found, c, fromPhoto);
      }))),
    btn(many ? '모두 아니에요' : '아니에요, 다른 차예요', () => showResult({ result: 'none', cars: [], other: true }, p, fromPhoto), 'ghost'));
};
const showResult = (got, p, fromPhoto) => {
  if (got.result === 'full') return showFull(fromPhoto);
  if (got.result === 'pick') return showPick(got, p, fromPhoto);
  const next = btn('다음 차 확인', reset, 'ghost'), photo = taken;
  if (got.result !== 'region') taken = null;
  if (got.result === 'match') return show('yes', el('h2', '', '입주민 차량입니다'),
    ...got.cars.flatMap(c => [c.unit && el('div', 'unit', c.unit + '호'), c.note && el('p', 'note', c.note)]), plate(plateText(p)), next);
  if (got.result === 'visitor') return show('visit', el('h2', '', '방문차량입니다'), plate(plateText(p)),
    ...got.cars.map(c => c.until && el('p', 'note', `${c.unit}호 방문, ${untilText(c.until)}까지${c.times > 1 ? `. 최근 1년 동안 ${c.times}번 등록` : ''}`)), next);
  if (got.result === 'region') return show('ask', el('h2', '', '번호 전체를 넣어 주세요'), plate(plateText(p)),
    el('p', '', '번호판 앞에 서울, 경기 같은 지역 이름이 있으면 앞자리 칸에 함께 넣어 주세요. 예: 서울 12가'),
    btn('지역 이름 넣기', () => { front.focus(); front.setSelectionRange(0, 0); }), next);
  show('no', el('h2', '', '등록 명단에 없습니다'), fromPhoto ? shot() : null, plate(p.num ? plateText(p) : '···· ' + p.last4),
    el('p', '', got.other ? '뒤 4자리가 같은 등록 차량은 있지만 번호 전체가 다릅니다.' : fromPhoto ? '사진에서 읽은 번호입니다. 실제 번호판과 같은지 한 번 봐 주세요.' : '넣은 번호가 실제 번호판과 같은지 한 번 봐 주세요.'),
    fromPhoto ? btn('번호가 다르게 읽혔어요', () => toManual('사진과 비교해 위 칸에서 틀린 글자를 고쳐 주세요.', p)) : null,
    p.num ? btn('방문차량으로 등록', () => showVisit(plateText(p))) : null,
    photo ? keepBox(photo) : null,
    got.memos && p.num ? memoBox(got, p) : null, next);
};
// ---- Visiting cars: any connected phone can register one for 24 hours ----
const untilText = s => s.replace(/^\d+-0?(\d+)-0?(\d+) /, '$1월 $2일 ');
const VISIT_PROBLEMS = {
  listed: '이미 등록된 입주민 차량입니다. 방문차량으로 등록하지 않아도 됩니다.',
  visit_limit: '이 폰에서 오늘 등록할 수 있는 방문차량 수를 넘었습니다. 관리자에게 알려 주세요.',
  visit_tab: '시트의 "방문차량" 탭 첫 줄이 바뀌어 등록하지 못했습니다. 관리자에게 알려 주세요.',
  bad_request: '등록하지 못했습니다. 관리자에게 알려 주세요.'
};
// A screen of its own: while a .page card is shown, style.css hides the lookup screen. The phone's back button leaves it.
const leaveVisit = () => history.state?.visit ? history.back() : reset();
addEventListener('popstate', () => { if (out.querySelector('.page')) reset(); });
const showVisit = (typed = '') => {
  clearTimeout(timer);
  turn++;
  const field = (label, value, more) => {
    const i = el('input');
    Object.assign(i, { type: 'text', autocomplete: 'off', value, ...more });
    return [i, el('label', 'text', label, i)];
  };
  const [car, carBox] = field('차량번호 전체', typed, { maxLength: 16, placeholder: '123가 4567' });
  const [unit, unitBox] = field('방문하는 호수', store.get('home') || store.get('unit'), { maxLength: 5, inputMode: 'numeric', placeholder: '000' });
  const err = el('p', 'err');
  err.setAttribute('role', 'alert');
  const add = btn('24시간 등록하기', async () => {
    const p = wholePlate(car.value, ''), home = squash(unit.value).replace(/호$/, '');
    err.textContent = !p ? '차량번호를 전부 넣어 주세요. 예: 123가 4567' : !/^\d{3,4}$/.test(home) ? '호수를 숫자로 넣어 주세요.' : '';
    if (err.textContent) return (p ? unit : car).focus();
    const mine = turn;
    add.disabled = true;
    add.textContent = '등록하는 중입니다';
    const d = await askSheet({ action: 'visit', token: store.get('token'), last4: p.last4, front: { region: p.region, num: p.num, letter: p.letter }, unit: home });
    if (mine !== turn) return;
    if (d.until) {
      store.set('unit', home);
      found = null;
      return show('visit page', el('h2', '', '방문차량으로 등록했습니다'), plate(plateText(p)), el('p', 'note', `${home}호 방문, ${untilText(String(d.until))}까지`), btn('홈 화면으로 이동', leaveVisit, 'ghost'));
    }
    if (d.error === 'auth') return showProblem('auth');
    add.disabled = false;
    add.textContent = '24시간 등록하기';
    err.textContent = VISIT_PROBLEMS[d.error] || (d.error !== 'network' && PROBLEMS[d.error]) || '등록됐는지 확인하지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요. 다시 눌러도 한 번만 등록됩니다.';
  });
  if (!history.state?.visit) history.pushState({ visit: 1 }, '');
  show('visit page', el('h2', '', '방문차량 등록'), carBox, unitBox, err, add, btn('취소', leaveVisit, 'ghost'));
  scrollTo({ top: 0 });
  (typed ? unit : car).focus({ preventScroll: true });
};
$('visit')?.addEventListener('click', () => showVisit());
// The photo of an unregistered car goes to the phone's camera folder.
// A web app may write there only after the user has chosen the folder once. The choice is kept in IndexedDB.
const folderStore = async (mode, run) => {
  const db = await new Promise((ok, no) => {
    const r = indexedDB.open('photos', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
  try {
    return await new Promise((ok, no) => {
      const t = db.transaction('kv', mode), r = run(t.objectStore('kv'));
      t.oncomplete = () => ok(r.result);
      t.onerror = t.onabort = () => no(t.error);
    });
  } finally { db.close(); }
};
const photoName = () => {
  const d = new Date(), n = (v, k = 2) => String(v).padStart(k, '0');
  return `unregistered_${d.getFullYear()}${n(d.getMonth() + 1)}${n(d.getDate())}_${n(d.getHours())}${n(d.getMinutes())}${n(d.getSeconds())}.jpg`;
};
const writePhoto = async (dir, blob) => {
  const w = await (await dir.getFileHandle(photoName(), { create: true })).createWritable();
  await w.write(blob);
  await w.close();
};
const downloadPhoto = blob => {
  const a = el('a'), url = URL.createObjectURL(blob);
  a.href = url;
  a.download = photoName();
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
};
const keepBox = blob => {
  const box = el('div', 'keep'), say = (text, ...more) => box.replaceChildren(el('p', '', text), ...more.filter(Boolean));
  const toDownloads = () => { downloadPhoto(blob); say('사진을 다운로드 폴더에 저장했습니다. 갤러리의 다운로드 앨범에서 볼 수 있습니다.',
    self.showDirectoryPicker ? btn('다음부터 카메라 폴더에 저장', () => { store.set('photos', ''); say('다음 사진부터 카메라 폴더를 고를 수 있습니다.'); }, 'ghost') : null); };
  const write = async dir => {
    say('사진을 저장하는 중입니다.');
    try {
      await writePhoto(dir, blob);
      say(`사진을 "${dir.name}" 폴더에 저장했습니다.`);
    } catch { choose('사진을 저장하지 못했습니다. 폴더를 다시 골라 주세요.'); }
  };
  const choose = text => say(text, btn('카메라 폴더 고르기', async () => {
    let dir;
    try { dir = await showDirectoryPicker({ id: 'photos', mode: 'readwrite', startIn: 'pictures' }); }
    catch (e) { return e?.name === 'AbortError' ? null : choose('폴더를 열지 못했습니다. 다시 고르거나 다운로드 폴더에 저장해 주세요.'); }
    folderStore('readwrite', s => s.put(dir, 'dir')).catch(() => {});
    store.set('photos', '');
    write(dir);
  }), btn('다운로드 폴더에 저장', () => { store.set('photos', 'downloads'); toDownloads(); }, 'ghost'));
  (async () => {
    if (!self.showDirectoryPicker || store.get('photos') === 'downloads') return toDownloads();
    say('사진을 저장하는 중입니다.');
    let dir = null, state = '';
    try { dir = await folderStore('readonly', s => s.get('dir')); state = dir && await dir.queryPermission({ mode: 'readwrite' }); } catch { dir = null; }
    if (!dir) return choose('이 사진을 갤러리에 저장하려면 카메라 폴더를 한 번만 골라 주세요. 보통 DCIM 안의 Camera입니다. 다음부터는 자동으로 저장합니다.');
    if (state === 'granted') return write(dir);
    say('사진을 저장하려면 폴더 사용을 다시 허용해 주세요.', btn('허용하고 저장', async () => {
      const ok = await dir.requestPermission({ mode: 'readwrite' }).catch(() => '');
      ok === 'granted' ? write(dir) : choose('폴더 사용이 허용되지 않았습니다. 폴더를 다시 골라 주세요.');
    }));
  })();
  return box;
};
// Owner's phone only: notes about this unregistered car, kept in the private sheet.
const memoBox = (got, p) => {
  const box = el('div', 'cand memo'), err = el('p', 'err');
  const send = async (b, text, body) => {
    if (b.disabled) return;
    b.disabled = true;
    b.textContent = text;
    err.textContent = '';
    const d = await askSheet({ action: 'memo', token: store.get('token'), last4: p.last4, front: { region: p.region, num: p.num, letter: p.letter }, ...body });
    if (Array.isArray(d.memos)) { got.memos = d.memos; return draw(); }
    if (d.error === 'auth') return showProblem('auth');
    draw(body.text);
    err.textContent = d.error === 'memo_tab' ? '시트의 "미확인 차량" 탭 첫 줄이 바뀌어 처리하지 못했습니다.' : '처리됐는지 확인하지 못했습니다. 이 번호를 다시 찾아 확인해 주세요.';
  };
  const draw = (typed = '') => {
    const input = el('input');
    Object.assign(input, { type: 'text', maxLength: 200, autocomplete: 'off', placeholder: '비워 두면 번호만 남깁니다', value: typed });
    const add = btn('메모 남기기', () => send(add, '남기는 중입니다', { op: 'add', text: input.value }));
    input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) add.click(); });
    box.replaceChildren(...got.memos.map(m => {
      const del = btn('삭제', () => {
        if (del.dataset.sure) return send(del, '삭제 중', { op: 'delete', memo: { date: m.date, state: m.state, text: m.text } });
        del.dataset.sure = '1';
        del.textContent = '정말 삭제';
      }, 'ghost');
      return el('div', 'row', el('p', '', [m.date, m.state, m.text].filter(Boolean).join(' · ')), del);
    }), el('label', 'text', '이 차 메모', input), add, err);
  };
  draw();
  return box;
};

const PROBLEMS = {
  offline: '인터넷에 연결되어 있지 않습니다. 연결을 확인하고 다시 시도해 주세요.',
  network: '명단에서 답을 받지 못했습니다. 인터넷 연결을 확인하고 다시 시도해 주세요. 계속되면 관리자에게 알려 주세요.',
  busy: '지금 조회가 몰려 있습니다. 잠시 뒤 다시 시도해 주세요.',
  limit: '조회를 너무 많이 해서 잠시 막혔습니다. 10분 뒤에 다시 시도해 주세요. 그래도 안 되면 내일 다시 할 수 있습니다.',
  list_error: '명단에 읽을 수 없는 줄이 있어 미등록으로 단정할 수 없습니다. 관리자에게 알려 주세요.',
  sheet: '명단 시트를 열지 못했습니다. 관리자에게 알려 주세요.',
  server: '조회 프로그램에서 문제가 생겼습니다. 잠시 뒤 다시 시도하고, 계속되면 관리자에게 알려 주세요.',
  blocked: '관리자가 이 폰의 조회를 막았습니다. 관리자에게 문의해 주세요.'
};
// A failed lookup never says "not registered".
const showProblem = (code, retry) => {
  if (code === 'auth') {
    store.set('token', '');
    out.replaceChildren();
    return drawSetup('확인 코드가 바뀌어 연결이 끊겼습니다. 관리자에게 새 코드를 받아 넣어 주세요.');
  }
  show('ask', el('h2', '', '지금은 확인할 수 없습니다'), el('p', '', PROBLEMS[code] || '명단 조회 중 문제가 생겼습니다. 잠시 뒤 다시 시도해 주세요.'), btn('다시 시도', retry));
};
const showWaiting = () => show('ask', el('h2', '', '명단에서 찾는 중입니다'), el('p', '', '몇 초 걸릴 수 있습니다.'), shot());

// ---- Manual lookup ----
const lookup = async (fromPhoto = false) => {
  clearTimeout(timer);
  // A full plate pasted into the first box is split into the two boxes.
  const pasted = parsePlate(front.value);
  if (pasted) { front.value = plateText(pasted).slice(0, -5); last4.value = pasted.last4; }
  const mine = ++turn;
  if (last4.value.length !== 4) { out.replaceChildren(); return; }
  // Without the whole plate, the last 4 digits get candidates.
  const p = wholePlate(front.value, last4.value) || { region: '', num: '', letter: '', last4: last4.value }, key = plateText(p);
  if (found?.key !== key) {
    showWaiting();
    try {
      const got = await find(p);
      if (mine !== turn) return;
      found = { key, ...got };
    } catch (code) { if (mine === turn) showProblem(code, () => lookup(fromPhoto)); return; }
  }
  showResult(found, p, fromPhoto);
};
const stopPhoto = () => { turn++; };
last4.addEventListener('input', () => {
  stopPhoto();
  const v = last4.value.replace(/\D/g, '');
  if (v !== last4.value) last4.value = v;
  if (v.length === 4 && document.activeElement === last4) last4.blur(); // closes the keyboard so the result is visible
  lookup();
});
front.addEventListener('input', () => {
  stopPhoto();
  clearTimeout(timer);
  timer = setTimeout(lookup, 500); // waits for Hangul composition
});
for (const i of [front, last4]) i.addEventListener('keydown', e => { if (e.key === 'Enter') { i.blur(); lookup(); } });

function clearPhoto() {
  if (photoUrl) URL.revokeObjectURL(photoUrl);
  photoUrl = '';
  taken = null;
}
function reset() {
  stopPhoto();
  clearTimeout(timer);
  clearPhoto();
  front.value = last4.value = '';
  found = null;
  out.replaceChildren();
  scrollTo({ top: 0 });
}

// Photo could not be trusted: never says "not registered", hands over to typing.
function toManual(message, guess = {}) {
  clearTimeout(timer);
  turn++;
  front.value = guess.num && guess.letter ? plateText({ ...guess, last4: '' }).trim() : '';
  last4.value = /^\d{4}$/.test(guess.last4 || '') ? guess.last4 : '';
  const p = wholePlate(front.value, last4.value);
  show('ask', el('h2', '', '번호를 직접 입력해 주세요'), el('p', '', message), shot(),
    p ? btn(`${plateText(p)} 맞아요, 이 번호로 찾기`, () => lookup(true)) : null);
  scrollTo({ top: 0 });
  // With a full guess the keyboard stays closed, so the photo and the guess can be compared.
  if (!p) (front.value ? last4 : front).focus({ preventScroll: true });
}

// ---- Recognition files: downloaded once, then kept on the phone ----
const OCR_CACHE = 'ocr-1';
const OCR_FILES = [ // sizes after decompression, for the progress bar and a completeness check
  ['wasm', 'ocr/ort-wasm-simd-threaded.wasm', 14848852],
  ['rec', 'ocr/rec.onnx', 13421725],
  ['det', 'ocr/det.onnx', 4745517],
  ['keys', 'ocr/keys.txt', 59396]
];
const OCR_TOTAL = OCR_FILES.reduce((n, f) => n + f[2], 0);
// Kept in IndexedDB, not in Cache Storage: every app on this github.io address shares one Cache Storage,
// and another app's service worker empties it whenever that app updates.
const fileStore = async (mode, run) => {
  const db = await new Promise((ok, no) => {
    const r = indexedDB.open('e1nstower-ocr', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('files');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
  try {
    return await new Promise((ok, no) => {
      const t = db.transaction('files', mode), r = run(t.objectStore('files'));
      t.oncomplete = () => ok(r.result);
      t.onerror = t.onabort = () => no(t.error);
    });
  } finally { db.close(); }
};
const fileKey = url => `${OCR_CACHE}/${url}`;
const savedKeys = async () => new Set(await fileStore('readonly', s => s.getAllKeys()));
const saveFile = (url, data) => fileStore('readwrite', s => s.put(data, fileKey(url)));
// Files downloaded by earlier versions are moved over instead of being downloaded again.
const moveOldFiles = async have => {
  if (!await caches.has(OCR_CACHE)) return;
  const c = await caches.open(OCR_CACHE);
  for (const [, url, size] of OCR_FILES) {
    if (have.has(fileKey(url))) continue;
    const data = await (await c.match(url))?.arrayBuffer();
    if (data?.byteLength !== size) continue;
    await saveFile(url, data);
    have.add(fileKey(url));
  }
  await caches.delete(OCR_CACHE);
};
const MB = n => Math.round(n / 1e6) + 'MB';
let ocrSaved = null; // null until the phone has been checked, so nothing asks for a download too early
let missing = OCR_TOTAL;
// Looks for the files that are already on the phone. App updates never remove them.
const checkSaved = async (tries = 3) => {
  try {
    const have = await savedKeys();
    await moveOldFiles(have).catch(() => {});
    missing = OCR_FILES.reduce((n, f) => n + (have.has(fileKey(f[1])) ? 0 : f[2]), 0);
    ocrSaved = !missing;
    if (ocrSaved) store.set('ocr', OCR_CACHE);
  } catch {
    if (ocrSaved !== null) return;
    if (tries < 2) { ocrSaved = false; return; }
    await new Promise(ok => setTimeout(ok, 300));
    return checkSaved(tries - 1);
  }
};
// Asks the browser not to clear the files when the phone runs low on space.
const keepFiles = () => navigator.storage?.persist?.().catch(() => {});
let downloading = null;
const download = () => downloading ??= (async () => {
  const have = await savedKeys();
  let done = 0;
  for (const [, url, size] of OCR_FILES) {
    if (!have.has(fileKey(url))) {
      const r = await fetch(url);
      if (!r.ok) throw Error('download');
      const parts = [], reader = r.body.getReader();
      let got = 0;
      for (let x; !(x = await reader.read()).done;) {
        parts.push(x.value);
        got += x.value.length;
        const bar = $('ocr-bar');
        if (bar) { bar.value = done + got; $('ocr-text').textContent = `${MB(OCR_TOTAL)} 중 ${MB(done + got)} 받았습니다.`; }
      }
      if (got !== size) throw Error('size');
      await saveFile(url, await new Blob(parts).arrayBuffer());
    }
    done += size;
  }
  keepFiles();
  store.set('ocr', OCR_CACHE);
  missing = 0;
  ocrSaved = true;
})().finally(() => { downloading = null; });

// ---- On-device reader ----
let reader = null, calls = new Map(), callId = 0;
const call = (w, msg, move = []) => new Promise((ok, no) => {
  const id = ++callId;
  calls.set(id, d => d.error ? no(Error(d.error)) : ok(d.data));
  w.postMessage({ ...msg, id }, move);
});
const getReader = () => reader ??= (async () => {
  const files = {};
  for (const [name, url] of OCR_FILES) {
    files[name] = await fileStore('readonly', s => s.get(fileKey(url)));
    if (!files[name]) throw Error('file');
  }
  const w = new Worker('ocr/worker.js');
  w.onmessage = e => { calls.get(e.data.id)?.(e.data); calls.delete(e.data.id); };
  w.onerror = () => { calls.forEach(f => f({ error: 'worker' })); calls.clear(); reader = null; };
  await call(w, { type: 'start', files }, Object.values(files));
  return w;
})().catch(e => { reader = null; throw e; });

// ---- Photo reading ----
const BAD_PHOTO = '이 사진은 열 수 없습니다. 다시 찍거나 번호 전체를 입력해 주세요.';
const toBitmap = async file => {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const k = 2000 / Math.max(bmp.width, bmp.height);
  if (k >= 1) return bmp;
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return createImageBitmap(c);
};
const judge = p => {
  const read = { region: squash(p.region), num: squash(p.num), letter: squash(p.letter), last4: squash(p.last4) };
  const whole = wholePlate(read.region + read.num + read.letter, read.last4);
  if (!whole || p.last4Sure !== true || p.frontSure !== true)
    return toManual(whole ? '사진에서 번호를 확실하게 읽지 못했습니다. 사진과 비교해 틀린 글자가 있으면 위 칸에서 고쳐 주세요.'
      : '사진에서 번호를 확실하게 읽지 못했습니다. 사진을 보고 번호 전체를 입력해 주세요.', read);
  front.value = plateText(whole).slice(0, -5);
  last4.value = whole.last4;
  return lookup(true);
};
const readPhoto = async (file, fromCamera = false) => {
  clearTimeout(timer);
  clearPhoto();
  front.value = last4.value = '';
  found = null;
  const mine = ++turn;
  photoUrl = URL.createObjectURL(file);
  taken = fromCamera ? file : null; // album photos are already in the gallery
  show('ask', el('h2', '', '번호판을 읽는 중입니다'), shot(), el('p', '', '사진은 이 폰 안에서만 읽습니다. 앱을 켜고 처음 읽을 때는 조금 더 걸립니다.'),
    btn('기다리지 않고 직접 입력', () => toManual('사진을 보고 번호 전체를 입력해 주세요.')));
  let bitmap;
  try { bitmap = await toBitmap(file); } catch { if (mine === turn) toManual(BAD_PHOTO); return; }
  try {
    const plates = await call(await getReader(), { type: 'read', bitmap }, [bitmap]);
    if (mine !== turn) return;
    if (!plates.length) return toManual('사진에서 번호판을 찾지 못했습니다. 다시 찍거나 번호 전체를 입력해 주세요.');
    if (plates.length === 1) return judge(plates[0]);
    show('ask', el('h2', '', '어느 차를 확인할까요?'), shot(),
      ...plates.map(p => btn(`${p.region} ${p.num}${p.letter} ${p.last4}`.trim(), () => judge(p))),
      btn('직접 입력', () => toManual('사진을 보고 번호 전체를 입력해 주세요.'), 'ghost'));
  } catch {
    if (mine !== turn) return;
    ocrSaved = null;
    if (!await needFiles() && mine === turn) toManual('사진을 읽는 중 문제가 생겼습니다. 다시 찍거나 번호 전체를 입력해 주세요.');
  }
};
// Both photo buttons need the recognition files first.
const needFiles = async () => {
  if (!ocrSaved) { await checkSaved(); drawSetup(); }
  if (ocrSaved) return false;
  show('ask', el('h2', '', '인식 파일을 먼저 받아 주세요'),
    el('p', '', `${lostFiles() || '사진은 폰 안에서 읽기 때문에 처음 한 번 인식 파일을 받아야 합니다.'} 받을 양은 ${MB(missing)}입니다. 그동안 번호를 직접 넣어 찾을 수 있습니다.`),
    btn(downloading ? '받는 중입니다' : '지금 받기', startDownload));
  return true;
};
$('file-album').addEventListener('click', async e => {
  if (ocrSaved) return;
  e.preventDefault();
  if (!await needFiles()) $('file-album').click();
});
const onFile = e => {
  const f = e.target.files[0];
  e.target.value = ''; // lets the same photo be picked again
  if (f) readPhoto(f);
};
$('file-album').addEventListener('change', onFile);

// ---- Live camera: the shot goes straight to recognition, never through the album ----
const cam = $('cam'), live = $('live'), snap = $('snap');
let stream = null, opening = 0;
const stopCamera = () => {
  opening++;
  stream?.getTracks().forEach(t => t.stop());
  stream = null;
  live.srcObject = null;
  if (cam.open) cam.close();
};
const showNoCamera = name => {
  const missing = name === 'NotFoundError' || name === 'OverconstrainedError', busy = name === 'NotReadableError';
  show('ask', el('h2', '', '카메라를 열 수 없습니다'),
    el('p', '', missing ? '이 기기에서 카메라를 찾지 못했습니다. 앨범에서 고르거나 번호를 직접 입력해 주세요.'
      : busy ? '다른 앱이 카메라를 쓰고 있을 수 있습니다. 그 앱을 닫고 다시 눌러 주세요.'
      : '카메라 권한이 꺼져 있습니다. 앱 아이콘을 길게 눌러 앱 정보에서 카메라를 허용하거나, 브라우저 설정에서 이 주소의 카메라를 허용해 주세요. 그동안 앨범 사진이나 번호 입력으로 찾을 수 있습니다.'));
};
const openCamera = async () => {
  if (await needFiles()) return;
  stopPhoto();
  clearTimeout(timer);
  stopCamera();
  const mine = opening;
  if (!navigator.mediaDevices?.getUserMedia) return showNoCamera('');
  show('ask', el('h2', '', '카메라를 여는 중입니다'), el('p', '', '카메라 사용을 묻는 창이 뜨면 허용해 주세요.'));
  getReader().catch(() => {}); // gets ready while the user is aiming
  try {
    const got = await navigator.mediaDevices.getUserMedia({ audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
    if (mine !== opening) return got.getTracks().forEach(t => t.stop());
    stream = got;
    snap.disabled = true;
    live.srcObject = got;
    out.replaceChildren();
    cam.showModal();
    await live.play().catch(() => {});
  } catch (e) {
    if (mine === opening) { stopCamera(); showNoCamera(e?.name); }
  }
};
live.addEventListener('playing', () => { snap.disabled = !live.videoWidth; });
$('shoot').onclick = openCamera;
$('cam-close').onclick = stopCamera;
cam.addEventListener('close', () => { if (stream) stopCamera(); }); // Escape or the back gesture
document.addEventListener('visibilitychange', () => { if (document.hidden && stream) stopCamera(); });
addEventListener('pagehide', stopCamera);
snap.onclick = () => {
  const W = live.videoWidth, H = live.videoHeight;
  if (!W) return;
  // Keep only what the viewfinder shows, so the plate stays as large as it looked.
  const k = Math.max(live.clientWidth / W, live.clientHeight / H);
  const w = Math.min(W, live.clientWidth / k), h = Math.min(H, live.clientHeight / k);
  const c = document.createElement('canvas');
  c.width = Math.round(w);
  c.height = Math.round(h);
  c.getContext('2d').drawImage(live, (W - w) / 2, (H - h) / 2, w, h, 0, 0, c.width, c.height);
  stopCamera();
  c.toBlob(b => b ? readPhoto(b, true) : toManual(BAD_PHOTO), 'image/jpeg', .92);
};

// ---- Setup: connection, install, recognition files ----
const setup = $('setup'), foot = $('foot'), tools = $('tools');
const section = (title, ...kids) => el('section', 'setup', el('div', 'in', el('h2', '', title), ...kids));
const ua = navigator.userAgent;
const isIOS = /iPhone|iPad|iPod/.test(ua), isAndroid = /Android/.test(ua);
const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const API_ID = /AKfy[\w-]{20,}/;
const takeLink = text => {
  const m = String(text).match(API_ID);
  if (!m) return false;
  if (m[0] !== store.get('api')) { store.set('api', m[0]); store.set('token', ''); }
  return true;
};
const field = (label, input) => el('label', 'text', label, input);
const LOGIN = {
  bad_code: '확인 코드가 맞지 않습니다. 다시 확인해 주세요.',
  locked: '틀린 코드가 여러 번 들어와 새 연결을 잠시 막았습니다. 30분 뒤에 다시 해 보고, 그래도 안 되면 내일 다시 시도해 주세요.',
  too_many_phones: '연결할 수 있는 폰 수를 넘었습니다. 관리자에게 알려 주세요.',
  no_code: '아직 확인 코드가 정해지지 않았습니다. 관리자에게 알려 주세요.'
};
let promptInstall = null, alerts = 0, alertList = null, requests = [];

function showAlerts(n, list, asked = requests) {
  const next = Array.isArray(list) ? list : null;
  store.set('owner', next ? '1' : 'no'); // only the owner's phone gets a list
  if ((n | 0) === alerts && JSON.stringify([next, asked]) === JSON.stringify([alertList, requests])) return;
  requests = asked;
  alerts = n | 0;
  alertList = next;
  drawSetup();
}
// Owner's phone only. The X deletes the alert from the sheet.
const alertsCard = () => {
  if (!alerts) return null;
  const title = `확인할 알림이 ${alerts}건 있습니다`;
  if (!alertList) return section(title, el('p', '', '평소와 다른 사용이 있었습니다. 구글 시트의 "알림" 탭에서 확인해 주세요.'));
  const err = el('p', 'err');
  err.setAttribute('role', 'alert');
  return section(title, ...alertList.map(a => {
    const x = btn('✕', async () => {
      x.disabled = true;
      err.textContent = '';
      const d = await askSheet({ action: 'seen', token: store.get('token'), alert: a });
      if (Array.isArray(d.alertList)) return showAlerts(d.alertList.length, d.alertList);
      x.disabled = false;
      err.textContent = '알림을 지우지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.';
    }, 'ghost');
    x.setAttribute('aria-label', '확인하고 지우기');
    return el('div', 'alert', el('p', '', el('b', '', [untilText(a.at), a.phone].filter(Boolean).join(' · ')), el('br'), a.text), x);
  }), err);
};

// Owner's phone only: cars that residents asked for in KakaoTalk. Approved ones go on the list.
const requestsCard = () => {
  if (!requests.length) return null;
  const err = el('p', 'err');
  err.setAttribute('role', 'alert');
  return section(`입주민 차량 신청이 ${requests.length}건 있습니다`, ...requests.map(r => {
    const decide = async ok => {
      yes.disabled = no.disabled = true;
      err.textContent = '';
      const d = await askSheet({ action: 'decide', token: store.get('token'), request: r, ok });
      if (Array.isArray(d.requests)) { requests = d.requests; found = null; return drawSetup(); }
      yes.disabled = no.disabled = false;
      err.textContent = '처리됐는지 확인하지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.';
    };
    const yes = btn('승인', () => decide(true), 'main'), no = btn('거절', () => decide(false), 'ghost');
    return el('div', 'request', el('div', 'row', plate(r.plate), el('strong', '', r.unit + '호')), el('p', '', `${untilText(r.at)} · ${r.from}`), el('div', 'two', no, yes));
  }), err);
};
// Asked when the app is opened or comes back to the screen. A resident's phone asks once and then remembers that it is not the owner's.
let askedAt = 0;
const loadRequests = async now => {
  if (store.get('owner') === 'no' || !store.get('token') || !now && Date.now() - askedAt < 20000) return;
  askedAt = Date.now();
  const d = await askSheet({ action: 'requests', token: store.get('token') });
  if (d.error === 'bad_request') store.set('owner', 'no');
  if (!Array.isArray(d.requests)) return false;
  if (Array.isArray(d.alertList)) showAlerts(d.alerts, d.alertList, d.requests);
  else { store.set('owner', '1'); requests = d.requests; drawSetup(); } // an older lookup service
  return true;
};
document.addEventListener('visibilitychange', () => { if (!document.hidden) loadRequests(); });
const asked = $('asked'), askedNone = $('asked-none');
asked.onclick = async () => {
  asked.disabled = true;
  askedNone.textContent = '확인하는 중입니다.';
  const ok = await loadRequests(true);
  asked.disabled = false;
  askedNone.textContent = !ok ? '확인하지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.' : requests.length ? '' : '기다리는 신청이 없습니다.';
  if (ok && requests.length) document.querySelector('.request')?.closest('.setup').scrollIntoView({ block: 'start', behavior: 'smooth' });
};

// ---- Notification on the owner's phone when a resident asks ----
let pushOff = false; // true: this phone could get notifications and does not
const checkPush = async () => {
  if (store.get('owner') !== '1' || !('PushManager' in window) || !('Notification' in window)) return;
  const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
  const off = !sub || sub.endpoint !== store.get('push') || Notification.permission !== 'granted';
  if (off !== pushOff) { pushOff = off; drawSetup(); }
};
const stopPush = async () => {
  store.set('push', '');
  pushOff = false;
  await (await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription().then(s => s?.unsubscribe());
};
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const pushCard = () => {
  if (!pushOff || store.get('owner') !== '1') return null;
  const err = el('p', 'err');
  err.setAttribute('role', 'alert');
  const on = btn('알림 켜기', async () => {
    on.disabled = true;
    err.textContent = '';
    try {
      if (await Notification.requestPermission() !== 'granted') throw '폰 설정에서 이 앱의 알림을 허용한 뒤 다시 눌러 주세요.';
      const reg = await navigator.serviceWorker.ready;
      await (await reg.pushManager.getSubscription())?.unsubscribe();
      // The signing key is made here, so nobody has to copy one by hand.
      const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
      const raw = await crypto.subtle.exportKey('raw', pair.publicKey), { x, y, d } = await crypto.subtle.exportKey('jwk', pair.privateKey);
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw });
      const got = await askSheet({ action: 'push', token: store.get('token'), endpoint: sub.endpoint, key: { x, y, d, pub: b64(raw) } });
      if (!got.ok) throw '알림을 켜지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.';
      store.set('push', sub.endpoint);
      pushOff = false;
      drawSetup();
      reg.showNotification('알림을 켰습니다', { body: '입주민 차량 신청이 들어오면 이렇게 알려 드립니다.', icon: 'icons/icon-192.png', tag: 'request' }).catch(() => {});
    } catch (e) {
      on.disabled = false;
      err.textContent = typeof e === 'string' ? e : '이 폰에서 알림을 켜지 못했습니다.';
    }
  }, 'main');
  return section('신청 알림', el('p', '', '입주민 차량 신청이 들어오면 이 폰에 바로 알립니다.'), on, err);
};
navigator.serviceWorker?.addEventListener('message', () => loadRequests(true));

const appLink = () => location.origin + location.pathname + (store.get('api') ? '#' + store.get('api') : '');
const outside = () => 'kakaotalk://web/openExternal?url=' + encodeURIComponent(appLink());
// Browsers may refuse this unless a button was just tapped.
let copied = false;
const copyLink = async () => {
  try { await navigator.clipboard.writeText(appLink()); copied = true; } catch {}
  return copied;
};
const inAppCard = () => {
  // Chat apps open links in their own browser, where installing is not possible.
  if (!/KAKAOTALK|NAVER\(|Instagram|FBAN|FBAV|Line\//i.test(ua)) return null;
  const go = el('a', 'btn main', isIOS ? '사파리로 열기' : '크롬으로 열기');
  go.href = outside();
  go.onclick = () => { copyLink(); }; // in case the browser does not open
  const copy = btn('연결 링크 복사', async () => { copy.textContent = await copyLink() ? '복사했습니다' : '복사하지 못했습니다'; }, 'ghost');
  return section('먼저 브라우저로 열어 주세요', el('p', '', `지금 화면에서는 앱을 설치할 수 없습니다. ${isIOS ? '사파리' : '크롬'}에서 이 링크를 열어 주세요.`),
    copied ? el('p', '', '링크를 복사해 두었습니다. 브라우저 주소창에 붙여 넣어도 됩니다.') : null,
    /KAKAOTALK/i.test(ua) ? go : null, copy);
};
const linkCard = message => {
  const input = el('input');
  Object.assign(input, { type: 'text', autocomplete: 'off', placeholder: 'https://…', id: 'link' });
  const err = el('p', 'err', message || '');
  const go = () => takeLink(input.value) ? drawSetup() : (err.textContent = '연결 링크가 맞지 않습니다. 받은 링크 전체를 복사해 붙여 넣어 주세요.');
  input.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
  return section('연결 링크 넣기', el('p', '', '관리자에게 받은 연결 링크를 붙여 넣어 주세요. 아인스타워 입주민만 쓸 수 있습니다.'), field('연결 링크', input), err, btn('다음', go, 'main'));
};
// The unit only tells the owner whose phone this is.
const HOME_NOTE = '누구 폰인지 알아보는 데만 쓰고, 관리자에게만 보입니다.';
const unitInput = value => Object.assign(el('input'), { type: 'text', autocomplete: 'off', inputMode: 'numeric', maxLength: 5, placeholder: '000', value });
const unitOf = input => (squash(input.value).match(/^(\d{3,4})호?$/) || [])[1] || '';
const BAD_UNIT = '호수를 숫자로 넣어 주세요. 예: 101';
let homeDraft = '';
// Shown until it is answered, on phones that were connected before units were asked.
const homeCard = () => {
  if (store.get('home')) return null;
  const input = unitInput(homeDraft), err = el('p', 'err');
  err.setAttribute('role', 'alert');
  input.oninput = () => { homeDraft = input.value; };
  const save = btn('저장', async () => {
    const unit = unitOf(input);
    err.textContent = unit ? '' : BAD_UNIT;
    if (!unit) return input.focus();
    save.disabled = true;
    const d = await askSheet({ action: 'home', token: store.get('token'), unit });
    if (d.unit) { store.set('home', String(d.unit)); return drawSetup(); }
    if (d.error === 'auth') return showProblem('auth');
    save.disabled = false;
    err.textContent = PROBLEMS[d.error] || '저장하지 못했습니다. 잠시 뒤 다시 눌러 주세요.';
  }, 'main');
  input.addEventListener('keydown', e => { if (e.key === 'Enter') save.click(); });
  return section('몇 호에 사시나요?', el('p', '', `한 번만 넣으면 됩니다. ${HOME_NOTE}`), field('호수', input), err, save);
};
const codeCard = message => {
  const input = el('input');
  Object.assign(input, { type: 'text', autocomplete: 'off', autocapitalize: 'characters', spellcheck: false, maxLength: 60, id: 'code' });
  const home = unitInput(store.get('home'));
  const err = el('p', 'err', message || '');
  const b = btn('연결하기', () => go(), 'main');
  const go = async () => {
    if (!input.value.trim() || b.disabled) return;
    const unit = unitOf(home);
    if (!unit) { err.textContent = BAD_UNIT; return home.focus(); }
    b.disabled = true;
    b.textContent = '연결하는 중입니다';
    err.textContent = '';
    const d = await askSheet({ action: 'login', code: input.value, unit, device: isIOS ? 'iPhone' : isAndroid ? 'Android' : '' });
    b.disabled = false;
    b.textContent = '연결하기';
    if (!d.token) return err.textContent = LOGIN[d.error] || PROBLEMS[d.error] || '연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
    store.set('token', String(d.token));
    store.set('owner', '');
    store.set('name', String(d.name || ''));
    store.set('home', String(d.unit || ''));
    alerts = d.alerts | 0;
    drawSetup();
    scrollTo({ top: 0 });
  };
  for (const i of [input, home]) i.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
  return section('확인 코드 넣기', el('p', '', '관리자에게 받은 확인 코드를 처음 한 번만 넣으면 됩니다.'), field('확인 코드', input), field('사는 호수', home), el('p', '', `호수는 ${HOME_NOTE}`), err, b);
};
const installCard = () => {
  if (installed()) return null;
  if (promptInstall) return section('폰에 앱으로 설치', el('p', '', '설치하면 앱 목록과 검색에 나오고 주소창 없이 열립니다.'),
    btn('설치하기', async () => { const p = promptInstall; promptInstall = null; p.prompt(); await p.userChoice.catch(() => {}); drawSetup(); }, 'main'));
  const steps = isIOS ? ['사파리 아래쪽 공유 버튼을 누릅니다.', '"홈 화면에 추가"를 누릅니다.', '설치한 앱을 열어 연결 링크와 확인 코드를 넣습니다.']
    : ['크롬 오른쪽 위 점 세 개 메뉴를 누릅니다.', '"홈 화면에 추가"를 누릅니다.', '"설치"를 누릅니다. "바로가기 만들기"는 고르지 마세요.'];
  return section('폰에 앱으로 설치', el('ol', '', ...steps.map(s => el('li', '', s))));
};
// Set when the files were complete before: the phone or browser removed them, not an update.
const lostFiles = () => store.get('ocr') === OCR_CACHE ? '전에 받은 인식 파일이 폰에서 지워져 다시 받아야 합니다. 저장 공간이 부족하거나 브라우저 데이터를 지우면 생길 수 있습니다.' : '';
const filesCard = () => {
  if (ocrSaved !== false) return null;
  if (downloading) {
    const bar = el('progress');
    Object.assign(bar, { id: 'ocr-bar', max: OCR_TOTAL, value: 0 });
    bar.setAttribute('aria-label', '받은 양');
    const text = el('p', '', '받기 시작했습니다.');
    text.id = 'ocr-text';
    return section('사진 인식 파일을 받는 중입니다', bar, text, el('p', '', '화면을 켜 둔 채 기다려 주세요. 번호를 직접 넣어 찾는 것은 지금도 됩니다.'));
  }
  return section('사진 인식 준비', el('p', '', `${lostFiles() || '번호판 사진을 폰 안에서 읽기 위해 처음 한 번 받습니다.'} 받을 양은 ${MB(missing)}입니다. 와이파이에서 받는 것을 권합니다.`),
    downloadFailed ? el('p', 'err', '끝까지 받지 못했습니다. 인터넷 연결과 저장 공간을 확인하고 다시 눌러 주세요.') : null, btn('인식 파일 받기', startDownload, 'main'));
};
let downloadFailed = false;
function startDownload() {
  if (!downloading) {
    downloadFailed = false;
    if (!turnShowsResult()) out.replaceChildren();
    download().catch(() => { downloadFailed = true; return checkSaved(); }).finally(() => drawSetup());
  }
  drawSetup();
  $('ocr-bar')?.scrollIntoView({ block: 'center' });
}
const turnShowsResult = () => last4.value.length === 4;

function drawSetup(message) {
  const api = store.get('api'), on = !!(api && store.get('token'));
  // Keeps what is being typed: the connection cards are only drawn again when they change.
  tools.hidden = !on;
  asked.hidden = store.get('owner') !== '1';
  if (asked.hidden || requests.length) askedNone.textContent = '';
  asked.textContent = '입주민 차량 신청 확인' + (requests.length ? ` (${requests.length}건)` : '');
  const cards = !api ? [inAppCard(), linkCard(message)] : !on ? [inAppCard(), codeCard(message)]
    : [homeCard(), requestsCard(), alertsCard(), pushCard(), filesCard(), inAppCard() || installCard()];
  setup.replaceChildren(...cards.filter(Boolean));
  const leave = el('button', '', '이 폰의 연결 끊기');
  leave.type = 'button';
  leave.onclick = () => {
    if (leave.dataset.sure) { store.set('token', ''); store.set('name', ''); store.set('owner', ''); alerts = 0; requests = []; stopPush().catch(() => {}); reset(); drawSetup(); }
    else { leave.dataset.sure = '1'; leave.textContent = '한 번 더 누르면 끊습니다. 다시 쓰려면 확인 코드가 필요합니다.'; }
  };
  foot.replaceChildren(...[on && store.get('name') ? el('p', '', `연결된 이름: ${store.get('home') ? store.get('home') + '호' : store.get('name')}`) : null,
    el('p', '', '사진은 폰 밖으로 보내지 않습니다. 읽은 번호만 관리자의 비공개 명단에서 찾습니다.'),
    on ? el('p', '', '조회 횟수와 시각은 무단 사용 방지를 위해 관리자에게 보입니다. 어떤 번호를 찾았는지는 기록하지 않습니다.') : null, on ? leave : null].filter(Boolean));
}

addEventListener('beforeinstallprompt', e => { e.preventDefault(); promptInstall = e; if (store.get('token')) drawSetup(); });
addEventListener('appinstalled', () => { promptInstall = null; drawSetup(); });
const fromHash = () => {
  if (!location.hash) return;
  takeLink(location.hash);
  history.replaceState(null, '', location.pathname);
  drawSetup();
};
addEventListener('hashchange', fromHash);
fromHash();
drawSetup();
loadRequests().then(checkPush).catch(() => {});
// A link tapped in KakaoTalk goes on to the phone's own browser, once. The card with the button stays for phones where that fails.
if (/KAKAOTALK/i.test(ua) && store.get('api') && !store.get('token') && !sessionStorage.sent) {
  sessionStorage.sent = '1';
  addEventListener('load', () => setTimeout(async () => {
    if (await Promise.race([copyLink(), new Promise(ok => setTimeout(ok, 500, false))])) drawSetup();
    location.href = outside();
  }, 100)); // before that it would stop the page from loading
}
checkSaved().then(() => {
  if (store.get('token')) drawSetup();
  if (ocrSaved && installed()) keepFiles();
});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
