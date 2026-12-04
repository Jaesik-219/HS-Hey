# hey_2026

학급 게시판용 학생 호출 웹앱입니다.

- 교실 화면: `index.html?mode=classroom&class=2-5`
  - 호출이 없을 때는 오늘(또는 다음 수업일) 시간표를 가로로 표시
  - 호출이 오면 호출 화면으로 바뀌고, 호출된 학생 중 1명이 학번을 입력하면 꺼짐
  - `주간 시간표` 버튼: 주간 시간표 팝업(날짜별 변경은 노란색)
- 교사 화면: `index.html?mode=teacher`
  - 학생 호출 / 시간표 관리(날짜별 변경, 기본 주간 시간표, 교시 시각)

서버는 구글 시트에 연결된 Apps Script(`apps-script/Code.gs`)입니다.
시간표용 시트(`periods`, `timetable`, `tt_changes`)는 처음 사용할 때 자동으로 만들어집니다.

## 상담 예약 (`counsel/`)

학급 상담 예약 웹앱입니다. 학생 예약과 학부모 신청은 노션 '상담 신청' DB에 자동으로 기록됩니다(구분: 학생/학부모).

- 학생 신청 화면: `counsel/` (선착순 1개 시간 예약)
- 학부모 신청 화면: `counsel/?for=parent` (희망 시간 여러 개 → 교사가 관리자 화면에서 확정)
- 교사용 버튼(노션 임베드): `counsel/?mode=launcher` → 관리자 화면을 새 창으로 엽니다
- 관리자 화면: `counsel/?mode=admin`

서버는 구글 시트에 연결된 Apps Script(`counsel/apps-script/Code.gs`)이며, 화면은 이 서버와 데이터만 주고받습니다.
노션 토큰은 Apps Script 스크립트 속성에만 저장합니다(저장소에 넣지 않습니다).
