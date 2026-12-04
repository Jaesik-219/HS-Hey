/**
 * 학생 호출 시스템 - 서버 (스프레드시트에 연결된 Apps Script)
 * 시트: students(명단), calls(호출 기록) - setup() 실행 시 자동 생성
 *       periods(교시 시각), timetable(기본 주간 시간표), tt_changes(날짜별 변경) - 처음 사용할 때 자동 생성
 *
 * 비밀번호는 스크립트 속성(TEACHER_PASSWORD)에 이미 저장되어 있으므로
 * 이 파일을 붙여 넣은 뒤 setup()을 다시 실행할 필요는 없습니다.
 */
const EXPIRE_MIN = 120;      // 호출 자동 만료(분)
const CACHE_SEC = 21600;     // 상태 캐시 유지(초)
const MAX_FAILS = 20;        // 비밀번호 연속 실패 허용 횟수(10분 잠금)

/* ===== 시간표 설정 ===== */
const TZ = 'Asia/Seoul';
const TT_MAX_PERIODS = 10;               // 하루 최대 교시 수
const TT_SUBJECT_MAX = 20;               // 과목명 최대 글자 수
const TT_KEEP_DAYS = 30;                 // 지난 날짜 변경 기록 보관 일수
const DAY_NAMES = ['월', '화', '수', '목', '금'];
const DEFAULT_PERIODS = [
  ['1', '08:40', '09:30'],
  ['2', '09:40', '10:30'],
  ['3', '10:40', '11:30'],
  ['4', '11:40', '12:30'],
  ['5', '13:30', '14:20'],
  ['6', '14:30', '15:20'],
  ['7', '15:30', '16:20']
];

/* ===== 최초 1회 실행 ===== */
function setup() {
  const PASSWORD = '여기에_교사용_비밀번호';   // 비밀번호를 새로 정할 때만 바꾸고 실행
  if (PASSWORD === '여기에_교사용_비밀번호') {
    throw new Error('PASSWORD를 원하는 비밀번호로 바꾼 뒤 다시 실행하세요.');
  }
  PropertiesService.getScriptProperties().setProperty('TEACHER_PASSWORD', PASSWORD);

  const ss = SpreadsheetApp.getActive();

  let st = ss.getSheetByName('students');
  if (!st) {
    st = ss.insertSheet('students');
    st.getRange('A:C').setNumberFormat('@');   // 텍스트 형식 ("3-2"가 날짜로 바뀌는 것 방지)
    st.getRange(1, 1, 1, 3).setValues([['class', 'number', 'name']]);
    st.getRange(2, 1, 3, 3).setValues([
      ['3-2', '30201', '김민준'],
      ['3-2', '30202', '이서연'],
      ['3-2', '30203', '박지후']
    ]);
    st.setFrozenRows(1);
  }

  let ca = ss.getSheetByName('calls');
  if (!ca) {
    ca = ss.insertSheet('calls');
    ca.getRange('A:E').setNumberFormat('@');
    ca.getRange('H:H').setNumberFormat('@');
    ca.getRange(1, 1, 1, 8).setValues([[
      'id', 'class', 'numbers', 'names', 'status', 'createdAt', 'closedAt', 'closedBy'
    ]]);
    ca.setFrozenRows(1);
  }

  ensureTtSheets_();
}

/* ===== 웹 앱 진입점 ===== */
// 교실 화면: 현재 호출 조회 (읽기 전용, 학번은 내려보내지 않음)
//   ?class=2-5        → 호출 상태
//   ?class=2-5&tt=1   → 시간표
function doGet(e) {
  try {
    const p = e.parameter || {};
    const cls = validCls_(p.class);
    if (p.tt) {
      return json_({ ok: true, tt: getTimetable_(cls), now: Date.now() });
    }
    return json_({ ok: true, state: getState_(cls), now: Date.now() });
  } catch (err) {
    return json_({ ok: false, error: String(err.message || err) });
  }
}

function doPost(e) {
  try {
    const b = JSON.parse(e.postData.contents);

    // 학생이 학번으로 끄기 (비밀번호 불필요)
    if (b.action === 'dismiss') {
      return json_(dismiss_(validCls_(b.class), String(b.number || '').trim()));
    }

    // 이하 교사 전용
    if (!checkPassword_(b.password)) {
      return json_({ ok: false, code: 'auth', error: '비밀번호가 올바르지 않습니다.' });
    }

    switch (b.action) {
      case 'init':
        return json_({ ok: true, classes: listClasses_() });
      case 'state':
        return json_(teacherState_(validCls_(b.class)));
      case 'call':
        return json_(createCall_(validCls_(b.class), b.numbers));
      case 'cancel':
        return json_(cancel_(validCls_(b.class), b.id ? String(b.id) : ''));

      // 시간표 관리
      case 'ttGet':
        return json_({ ok: true, tt: readTimetable_(validCls_(b.class)) });
      case 'ttSaveBase':
        return json_(saveBase_(validCls_(b.class), b.base));
      case 'ttSaveDay':
        return json_(saveDay_(validCls_(b.class), b.date, b.subjects, b.asDay));
      case 'ttSavePeriods':
        return json_(savePeriods_(b.periods));
      case 'ttSaveTimes':
        return json_(saveTimes_(b.date, b.times));

      default:
        return json_({ ok: false, error: '알 수 없는 요청입니다.' });
    }
  } catch (err) {
    return json_({ ok: false, error: String(err.message || err) });
  }
}

/* ===== 핵심 기능 ===== */
// ===== 시작: createCall_ =====
function createCall_(cls, numbers) {
  if (!Array.isArray(numbers) || numbers.length === 0) throw new Error('호출할 학생을 선택하세요.');
  return withLock_(function () {
    const map = {};
    readRoster_(cls).forEach(function (s) { map[s.number] = s; });
    const picked = [];
    numbers.forEach(function (n) {
      const s = map[String(n).trim()];
      if (!s) throw new Error('명단에 없는 학번입니다: ' + n);
      picked.push(s);
    });

    const sh = sheet_('calls');
    const row = sh.getLastRow() + 1;
    const now = Date.now();

    // 값을 쓰기 전에 id, class, numbers, names, status 열(A~E)과
    // closedBy 열(H)을 텍스트로 지정합니다.
    sh.getRange(row, 1, 1, 5).setNumberFormat('@');
    sh.getRange(row, 8, 1, 1).setNumberFormat('@');

    sh.getRange(row, 1, 1, 8).setValues([[
      now.toString(36) + Math.random().toString(36).slice(2, 6),
      cls,
      picked.map(function (s) { return s.number; }).join(','),
      picked.map(function (s) { return s.name; }).join(','),
      'active',
      now, '', ''
    ]]);

    cleanup_();
    refreshCache_(cls);
    return { ok: true, names: picked.map(function (s) { return s.name; }) };
  });
}
// ===== 끝: createCall_ =====

function dismiss_(cls, number) {
  if (!number) return { ok: false, error: '학번을 입력하세요.' };
  return withLock_(function () {
    const sh = sheet_('calls');
    const now = Date.now();
    const hits = readCalls_().filter(function (c) {
      return c.cls === cls && isLive_(c, now) && c.numbers.indexOf(number) >= 0;
    });
    if (!hits.length) return { ok: false, error: '호출된 학생의 학번이 아닙니다.' };

    hits.forEach(function (c) {
      const who = c.names[c.numbers.indexOf(number)] || '';
      sh.getRange(c.row, 5).setValue('dismissed');
      sh.getRange(c.row, 7, 1, 2).setValues([[now, number + ' ' + who]]);
    });
    refreshCache_(cls);
    return { ok: true };
  });
}

function cancel_(cls, id) {
  return withLock_(function () {
    const sh = sheet_('calls');
    const now = Date.now();
    readCalls_().forEach(function (c) {
      if (c.cls === cls && isLive_(c, now) && (!id || c.id === id)) {
        sh.getRange(c.row, 5).setValue('cancelled');
        sh.getRange(c.row, 7, 1, 2).setValues([[now, '교사']]);
      }
    });
    refreshCache_(cls);
    return { ok: true };
  });
}

function teacherState_(cls) {
  const now = Date.now();
  const roster = readRoster_(cls).map(function (s) { return { number: s.number, name: s.name }; });
  const mine = readCalls_()
    .filter(function (c) { return c.cls === cls; })
    .sort(function (a, b) { return b.createdAt - a.createdAt; });

  const active = mine.filter(function (c) { return isLive_(c, now); }).map(function (c) {
    return { id: c.id, names: c.names, numbers: c.numbers, createdAt: c.createdAt };
  });
  const recent = mine.filter(function (c) { return !isLive_(c, now); }).slice(0, 8).map(function (c) {
    return {
      names: c.names, createdAt: c.createdAt,
      status: c.status === 'active' ? 'expired' : c.status,
      closedAt: c.closedAt, closedBy: c.closedBy
    };
  });
  return { ok: true, roster: roster, active: active, recent: recent };
}

/* ===== 상태 캐시 (교실 화면의 잦은 조회를 빠르게 처리) ===== */
function getState_(cls) {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('state_' + cls);
  const st = hit ? JSON.parse(hit) : refreshCache_(cls);
  const now = Date.now();
  st.calls = st.calls.filter(function (c) { return now - c.createdAt < EXPIRE_MIN * 60000; });
  return st;
}

// ===== 시작: refreshCache_ =====
function refreshCache_(cls) {
  const now = Date.now();

  // 학급 명단에서 이름(성 제외)이 같은 학생이 있는 이름을 찾습니다.
  const count = {};
  readRoster_(cls).forEach(function (s) {
    const given = s.name.length > 1 ? s.name.slice(1) : s.name;
    count[given] = (count[given] || 0) + 1;
  });
  const dup = Object.keys(count).filter(function (g) {
    return count[g] > 1;
  });

  const st = {
    calls: readCalls_()
      .filter(function (c) { return c.cls === cls && isLive_(c, now); })
      .map(function (c) { return { id: c.id, names: c.names, createdAt: c.createdAt }; }),
    dup: dup
  };
  CacheService.getScriptCache().put('state_' + cls, JSON.stringify(st), CACHE_SEC);
  return st;
}
// ===== 끝: refreshCache_ =====

/* =========================================================
   시간표
   - periods    : period | start | end           (모든 학급 공통)
   - timetable  : class | day(월~금) | 1 | 2 | … | 10
   - tt_changes : class | date(yyyy-MM-dd) | period | subject | updatedAt
     (해당 날짜·교시에 행이 있으면 기본 시간표 대신 그 과목을 표시, 빈 과목 = 수업 없음)
     (period가 0인 행 = 요일 바꾸기, subject에 '월'~'금': 그날은 그 요일 시간표로 운영)
   - period_changes : date | period | start | end | updatedAt   (단축 수업 등 그날의 교시 시각, 모든 학급 공통)
   ========================================================= */

function ensureTtSheets_() {
  const ss = SpreadsheetApp.getActive();

  if (!ss.getSheetByName('periods')) {
    const sh = ss.insertSheet('periods');
    sh.getRange('A:C').setNumberFormat('@');
    sh.getRange(1, 1, 1, 3).setValues([['period', 'start', 'end']]);
    sh.getRange(2, 1, DEFAULT_PERIODS.length, 3).setValues(DEFAULT_PERIODS);
    sh.setFrozenRows(1);
  }

  if (!ss.getSheetByName('timetable')) {
    const sh = ss.insertSheet('timetable');
    const header = ['class', 'day'];
    for (let i = 1; i <= TT_MAX_PERIODS; i++) header.push(String(i));
    sh.getRange(1, 1, 1, header.length).setNumberFormat('@').setValues([header]);
    sh.getRange(1, 1, sh.getMaxRows(), header.length).setNumberFormat('@');
    sh.setFrozenRows(1);
  }

  if (!ss.getSheetByName('tt_changes')) {
    const sh = ss.insertSheet('tt_changes');
    sh.getRange('A:D').setNumberFormat('@');
    sh.getRange(1, 1, 1, 5).setValues([['class', 'date', 'period', 'subject', 'updatedAt']]);
    sh.setFrozenRows(1);
  }

  if (!ss.getSheetByName('period_changes')) {
    const sh = ss.insertSheet('period_changes');
    sh.getRange('A:D').setNumberFormat('@');
    sh.getRange(1, 1, 1, 5).setValues([['date', 'period', 'start', 'end', 'updatedAt']]);
    sh.setFrozenRows(1);
  }
}

function ttSheet_(name) {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    ensureTtSheets_();
    sh = ss.getSheetByName(name);
  }
  return sh;
}

function dateStr_(ms) {
  return Utilities.formatDate(new Date(ms), TZ, 'yyyy-MM-dd');
}

function validDate_(s) {
  s = String(s || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error('날짜 형식이 올바르지 않습니다.');
  return s;
}

// yyyy-MM-dd → 1(월)~5(금), 주말은 0
function weekday_(s) {
  const p = s.split('-').map(Number);
  const d = new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay();
  return d >= 1 && d <= 5 ? d : 0;
}

function cleanSubject_(v) {
  return String(v == null ? '' : v).trim().slice(0, TT_SUBJECT_MAX);
}

function readPeriods_() {
  const sh = ttSheet_('periods');
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, 3).getDisplayValues()
    .map(function (r) {
      return { p: Number(r[0]), start: String(r[1]).trim(), end: String(r[2]).trim() };
    })
    .filter(function (x) { return x.p >= 1 && x.p <= TT_MAX_PERIODS; })
    .sort(function (a, b) { return a.p - b.p; });
}

function readBase_(cls) {
  const base = {};
  for (let d = 1; d <= 5; d++) {
    base[d] = [];
    for (let i = 0; i < TT_MAX_PERIODS; i++) base[d].push('');
  }
  const sh = ttSheet_('timetable');
  const last = sh.getLastRow();
  if (last < 2) return base;
  sh.getRange(2, 1, last - 1, 2 + TT_MAX_PERIODS).getDisplayValues().forEach(function (r) {
    if (String(r[0]).trim() !== cls) return;
    const d = DAY_NAMES.indexOf(String(r[1]).trim()) + 1;
    if (!d) return;
    base[d] = r.slice(2).map(cleanSubject_);
  });
  return base;
}

function readChangeRows_() {
  const sh = ttSheet_('tt_changes');
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, 5).getDisplayValues()
    .map(function (r) {
      return {
        cls: String(r[0]).trim(),
        date: String(r[1]).trim(),
        period: Number(r[2]),
        subject: cleanSubject_(r[3]),
        updatedAt: String(r[4])
      };
    })
    .filter(function (c) {
      return c.cls && /^\d{4}-\d{2}-\d{2}$/.test(c.date) &&
        c.period >= 0 && c.period <= TT_MAX_PERIODS;
    });
}

// { 'yyyy-MM-dd': { day: 5(요일 바꾸기, 있을 때만), '1': '과목', … } }
function readChanges_(cls, fromDate) {
  const out = {};
  readChangeRows_().forEach(function (c) {
    if (c.cls !== cls || c.date < fromDate) return;
    if (!out[c.date]) out[c.date] = {};
    if (c.period === 0) {
      const d = DAY_NAMES.indexOf(c.subject) + 1;
      if (d) out[c.date].day = d;
    } else {
      out[c.date][String(c.period)] = c.subject;
    }
  });
  return out;
}

function readTimeRows_() {
  const sh = ttSheet_('period_changes');
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, 5).getDisplayValues()
    .map(function (r) {
      return {
        date: String(r[0]).trim(),
        period: Number(r[1]),
        start: String(r[2]).trim(),
        end: String(r[3]).trim(),
        updatedAt: String(r[4])
      };
    })
    .filter(function (t) {
      return /^\d{4}-\d{2}-\d{2}$/.test(t.date) && t.period >= 1 && t.period <= TT_MAX_PERIODS;
    });
}

// { 'yyyy-MM-dd': { '1': ['08:40', '09:20'], … } }
function readTimes_(fromDate) {
  const out = {};
  readTimeRows_().forEach(function (t) {
    if (t.date < fromDate) return;
    if (!out[t.date]) out[t.date] = {};
    out[t.date][String(t.period)] = [t.start, t.end];
  });
  return out;
}

function readTimetable_(cls) {
  const from = dateStr_(Date.now() - 14 * 86400000);
  return {
    periods: readPeriods_(),
    base: readBase_(cls),
    changes: readChanges_(cls, from),
    times: readTimes_(from),
    today: dateStr_(Date.now())
  };
}

// 교실 화면용 (캐시)
function getTimetable_(cls) {
  const cache = CacheService.getScriptCache();
  const key = 'tt_' + cls;
  const hit = cache.get(key);
  if (hit) {
    const tt = JSON.parse(hit);
    tt.today = dateStr_(Date.now());
    return tt;
  }
  const tt = readTimetable_(cls);
  cache.put(key, JSON.stringify(tt), CACHE_SEC);
  return tt;
}

function clearTtCache_(classes) {
  CacheService.getScriptCache().removeAll(classes.map(function (c) { return 'tt_' + c; }));
}

// 기본 주간 시간표 저장: base = { "1": [과목…], …, "5": [과목…] }
function saveBase_(cls, base) {
  if (!base || typeof base !== 'object') throw new Error('시간표 값이 없습니다.');
  return withLock_(function () {
    const sh = ttSheet_('timetable');
    const width = 2 + TT_MAX_PERIODS;
    const last = sh.getLastRow();
    const rows = last >= 2 ? sh.getRange(2, 1, last - 1, width).getDisplayValues() : [];

    // 다른 학급 행은 그대로 두고, 이 학급 행만 새로 씁니다.
    const kept = rows.filter(function (r) {
      return String(r[0]).trim() && String(r[0]).trim() !== cls;
    });
    for (let d = 1; d <= 5; d++) {
      const list = Array.isArray(base[d]) ? base[d] : [];
      const row = [cls, DAY_NAMES[d - 1]];
      for (let i = 0; i < TT_MAX_PERIODS; i++) row.push(cleanSubject_(list[i]));
      kept.push(row);
    }

    if (last >= 2) sh.getRange(2, 1, last - 1, width).clearContent();
    sh.getRange(2, 1, kept.length, width).setNumberFormat('@').setValues(kept);

    clearTtCache_([cls]);
    return { ok: true, tt: readTimetable_(cls) };
  });
}

// 특정 날짜 시간표 저장: subjects = [1교시, 2교시, …], asDay = 0(그대로) 또는 1(월)~5(금)
// asDay가 있으면 그날은 그 요일 시간표로 운영하고, 그 요일 시간표와 다른 교시만 따로 남깁니다.
// 기본 시간표와 모두 같으면 그날의 변경이 지워집니다.
function saveDay_(cls, date, subjects, asDay) {
  date = validDate_(date);
  if (!Array.isArray(subjects)) throw new Error('시간표 값이 없습니다.');
  asDay = Number(asDay) || 0;
  if (asDay < 0 || asDay > 5) throw new Error('바꿀 요일이 올바르지 않습니다.');
  return withLock_(function () {
    const day = weekday_(date);
    const base = readBase_(cls);
    if (asDay === day) asDay = 0;
    const baseDay = asDay ? base[asDay] : (day ? base[day] : []);
    const keepFrom = dateStr_(Date.now() - TT_KEEP_DAYS * 86400000);

    const rows = readChangeRows_()
      .filter(function (c) {
        return !(c.cls === cls && c.date === date) && c.date >= keepFrom;
      })
      .map(function (c) {
        return [c.cls, c.date, String(c.period), c.subject, c.updatedAt];
      });

    const stamp = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm');
    let changed = 0;
    if (asDay) {
      rows.push([cls, date, '0', DAY_NAMES[asDay - 1], stamp]);
      changed++;
    }
    for (let i = 0; i < Math.min(subjects.length, TT_MAX_PERIODS); i++) {
      const s = cleanSubject_(subjects[i]);
      if (s !== (baseDay[i] || '')) {
        rows.push([cls, date, String(i + 1), s, stamp]);
        changed++;
      }
    }

    const sh = ttSheet_('tt_changes');
    const last = sh.getLastRow();
    if (last >= 2) sh.getRange(2, 1, last - 1, 5).clearContent();
    if (rows.length) sh.getRange(2, 1, rows.length, 5).setNumberFormat('@').setValues(rows);

    clearTtCache_([cls]);
    return { ok: true, changed: changed, tt: readTimetable_(cls) };
  });
}

function checkTimes_(periods) {
  const re = /^([01]\d|2[0-3]):[0-5]\d$/;
  return periods.map(function (p, i) {
    const start = String((p && p.start) || '').trim();
    const end = String((p && p.end) || '').trim();
    if (!re.test(start) || !re.test(end)) throw new Error((i + 1) + '교시 시각을 확인하세요.');
    if (end <= start) throw new Error((i + 1) + '교시 끝 시각이 시작보다 빨라요.');
    return [String(i + 1), start, end];
  });
}

// 그날만 교시 시각 바꾸기 (단축 수업 등, 모든 학급 공통)
// times = [{start, end}, …] (1교시부터 순서대로). 빈 배열이면 그날의 시각 변경을 지웁니다.
function saveTimes_(date, times) {
  date = validDate_(date);
  if (!Array.isArray(times)) throw new Error('시각 값이 없습니다.');
  if (times.length > TT_MAX_PERIODS) throw new Error('교시는 최대 ' + TT_MAX_PERIODS + '개입니다.');
  const fresh = checkTimes_(times);
  return withLock_(function () {
    const keepFrom = dateStr_(Date.now() - TT_KEEP_DAYS * 86400000);
    const stamp = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm');
    const rows = readTimeRows_()
      .filter(function (t) { return t.date !== date && t.date >= keepFrom; })
      .map(function (t) { return [t.date, String(t.period), t.start, t.end, t.updatedAt]; });
    fresh.forEach(function (r) { rows.push([date, r[0], r[1], r[2], stamp]); });

    const sh = ttSheet_('period_changes');
    const last = sh.getLastRow();
    if (last >= 2) sh.getRange(2, 1, last - 1, 5).clearContent();
    if (rows.length) sh.getRange(2, 1, rows.length, 5).setNumberFormat('@').setValues(rows);

    clearTtCache_(listClasses_());
    return { ok: true, times: readTimes_(dateStr_(Date.now() - 14 * 86400000)) };
  });
}

// 교시 시각 저장 (모든 학급 공통): periods = [{start:'08:40', end:'09:30'}, …]
function savePeriods_(periods) {
  if (!Array.isArray(periods) || !periods.length) throw new Error('교시를 1개 이상 입력하세요.');
  if (periods.length > TT_MAX_PERIODS) throw new Error('교시는 최대 ' + TT_MAX_PERIODS + '개입니다.');
  const rows = checkTimes_(periods);
  return withLock_(function () {
    const sh = ttSheet_('periods');
    const last = sh.getLastRow();
    if (last >= 2) sh.getRange(2, 1, last - 1, 3).clearContent();
    sh.getRange(2, 1, rows.length, 3).setNumberFormat('@').setValues(rows);
    clearTtCache_(listClasses_());
    return { ok: true, periods: readPeriods_() };
  });
}

/* ===== 유틸 ===== */
function isLive_(c, now) {
  return c.status === 'active' && now - c.createdAt < EXPIRE_MIN * 60000;
}

function sheet_(name) {
  const s = SpreadsheetApp.getActive().getSheetByName(name);
  if (!s) throw new Error('시트가 없습니다: ' + name + ' (setup 함수를 실행하세요)');
  return s;
}

function splitList_(s) {
  return String(s).split(',').map(function (x) { return x.trim(); }).filter(Boolean);
}

function readRoster_(cls) {
  const v = sheet_('students').getDataRange().getValues();
  v.shift();
  return v
    .map(function (r) {
      return { cls: String(r[0]).trim(), number: String(r[1]).trim(), name: String(r[2]).trim() };
    })
    .filter(function (s) { return s.cls === cls && s.number && s.name; })
    .sort(function (a, b) { return a.number.localeCompare(b.number, undefined, { numeric: true }); });
}

function listClasses_() {
  const v = sheet_('students').getDataRange().getValues();
  v.shift();
  const seen = {};
  const out = [];
  v.forEach(function (r) {
    const c = String(r[0]).trim();
    if (c && !seen[c]) { seen[c] = true; out.push(c); }
  });
  return out;
}

function readCalls_() {
  const sh = sheet_('calls');
  const last = sh.getLastRow();

  if (last < 2) return [];

  const range = sh.getRange(2, 1, last - 1, 8);

  // 시각 계산에는 내부 값을 사용합니다.
  const values = range.getValues();

  // 학급·학번 등은 화면에 보이는 문자열을 사용합니다.
  const displayed = range.getDisplayValues();

  function toMillis(value) {
    if (value instanceof Date) {
      return value.getTime();
    }
    return Number(value) || 0;
  }

  return values.map(function (r, i) {
    const d = displayed[i];

    return {
      row: i + 2,
      id: d[0].trim(),
      cls: d[1].trim(),
      numbers: splitList_(d[2]),
      names: splitList_(d[3]),
      status: d[4].trim(),
      createdAt: toMillis(r[5]),
      closedAt: toMillis(r[6]),
      closedBy: d[7].trim()
    };
  });
}

function cleanup_() {
  const calls = readCalls_();
  if (calls.length < 300) return;
  const limit = Date.now() - 2 * 24 * 3600 * 1000;
  const sh = sheet_('calls');
  calls
    .filter(function (c) { return c.createdAt < limit; })
    .sort(function (a, b) { return b.row - a.row; })
    .forEach(function (c) { sh.deleteRow(c.row); });
}

function validCls_(cls) {
  cls = String(cls || '').trim();
  if (!cls || cls.length > 20) throw new Error('학급(class) 값이 올바르지 않습니다.');
  return cls;
}

function checkPassword_(pw) {
  const cache = CacheService.getScriptCache();
  const fails = Number(cache.get('fails') || 0);
  if (fails >= MAX_FAILS) throw new Error('로그인 시도가 너무 많습니다. 10분 뒤 다시 시도하세요.');
  const ok = !!pw && pw === PropertiesService.getScriptProperties().getProperty('TEACHER_PASSWORD');
  if (!ok) cache.put('fails', String(fails + 1), 600);
  else if (fails) cache.remove('fails');
  return ok;
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try { return fn(); } finally { lock.releaseLock(); }
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
