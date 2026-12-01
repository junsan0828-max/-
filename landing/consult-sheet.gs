// 1:1 퍼스널 컨설팅 신청 → 구글 시트 저장용 Apps Script
// 구글 시트에서 [확장 프로그램 > Apps Script]에 이 코드를 붙여넣고 웹 앱으로 배포합니다.

var SHEET_NAME = "컨설팅 신청";
var NOTIFY_BY_EMAIL = true; // 새 신청이 들어오면 시트 소유자 이메일로 알림

var COLUMNS = [
  ["접수 시각", null],
  ["이름", "name"], ["연락처", "phone"], ["경력", "career"], ["관리회원 수", "members"],
  ["고민", "worry"],
  ["매출(3개월 전)", "rev1"], ["매출(2개월 전)", "rev2"], ["매출(지난달)", "rev3"],
  ["3개월 PT 종료 대상", "ended"], ["그중 재등록", "renewed"],
  ["개인정보 동의", "agree"], ["소식 수신 동의", "marketing"],
  ["진행 상태", null], ["컨설팅 일자", null], ["3개월 후 재등록률", null], ["메모", null]
];

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
    var d = JSON.parse(e.postData.contents);
    if (d.website) return json({ ok: true }); // 스팸 봇
    if (!d.name || !/^01[016789]-?\d{3,4}-?\d{4}$/.test(d.phone || "") || d.agree !== "동의") {
      return json({ ok: false, error: "invalid" });
    }
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sh = ss.getSheetByName(SHEET_NAME) || ss.insertSheet(SHEET_NAME);
    if (sh.getLastRow() === 0) {
      sh.appendRow(COLUMNS.map(function (c) { return c[0]; }));
      sh.setFrozenRows(1);
      sh.getRange(1, 1, 1, COLUMNS.length).setFontWeight("bold");
    }
    var row = COLUMNS.map(function (c) {
      if (c[0] === "접수 시각") return new Date();
      if (c[0] === "진행 상태") return d.status === "대기" ? "대기" : "신규";
      if (!c[1]) return "";
      return clean(d[c[1]]);
    });
    sh.appendRow(row);
    try { toNotion(d); } catch (notionErr) { /* 노션이 안 돼도 시트에는 저장됨 */ }
    if (NOTIFY_BY_EMAIL) {
      try {
        MailApp.sendEmail(Session.getEffectiveUser().getEmail(),
          (d.status === "대기" ? "[컨설팅 대기 신청] " : "[컨설팅 신청] ") + clean(d.name) + " · " + clean(d.worry),
          COLUMNS.filter(function (c) { return c[1]; })
            .map(function (c) { return c[0] + ": " + clean(d[c[1]]); }).join("\n") +
          "\n\n시트: " + ss.getUrl());
      } catch (mailErr) { /* 알림 실패는 접수에 영향 없음 */ }
    }
    return json({ ok: true });
  } catch (err) {
    return json({ ok: false, error: "server" });
  } finally {
    lock.releaseLock();
  }
}

// ── 노션 '1% 컨설팅 신청자' 데이터베이스에도 한 줄 추가 ──
// 키는 코드에 적지 않고 [프로젝트 설정 > 스크립트 속성]에 NOTION_TOKEN 으로 넣습니다.
var NOTION_DB = "429ab7bde06f8083ae5edbe18b60c32c";

function toNotion(d) {
  var token = PropertiesService.getScriptProperties().getProperty("NOTION_TOKEN");
  if (!token) return;
  var worry = String(d.worry || "");
  var kind = worry.indexOf("[팀 컨설팅]") === 0 ? "팀 컨설팅" : worry.indexOf("[대면 컨설팅 대기]") === 0 ? "대면 대기" : "1:1 컨설팅";
  var txt = function (v) { return { rich_text: [{ text: { content: String(v == null ? "" : v).slice(0, 200) } }] }; };
  var props = {
    "이름": { title: [{ text: { content: String(d.name || "").slice(0, 50) } }] },
    "진행 상태": { status: { name: d.status === "대기" ? "대기" : "신규" } },
    "구분": { select: { name: kind } },
    "연락처": { phone_number: String(d.phone || "") },
    "경력": txt(d.career), "관리회원 수": txt(d.members), "고민": txt(worry),
    "매출(3개월 전)": txt(d.rev1), "매출(2개월 전)": txt(d.rev2), "매출(지난달)": txt(d.rev3),
    "3개월 PT 종료 대상": txt(d.ended), "그중 재등록": txt(d.renewed),
    "소식 수신 동의": { checkbox: d.marketing === "동의" }
  };
  return UrlFetchApp.fetch("https://api.notion.com/v1/pages", {
    method: "post",
    contentType: "application/json",
    headers: { Authorization: "Bearer " + token, "Notion-Version": "2022-06-28" },
    payload: JSON.stringify({ parent: { database_id: NOTION_DB }, properties: props }),
    muteHttpExceptions: true
  });
}

// Apps Script 편집기에서 이 함수를 한 번 실행하면 노션에 '연동 테스트' 한 줄이 생깁니다 (확인 후 지우세요)
function testNotion() {
  var token = PropertiesService.getScriptProperties().getProperty("NOTION_TOKEN");
  if (!token) throw new Error("스크립트 속성에 NOTION_TOKEN이 없습니다");
  var r = toNotion({ name: "연동 테스트", phone: "010-0000-0000", career: "-", members: "-", worry: "테스트입니다. 지워도 됩니다", status: "신규" });
  if (r.getResponseCode() !== 200) throw new Error("노션 연결 실패: " + r.getContentText());
  Logger.log("성공! 노션에서 '연동 테스트' 줄을 확인하세요.");
}

function doGet() {
  return json({ ok: true, service: "consult-sheet" });
}

// 셀 수식 실행 방지 + 길이 제한
function clean(v) {
  var s = String(v == null ? "" : v).slice(0, 200);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
