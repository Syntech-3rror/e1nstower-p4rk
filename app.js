/* Registered-car check. No plates, codes or sheet addresses are kept in this file. */
{
const $ = id => document.getElementById(id);
const out = $('result'), front = $('front'), last4 = $('last4');
let turn = 0;             // goes up with every new question, so late answers are dropped
let found = null;         // answer for the last 4 digits being shown: { last4, cars } or { last4, front, result }
let photoUrl = '';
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
// Optional front part: any of region, digits and letter may be missing.
const parseFront = s => {
  const m = squash(s).match(/^([가-힣]{2,})?(\d+)?([가-힣])?$/);
  return m && { region: m[1] || '', num: m[2] || '', letter: m[3] || '' };
};
// Only the parts that were given are compared.
const sameFront = (car, f) => !!f && ['region', 'num', 'letter'].every(k => !f[k] || f[k] === car[k]);
const frontText = f => (f.region ? f.region + ' ' : '') + f.num + f.letter;
// The printed list has a front part that is longer than real plates allow.
const oddNote = car => car.num.length > 3
  ? `현황표에 앞자리가 ${car.num.length}자리(${car.num})로 적혀 있어 잘못 적힌 번호일 수 있습니다. 실제 번호판과 비교해 주세요.` : '';

// ---- Private list: the owner's phone gets matching cars, other phones only a result ----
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
const find = async (digits, read) => {
  const ask = () => askSheet({ action: 'find', token: store.get('token'), last4: digits, front: read && { region: read.region, num: read.num, letter: read.letter } });
  const began = Date.now();
  let d = await ask();
  // Google sometimes answers with an error page once: ask again, unless it was a timeout.
  if (d.error === 'network' && Date.now() - began < 10000) {
    await new Promise(ok => setTimeout(ok, 1500));
    d = await ask();
  }
  if (d.error) throw d.error;
  if (['match', 'last4', 'differs', 'none'].includes(d.result))
    return { last4: digits, front: read ? frontText(read) : '', result: d.result, near: !!d.near, odd: !!d.odd };
  const cars = (Array.isArray(d.cars) ? d.cars : []).map(c => ({ unit: String(c.unit), plate: String(c.plate), note: String(c.note || ''), ...parsePlate(c.plate) }));
  if (!Array.isArray(d.cars) || cars.some(c => c.last4 !== digits)) throw 'server';
  showAlerts(d.alerts);
  return { last4: digits, cars, near: !!d.near };
};

// ---- Result screens ----
const showRegistered = car => show('yes',
  el('h2', '', '등록 차량입니다'), el('div', 'unit', car.unit + '호'), car.note && el('p', 'note', car.note), plate(car.plate),
  oddNote(car) && el('p', '', oddNote(car)), btn('다음 차 확인', reset, 'ghost'));

const showNone = (text, why, fromPhoto) => show('no',
  el('h2', '', '등록 명단에 없습니다'), fromPhoto ? shot() : null, plate(text), el('p', '', why),
  fromPhoto ? btn('번호가 다르게 읽혔어요', () => toManual(''), '') : null,
  btn('다음 차 확인', reset, 'ghost'));

const showConfirm = (cands, given, typed, fromPhoto) => {
  const match = cands.filter(c => !typed || sameFront(c, given));
  const allDiffer = !match.length;
  const list = [...match, ...cands.filter(c => !match.includes(c))];
  const title = allDiffer ? '앞자리가 다릅니다'
    : list.length > 1 ? `뒤 4자리가 같은 차가 ${list.length}대입니다` : '이 번호가 맞나요?';
  const none = () => showNone(squash(typed) ? squash(typed) + ' ' + cands[0].last4 : '···· ' + cands[0].last4,
    '뒤 4자리가 같은 등록 차량은 있지만, 번호 전체가 달라 등록 차량이 아닙니다.', fromPhoto);
  show('ask', el('h2', '', title), fromPhoto ? shot() : null,
    allDiffer ? el('p', '', '뒤 4자리는 명단에 있지만 앞자리가 달라 등록으로 확정하지 않았습니다. 실제 번호판을 다시 봐 주세요.')
      : list.length > 1 ? el('p', '', '실제 번호판과 같은 쪽을 골라 주세요.') : null,
    ...list.map(c => {
      const differs = !match.includes(c);
      return el('div', 'cand',
        el('div', 'row', plate(c.plate), el('strong', '', c.unit + '호')),
        c.note && el('p', 'note', c.note),
        differs ? el('p', '', `${fromPhoto ? '사진' : '입력'}: ${squash(typed)} / 명단: ${frontText(c)}`) : null,
        oddNote(c) && el('p', '', oddNote(c)),
        btn(differs ? '실제 번호판은 이 번호예요' : '맞아요', () => showRegistered(c), differs ? 'ghost' : ''));
    }),
    btn(list.length > 1 ? '둘 다 아니에요' : '아니에요, 다른 차예요', none, 'ghost'));
};

// Phones other than the owner's never receive a unit or a plate, only the result.
const showResult = (got, fromPhoto) => {
  const typed = squash(got.front), text = (typed ? typed + ' ' : '') + got.last4;
  if (got.result === 'match') return show('yes', el('h2', '', '등록 차량입니다'), fromPhoto ? shot() : null, plate(text), btn('다음 차 확인', reset, 'ghost'));
  if (got.result === 'last4') return show('yes', el('h2', '', '등록 차량입니다'), fromPhoto ? shot() : null, plate('···· ' + got.last4),
    el('p', '', '뒤 4자리로만 확인했습니다. 위에 앞자리와 한글까지 넣으면 더 정확합니다.'), btn('다음 차 확인', reset, 'ghost'));
  show('ask', el('h2', '', '앞자리가 다릅니다'), fromPhoto ? shot() : null, plate(text),
    el('p', '', '뒤 4자리는 명단에 있지만 앞자리가 달라 등록으로 확정하지 않았습니다. 실제 번호판을 다시 봐 주세요.'),
    got.odd ? el('p', '', '명단에 앞자리가 잘못 적혀 있을 수도 있습니다. 관리자에게 확인해 주세요.') : null,
    btn('앞자리 다시 입력', () => { front.value = ''; front.focus(); }), btn('다음 차 확인', reset, 'ghost'));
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
  // A full plate pasted into either box is split into the two boxes.
  const whole = parsePlate(front.value);
  if (whole) { front.value = frontText(whole); last4.value = whole.last4; }
  const digits = last4.value, mine = ++turn;
  if (digits.length !== 4) { out.replaceChildren(); return; }
  const typed = squash(front.value);
  if (found?.last4 !== digits || !found.cars && found.front !== typed) {
    showWaiting();
    try {
      // An unreadable front part is sent as a mismatch, never dropped.
      const got = await find(digits, typed ? parseFront(typed) || { region: '?', num: '', letter: '' } : null);
      if (mine !== turn) return;
      found = got.cars ? got : { ...got, front: typed };
    } catch (code) { if (mine === turn) showProblem(code, () => lookup(fromPhoto)); return; }
  }
  if (found.result && found.result !== 'none') return showResult(found, fromPhoto);
  if (!found.cars?.length) return showNone((typed ? typed + ' ' : '') + digits,
    `뒤 4자리가 ${digits}인 등록 차량이 없습니다. 입력한 번호가 맞는지 한 번 더 봐 주세요.`, false);
  showConfirm(found.cars, parseFront(typed), typed, fromPhoto);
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
function toManual(message, guess = '') {
  clearTimeout(timer);
  front.value = '';
  last4.value = guess;
  if (message) {
    show('ask', el('h2', '', '번호를 직접 입력해 주세요'), el('p', '', message), shot(),
      guess ? btn(`${guess} 맞아요, 이 번호로 찾기`, () => lookup(true)) : null);
  } else out.replaceChildren();
  scrollTo({ top: 0 });
  last4.focus({ preventScroll: true });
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
let ocrSaved = false;
const checkSaved = async () => {
  try {
    const c = await caches.open(OCR_CACHE);
    ocrSaved = (await Promise.all(OCR_FILES.map(f => c.match(f[1])))).every(Boolean);
    for (const k of await caches.keys()) if (k.startsWith('ocr-') && k !== OCR_CACHE) caches.delete(k);
  } catch { ocrSaved = false; }
};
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
  navigator.storage?.persist?.().catch(() => {});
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
const BAD_PHOTO = '이 사진은 열 수 없습니다. 다시 찍거나 뒤 4자리를 입력해 주세요.';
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
const judge = async p => {
  const read = { region: squash(p.region), num: squash(p.num), letter: squash(p.letter), last4: squash(p.last4) };
  const digitsOk = p.last4Sure === true && /^\d{4}$/.test(read.last4);
  const frontOk = p.frontSure === true && /^\d{2,3}$/.test(read.num) && /^[가-힣]$/.test(read.letter);
  if (!digitsOk) return toManual('사진에서 번호를 확실하게 읽지 못했습니다. 사진을 보고 뒤 4자리를 입력해 주세요.');
  const mine = ++turn;
  front.value = frontOk ? frontText(read) : '';
  last4.value = read.last4;
  showWaiting();
  let got;
  try { got = await find(read.last4, frontOk ? read : null); }
  catch (code) { if (mine === turn) showProblem(code, () => judge(p)); return; }
  if (mine !== turn) return;
  found = got.cars ? got : { ...got, front: squash(front.value) };
  if (got.result) {
    if (got.result !== 'none') return showResult(got, true);
    got.cars = [];
  }
  const cands = got.cars;
  if (!frontOk) return cands.length ? showConfirm(cands, null, '', true)
    : toManual('사진에서 앞자리를 확실하게 읽지 못했습니다. 뒤 4자리가 맞는지 확인해 주세요.', read.last4);
  const exact = cands.find(c => sameFront(c, read));
  if (exact) return showRegistered(exact);
  if (cands.length) return showConfirm(cands, read, frontText(read), true);
  // One or two characters away from a registered plate: more likely a misread than a stranger.
  if (got.near) return toManual('등록된 번호와 한두 글자만 달라 잘못 읽었을 수 있습니다. 사진과 비교해 뒤 4자리를 확인해 주세요.', read.last4);
  showNone(frontText(read) + ' ' + read.last4, '사진에서 읽은 번호입니다. 실제 번호판과 같은지 한 번 봐 주세요.', true);
};
const readPhoto = async file => {
  clearTimeout(timer);
  clearPhoto();
  front.value = last4.value = '';
  found = null;
  const mine = ++turn;
  photoUrl = URL.createObjectURL(file);
  show('ask', el('h2', '', '번호판을 읽는 중입니다'), shot(), el('p', '', '사진은 이 폰 안에서만 읽습니다. 앱을 켜고 처음 읽을 때는 조금 더 걸립니다.'),
    btn('기다리지 않고 직접 입력', () => toManual('사진을 보고 뒤 4자리를 입력해 주세요.')));
  let bitmap;
  try { bitmap = await toBitmap(file); } catch { if (mine === turn) toManual(BAD_PHOTO); return; }
  try {
    const plates = await call(await getReader(), { type: 'read', bitmap }, [bitmap]);
    if (mine !== turn) return;
    if (!plates.length) return toManual('사진에서 번호판을 찾지 못했습니다. 다시 찍거나 뒤 4자리를 입력해 주세요.');
    if (plates.length === 1) return judge(plates[0]);
    show('ask', el('h2', '', '어느 차를 확인할까요?'), shot(),
      ...plates.map(p => btn(`${p.region} ${p.num}${p.letter} ${p.last4}`.trim(), () => judge(p))),
      btn('직접 입력', () => toManual(''), 'ghost'));
  } catch {
    if (mine === turn) toManual('사진을 읽는 중 문제가 생겼습니다. 다시 찍거나 뒤 4자리를 입력해 주세요.');
  }
};
// Both photo buttons need the recognition files first.
const needFiles = () => {
  if (ocrSaved) return false;
  show('ask', el('h2', '', '인식 파일을 먼저 받아 주세요'),
    el('p', '', `사진은 폰 안에서 읽기 때문에 처음 한 번 ${MB(OCR_TOTAL)}를 받아야 합니다. 그동안 뒤 4자리로는 바로 찾을 수 있습니다.`),
    btn(downloading ? '받는 중입니다' : '지금 받기', startDownload));
  return true;
};
$('file-album').addEventListener('click', e => { if (needFiles()) e.preventDefault(); });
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
    el('p', '', missing ? '이 기기에서 카메라를 찾지 못했습니다. 앨범에서 고르거나 뒤 4자리를 입력해 주세요.'
      : busy ? '다른 앱이 카메라를 쓰고 있을 수 있습니다. 그 앱을 닫고 다시 눌러 주세요.'
      : '카메라 권한이 꺼져 있습니다. 앱 아이콘을 길게 눌러 앱 정보에서 카메라를 허용하거나, 브라우저 설정에서 이 주소의 카메라를 허용해 주세요. 그동안 앨범 사진이나 뒤 4자리로 찾을 수 있습니다.'));
};
const openCamera = async () => {
  if (needFiles()) return;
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
const filesCard = () => {
  if (ocrSaved) return null;
  if (downloading) {
    const bar = el('progress');
    Object.assign(bar, { id: 'ocr-bar', max: OCR_TOTAL, value: 0 });
    bar.setAttribute('aria-label', '받은 양');
    const text = el('p', '', '받기 시작했습니다.');
    text.id = 'ocr-text';
    return section('사진 인식 파일을 받는 중입니다', bar, text, el('p', '', '화면을 켜 둔 채 기다려 주세요. 뒤 4자리 찾기는 지금도 됩니다.'));
  }
  return section('사진 인식 준비', el('p', '', `번호판 사진을 폰 안에서 읽기 위해 처음 한 번 ${MB(OCR_TOTAL)}를 받습니다. 와이파이에서 받는 것을 권합니다.`),
    downloadFailed ? el('p', 'err', '끝까지 받지 못했습니다. 인터넷 연결과 저장 공간을 확인하고 다시 눌러 주세요.') : null, btn('인식 파일 받기', startDownload, 'main'));
};
let downloadFailed = false;
function startDownload() {
  if (!downloading) {
    downloadFailed = false;
    if (!turnShowsResult()) out.replaceChildren();
    download().catch(() => { downloadFailed = true; }).finally(() => drawSetup());
  }
  drawSetup();
  $('ocr-bar')?.scrollIntoView({ block: 'center' });
}
const turnShowsResult = () => last4.value.length === 4;

function drawSetup(message) {
  const api = store.get('api'), on = !!(api && store.get('token'));
  // Keeps what is being typed: the connection cards are only drawn again when they change.
  tools.hidden = !on;
  const cards = !api ? [inAppCard(), linkCard(message)] : !on ? [inAppCard(), codeCard(message), inAppCard() ? null : installCard()]
    : [alerts ? section(`확인할 알림이 ${alerts}건 있습니다`, el('p', '', '평소와 다른 사용이 있었습니다. 구글 시트의 "알림" 탭에서 확인해 주세요.')) : null, filesCard(), inAppCard() || installCard()];
  setup.replaceChildren(...cards.filter(Boolean));
  const leave = el('button', '', '이 폰의 연결 끊기');
  leave.type = 'button';
  leave.onclick = () => {
    if (leave.dataset.sure) { store.set('token', ''); store.set('name', ''); alerts = 0; reset(); drawSetup(); }
    else { leave.dataset.sure = '1'; leave.textContent = '한 번 더 누르면 끊습니다. 다시 쓰려면 확인 코드가 필요합니다.'; }
  };
  foot.replaceChildren(...[on && store.get('name') ? el('p', '', `연결된 이름: ${store.get('name')}`) : null,
    el('p', '', '사진은 폰 밖으로 보내지 않습니다. 읽은 번호만 관리자의 비공개 명단에서 찾습니다.'),
    on ? el('p', '', '조회 횟수와 시각은 관리자에게 보입니다. 어떤 번호를 찾았는지는 기록하지 않습니다.') : null, on ? leave : null].filter(Boolean));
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
checkSaved().then(() => { if (ocrSaved && store.get('token')) drawSetup(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
