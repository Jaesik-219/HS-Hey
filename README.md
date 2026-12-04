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
