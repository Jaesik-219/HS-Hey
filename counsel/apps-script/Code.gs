/**
 * 학급 상담 예약 v5.1 (상담 회차 관리, 질문별 글자수 제한, 사전 질문 답은 노션 본문에만) - Apps Script(데이터 서버) + GitHub Pages(화면) + Notion
 *
 * 화면은 GitHub Pages(HS-Hey 저장소의 counsel 폴더)에 있고, 이 스크립트는 데이터만 주고받습니다.
 *  - 상담 회차: 학생·학부모 상담을 회차(예: 2학기 2차 학생 상담)로 나눠 관리합니다.
 *    회차마다 시간표·예약·공지·신청 기간·사전 질문이 따로 있고, 지난 회차는 지우지 않고 보관됩니다.
 *    신청 화면에는 '신청 화면에 공개' 중인 회차 하나만 보입니다(학생·학부모 각각).
 *  - 학생 상담: 선착순으로 시간 1개 예약 → 즉시 확정 (같은 회차에서 1인 1회)
 *  - 학부모 상담: 희망 시간을 여러 개 신청 → 교사가 관리자 화면에서 1개로 확정
 *  - 모든 신청은 노션 '상담 신청' DB에 자동 기록됩니다(구분·상담 회차 포함).
 *  - 학생 사전 질문: 회차마다 질문(최대 10개)을 만들면 학생이 신청할 때 답합니다.
 *    질문마다 답 글자수 제한(500·1,000·2,000자)을 정할 수 있습니다.
 *    시트 '사전 질문 응답' 탭에는 질문·답변이 칸별로, 노션에는 페이지 본문에 질문별로 모아 기록됩니다.
 *
 * [업그레이드(v3·v4 → v5.0)]
 * 1) 이 파일을 붙여넣고 저장합니다.
 * 2) setupProject()를 1회 실행합니다. ('상담 회차' 탭이 생기고, 지금까지의 데이터는 '기존 학생 상담'·'기존 학부모 상담' 회차로 묶입니다.
 *    기존 데이터·비밀번호 유지)
 * 3) setupNotion()을 1회 실행합니다. (노션 속성 점검)
 * 4) 배포 > 배포 관리 > 수정 > 새 버전. 액세스 권한은 '모든 사용자'.
 *
 * [주소]
 *   교사용 버튼(노션 메인) : https://jaesik-219.github.io/HS-Hey/counsel/?mode=launcher
 *   학생 신청              : https://jaesik-219.github.io/HS-Hey/counsel/
 *   학부모 신청            : https://jaesik-219.github.io/HS-Hey/counsel/?for=parent
 *
 * [스크립트 속성] NOTION_TOKEN, NOTION_DATA_SOURCE_ID, NOTION_STUDENT_DS_ID(선택)
 */
const TZ = 'Asia/Seoul';
const TABS = { rounds:'상담 회차', slots:'시간표', bookings:'예약명단', settings:'설정', answers:'사전 질문 응답' };
const HEADERS = {
  rounds: ['회차ID','구분','회차 이름','공지','장소','신청 오픈','신청 마감','사전 질문','생성시각'],
  slots: ['슬롯ID','상담 날짜','시작시간','종료시간','상태','예약ID','구분','회차ID'],
  bookings: ['예약ID','학번','이름','상담 날짜','시작시간','슬롯ID','상태','신청시각','종료시간','상담 주제','하고 싶은 이야기','노션 상태','노션 페이지ID',
             '구분','학부모 성함','학부모 연락처','상담 방식','희망 슬롯ID','희망 시간','사전 질문 응답','회차ID'],
  settings: ['항목','값'],
  answers: ['예약ID','학번','이름','신청시각'].concat([].concat.apply([], Array.from({length:10},(_,i)=>['질문'+(i+1),'답변'+(i+1)]))).concat(['회차ID'])
};
// 시간표 열 번호(0부터)
const S = { id:0, date:1, start:2, end:3, status:4, booking:5, kind:6, round:7 };
// 상담 회차 열 번호(0부터)
const R = { id:0, kind:1, name:2, notice:3, location:4, openAt:5, closeAt:6, questions:7, created:8 };
// 예약명단 열 번호(0부터)
const B = { id:0, sid:1, name:2, date:3, start:4, slot:5, status:6, created:7, end:8, topic:9, memo:10, nst:11, npage:12,
            kind:13, pname:14, phone:15, method:16, prefIds:17, prefText:18, qa:19, round:20 };
const MAX_QUESTIONS = 10, MAX_ANSWER = 2000, DEFAULT_ANSWER = 500; // 질문 10개×2,000자도 시트 한 칸(5만 자) 안에 들어갑니다.
const ANSWER_LIMITS = [500, 1000, 2000];
function qMax_(v) { const n=Number(v); return ANSWER_LIMITS.indexOf(n)>=0 ? n : DEFAULT_ANSWER; }
const NCOL = HEADERS.bookings.length;
const TOPICS = ['학업','진로·진학','교우관계','생활','기타'];
const METHODS = ['대면','유선','대면 및 유선'];
const MAX_PREFS = 6;
const KINDS = ['student','parent'];
const KIND_LABEL = { student:'학생', parent:'학부모' };
const LEGACY_NAME = { student:'기존 학생 상담', parent:'기존 학부모 상담' };
// 설정 항목(학부모는 앞에 p_)
const SETTING_KEYS = ['title','notice','location','openAt','closeAt'];
const SETTING_DEFAULTS = {
  student:{ title:'우리 반 상담 예약', notice:'상담 시간 5분 전까지 도착해 주세요.', location:'교실 또는 상담실' },
  parent:{ title:'학부모 상담 신청', notice:'가능한 시간을 모두 골라 주세요. 담임교사가 확인 후 상담 시간을 확정해 안내드립니다.', location:'2학년 5반 교실 또는 유선' }
};

// 노션 '상담 신청' 데이터베이스 속성 이름 (노션과 똑같아야 합니다)
const NP = {
  title:'이름', sid:'학번', student:'학생', when:'상담 일시', topic:'상담 주제',
  memo:'하고 싶은 이야기', status:'상태', created:'신청 시각', bookingId:'예약ID',
  kind:'구분', pname:'학부모 성함', phone:'학부모 연락처', method:'상담 방식', prefs:'희망 시간', qa:'사전 질문 응답', round:'상담 회차'
};
const NOTION_VERSION = '2025-09-03';
// 학생 명렬표에서 담임반 학생만 찾기 (교과반에도 같은 학번으로 들어 있는 학생이 있어 학급으로 구분)
// 새 학년도에는 이 두 값만 바꾸면 됩니다.
const STUDENT_CLASS = '담임(2-5)';
const STUDENT_YEAR = '2026';

function setupProject() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('반드시 구글 스프레드시트의 확장 프로그램 > Apps Script에서 시작하세요.');
  PropertiesService.getScriptProperties().setProperty('SPREADSHEET_ID', ss.getId());
  Object.keys(TABS).forEach(key => {
    const sh = ss.getSheetByName(TABS[key]) || ss.insertSheet(TABS[key]);
    const n = HEADERS[key].length;
    // 앞쪽 열은 기존과 같으므로 머리글 행을 덮어써도 데이터는 유지됩니다(새 열만 추가).
    sh.getRange(1,1,1,n).setValues([HEADERS[key]]);
    sh.setFrozenRows(1);
    sh.getRange(1,1,1,n).setFontWeight('bold').setBackground('#24252a').setFontColor('#ffffff');
    // 모든 칸을 글자 형식으로(날짜·시간이 자동 변환되지 않게)
    sh.getRange(1,1,sh.getMaxRows(),n).setNumberFormat('@');
    sh.autoResizeColumns(1,n);
  });
  // 설정 기본값 채우기(없는 항목만)
  const cur = settings_();
  const add = {};
  KINDS.forEach(kind => SETTING_KEYS.forEach(k => {
    const key = skey_(kind,k);
    if (!(key in cur)) add[key] = SETTING_DEFAULTS[kind][k] || '';
  }));
  if (Object.keys(add).length) writeSettings_(add);
  // 회차가 없던 이전 데이터는 '기존 ○○ 상담' 회차로 묶습니다(시트의 회차ID가 비어 있으면 이 회차로 봅니다).
  const all = settings_(), rounds = rounds_(), cur2 = {};
  KINDS.forEach(kind => {
    if (!rounds.some(r=>r.kind===kind)) {
      const old = kindSettings_(all, kind);
      writeRound_({ id:legacyId_(kind), kind:kind, name:LEGACY_NAME[kind], notice:old.notice, location:old.location,
        openAt:old.openAt, closeAt:old.closeAt, questions: kind==='student' ? questions_(all) : [], created:now_() });
      console.log('회차 생성: '+LEGACY_NAME[kind]);
    }
    if (!all['current_'+kind]) cur2['current_'+kind] = legacyId_(kind);
  });
  if (Object.keys(cur2).length) writeSettings_(cur2);
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('ADMIN_SALT')) {
    const pin = createPin_();
    setPin_(pin);
    console.log('===== 최초 관리자 비밀번호 (반드시 따로 기록하세요): ' + pin + ' =====');
  } else {
    console.log('초기화 완료. 기존 관리자 비밀번호는 유지됩니다.');
  }
  console.log('연결 스프레드시트: ' + ss.getUrl());
}

function resetAdminPin() {
  if (!PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID')) throw new Error('setupProject()를 먼저 실행하세요.');
  const pin = createPin_();
  setPin_(pin);
  CacheService.getScriptCache().remove('auth_version');
  PropertiesService.getScriptProperties().setProperty('AUTH_VERSION', Utilities.getUuid());
  console.log('===== 새 관리자 비밀번호: ' + pin + ' =====');
}

function createPin_() { return String(Math.floor(1000000000 + Math.random()*9000000000)); }
function digest_(s) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s)
    .map(b => ('0'+(b & 255).toString(16)).slice(-2)).join('');
}
function setPin_(pin) {
  const p = PropertiesService.getScriptProperties();
  const salt = Utilities.getUuid();
  p.setProperties({'ADMIN_SALT':salt,'ADMIN_HASH':digest_(salt+pin),'AUTH_VERSION':Utilities.getUuid()});
}
function requireAdmin_(token) {
  const p = PropertiesService.getScriptProperties();
  if (!token || !/^[\da-f-]{70,80}$/i.test(String(token))) throw new Error('관리자 로그인이 필요합니다.');
  const cached = CacheService.getScriptCache().get('session:'+token);
  if (!cached || cached !== p.getProperty('AUTH_VERSION')) throw new Error('관리자 로그인 시간이 만료되었습니다. 다시 로그인하세요.');
}

function adminLogin(pin) {
  const p = PropertiesService.getScriptProperties();
  if (!p.getProperty('ADMIN_HASH')) throw new Error('setupProject()를 먼저 실행하세요.');
  const attempts = CacheService.getScriptCache();
  const count = Number(attempts.get('login_fail') || 0);
  if (count >= 15) throw new Error('로그인 시도가 많습니다. 10분 후 다시 시도하세요.');
  if (digest_(p.getProperty('ADMIN_SALT') + String(pin || '')) !== p.getProperty('ADMIN_HASH')) {
    attempts.put('login_fail', String(count+1), 600);
    throw new Error('관리자 비밀번호가 올바르지 않습니다.');
  }
  attempts.remove('login_fail');
  const token = Utilities.getUuid()+Utilities.getUuid();
  CacheService.getScriptCache().put('session:'+token,p.getProperty('AUTH_VERSION'),21600);
  return { token:token };
}
function adminLogout(token) { if (token) CacheService.getScriptCache().remove('session:'+token); return true; }

/** 관리자 화면에서 비밀번호 변경: 현재 비밀번호 검증 후 이전 세션 전체 무효화. */
function changeAdminPassword(token, currentPassword, newPassword) {
  requireAdmin_(token);
  const oldPin = String(currentPassword == null ? '' : currentPassword);
  const nextPin = String(newPassword == null ? '' : newPassword);
  if (!/^[^\s]{8,32}$/.test(nextPin)) {
    throw new Error('새 비밀번호는 공백 없이 8~32자로 입력하세요.');
  }
  if (oldPin === nextPin) throw new Error('현재 비밀번호와 다른 비밀번호를 입력하세요.');
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    requireAdmin_(token);
    const props = PropertiesService.getScriptProperties();
    const currentHash = digest_(props.getProperty('ADMIN_SALT') + oldPin);
    if (currentHash !== props.getProperty('ADMIN_HASH')) {
      throw new Error('현재 관리자 비밀번호가 올바르지 않습니다.');
    }
    setPin_(nextPin);
    CacheService.getScriptCache().remove('session:' + token);
    CacheService.getScriptCache().remove('login_fail');
    return {ok:true};
  } finally {
    lock.releaseLock();
  }
}

/* ======================= 화면(GitHub Pages)과 통신 ======================= */

// 화면에서 부를 수 있는 함수 목록. 여기에 없는 함수는 호출할 수 없습니다.
const API = {
  publicData: publicData, reserve: reserve, requestParent: requestParent,
  adminLogin: adminLogin, adminLogout: adminLogout, changeAdminPassword: changeAdminPassword,
  adminData: adminData, saveRound: saveRound, createRound: createRound, setCurrentRound: setCurrentRound, addSlots: addSlots, deleteSlot: deleteSlot,
  cancelBooking: cancelBooking, confirmParent: confirmParent, saveQuestions: saveQuestions, deletePastSlots: deletePastSlots, exportExcel: exportExcel, adminSyncNotion: adminSyncNotion
};

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  return json_({ ok:true, app:'counsel', message:'상담 예약 데이터 서버입니다. 화면은 GitHub Pages 주소로 여세요.' });
}

function doPost(e) {
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const fn = API.hasOwnProperty(body.fn) ? API[body.fn] : null;
    if (!fn) throw new Error('지원하지 않는 요청입니다.');
    const args = Array.isArray(body.args) ? body.args.slice(0,4) : [];
    return json_({ ok:true, data: fn.apply(null, args) });
  } catch (err) {
    return json_({ ok:false, error: String(err && err.message || err) });
  }
}

/* ======================= 시트 공통 ======================= */

function ss_() {
  const id = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID');
  if (!id) throw new Error('관리자가 setupProject()를 먼저 실행해야 합니다.');
  return SpreadsheetApp.openById(id);
}
function sheet_(key) { return ss_().getSheetByName(TABS[key]); }
function data_(key) {
  const sh = sheet_(key);
  if (sh.getLastRow() < 2) return [];
  return sh.getRange(2,1,sh.getLastRow()-1,HEADERS[key].length).getDisplayValues();
}
function settings_() {
  const result = {};
  data_('settings').forEach(r=>{ if (r[0]) result[r[0]]=r[1]; });
  return result;
}
function writeSettings_(obj) {
  const sh = sheet_('settings');
  const rows = data_('settings');
  Object.keys(obj).forEach(k => {
    const i = rows.findIndex(r=>r[0]===k);
    if (i>=0) { sh.getRange(i+2,2).setValue(obj[k]); rows[i][1]=obj[k]; }
    else { sh.appendRow([k,obj[k]]); rows.push([k,obj[k]]); }
  });
  SpreadsheetApp.flush();
}
function kind_(v) { return v === 'parent' ? 'parent' : 'student'; }
function skey_(kind,k) { return kind === 'parent' ? 'p_'+k : k; }
function kindSettings_(all, kind) {
  const o = {};
  SETTING_KEYS.forEach(k => o[k] = all[skey_(kind,k)] || '');
  if (!o.title) o.title = SETTING_DEFAULTS[kind].title;
  return o;
}
/** 학생 사전 질문 목록 [{q, required}] */
function questions_(all) {
  try {
    const list = JSON.parse((all || settings_()).questions || '[]');
    return Array.isArray(list) ? list.filter(x=>x && x.q).slice(0,MAX_QUESTIONS).map(x=>({q:String(x.q), required:!!x.required, max:qMax_(x.max)})) : [];
  } catch(e) { return []; }
}
function questionsKey_(list) { return JSON.stringify(list.map(x=>[x.q,x.required?1:0,x.max||DEFAULT_ANSWER])); }
function slotKind_(r) { return kind_(r[S.kind]); }
/* ----- 상담 회차 ----- */
function legacyId_(kind) { return 'legacy-'+kind; }
function slotRound_(r) { return r[S.round] || legacyId_(slotKind_(r)); }
function bookingRound_(r) { return r[B.round] || legacyId_(bookingKind_(r)); }
function parseQs_(text) {
  try { const list=JSON.parse(text||'[]'); return Array.isArray(list) ? list.filter(x=>x&&x.q).slice(0,MAX_QUESTIONS).map(x=>({q:String(x.q),required:!!x.required,max:qMax_(x.max)})) : []; }
  catch(e) { return []; }
}
function rounds_() {
  const sh = sheet_('rounds');
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2,1,sh.getLastRow()-1,HEADERS.rounds.length).getDisplayValues().filter(r=>r[R.id]).map(r=>({
    id:r[R.id], kind:kind_(r[R.kind]), name:r[R.name], notice:r[R.notice], location:r[R.location],
    openAt:r[R.openAt], closeAt:r[R.closeAt], questions:parseQs_(r[R.questions]), created:r[R.created] }));
}
function findRound_(id) { return rounds_().find(r=>r.id===id) || null; }
function writeRound_(rd) {
  const sh = sheet_('rounds');
  const row = [rd.id, rd.kind, safeCell_(rd.name), safeCell_(rd.notice||''), safeCell_(rd.location||''), rd.openAt||'', rd.closeAt||'',
               JSON.stringify(rd.questions||[]), rd.created||now_()];
  const ids = sh.getLastRow()>=2 ? sh.getRange(2,1,sh.getLastRow()-1,1).getDisplayValues().map(r=>r[0]) : [];
  const i = ids.indexOf(rd.id);
  if (i>=0) sh.getRange(i+2,1,1,row.length).setValues([row]); else sh.appendRow(row);
  SpreadsheetApp.flush();
}
/** 지금 신청 화면에 공개 중인 회차 */
function currentRound_(kind, all) {
  const id = (all || settings_())['current_'+kind];
  const rd = id ? findRound_(id) : null;
  return rd && rd.kind===kind ? rd : null;
}
function bookingKind_(r) { return kind_(r[B.kind]); }
function now_() { return Utilities.formatDate(new Date(),TZ,'yyyy-MM-dd HH:mm'); }
function state_(s) {
  const now=now_();
  if (!s.openAt || !s.closeAt) return 'NOT_CONFIGURED';
  if (now < s.openAt) return 'BEFORE';
  if (now >= s.closeAt) return 'CLOSED';
  return 'OPEN';
}
function safeText_(s,max) { return String(s==null?'':s).trim().slice(0,max); }
function safeCell_(s) { const v=String(s||'');return /^[=+@\-]/.test(v)?"'"+v:v; }
function validateDate_(d) { return /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(new Date(d+'T12:00:00').getTime()); }
function validateTime_(t) { return /^([01]\d|2[0-3]):[0-5]\d$/.test(t); }
function validateDateTime_(v) { return /^\d{4}-\d{2}-\d{2} ([01]\d|2[0-3]):[0-5]\d$/.test(v) && validateDate_(v.slice(0,10)); }
function slotLabel_(s) {
  const d=new Date(s[S.date]+'T12:00:00');
  const wd=['일','월','화','수','목','금','토'][d.getDay()];
  return (d.getMonth()+1)+'/'+d.getDate()+'('+wd+') '+s[S.start]+'~'+s[S.end];
}
function emptyRow_() { return new Array(NCOL).fill(''); }

/* ======================= 학생·학부모 공개 화면 ======================= */

function publicData(kind) {
  kind = kind_(kind);
  const rd = currentRound_(kind);
  const s = rd ? {title:rd.name, notice:rd.notice, location:rd.location, openAt:rd.openAt, closeAt:rd.closeAt}
               : {title:SETTING_DEFAULTS[kind].title, notice:'', location:'', openAt:'', closeAt:''};
  const qs = rd && kind==='student' ? rd.questions : [];
  const slots = rd ? data_('slots').filter(r=>slotKind_(r)===kind && slotRound_(r)===rd.id)
    .map(r=>({id:r[S.id],date:r[S.date],start:r[S.start],end:r[S.end],available:r[S.status]==='OPEN'})) : [];
  return { kind:kind, round:rd?rd.id:'', settings:s,
           status:state_(s), serverNow:now_(), slots:slots, topics:TOPICS, methods:METHODS, maxPrefs:MAX_PREFS,
           questions:qs, questionsKey:questionsKey_(qs), maxAnswer:MAX_ANSWER };
}

function reserve(payload) {
  const id = safeText_(payload && payload.studentId,20);
  const name = safeText_(payload && payload.name,30);
  const slotId = safeText_(payload && payload.slotId,80);
  const topic = safeText_(payload && payload.topic,20);
  const memo = safeText_(payload && payload.memo,300);
  if (!/^\d{4,12}$/.test(id)) throw new Error('학번은 숫자 4~12자리로 입력해 주세요.');
  if (name.length < 2 || !/^[가-힣a-zA-Z\s]{2,30}$/.test(name)) throw new Error('이름을 정확히 입력해 주세요.');
  if (!TOPICS.includes(topic)) throw new Error('상담 주제를 선택해 주세요.');
  if (!slotId) throw new Error('상담 시간을 선택해 주세요.');
  const rawAnswers = Array.isArray(payload && payload.answers) ? payload.answers.slice(0,MAX_QUESTIONS) : [];
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('신청자가 많습니다. 잠시 후 다시 시도해 주세요.');
  let claimed, result;
  try {
    const rd = currentRound_('student');
    if (!rd) throw new Error('지금 진행 중인 학생 상담이 없습니다.');
    const s = rd, qs = rd.questions;
    if (qs.length && String(payload && payload.questionsKey || '') !== questionsKey_(qs))
      throw new Error('선생님이 사전 질문을 바꿨습니다. 새로고침한 뒤 다시 답해 주세요.');
    const answers = qs.map((q,i)=>safeText_(rawAnswers[i],q.max||DEFAULT_ANSWER).replace(/\r/g,'').replace(/\n{2,}/g,'\n'));
    qs.forEach((q,i)=>{ if (q.required && !answers[i]) throw new Error('사전 질문 '+(i+1)+'번에 답해 주세요.'); });
    if (state_(s) !== 'OPEN') throw new Error('현재 상담 예약 접수 시간이 아닙니다.');
    const bookings = data_('bookings');
    if (bookings.some(r=>bookingKind_(r)==='student' && bookingRound_(r)===rd.id && r[B.sid]===id && r[B.status]==='CONFIRMED'))
      throw new Error('이번 상담에 이 학번으로 이미 예약이 완료되었습니다. 변경이 필요하면 선생님께 문의하세요.');
    const slots = data_('slots');
    const ix = slots.findIndex(r=>r[S.id]===slotId && slotKind_(r)==='student' && slotRound_(r)===rd.id);
    if (ix === -1) throw new Error('선택한 상담 시간을 찾지 못했습니다.');
    const row=slots[ix];
    if (row[S.status] !== 'OPEN') throw new Error('이미 다른 학생이 예약한 시간입니다. 다른 시간을 선택해 주세요.');
    if (row[S.date]+' '+row[S.start] <= now_()) throw new Error('이미 지난 상담 시간은 예약할 수 없습니다.');
    const reservationId=Utilities.getUuid();
    const bookingsSh=sheet_('bookings'), slotsSh=sheet_('slots');
    const newRow=emptyRow_();
    newRow[B.id]=reservationId; newRow[B.sid]=id; newRow[B.name]=name; newRow[B.date]=row[S.date]; newRow[B.start]=row[S.start];
    newRow[B.slot]=slotId; newRow[B.status]='CONFIRMED'; newRow[B.created]=now_(); newRow[B.end]=row[S.end];
    newRow[B.topic]=topic; newRow[B.memo]=safeCell_(memo); newRow[B.nst]='SYNCING@'+Date.now(); newRow[B.kind]='student'; newRow[B.round]=rd.id;
    if (qs.length) newRow[B.qa]=safeCell_(qaText_(qs,answers));
    bookingsSh.appendRow(newRow);
    if (qs.length) {
      const aRow=[reservationId,id,name,newRow[B.created]];
      qs.forEach((q,i)=>aRow.push(safeCell_(q.q),safeCell_(answers[i])));
      while (aRow.length<HEADERS.answers.length-1) aRow.push('');
      aRow.push(rd.id);
      sheet_('answers').appendRow(aRow);
    }
    try {
      slotsSh.getRange(ix+2,S.status+1,1,2).setValues([['BOOKED',reservationId]]);
      SpreadsheetApp.flush();
    } catch(err) {
      const bRow=bookingsSh.getLastRow();
      if (String(bookingsSh.getRange(bRow,1).getValue())===reservationId) { bookingsSh.getRange(bRow,B.status+1).setValue('CANCELLED'); bookingsSh.getRange(bRow,B.nst+1).setValue('DONE'); }
      throw err;
    }
    claimed = { index:bookings.length, row:newRow };
    result = {ok:true,date:row[S.date],start:row[S.start],name:name};
  } finally { lock.releaseLock(); }
  if (notionReady_()) { try { syncOne_(claimed); } catch(e) { console.warn(e); } }
  return result;
}

/** 학부모: 희망 시간을 여러 개 골라 신청(교사가 나중에 1개로 확정) */
function requestParent(payload) {
  const sid = safeText_(payload && payload.studentId,20);
  const child = safeText_(payload && payload.childName,30);
  const pname = safeText_(payload && payload.parentName,30);
  let phone = safeText_(payload && payload.phone,20).replace(/[^\d]/g,'');
  const method = safeText_(payload && payload.method,20);
  const memo = safeText_(payload && payload.memo,1000);
  const ids = Array.isArray(payload && payload.slotIds) ? payload.slotIds.map(x=>safeText_(x,80)).filter(Boolean) : [];
  if (!/^\d{4,12}$/.test(sid)) throw new Error('자녀 학번은 숫자 4~12자리로 입력해 주세요.');
  if (!/^[가-힣a-zA-Z\s]{2,30}$/.test(child)) throw new Error('자녀 이름을 정확히 입력해 주세요.');
  if (!/^[가-힣a-zA-Z\s]{2,30}$/.test(pname)) throw new Error('보호자 성함을 정확히 입력해 주세요.');
  if (!/^01[016789]\d{7,8}$/.test(phone)) throw new Error('연락처를 010-0000-0000 형식으로 입력해 주세요.');
  phone = phone.replace(/^(\d{3})(\d{3,4})(\d{4})$/,'$1-$2-$3');
  if (!METHODS.includes(method)) throw new Error('상담 방식을 선택해 주세요.');
  if (!memo) throw new Error('상담하고 싶은 내용을 적어 주세요.');
  const uniq = ids.filter((x,i)=>ids.indexOf(x)===i);
  if (!uniq.length) throw new Error('가능한 상담 시간을 1개 이상 골라 주세요.');
  if (uniq.length > MAX_PREFS) throw new Error('희망 시간은 최대 '+MAX_PREFS+'개까지 고를 수 있습니다.');
  // 자녀 확인(학생 명렬표에 학번·이름이 있는지). 명렬표는 서버에서만 조회하고 화면에는 보내지 않습니다.
  if (notionCfg_().studentDs) {
    const stu = studentLookup_(sid, child);
    if (stu.error) throw new Error('지금은 학생 정보를 확인할 수 없습니다. 잠시 후 다시 시도해 주세요.');
    if (!stu.id) throw new Error('자녀 학번과 이름을 다시 확인해 주세요. 계속 안 되면 담임교사에게 문의해 주세요.');
  }
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('신청자가 많습니다. 잠시 후 다시 시도해 주세요.');
  let claimed, result;
  try {
    const rd = currentRound_('parent');
    if (!rd) throw new Error('지금 진행 중인 학부모 상담이 없습니다.');
    if (state_(rd) !== 'OPEN') throw new Error('현재 학부모 상담 신청 기간이 아닙니다.');
    const bookings = data_('bookings');
    if (bookings.some(r=>bookingKind_(r)==='parent' && bookingRound_(r)===rd.id && r[B.sid]===sid && (r[B.status]==='REQUESTED'||r[B.status]==='CONFIRMED')))
      throw new Error('이미 접수된 신청이 있습니다. 변경은 담임교사에게 문의해 주세요.');
    const slots = data_('slots'), now = now_();
    const chosen = uniq.map(id=>{
      const r = slots.find(x=>x[S.id]===id && slotKind_(x)==='parent' && slotRound_(x)===rd.id);
      if (!r) throw new Error('선택한 시간 중 없어진 시간이 있습니다. 새로고침 후 다시 골라 주세요.');
      if (r[S.status]!=='OPEN') throw new Error(slotLabel_(r)+'은(는) 이미 마감되었습니다. 다른 시간을 골라 주세요.');
      if (r[S.date]+' '+r[S.start] <= now) throw new Error(slotLabel_(r)+'은(는) 지난 시간입니다.');
      return r;
    }).sort((a,b)=>(a[S.date]+a[S.start]).localeCompare(b[S.date]+b[S.start]));
    const row = emptyRow_();
    row[B.id]=Utilities.getUuid(); row[B.sid]=sid; row[B.name]=child; row[B.status]='REQUESTED'; row[B.created]=now;
    row[B.memo]=safeCell_(memo); row[B.nst]='SYNCING@'+Date.now(); row[B.kind]='parent'; row[B.round]=rd.id;
    row[B.pname]=pname; row[B.phone]=phone; row[B.method]=method;
    row[B.prefIds]=chosen.map(r=>r[S.id]).join(','); row[B.prefText]=chosen.map(slotLabel_).join('\n');
    sheet_('bookings').appendRow(row);
    SpreadsheetApp.flush();
    claimed = { index:bookings.length, row:row };
    result = { ok:true, childName:child, count:chosen.length };
  } finally { lock.releaseLock(); }
  if (notionReady_()) { try { syncOne_(claimed); } catch(e) { console.warn(e); } }
  return result;
}

/* ======================= 관리자 ======================= */

function adminData(token) {
  requireAdmin_(token);
  const all = settings_();
  const slots = data_('slots').map(r=>({id:r[S.id],date:r[S.date],start:r[S.start],end:r[S.end],status:r[S.status],bookingId:r[S.booking],kind:slotKind_(r),round:slotRound_(r)}));
  const rows = data_('bookings');
  const bookings = rows.map(r=>({id:r[B.id],kind:bookingKind_(r),round:bookingRound_(r),studentId:r[B.sid],name:r[B.name],date:r[B.date],start:r[B.start],end:r[B.end],slotId:r[B.slot],
    status:r[B.status],created:r[B.created],topic:r[B.topic],memo:r[B.memo],
    parentName:r[B.pname],phone:r[B.phone],method:r[B.method],
    prefs:(r[B.prefIds]||'').split(',').filter(Boolean), qa:r[B.qa]||'',
    notion:notionLabel_(r), notionError:(r[B.nst]||'').indexOf('ERROR')===0?r[B.nst].replace(/^ERROR:\s*/,''):''}));
  const count=k=>bookings.filter(b=>b.notion===k).length;
  const out = { slots:slots, bookings:bookings,
    notion:{ready:notionReady_(),done:count('done'),pending:count('pending'),error:count('error')} };
  out.rounds = rounds_().map(rd=>Object.assign(rd,{state:state_(rd)}));
  out.current = {}; KINDS.forEach(k=>out.current[k]=all['current_'+k]||'');
  out.serverNow = now_();
  return out;
}
function notionLabel_(r) {
  const st=r[B.nst]||'';
  if (st==='DONE') return 'done';
  if (st.indexOf('ERROR')===0) return 'error';
  return 'pending';
}
/** 회차 설정 저장(이름·공지·장소·신청 기간) */
function saveRound(token, roundId, form) {
  requireAdmin_(token);
  const lock=LockService.getScriptLock(); lock.waitLock(15000);
  try {
    const rd = findRound_(String(roundId||''));
    if (!rd) throw new Error('상담 회차를 찾지 못했습니다.');
    const name = safeText_(form.name,60).replace(/,/g,' ');
    if (!name) throw new Error('회차 이름을 입력하세요.');
    const openAt = safeText_(form.openAt,16).replace('T',' '), closeAt = safeText_(form.closeAt,16).replace('T',' ');
    if ((openAt||closeAt) && (!validateDateTime_(openAt)||!validateDateTime_(closeAt)||openAt>=closeAt))
      throw new Error('신청 오픈·마감 날짜와 시간을 정확히 입력하세요.');
    if (rounds_().some(r=>r.id!==rd.id && r.kind===rd.kind && r.name===name)) throw new Error('같은 이름의 회차가 이미 있습니다.');
    Object.assign(rd,{ name:name, notice:safeText_(form.notice,2000), location:safeText_(form.location,100), openAt:openAt, closeAt:closeAt });
    writeRound_(rd);
  } finally { lock.releaseLock(); }
  return {ok:true};
}
/** 새 회차 만들기: 공지·장소·사전 질문은 지금 공개 중인 회차에서 복사하고, 새 회차를 신청 화면에 공개합니다. */
function createRound(token, kind, name) {
  requireAdmin_(token);
  kind = kind_(kind);
  name = safeText_(name,60).replace(/,/g,' ');
  if (!name) throw new Error('회차 이름을 입력하세요.');
  const lock=LockService.getScriptLock(); lock.waitLock(15000);
  try {
    if (rounds_().some(r=>r.kind===kind && r.name===name)) throw new Error('같은 이름의 회차가 이미 있습니다.');
    const base = currentRound_(kind) || {};
    const rd = { id:'r'+Date.now().toString(36), kind:kind, name:name, notice:base.notice||SETTING_DEFAULTS[kind].notice,
      location:base.location||SETTING_DEFAULTS[kind].location, openAt:'', closeAt:'', questions:base.questions||[], created:now_() };
    writeRound_(rd);
    const o={}; o['current_'+kind]=rd.id; writeSettings_(o);
    return {ok:true, id:rd.id};
  } finally { lock.releaseLock(); }
}
/** 이 회차를 신청 화면에 공개(학생·학부모 각각 1개) */
function setCurrentRound(token, kind, roundId) {
  requireAdmin_(token);
  kind = kind_(kind);
  const rd = findRound_(String(roundId||''));
  if (!rd || rd.kind!==kind) throw new Error('상담 회차를 찾지 못했습니다.');
  const o={}; o['current_'+kind]=rd.id;
  const lock=LockService.getScriptLock(); lock.waitLock(15000);
  try { writeSettings_(o); } finally { lock.releaseLock(); }
  return {ok:true};
}
function minutes_(s){const p=s.split(':').map(Number);return p[0]*60+p[1];}
function hhmm_(n){return String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');}
function addSlots(token,form) {
  requireAdmin_(token);
  const kind=kind_(form.kind);
  const rd=findRound_(String(form.round||''));
  if(!rd||rd.kind!==kind)throw new Error('상담 회차를 먼저 고르세요.');
  const date=safeText_(form.date,10),start=safeText_(form.start,5),end=safeText_(form.end,5),duration=Number(form.duration);
  if(!validateDate_(date)||!validateTime_(start)||!validateTime_(end))throw new Error('날짜와 시간을 확인하세요.');
  if(![10,15,20,30,40,60].includes(duration))throw new Error('상담 간격이 올바르지 않습니다.');
  if(minutes_(end)<=minutes_(start))throw new Error('종료 시간이 시작 시간보다 늦어야 합니다.');
  const lock=LockService.getScriptLock();lock.waitLock(15000);
  try {
    // 학생·학부모 상담이 같은 시각에 겹치지 않도록 전체 시간표 기준으로 중복을 막습니다.
    const existing=new Set(data_('slots').map(r=>r[S.date]+' '+r[S.start]));
    const rows=[];
    for(let m=minutes_(start);m+duration<=minutes_(end);m+=duration){
      const time=hhmm_(m),key=date+' '+time;
      if(!existing.has(key)){rows.push([Utilities.getUuid(),date,time,hhmm_(m+duration),'OPEN','',kind,rd.id]);existing.add(key);}
    }
    if(!rows.length)throw new Error('추가할 시간이 없습니다. 기존 시간(학생·학부모 포함)과 겹치거나 간격이 맞지 않습니다.');
    const sh=sheet_('slots');sh.getRange(sh.getLastRow()+1,1,rows.length,HEADERS.slots.length).setValues(rows);
    SpreadsheetApp.flush();return {created:rows.length};
  }finally{lock.releaseLock();}
}
function deleteSlot(token,slotId) {
  requireAdmin_(token);
  const lock=LockService.getScriptLock();lock.waitLock(15000);
  try {
    const slots=data_('slots');const i=slots.findIndex(r=>r[S.id]===slotId);
    if(i<0)throw new Error('시간을 찾지 못했습니다.');
    if(slots[i][S.status]!=='OPEN')throw new Error('예약된 시간은 삭제할 수 없습니다. 먼저 예약을 취소하세요.');
    if(slotKind_(slots[i])==='parent' && data_('bookings').some(r=>r[B.status]==='REQUESTED' && (r[B.prefIds]||'').split(',').includes(slotId)))
      throw new Error('학부모가 희망 시간으로 고른 시간입니다. 해당 신청을 먼저 확정하거나 취소하세요.');
    sheet_('slots').deleteRow(i+2);return {ok:true};
  }finally{lock.releaseLock();}
}
/**
 * 이미 끝난 상담 시간(종료 시각이 지난 시간)을 시간표에서 한꺼번에 지웁니다.
 * 예약명단·사전 질문 응답·노션 기록은 그대로 남습니다.
 */
function deletePastSlots(token, kind, roundId) {
  requireAdmin_(token);
  kind = kind_(kind);
  const lock=LockService.getScriptLock(); lock.waitLock(15000);
  try {
    const sh=sheet_('slots'), rows=data_('slots'), now=now_();
    const keep=rows.filter(r=>!(slotKind_(r)===kind && (!roundId || slotRound_(r)===roundId) && r[S.date]+' '+(r[S.end]||r[S.start]) <= now));
    const removed=rows.length-keep.length;
    if (!removed) return {deleted:0};
    const n=HEADERS.slots.length;
    sh.getRange(2,1,rows.length,n).clearContent();
    if (keep.length) sh.getRange(2,1,keep.length,n).setValues(keep);
    SpreadsheetApp.flush();
    return {deleted:removed};
  } finally { lock.releaseLock(); }
}
/** 예약 취소(학생 예약, 학부모 신청·확정 모두) */
function cancelBooking(token,bookingId) {
  requireAdmin_(token);
  const lock=LockService.getScriptLock();lock.waitLock(15000);
  try {
    const bookings=data_('bookings');const i=bookings.findIndex(r=>r[B.id]===bookingId);
    if(i<0 || (bookings[i][B.status]!=='CONFIRMED' && bookings[i][B.status]!=='REQUESTED'))throw new Error('취소할 예약을 찾지 못했습니다.');
    const sh=sheet_('bookings');
    sh.getRange(i+2,B.status+1).setValue('CANCELLED');
    markPending_(sh,i,bookings[i]);
    if (bookings[i][B.slot]) {
      const slots=data_('slots');const j=slots.findIndex(r=>r[S.id]===bookings[i][B.slot]);
      if(j>=0 && slots[j][S.booking]===bookingId)sheet_('slots').getRange(j+2,S.status+1,1,2).setValues([['OPEN','']]);
    }
    SpreadsheetApp.flush();
  }finally{lock.releaseLock();}
  if (notionReady_()) { try { claimForSync_([bookingId],1).forEach(syncOne_); } catch(e) { console.warn(e); } }
  return {ok:true};
}
/** 학부모 신청을 희망 시간 중 하나로 확정 */
function confirmParent(token, bookingId, slotId) {
  requireAdmin_(token);
  const lock=LockService.getScriptLock();lock.waitLock(15000);
  try {
    const bookings=data_('bookings');const i=bookings.findIndex(r=>r[B.id]===bookingId);
    if(i<0 || bookingKind_(bookings[i])!=='parent' || bookings[i][B.status]!=='REQUESTED')throw new Error('확정할 학부모 신청을 찾지 못했습니다.');
    if(!(bookings[i][B.prefIds]||'').split(',').includes(slotId))throw new Error('학부모가 고른 희망 시간이 아닙니다.');
    const slots=data_('slots');const j=slots.findIndex(r=>r[S.id]===slotId);
    if(j<0)throw new Error('그 시간이 시간표에서 삭제되었습니다.');
    if(slots[j][S.status]!=='OPEN')throw new Error('그 시간은 이미 다른 상담으로 확정되었습니다.');
    const s=slots[j], sh=sheet_('bookings');
    sheet_('slots').getRange(j+2,S.status+1,1,2).setValues([['BOOKED',bookingId]]);
    sh.getRange(i+2,B.date+1,1,6).setValues([[s[S.date],s[S.start],slotId,'CONFIRMED',bookings[i][B.created],s[S.end]]]);
    markPending_(sh,i,bookings[i]);
    SpreadsheetApp.flush();
  }finally{lock.releaseLock();}
  if (notionReady_()) { try { claimForSync_([bookingId],1).forEach(syncOne_); } catch(e) { console.warn(e); } }
  return {ok:true};
}
/** 노션 한 칸에 넣을 'Q1. 질문 / A. 답변' 묶음 */
function qaText_(qs, answers) {
  return qs.map((q,i)=>'Q'+(i+1)+'. '+q.q+'\nA. '+(answers[i]||'(무응답)')).join('\n\n');
}
/** 관리자: 학생 사전 질문 저장 [{q, required}] */
function saveQuestions(token, list, roundId) {
  requireAdmin_(token);
  if (!Array.isArray(list)) throw new Error('질문 목록이 올바르지 않습니다.');
  const clean = list.map(x=>({q:safeText_(x && x.q,200), required:!!(x && x.required), max:qMax_(x && x.max)})).filter(x=>x.q);
  if (clean.length > MAX_QUESTIONS) throw new Error('사전 질문은 최대 '+MAX_QUESTIONS+'개까지 만들 수 있습니다.');
  const lock=LockService.getScriptLock(); lock.waitLock(15000);
  try {
    const rd = findRound_(String(roundId||''));
    if (!rd || rd.kind!=='student') throw new Error('학생 상담 회차를 찾지 못했습니다.');
    rd.questions = clean; writeRound_(rd);
  } finally { lock.releaseLock(); }
  return {ok:true, count:clean.length};
}
function markPending_(sh,i,r) {
  // 전송 중인 건은 그 전송이 끝나며 상태 변화를 감지해 다시 보내므로 건드리지 않습니다.
  if((r[B.nst]||'').indexOf('SYNCING@')!==0) sh.getRange(i+2,B.nst+1).setValue('PENDING');
}
function exportExcel(token, kind, roundId) {
  requireAdmin_(token);
  kind = kind_(kind);
  const rd = findRound_(String(roundId||''));
  const rows=data_('bookings').filter(r=>bookingKind_(r)===kind && (!rd || bookingRound_(r)===rd.id) && r[B.status]!=='CANCELLED');
  let head, body;
  if (kind==='student') {
    head=['학번','이름','상담 날짜','시작시간','상담 주제'];
    body=rows.filter(r=>r[B.status]==='CONFIRMED').map(r=>[r[B.sid],r[B.name],r[B.date],r[B.start],r[B.topic]]);
  } else {
    head=['자녀 학번','자녀 이름','보호자 성함','연락처','상담 방식','상태','확정 날짜','확정 시간','희망 시간'];
    body=rows.map(r=>[r[B.sid],r[B.name],r[B.pname],r[B.phone],r[B.method],r[B.status]==='CONFIRMED'?'확정':'확정 대기',r[B.date],r[B.start],(r[B.prefText]||'').replace(/\n/g,', ')]);
  }
  body=body.map(r=>r.map(safeCell_)).sort((a,b)=>String(a[0]).localeCompare(String(b[0])));
  const name=(rd?rd.name.replace(/\s+/g,''):(kind==='student'?'학생상담':'학부모상담'))+'명단_'+Utilities.formatDate(new Date(),TZ,'yyyyMMdd_HHmm');
  const file=SpreadsheetApp.create(name);
  const sh=file.getSheets()[0];sh.setName(name.split('_')[0]);
  sh.getRange(1,1,Math.max(body.length+1,2),head.length).setNumberFormat('@');
  sh.getRange(1,1,1,head.length).setValues([head]);
  if(body.length)sh.getRange(2,1,body.length,head.length).setValues(body);
  sh.getRange(1,1,1,head.length).setBackground('#24252a').setFontColor('#ffffff').setFontWeight('bold');
  sh.setFrozenRows(1);sh.autoResizeColumns(1,head.length);
  SpreadsheetApp.flush();
  return {xlsxUrl:'https://docs.google.com/spreadsheets/d/'+file.getId()+'/export?format=xlsx',sheetUrl:file.getUrl(),count:body.length};
}

/* ======================= 노션 연동 ======================= */

function notionCfg_() {
  const p=PropertiesService.getScriptProperties();
  return { token:p.getProperty('NOTION_TOKEN')||'', ds:normId_(p.getProperty('NOTION_DATA_SOURCE_ID')),
           studentDs:normId_(p.getProperty('NOTION_STUDENT_DS_ID')) };
}
function normId_(v) {
  const m=String(v||'').replace(/-/g,'').match(/[0-9a-f]{32}/i);
  if(!m) return '';
  const h=m[0].toLowerCase();
  return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20);
}
function notionReady_() { const c=notionCfg_(); return !!(c.token && c.ds); }

function notionApi_(method, path, body) {
  const cfg=notionCfg_();
  for (let attempt=0; attempt<3; attempt++) {
    const res=UrlFetchApp.fetch('https://api.notion.com/v1'+path, {
      method:method, muteHttpExceptions:true, contentType:'application/json',
      headers:{ Authorization:'Bearer '+cfg.token, 'Notion-Version':NOTION_VERSION },
      payload: body ? JSON.stringify(body) : undefined
    });
    const code=res.getResponseCode();
    if (code===429 || code>=500) {
      const h=res.getHeaders(); const wait=Number(h['Retry-After']||h['retry-after']||1);
      Utilities.sleep(Math.min(wait,5)*1000 + attempt*500);
      continue;
    }
    const json=JSON.parse(res.getContentText()||'{}');
    if (code>=300) throw new Error('노션 오류 '+code+': '+(json.message||''));
    return json;
  }
  throw new Error('노션 요청이 많아 잠시 후 다시 보냅니다.');
}

const rt_ = s => s ? [{type:'text',text:{content:String(s).slice(0,2000)}}] : [];
// 긴 글은 2,000자씩 나눠 넣습니다(노션 한 칸 최대 100조각).
const rtLong_ = s => { const t=String(s||''), out=[]; for (let i=0;i<t.length && out.length<100;i+=2000) out.push({type:'text',text:{content:t.slice(i,i+2000)}}); return out; };
// 시트 표시값(예: '2026-11-11 8:06', '2026. 11. 11 오후 3:20')을 노션 날짜 형식으로 바꿉니다. 못 읽으면 ''.
function isoKst_(text) {
  const v=String(text||'').trim();
  const m=v.match(/(\d{4})\D{1,3}(\d{1,2})\D{1,3}(\d{1,2})\D*?(오전|오후|AM|PM)?\s*(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?/i);
  if (!m) return '';
  let h=Number(m[5]); const ap=(m[4]||m[8]||'').toUpperCase();
  if ((ap==='오후'||ap==='PM') && h<12) h+=12;
  if ((ap==='오전'||ap==='AM') && h===12) h=0;
  const p2=n=>String(n).padStart(2,'0');
  if (h>23 || Number(m[6])>59) return '';
  return m[1]+'-'+p2(m[2])+'-'+p2(m[3])+'T'+p2(h)+':'+m[6]+':'+(m[7]||'00')+'+09:00';
}
const kst_ = (d,t) => isoKst_(d+' '+t);

/** 학생 명렬표에서 담임반 학생 찾기. {id:'', error:false} */
function studentLookup_(sid, name) {
  const cfg=notionCfg_();
  if (!cfg.studentDs || !cfg.token) return {id:'', error:false};
  const cache=CacheService.getScriptCache(), key='stu:'+STUDENT_CLASS+':'+sid+':'+name;
  const hit=cache.get(key); if (hit!==null) return {id:hit, error:false};
  try {
    const res=notionApi_('post','/data_sources/'+cfg.studentDs+'/query',
      {filter:{and:[
        {property:'학번',rich_text:{equals:sid}},
        {property:'학급',select:{equals:STUDENT_CLASS}},
        {property:'학년도',select:{equals:STUDENT_YEAR}}
      ]},page_size:5});
    const pages=(res.results||[]).filter(p=>{
      const t=((p.properties||{})['이름']||{}).title||[];
      return t.map(x=>x.plain_text).join('').replace(/\s/g,'')===name.replace(/\s/g,'');
    });
    const id = pages.length===1 ? pages[0].id : ''; // 학번과 이름이 모두 일치하는 한 명만 연결
    cache.put(key,id,21600);
    return {id:id, error:false};
  } catch(e) { console.warn('학생 명렬표 조회 실패: '+e.message); return {id:'', error:true}; }
}
function findStudentPage_(sid, name) { return studentLookup_(sid, name).id; }

function whenProp_(r) {
  if (!r[B.date] || !r[B.start]) return null;
  let end=r[B.end];
  if (!end) { const s=data_('slots').find(x=>x[S.id]===r[B.slot]); end=s?s[S.end]:''; }
  const startIso=kst_(r[B.date],r[B.start]);
  if (!startIso) throw new Error('상담 날짜·시간 형식을 읽을 수 없습니다: '+r[B.date]+' '+r[B.start]);
  const endIso=end?kst_(r[B.date],end):'';
  return {date:{start:startIso, end: endIso||null}};
}
function notionStatus_(r) { return r[B.status]==='CANCELLED'?'취소':r[B.status]==='REQUESTED'?'신청':'예약'; }

function notionCreate_(r) {
  const cfg=notionCfg_();
  const parent=bookingKind_(r)==='parent';
  const child=r[B.name].replace(/^'/,'');
  const props={};
  props[NP.title]={title:rt_(parent ? child+' 학부모' : child)};
  props[NP.kind]={select:{name:KIND_LABEL[bookingKind_(r)]}};
  props[NP.sid]={rich_text:rt_(r[B.sid])};
  const when=whenProp_(r); if (when) props[NP.when]=when;
  if (r[B.topic]) props[NP.topic]={select:{name:r[B.topic]}};
  props[NP.memo]={rich_text:rt_(r[B.memo].replace(/^'/,''))};
  props[NP.status]={select:{name:notionStatus_(r)}};
  const createdIso=isoKst_(r[B.created]);
  if (createdIso) props[NP.created]={date:{start:createdIso}}; // 형식을 못 읽으면 비워 두고 나머지는 기록
  props[NP.bookingId]={rich_text:rt_(r[B.id])};
  if (parent) {
    props[NP.pname]={rich_text:rt_(r[B.pname])};
    if (r[B.phone]) props[NP.phone]={phone_number:r[B.phone]};
    if (r[B.method]) props[NP.method]={select:{name:r[B.method]}};
    props[NP.prefs]={rich_text:rt_(r[B.prefText])};
  }
  const qa=(r[B.qa]||'').replace(/^'/,'');
  // 사전 질문 답은 노션 속성 칸에는 넣지 않고 페이지 본문에만 모아 넣습니다.
  const rd=findRound_(bookingRound_(r));
  const rname=rd ? rd.name : LEGACY_NAME[bookingKind_(r)];
  if (rname) props[NP.round]={select:{name:String(rname).replace(/,/g,' ').slice(0,100)}};
  const stu=findStudentPage_(r[B.sid], child);
  if (stu) props[NP.student]={relation:[{id:stu}]};
  const children=[];
  if (qa) {
    children.push({object:'block',type:'heading_3',heading_3:{rich_text:rt_('사전 질문 응답')}});
    qa.split('\n\n').forEach(block=>{
      const lines=block.split('\n'), qLine=lines.shift()||'';
      children.push({object:'block',type:'paragraph',paragraph:{rich_text:[{type:'text',text:{content:qLine.slice(0,2000)},annotations:{bold:true}}]}});
      const ans=lines.join('\n');
      if (ans) children.push({object:'block',type:'paragraph',paragraph:{rich_text:rtLong_(ans)}});
    });
  }
  if (parent && r[B.prefText]) {
    children.push({object:'block',type:'heading_3',heading_3:{rich_text:rt_('희망 시간')}});
    r[B.prefText].split('\n').forEach(t=>children.push({object:'block',type:'bulleted_list_item',bulleted_list_item:{rich_text:rt_(t)}}));
  }
  children.push({object:'block',type:'heading_3',heading_3:{rich_text:rt_('상담 기록')}});
  children.push({object:'block',type:'paragraph',paragraph:{rich_text:[]}});
  const page=notionApi_('post','/pages',{ parent:{type:'data_source_id',data_source_id:cfg.ds}, properties:props, children:children });
  return page.id;
}

/** 이미 노션에 있는 페이지를 현재 상태(신청→예약 확정, 취소)에 맞게 고칩니다. */
function notionUpdate_(pageId, r) {
  const props={};
  props[NP.status]={select:{name:notionStatus_(r)}};
  if (r[B.status]==='CONFIRMED') { const when=whenProp_(r); if (when) props[NP.when]=when; }
  notionApi_('patch','/pages/'+pageId,{properties:props});
}

/** 전송할 행을 잠금 안에서 'SYNCING'으로 표시하고 돌려줍니다(같은 건을 두 번 만드는 것 방지). */
function claimForSync_(ids, limit) {
  const lock=LockService.getScriptLock();
  if (!lock.tryLock(10000)) return [];
  try {
    const sh=sheet_('bookings'), rows=data_('bookings'), now=Date.now(), out=[];
    for (let i=0;i<rows.length && out.length<limit;i++) {
      const r=rows[i], st=r[B.nst]||'';
      if (ids && ids.indexOf(r[B.id])<0) continue;
      const due = st==='' || st==='PENDING' || st.indexOf('ERROR')===0 ||
        (st.indexOf('SYNCING@')===0 && now-Number(st.slice(8))>5*60*1000);
      if (!due) continue;
      const mark='SYNCING@'+now;
      sh.getRange(i+2,B.nst+1).setValue(mark);
      r[B.nst]=mark;
      out.push({index:i,row:r});
    }
    SpreadsheetApp.flush();
    return out;
  } finally { lock.releaseLock(); }
}

function syncOne_(item) {
  const r=item.row;
  let pageId=r[B.npage], result='DONE';
  try {
    if (pageId) notionUpdate_(pageId, r);
    else if (r[B.status]!=='CANCELLED') pageId=notionCreate_(r);
  } catch(e) { result='ERROR: '+String(e.message||e).slice(0,180); }
  const lock=LockService.getScriptLock(); lock.waitLock(15000);
  try {
    const sh=sheet_('bookings');
    let rowNo=item.index+2;
    let cur=sh.getRange(rowNo,1,1,NCOL).getDisplayValues()[0];
    if (cur[B.id]!==r[B.id]) { // 행 위치가 바뀐 경우 다시 찾기
      const k=data_('bookings').findIndex(x=>x[B.id]===r[B.id]); if (k<0) return;
      rowNo=k+2; cur=sh.getRange(rowNo,1,1,NCOL).getDisplayValues()[0];
    }
    // 전송하는 사이 상태가 바뀌었으면(취소·확정) 다음 차례에 다시 보냅니다.
    if (result==='DONE' && cur[B.status]!==r[B.status]) result='PENDING';
    sh.getRange(rowNo,B.nst+1,1,2).setValues([[result,pageId||'']]);
    SpreadsheetApp.flush();
  } finally { lock.releaseLock(); }
}

/** 5분 트리거: 아직 노션에 못 간 예약을 다시 보냅니다. */
function syncPendingToNotion() {
  if (!notionReady_()) return {sent:0};
  const items=claimForSync_(null,25);
  items.forEach((it,k)=>{ if(k) Utilities.sleep(400); syncOne_(it); });
  return {sent:items.length};
}

function adminSyncNotion(token) {
  requireAdmin_(token);
  if (!notionReady_()) throw new Error('노션 토큰과 데이터 소스 ID가 설정되지 않았습니다.');
  return syncPendingToNotion();
}

/** 편집기에서 1회 실행: 노션 연결 점검 + 재전송 트리거 설치 */
function setupNotion() {
  const cfg=notionCfg_();
  if (!cfg.token || !cfg.ds) throw new Error('스크립트 속성에 NOTION_TOKEN, NOTION_DATA_SOURCE_ID를 먼저 넣으세요.');
  const ds=notionApi_('get','/data_sources/'+cfg.ds);
  const have=ds.properties||{};
  const need={}; need[NP.title]='title'; need[NP.sid]='rich_text'; need[NP.when]='date'; need[NP.topic]='select';
  need[NP.memo]='rich_text'; need[NP.status]='select'; need[NP.created]='date'; need[NP.bookingId]='rich_text';
  need[NP.kind]='select'; need[NP.pname]='rich_text'; need[NP.phone]='phone_number'; need[NP.method]='select'; need[NP.prefs]='rich_text'; need[NP.round]='select';
  if (cfg.studentDs) need[NP.student]='relation';
  const problems=Object.keys(need).filter(k=>!have[k]||have[k].type!==need[k]).map(k=>k+'('+need[k]+')');
  if (problems.length) throw new Error('노션 속성 이름/형식이 다릅니다: '+problems.join(', '));
  if (cfg.studentDs) {
    notionApi_('post','/data_sources/'+cfg.studentDs+'/query',{page_size:1});
    console.log('학생 명렬표 연결 확인');
  }
  ScriptApp.getProjectTriggers().filter(t=>t.getHandlerFunction()==='syncPendingToNotion').forEach(t=>ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('syncPendingToNotion').timeBased().everyMinutes(5).create();
  console.log('노션 연결 성공: '+((ds.title||[]).map(x=>x.plain_text).join('')||'상담 신청')+' / 재전송 트리거 설치 완료');
  console.log('미전송 건 전송: '+JSON.stringify(syncPendingToNotion()));
}
