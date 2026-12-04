/**
 * 학급 상담 예약 v3.0 - Apps Script(데이터 서버) + GitHub Pages(화면) + Notion
 *
 * 화면은 GitHub Pages(HS-Hey 저장소의 counsel 폴더)에 있고, 이 스크립트는 데이터만 주고받습니다.
 * 그래서 구글 계정이 여러 개 로그인된 브라우저에서도 열립니다.
 *
 * [설치 / 업그레이드]
 * 1) 이 파일을 붙여넣습니다. (Apps Script의 Index 파일은 더 이상 쓰지 않으니 삭제해도 됩니다.)
 * 2) 처음이면 setupProject(), setupNotion()을 1회 실행합니다. (이미 했다면 생략)
 * 3) 배포 > 배포 관리 > 수정 > 새 버전. 액세스 권한은 '모든 사용자'여야 합니다.
 *
 * [노션에 넣는 주소]
 *   교사용 버튼(메인 페이지) : https://jaesik-219.github.io/HS-Hey/counsel/?mode=launcher
 *   학생 신청 화면            : https://jaesik-219.github.io/HS-Hey/counsel/
 *
 * [스크립트 속성] NOTION_TOKEN, NOTION_DATA_SOURCE_ID, NOTION_STUDENT_DS_ID(선택)
 */
const TZ = 'Asia/Seoul';
const TABS = { slots:'시간표', bookings:'예약명단', settings:'설정' };
const HEADERS = {
  slots: ['슬롯ID','상담 날짜','시작시간','종료시간','상태','예약ID'],
  bookings: ['예약ID','학번','이름','상담 날짜','시작시간','슬롯ID','상태','신청시각','종료시간','상담 주제','하고 싶은 이야기','노션 상태','노션 페이지ID'],
  settings: ['항목','값']
};
// 예약명단 열 번호(0부터)
const B = { id:0, sid:1, name:2, date:3, start:4, slot:5, status:6, created:7, end:8, topic:9, memo:10, nst:11, npage:12 };
const TOPICS = ['학업','진로·진학','교우관계','생활','기타'];

// 노션 '학생 상담 신청' 데이터베이스 속성 이름 (노션과 똑같아야 합니다)
const NP = {
  title:'이름', sid:'학번', student:'학생', when:'상담 일시', topic:'상담 주제',
  memo:'하고 싶은 이야기', status:'상태', created:'신청 시각', bookingId:'예약ID'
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
    if (key === 'slots') sh.getRange('A:F').setNumberFormat('@');
    if (key === 'bookings') sh.getRange('A:M').setNumberFormat('@');
    sh.autoResizeColumns(1,n);
  });
  const sh = sheet_('settings');
  if (sh.getLastRow() === 1) {
    sh.getRange(2,1,5,2).setValues([
      ['title','우리 반 상담 예약'],
      ['notice','상담 시간 5분 전까지 도착해 주세요.'],
      ['location','교실 또는 상담실'],
      ['openAt',''],
      ['closeAt','']
    ]);
  }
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
  publicData: publicData, reserve: reserve,
  adminLogin: adminLogin, adminLogout: adminLogout, changeAdminPassword: changeAdminPassword,
  adminData: adminData, saveSettings: saveSettings, addSlots: addSlots, deleteSlot: deleteSlot,
  cancelBooking: cancelBooking, exportExcel: exportExcel, adminSyncNotion: adminSyncNotion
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
  data_('settings').forEach(r=>result[r[0]]=r[1]);
  return result;
}
function now_() { return Utilities.formatDate(new Date(),TZ,'yyyy-MM-dd HH:mm'); }
function state_(s) {
  const now=now_();
  if (!s.openAt || !s.closeAt) return 'NOT_CONFIGURED';
  if (now < s.openAt) return 'BEFORE';
  if (now >= s.closeAt) return 'CLOSED';
  return 'OPEN';
}
function publicData() {
  const s=settings_();
  const slots=data_('slots').map(r=>({id:r[0],date:r[1],start:r[2],end:r[3],available:r[4]==='OPEN'}));
  return { settings:{title:s.title||'우리 반 상담 예약',notice:s.notice||'',location:s.location||'',openAt:s.openAt||'',closeAt:s.closeAt||''},
           status:state_(s), serverNow:now_(), slots:slots, topics:TOPICS };
}
function safeText_(s,max) { return String(s==null?'':s).trim().slice(0,max); }
function validateDate_(d) { return /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(new Date(d+'T12:00:00').getTime()); }
function validateTime_(t) { return /^([01]\d|2[0-3]):[0-5]\d$/.test(t); }
function validateDateTime_(v) { return /^\d{4}-\d{2}-\d{2} ([01]\d|2[0-3]):[0-5]\d$/.test(v) && validateDate_(v.slice(0,10)); }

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
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('신청자가 많습니다. 잠시 후 다시 시도해 주세요.');
  let claimed, result;
  try {
    const s = settings_();
    if (state_(s) !== 'OPEN') throw new Error('현재 상담 예약 접수 시간이 아닙니다.');
    const bookings = data_('bookings');
    if (bookings.some(r=>r[B.sid]===id && r[B.status]==='CONFIRMED')) throw new Error('이 학번으로 이미 예약이 완료되었습니다. 변경이 필요하면 선생님께 문의하세요.');
    const slots = data_('slots');
    const ix = slots.findIndex(r=>r[0]===slotId);
    if (ix === -1) throw new Error('선택한 상담 시간을 찾지 못했습니다.');
    const row=slots[ix];
    if (row[4] !== 'OPEN') throw new Error('이미 다른 학생이 예약한 시간입니다. 다른 시간을 선택해 주세요.');
    if (row[1]+' '+row[2] <= now_()) throw new Error('이미 지난 상담 시간은 예약할 수 없습니다.');
    const reservationId=Utilities.getUuid();
    const bookingsSh=sheet_('bookings'), slotsSh=sheet_('slots');
    // 노션 전송은 잠금 밖에서 하되, 이 예약은 지금 이 요청이 전송하도록 미리 'SYNCING'으로 표시합니다.
    const newRow=[reservationId,id,name,row[1],row[2],slotId,'CONFIRMED',now_(),row[3],topic,safeCell_(memo),'SYNCING@'+Date.now(),''];
    bookingsSh.appendRow(newRow);
    try {
      slotsSh.getRange(ix+2,5,1,2).setValues([['BOOKED',reservationId]]);
      SpreadsheetApp.flush();
    } catch(err) {
      const bRow=bookingsSh.getLastRow();
      if (String(bookingsSh.getRange(bRow,1).getValue())===reservationId) { bookingsSh.getRange(bRow,B.status+1).setValue('CANCELLED'); bookingsSh.getRange(bRow,B.nst+1).setValue('DONE'); }
      throw err;
    }
    claimed = { index:bookings.length, row:newRow };
    result = {ok:true,date:row[1],start:row[2],name:name};
  } finally { lock.releaseLock(); }
  // 학생 응답과 무관하게 노션 기록 시도(실패하면 5분 트리거가 다시 보냅니다)
  if (notionReady_()) { try { syncOne_(claimed); } catch(e) { console.warn(e); } }
  return result;
}

function adminData(token) {
  requireAdmin_(token);
  const s=settings_();
  const slots=data_('slots').map(r=>({id:r[0],date:r[1],start:r[2],end:r[3],status:r[4],bookingId:r[5]}));
  const rows=data_('bookings');
  const bookings=rows.map(r=>({id:r[B.id],studentId:r[B.sid],name:r[B.name],date:r[B.date],start:r[B.start],slotId:r[B.slot],
    status:r[B.status],created:r[B.created],topic:r[B.topic],memo:r[B.memo],notion:notionLabel_(r),
    notionError:(r[B.nst]||'').indexOf('ERROR')===0?r[B.nst].replace(/^ERROR:\s*/,''):''}));
  const count=k=>bookings.filter(b=>b.notion===k).length;
  return {settings:s,slots:slots,bookings:bookings,status:state_(s),
    notion:{ready:notionReady_(),done:count('done'),pending:count('pending'),error:count('error')}};
}
function notionLabel_(r) {
  const st=r[B.nst]||'';
  if (st==='DONE') return 'done';
  if (st.indexOf('ERROR')===0) return 'error';
  return 'pending';
}
function saveSettings(token, form) {
  requireAdmin_(token);
  const values = {
    title:safeText_(form.title,60)||'우리 반 상담 예약',
    notice:safeText_(form.notice,2000),
    location:safeText_(form.location,100),
    openAt:safeText_(form.openAt,16).replace('T',' '),
    closeAt:safeText_(form.closeAt,16).replace('T',' ')
  };
  if (!validateDateTime_(values.openAt)||!validateDateTime_(values.closeAt) || values.openAt>=values.closeAt)
    throw new Error('예약 오픈·마감 날짜와 시간을 정확히 입력하세요.');
  const lock=LockService.getScriptLock(); lock.waitLock(15000);
  try { sheet_('settings').getRange(2,1,5,2).setValues(Object.keys(values).map(k=>[k,values[k]])); SpreadsheetApp.flush(); }
  finally { lock.releaseLock(); }
  return {ok:true};
}
function minutes_(s){const p=s.split(':').map(Number);return p[0]*60+p[1];}
function hhmm_(n){return String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');}
function addSlots(token,form) {
  requireAdmin_(token);
  const date=safeText_(form.date,10),start=safeText_(form.start,5),end=safeText_(form.end,5),duration=Number(form.duration);
  if(!validateDate_(date)||!validateTime_(start)||!validateTime_(end))throw new Error('날짜와 시간을 확인하세요.');
  if(![10,15,20,30,40,60].includes(duration))throw new Error('상담 간격이 올바르지 않습니다.');
  if(minutes_(end)<=minutes_(start))throw new Error('종료 시간이 시작 시간보다 늦어야 합니다.');
  const lock=LockService.getScriptLock();lock.waitLock(15000);
  try {
    const existing=new Set(data_('slots').map(r=>r[1]+' '+r[2]));
    const rows=[];
    for(let m=minutes_(start);m+duration<=minutes_(end);m+=duration){
      const time=hhmm_(m),key=date+' '+time;
      if(!existing.has(key)){rows.push([Utilities.getUuid(),date,time,hhmm_(m+duration),'OPEN','']);existing.add(key);}
    }
    if(!rows.length)throw new Error('추가할 시간이 없습니다. 기존 시간과 중복되거나 간격이 맞지 않습니다.');
    const sh=sheet_('slots');sh.getRange(sh.getLastRow()+1,1,rows.length,6).setValues(rows);
    SpreadsheetApp.flush();return {created:rows.length};
  }finally{lock.releaseLock();}
}
function deleteSlot(token,slotId) {
  requireAdmin_(token);
  const lock=LockService.getScriptLock();lock.waitLock(15000);
  try {
    const slots=data_('slots');const i=slots.findIndex(r=>r[0]===slotId);
    if(i<0)throw new Error('시간을 찾지 못했습니다.');
    if(slots[i][4]!=='OPEN')throw new Error('예약된 시간은 삭제할 수 없습니다. 먼저 예약을 취소하세요.');
    sheet_('slots').deleteRow(i+2);return {ok:true};
  }finally{lock.releaseLock();}
}
function cancelBooking(token,bookingId) {
  requireAdmin_(token);
  const lock=LockService.getScriptLock();lock.waitLock(15000);
  try {
    const bookings=data_('bookings');const i=bookings.findIndex(r=>r[B.id]===bookingId);
    if(i<0 || bookings[i][B.status]!=='CONFIRMED')throw new Error('취소할 예약을 찾지 못했습니다.');
    const slots=data_('slots');const j=slots.findIndex(r=>r[0]===bookings[i][B.slot]);
    const sh=sheet_('bookings');
    sh.getRange(i+2,B.status+1).setValue('CANCELLED');
    // 전송 중인 건은 그 전송이 끝나며 상태 변화를 감지해 다시 보내므로 건드리지 않습니다.
    if((bookings[i][B.nst]||'').indexOf('SYNCING@')!==0) sh.getRange(i+2,B.nst+1).setValue('PENDING');
    if(j>=0 && slots[j][5]===bookingId)sheet_('slots').getRange(j+2,5,1,2).setValues([['OPEN','']]);
    SpreadsheetApp.flush();
  }finally{lock.releaseLock();}
  if (notionReady_()) { try { claimForSync_([bookingId],1).forEach(syncOne_); } catch(e) { console.warn(e); } }
  return {ok:true};
}
function safeCell_(s) { const v=String(s||'');return /^[=+@\-]/.test(v)?"'"+v:v; }
function exportExcel(token) {
  requireAdmin_(token);
  const rows=data_('bookings').filter(r=>r[B.status]==='CONFIRMED')
    .map(r=>[safeCell_(r[B.sid]),safeCell_(r[B.name]),safeCell_(r[B.date]),safeCell_(r[B.start]),safeCell_(r[B.topic])]);
  rows.sort((a,b)=>(a[2]+' '+a[3]).localeCompare(b[2]+' '+b[3]));
  const name='상담예약명단_'+Utilities.formatDate(new Date(),TZ,'yyyyMMdd_HHmm');
  const file=SpreadsheetApp.create(name);
  const sh=file.getSheets()[0];sh.setName('상담예약명단');
  sh.getRange('A:E').setNumberFormat('@');
  sh.getRange(1,1,1,5).setValues([['학번','이름','상담 날짜','시작시간','상담 주제']]);
  if(rows.length)sh.getRange(2,1,rows.length,5).setValues(rows);
  sh.getRange(1,1,1,5).setBackground('#24252a').setFontColor('#ffffff').setFontWeight('bold');
  sh.setFrozenRows(1);sh.autoResizeColumns(1,5);
  SpreadsheetApp.flush();
  return {xlsxUrl:'https://docs.google.com/spreadsheets/d/'+file.getId()+'/export?format=xlsx',sheetUrl:file.getUrl(),count:rows.length};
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

function findStudentPage_(sid, name) {
  const cfg=notionCfg_();
  if (!cfg.studentDs) return '';
  const cache=CacheService.getScriptCache(), key='stu:'+STUDENT_CLASS+':'+sid+':'+name;
  const hit=cache.get(key); if (hit!==null) return hit;
  let id='';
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
    if (pages.length===1) id=pages[0].id; // 학번과 이름이 모두 일치하는 한 명만 연결
    cache.put(key,id,21600);
  } catch(e) { console.warn('학생 명렬표 조회 실패: '+e.message); }
  return id;
}

function notionCreate_(r) {
  const cfg=notionCfg_();
  let end=r[B.end];
  if (!end) { const s=data_('slots').find(x=>x[0]===r[B.slot]); end=s?s[3]:''; }
  const props={};
  props[NP.title]={title:rt_(r[B.name].replace(/^'/,''))};
  props[NP.sid]={rich_text:rt_(r[B.sid])};
  const startIso=kst_(r[B.date],r[B.start]);
  if (!startIso) throw new Error('상담 날짜·시간 형식을 읽을 수 없습니다: '+r[B.date]+' '+r[B.start]);
  const endIso=end?kst_(r[B.date],end):'';
  props[NP.when]={date:{start:startIso, end: endIso||null}};
  if (r[B.topic]) props[NP.topic]={select:{name:r[B.topic]}};
  props[NP.memo]={rich_text:rt_(r[B.memo].replace(/^'/,''))};
  props[NP.status]={select:{name:'예약'}};
  const createdIso=isoKst_(r[B.created]);
  if (createdIso) props[NP.created]={date:{start:createdIso}}; // 형식을 못 읽으면 비워 두고 나머지는 기록
  props[NP.bookingId]={rich_text:rt_(r[B.id])};
  const stu=findStudentPage_(r[B.sid], r[B.name].replace(/^'/,''));
  if (stu) props[NP.student]={relation:[{id:stu}]};
  const page=notionApi_('post','/pages',{
    parent:{type:'data_source_id',data_source_id:cfg.ds},
    properties:props,
    children:[
      {object:'block',type:'heading_3',heading_3:{rich_text:rt_('상담 기록')}},
      {object:'block',type:'paragraph',paragraph:{rich_text:[]}}
    ]
  });
  return page.id;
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
    if (r[B.status]==='CANCELLED') {
      if (pageId) {
        const props={}; props[NP.status]={select:{name:'취소'}};
        notionApi_('patch','/pages/'+pageId,{properties:props});
      }
    } else if (!pageId) {
      pageId=notionCreate_(r);
    }
  } catch(e) { result='ERROR: '+String(e.message||e).slice(0,180); }
  const lock=LockService.getScriptLock(); lock.waitLock(15000);
  try {
    const sh=sheet_('bookings');
    let rowNo=item.index+2;
    let cur=sh.getRange(rowNo,1,1,HEADERS.bookings.length).getDisplayValues()[0];
    if (cur[B.id]!==r[B.id]) { // 행 위치가 바뀐 경우 다시 찾기
      const k=data_('bookings').findIndex(x=>x[B.id]===r[B.id]); if (k<0) return;
      rowNo=k+2; cur=sh.getRange(rowNo,1,1,HEADERS.bookings.length).getDisplayValues()[0];
    }
    // 전송하는 사이 교사가 예약을 취소했으면 다음 차례에 다시 보냅니다.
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
  if (cfg.studentDs) need[NP.student]='relation';
  const problems=Object.keys(need).filter(k=>!have[k]||have[k].type!==need[k]).map(k=>k+'('+need[k]+')');
  if (problems.length) throw new Error('노션 속성 이름/형식이 다릅니다: '+problems.join(', '));
  if (cfg.studentDs) {
    notionApi_('post','/data_sources/'+cfg.studentDs+'/query',{page_size:1});
    console.log('학생 명렬표 연결 확인');
  }
  ScriptApp.getProjectTriggers().filter(t=>t.getHandlerFunction()==='syncPendingToNotion').forEach(t=>ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('syncPendingToNotion').timeBased().everyMinutes(5).create();
  console.log('노션 연결 성공: '+((ds.title||[]).map(x=>x.plain_text).join('')||'학생 상담 신청')+' / 재전송 트리거 설치 완료');
  console.log('기존 예약 중 미전송 건 전송: '+JSON.stringify(syncPendingToNotion()));
}
