/* Registered-car check. No plates, codes or sheet addresses are kept in this file. */
{
const $ = id => document.getElementById(id);
const out = $('result'), num = $('num'), letter = $('letter'), last4 = $('last4'), region = $('region'), board = $('board');
let turn = 0;             // goes up with every new question, so late answers are dropped
let found = null;         // answer being shown: { key, result, cars }
let photoUrl = '';
let pending = null;       // photo that waits for a check or for typing: { message, doubt, auto }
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
// Digits, letter and last 4 digits must all be there. Only plates with a region have a single leading digit.
const isWhole = p => /^\d{4}$/.test(p.last4) && !!p.letter && (/^\d{2,3}$/.test(p.num) || !!p.region && /^\d$/.test(p.num));

// ---- Entry: region (only when needed), digits, letter, last 4 digits ----
const REGIONS = ['서울', '부산', '대구', '인천', '광주', '대전', '울산', '세종', '경기', '강원', '충북', '충남', '전북', '전남', '경북', '경남', '제주'];
const LETTERS = '가나다라마바사아자하거너더러머버서어저허고노도로모보소오조호구누두루무부수우주배'; // the letters used on plates
const entry = () => ({ region: region.value, num: num.value, letter: letter.value, last4: last4.value });
const showRegion = on => { $('region-box').hidden = !on; $('region-open').hidden = on; };
const drawLetter = () => { letter.textContent = letter.value || '가'; letter.classList.toggle('empty', !letter.value); };
const openBoard = on => { board.hidden = !on; letter.setAttribute('aria-expanded', on); };
// doubt: one mark for each character of digits + letter + last 4 digits
const markBoxes = (p, doubt = []) => {
  const n = p.num.length;
  num.parentNode.classList.toggle('doubt', doubt.slice(0, n).some(Boolean));
  letter.parentNode.classList.toggle('doubt', !!doubt[n]);
  last4.parentNode.classList.toggle('doubt', doubt.slice(n + 1).some(Boolean));
};
const setEntry = (p = {}, doubt) => {
  region.value = REGIONS.includes(p.region) ? p.region : '';
  num.value = p.num || '';
  letter.value = p.letter || '';
  last4.value = p.last4 || '';
  showRegion(!!region.value);
  drawLetter();
  openBoard(false);
  markBoxes(entry(), doubt);
};
// Goes to the first part that is still missing.
const focusMissing = () => {
  if (!num.value) num.focus({ preventScroll: true });
  else if (!letter.value) openBoard(true);
  else if (last4.value.length !== 4) last4.focus({ preventScroll: true });
};
region.append(...['', ...REGIONS].map(r => { const o = el('option', '', r || '없음'); o.value = r; return o; }));
board.append(...[...LETTERS].map(k => {
  const b = el('button', '', k);
  b.type = 'button';
  b.onclick = () => {
    letter.value = k;
    drawLetter();
    openBoard(false);
    if (last4.value.length !== 4) last4.focus({ preventScroll: true });
    edited('letter');
  };
  return b;
}));
drawLetter();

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
  const ask = () => askSheet({ action: 'find', token: store.get('token'), last4: p.last4, front: { region: p.region, num: p.num, letter: p.letter } });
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
    return { result: ['match', 'region'].includes(d.result) ? d.result : 'none', cars: [] };
  }
  const same = d.cars.map(c => ({ unit: String(c.unit || ''), note: String(c.note || ''), ...parsePlate(c.plate) })).filter(c => c.last4 === p.last4);
  if (!p.num) {
    showAlerts(d.alerts);
    return { result: same.length ? 'pick' : 'none', cars: same };
  }
  const near = same.filter(c => c.num === p.num && c.letter === p.letter);
  const cars = near.filter(c => c.region === p.region);
  showAlerts(d.alerts);
  return { result: cars.length ? 'match' : near.length && !p.region ? 'region' : 'none', cars };
};

// ---- Result screens ----
const showFull = fromPhoto => {
  show('ask', el('h2', '', '번호 전체를 넣어 주세요'), fromPhoto ? shot() : null,
    el('p', '', '뒤 4자리만으로는 확인하지 않습니다. 앞 숫자와 한글까지 넣어 주세요. 예: 123가 4567'));
  focusMissing();
};
// Every registered car with these last 4 digits. Registered only after the whole plate was compared by eye.
const showPick = (got, p, fromPhoto) => {
  const many = got.cars.length > 1;
  show('ask', el('h2', '', many ? `뒤 4자리가 같은 차가 ${got.cars.length}대입니다` : '이 번호가 맞나요?'), fromPhoto ? shot() : null,
    el('p', '', '실제 번호판과 전체 번호가 같은지 봐 주세요.'),
    ...got.cars.map(c => el('div', 'cand', el('div', 'row', plate(plateText(c)), c.unit && el('strong', '', c.unit + '호')), c.note && el('p', 'note', c.note),
      btn('맞아요', () => {
        setEntry(c);
        found = { key: plateText(c), result: 'match', cars: [c] };
        showResult(found, c, fromPhoto);
      }))),
    btn(many ? '모두 아니에요' : '아니에요, 다른 차예요', () => showResult({ result: 'none', cars: [], other: true }, p, fromPhoto), 'ghost'));
};
const showResult = (got, p, fromPhoto) => {
  if (got.result === 'full') return showFull(fromPhoto);
  if (got.result === 'pick') return showPick(got, p, fromPhoto);
  if (p.num && got.result !== 'region') addRecent(p);
  const next = btn('다음 차 확인', reset, 'ghost');
  if (got.result === 'match') return show('yes', el('h2', '', '등록 차량입니다'),
    ...got.cars.flatMap(c => [c.unit && el('div', 'unit', c.unit + '호'), c.note && el('p', 'note', c.note)]), plate(plateText(p)), next);
  if (got.result === 'region') return show('ask', el('h2', '', '번호 전체를 넣어 주세요'), plate(plateText(p)),
    el('p', '', '번호판에 서울, 경기 같은 지역 이름이 있으면 위 칸에서 골라 주세요.'),
    btn('지역 이름 고르기', () => { showRegion(true); region.focus(); try { region.showPicker(); } catch {} }), next);
  show('no', el('h2', '', '등록 명단에 없습니다'), fromPhoto ? shot() : null, plate(p.num ? plateText(p) : '···· ' + p.last4),
    el('p', '', got.other ? '뒤 4자리가 같은 등록 차량은 있지만 번호 전체가 다릅니다.' : fromPhoto ? '사진에서 읽은 번호입니다. 실제 번호판과 같은지 한 번 봐 주세요.' : '넣은 번호가 실제 번호판과 같은지 한 번 봐 주세요.'),
    fromPhoto ? btn('번호가 다르게 읽혔어요', () => toManual('사진과 비교해 위 칸에서 틀린 글자를 고친 뒤 찾기를 눌러 주세요.', p)) : null, next);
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
  pending = null;
  const mine = ++turn, typed = entry();
  markBoxes(typed);
  if (typed.last4.length !== 4) { out.replaceChildren(); return; }
  const whole = isWhole(typed);
  const p = whole ? typed : { region: '', num: '', letter: '', last4: typed.last4 }, key = plateText(p);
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
// After every change of a box. A whole photo reading waits for its button, everything else is looked up when complete.
function edited(part) {
  stopPhoto();
  clearTimeout(timer);
  if (pending) {
    const d = pending.doubt, n = d.length - 5;
    pending.doubt = part === 'num' ? [...Array(num.value.length).fill(false), ...d.slice(n)]
      : d.map((x, i) => x && !(part === 'letter' ? i === n : part === 'last4' && i > n));
    drawPending();
    const p = entry(), ready = isWhole(p) || !p.num && !p.letter && p.last4.length === 4;
    if (pending.auto && ready) timer = setTimeout(lookup, part === 'num' ? 500 : 0, true);
    return;
  }
  // Waits a moment for the third digit.
  if (part === 'num') timer = setTimeout(lookup, 500);
  else if (last4.value.length === 4 || out.firstChild) lookup();
}
const digitsOnly = input => {
  const v = input.value.replace(/\D/g, '');
  if (v !== input.value) input.value = v;
  return v;
};
num.addEventListener('input', () => {
  const v = digitsOnly(num);
  if (document.activeElement === num && (!pending || pending.auto)) {
    if (v.length > 1 && !letter.value) openBoard(true);
    if (v.length === 3) letter.value && last4.value.length !== 4 ? last4.focus() : num.blur(); // blur closes the keyboard
  }
  edited('num');
});
last4.addEventListener('input', () => {
  const v = digitsOnly(last4);
  if (v.length === 4 && document.activeElement === last4) last4.blur();
  edited('last4');
});
letter.onclick = () => { document.activeElement?.blur(); openBoard(board.hidden); };
region.onchange = () => edited('region');
$('region-open').onclick = () => { showRegion(true); region.focus(); };
for (const i of [num, last4]) {
  i.addEventListener('keydown', e => { if (e.key === 'Enter') { i.blur(); lookup(!!pending); } });
  i.addEventListener('paste', e => {
    const p = parsePlate(e.clipboardData?.getData('text'));
    if (!p) return;
    e.preventDefault();
    setEntry(p);
    i.blur();
    lookup();
  });
}

function clearPhoto() {
  if (photoUrl) URL.revokeObjectURL(photoUrl);
  photoUrl = '';
}
function reset() {
  stopPhoto();
  clearTimeout(timer);
  clearPhoto();
  setEntry();
  pending = null;
  found = null;
  out.replaceChildren();
  scrollTo({ top: 0 });
}

// Photo could not be trusted: never says "not registered", hands over to typing.
function toManual(message, guess = {}, doubt = []) {
  clearTimeout(timer);
  turn++;
  setEntry(guess);
  // A guess without all its parts has no marks to line up with.
  pending = { message, doubt: doubt.length === num.value.length + 5 ? doubt : Array(num.value.length + 5).fill(false), auto: !isWhole(entry()) };
  drawPending();
  scrollTo({ top: 0 });
  // With a full guess the keyboard stays closed, so the photo and the guess can be compared.
  if (!isWhole(entry())) focusMissing();
}
// The reading, with unsure characters coloured. Touching one goes to its place.
function drawPending() {
  const p = entry(), { message, doubt } = pending, n = p.num.length;
  markBoxes(p, doubt);
  const chars = [...p.num + p.letter + p.last4].map((ch, i) => {
    if (!doubt[i]) return i === n + 1 ? ' ' + ch : ch;
    const b = el('button', 'q', ch);
    b.type = 'button';
    b.setAttribute('aria-label', `${ch}, 확실하지 않은 글자 고치기`);
    b.onclick = () => {
      if (i === n) return openBoard(true);
      const box = i < n ? num : last4, at = i < n ? i : i - n - 1;
      box.focus();
      box.setSelectionRange(at, at + 1);
    };
    return i === n + 1 ? el('span', '', ' ', b) : b;
  });
  const whole = isWhole(p);
  show('ask', el('h2', '', '번호를 직접 입력해 주세요'), el('p', '', message), shot(),
    whole ? el('div', 'plate', el('i'), el('b', '', p.region ? p.region + ' ' : '', ...chars)) : null,
    whole && doubt.some(Boolean) ? el('p', '', '색칠된 글자가 확실하지 않습니다. 다르면 눌러서 고쳐 주세요.') : null,
    whole ? btn('이 번호로 찾기', () => lookup(true)) : null);
}

// ---- Recent plates: off unless this phone's user turns it on, kept only on this phone ----
const recentOn = () => store.get('recentOn') === '1';
const recent = () => { try { return JSON.parse(store.get('recent') || '[]').filter(isWhole); } catch { return []; } };
const setRecent = on => { store.set('recentOn', on ? '1' : ''); if (!on) store.set('recent', ''); drawSetup(); };
function addRecent({ region, num, letter, last4 }) {
  if (!recentOn()) return;
  const p = { region, num, letter, last4 }, key = plateText(p);
  store.set('recent', JSON.stringify([p, ...recent().filter(r => plateText(r) !== key)].slice(0, 10)));
  drawRecent();
}
function drawRecent() {
  const list = store.get('token') && recentOn() ? recent() : [];
  $('recent').replaceChildren(...list.length ? [el('section', 'setup', el('div', 'in', el('p', 'sub', '최근 확인 번호'),
    el('div', 'chips', ...list.map(p => btn(plateText(p), () => { clearPhoto(); setEntry(p); found = null; lookup(); scrollTo({ top: 0 }); }, 'ghost'))),
    btn('모두 지우기', () => { store.set('recent', ''); drawRecent(); }, 'ghost')))] : []);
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
const MB = n => Math.round(n / 1e6) + 'MB';
let ocrSaved = null; // null until the phone has been checked, so nothing asks for a download too early
let missing = OCR_TOTAL;
// Looks for the files that are already on the phone. App updates never remove them.
const checkSaved = async (tries = 3) => {
  try {
    const c = await caches.open(OCR_CACHE), has = await Promise.all(OCR_FILES.map(f => c.match(f[1])));
    missing = OCR_FILES.reduce((n, f, i) => n + (has[i] ? 0 : f[2]), 0);
    ocrSaved = !missing;
    if (ocrSaved) store.set('ocr', OCR_CACHE);
    for (const k of await caches.keys()) if (k.startsWith('ocr-') && k !== OCR_CACHE) caches.delete(k);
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
  const c = await caches.open(OCR_CACHE);
  let done = 0;
  for (const [, url, size] of OCR_FILES) {
    if (!await c.match(url)) {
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
      await c.put(url, new Response(new Blob(parts)));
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
  const c = await caches.open(OCR_CACHE), files = {};
  for (const [name, url] of OCR_FILES) files[name] = await (await c.match(url)).arrayBuffer();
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
  const whole = isWhole(read);
  if (!whole && p.last4Sure === true) {
    setEntry({ last4: read.last4 });
    return lookup(true);
  }
  if (!whole || p.last4Sure !== true || p.frontSure !== true)
    return toManual(whole ? '사진에서 번호를 확실하게 읽지 못했습니다. 사진과 비교해 주세요.'
      : '사진에서 번호를 확실하게 읽지 못했습니다. 사진을 보고 번호 전체를 입력해 주세요.', read, p.doubt);
  setEntry(read);
  return lookup(true);
};
const readPhoto = async file => {
  clearTimeout(timer);
  clearPhoto();
  setEntry();
  pending = null;
  found = null;
  const mine = ++turn;
  photoUrl = URL.createObjectURL(file);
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
  c.toBlob(b => b ? readPhoto(b) : toManual(BAD_PHOTO), 'image/jpeg', .92);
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
let promptInstall = null, alerts = 0;

function showAlerts(n) { if ((n | 0) !== alerts) { alerts = n | 0; drawSetup(); } }

const inAppCard = () => {
  // Chat apps open links in their own browser, where installing is not possible.
  if (!/KAKAOTALK|NAVER\(|Instagram|FBAN|FBAV|Line\//i.test(ua)) return null;
  const link = location.origin + location.pathname + (store.get('api') ? '#' + store.get('api') : '');
  const go = el('a', 'btn main', isIOS ? '사파리로 열기' : '크롬으로 열기');
  go.href = 'kakaotalk://web/openExternal?url=' + encodeURIComponent(link);
  const copy = btn('연결 링크 복사', async () => {
    try { await navigator.clipboard.writeText(link); copy.textContent = '복사했습니다'; } catch { copy.textContent = '복사하지 못했습니다'; }
  }, 'ghost');
  return section('먼저 브라우저로 열어 주세요', el('p', '', `지금 화면에서는 앱을 설치할 수 없습니다. ${isIOS ? '사파리' : '크롬'}에서 이 링크를 열어 주세요.`),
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
const codeCard = message => {
  const input = el('input');
  Object.assign(input, { type: 'text', autocomplete: 'off', autocapitalize: 'characters', spellcheck: false, maxLength: 60, id: 'code' });
  const err = el('p', 'err', message || '');
  const b = btn('연결하기', () => go(), 'main');
  const go = async () => {
    if (!input.value.trim() || b.disabled) return;
    b.disabled = true;
    b.textContent = '연결하는 중입니다';
    err.textContent = '';
    const d = await askSheet({ action: 'login', code: input.value, device: isIOS ? 'iPhone' : isAndroid ? 'Android' : '' });
    b.disabled = false;
    b.textContent = '연결하기';
    if (!d.token) return err.textContent = LOGIN[d.error] || PROBLEMS[d.error] || '연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
    store.set('token', String(d.token));
    store.set('name', String(d.name || ''));
    alerts = d.alerts | 0;
    drawSetup();
    scrollTo({ top: 0 });
  };
  input.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
  return section('확인 코드 넣기', el('p', '', '관리자에게 받은 확인 코드를 처음 한 번만 넣으면 됩니다.'), field('확인 코드', input), err, b,
    btn('다른 연결 링크 넣기', () => { store.set('api', ''); drawSetup(); }, 'ghost'));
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
  drawRecent();
  const api = store.get('api'), on = !!(api && store.get('token'));
  // Keeps what is being typed: the connection cards are only drawn again when they change.
  tools.hidden = !on;
  const cards = !api ? [inAppCard(), linkCard(message)] : !on ? [inAppCard(), codeCard(message), inAppCard() ? null : installCard()]
    : [alerts ? section(`확인할 알림이 ${alerts}건 있습니다`, el('p', '', '평소와 다른 사용이 있었습니다. 구글 시트의 "알림" 탭에서 확인해 주세요.')) : null, filesCard(), inAppCard() || installCard()];
  setup.replaceChildren(...cards.filter(Boolean));
  const leave = el('button', '', '이 폰의 연결 끊기');
  leave.type = 'button';
  leave.onclick = () => {
    if (leave.dataset.sure) { store.set('token', ''); store.set('name', ''); alerts = 0; reset(); setRecent(false); }
    else { leave.dataset.sure = '1'; leave.textContent = '한 번 더 누르면 끊습니다. 다시 쓰려면 확인 코드가 필요합니다.'; }
  };
  const keep = el('button', '', recentOn() ? '최근 확인 번호 저장 끄고 지우기' : '최근 확인 번호 저장 켜기');
  keep.type = 'button';
  keep.onclick = () => setRecent(!recentOn());
  foot.replaceChildren(...[on && store.get('name') ? el('p', '', `연결된 이름: ${store.get('name')}`) : null,
    el('p', '', '사진은 폰 밖으로 보내지 않습니다. 읽은 번호만 관리자의 비공개 명단에서 찾습니다.'),
    on ? el('p', '', '조회 횟수와 시각은 관리자에게 보입니다. 어떤 번호를 찾았는지는 기록하지 않습니다.') : null,
    on ? el('p', '', recentOn() ? '최근 확인 번호 10개를 이 폰에만 저장하고 있습니다. 이 폰을 쓰는 다른 사람에게도 보입니다.' : '최근 확인 번호는 저장하지 않습니다.') : null, on ? keep : null, on ? leave : null].filter(Boolean));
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
checkSaved().then(() => {
  if (store.get('token')) drawSetup();
  if (ocrSaved && installed()) keepFiles();
});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
