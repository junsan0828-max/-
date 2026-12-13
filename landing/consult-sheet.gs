// 신청 접수 → 구글 시트 저장용 Apps Script
// 구글 시트에서 [확장 프로그램 > Apps Script]에 이 코드를 붙여넣고 웹 앱으로 배포합니다.
//
// 두 가지 신청을 한 스크립트에서 받아 같은 스프레드시트의 다른 탭에 나눠 적습니다.
//   /academy   1% 컨설팅 신청  → '컨설팅 신청' 탭 (+ 노션)
//   /subscribe 평생구독 신청    → '평생구독 신청' 탭
//
// 코드를 고친 뒤에는 [배포 > 배포 관리]에서 기존 배포를 연필 아이콘으로 '편집'하고
// 버전을 '새 버전'으로 바꿔 배포해야 반영됩니다. 새 배포를 만들면 주소가 바뀝니다.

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
    if (d.kind === "naf") return nafApi(d);
    if (d.kind === "subscribe") return saveSubscribe(d);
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

// ── 피트니스경영신문 평생구독 신청 → '평생구독 신청' 탭 ──
var SUB_SHEET_NAME = "평생구독 신청";
var SUB_COLUMNS = [
  ["접수 시각", null],
  ["이름", "name"], ["휴대폰", "phone"], ["이메일", "email"],
  ["구분", "role"], ["소속", "center"], ["지역", "area"],
  ["개인정보 동의", "agree"], ["광고 수신 동의", "marketing"],
  ["계정 발급", null], ["발급일", null], ["메모", null]
];

function saveSubscribe(d) {
  if (!d.name ||
      !/^01[016789]-?\d{3,4}-?\d{4}$/.test(d.phone || "") ||
      !/^[^\s@]+@[^\s@]+\.[a-zA-Z]{2,}$/.test(d.email || "") ||
      d.agree !== "동의") {
    return json({ ok: false, error: "invalid" });
  }
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(SUB_SHEET_NAME) || ss.insertSheet(SUB_SHEET_NAME);
  if (sh.getLastRow() === 0) {
    sh.appendRow(SUB_COLUMNS.map(function (c) { return c[0]; }));
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, SUB_COLUMNS.length).setFontWeight("bold");
  }
  var dup = subDuplicate(sh, d.email);
  sh.appendRow(SUB_COLUMNS.map(function (c) {
    if (c[0] === "접수 시각") return new Date();
    if (c[0] === "계정 발급") return dup ? "중복 신청" : "대기";
    return c[1] ? clean(d[c[1]]) : "";
  }));
  if (NOTIFY_BY_EMAIL && !dup) {
    try {
      MailApp.sendEmail(Session.getEffectiveUser().getEmail(),
        "[평생구독 신청] " + clean(d.name) + " · " + clean(d.role),
        SUB_COLUMNS.filter(function (c) { return c[1]; })
          .map(function (c) { return c[0] + ": " + clean(d[c[1]]); }).join("\n") +
        "\n\n시트: " + ss.getUrl());
    } catch (mailErr) { /* 알림 실패는 접수에 영향 없음 */ }
  }
  return json({ ok: true });
}

// ── 평생구독자 확인 ───────────────────────────────────────────
// 연락처 하나를 받아 명단에 있는지만 답합니다. 명단 자체는 시트 밖으로 나가지
// 않으므로 스프레드시트를 비공개로 두어도 됩니다.
function subNormEmail(v) { return String(v == null ? "" : v).trim().toLowerCase(); }
function subNormPhone(v) {
  var d = String(v == null ? "" : v).replace(/[^0-9]/g, "");
  if (!d) return "";
  if (d.indexOf("82") === 0) d = "0" + d.slice(2);
  if (d.length === 10 && d.indexOf("10") === 0) d = "0" + d;
  return d;
}

function subVerify(contact) {
  var raw = String(contact == null ? "" : contact).trim();
  if (!raw || raw.length > 120) return json({ ok: true, found: false });

  var wantMail = "", wantTel = "";
  if (raw.indexOf("@") >= 0) wantMail = subNormEmail(raw);
  else wantTel = subNormPhone(raw);
  if (!wantMail && !wantTel) return json({ ok: true, found: false });

  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SUB_SHEET_NAME);
  if (!sh || sh.getLastRow() < 2) return json({ ok: true, found: false });

  var cName = nafCol(sh, "이름"), cTel = nafCol(sh, "휴대폰"), cMail = nafCol(sh, "이메일");
  if (!cTel && !cMail) return json({ ok: true, found: false });

  var last = sh.getLastRow(), width = sh.getLastColumn();
  var vals = sh.getRange(2, 1, last - 1, width).getValues();
  for (var i = 0; i < vals.length; i++) {
    var row = vals[i];
    var mail = cMail ? subNormEmail(row[cMail - 1]) : "";
    var tel = cTel ? subNormPhone(row[cTel - 1]) : "";
    if ((wantMail && mail === wantMail) || (wantTel && tel === wantTel)) {
      var nm = cName ? String(row[cName - 1] || "").trim().slice(0, 30) : "";
      return json({ ok: true, found: true, name: nm });
    }
  }
  return json({ ok: true, found: false });
}

// 이메일 열에 같은 주소가 이미 있는지 봅니다.
function subDuplicate(sh, email) {
  var last = sh.getLastRow();
  if (last < 2) return false;
  var col = 0;
  for (var i = 0; i < SUB_COLUMNS.length; i++) if (SUB_COLUMNS[i][1] === "email") col = i + 1;
  if (!col) return false;
  var want = String(email).trim().toLowerCase();
  var vals = sh.getRange(2, col, last - 1, 1).getValues();
  for (var j = 0; j < vals.length; j++) {
    if (String(vals[j][0]).trim().toLowerCase() === want) return true;
  }
  return false;
}

// ── NAF 업무 페이지(/naf) 전용 — 건수 조회와 할일 ──────────────
// 숫자만 오가지만 아무나 부르지 못하게 토큰을 확인합니다.
// [프로젝트 설정 > 스크립트 속성]에 NAF_TOKEN 을 넣고, 같은 값을
// Railway 환경변수 NAF_SHEET_TOKEN 에도 넣으면 됩니다.
var NAF_TODO_SHEET = "NAF 할일";
var NAF_TODO_MAX = 7;

function nafApi(d) {
  var want = PropertiesService.getScriptProperties().getProperty("NAF_TOKEN");
  if (!want || String(d.token || "") !== want) return json({ ok: false, error: "auth" });
  var a = String(d.action || "");
  if (a === "stats") return json({ ok: true, stats: nafStats() });
  if (a === "sub_verify") return subVerify(d.contact);
  if (a === "todos") return json({ ok: true, todos: nafTodos() });
  if (a === "todo_add") return nafTodoAdd(d.text);
  if (a === "todo_toggle") return nafTodoSet(d.id, "toggle");
  if (a === "todo_delete") return nafTodoSet(d.id, "delete");
  return json({ ok: false, error: "action" });
}

// 머리글 이름으로 열 번호를 찾습니다. 열 순서를 바꿔도 따라갑니다.
function nafCol(sh, header) {
  if (!sh || sh.getLastRow() === 0) return 0;
  var hdr = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  for (var i = 0; i < hdr.length; i++) if (String(hdr[i]).trim() === header) return i + 1;
  return 0;
}

function nafCount(sh, header, match) {
  var col = nafCol(sh, header);
  if (!col || sh.getLastRow() < 2) return 0;
  var vals = sh.getRange(2, col, sh.getLastRow() - 1, 1).getValues();
  var n = 0;
  for (var i = 0; i < vals.length; i++) if (match(String(vals[i][0]).trim())) n++;
  return n;
}

function nafStats() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  return {
    subWaiting: nafCount(ss.getSheetByName(SUB_SHEET_NAME), "계정 발급",
      function (v) { return v === "" || v === "대기"; }),
    consultNew: nafCount(ss.getSheetByName(SHEET_NAME), "진행 상태",
      function (v) { return v === "신규"; })
  };
}

function nafTodoSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(NAF_TODO_SHEET);
  if (!sh) {
    sh = ss.insertSheet(NAF_TODO_SHEET);
    sh.appendRow(["id", "할일", "완료", "만든 시각"]);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, 4).setFontWeight("bold");
  }
  return sh;
}

function nafTodos() {
  var sh = nafTodoSheet();
  if (sh.getLastRow() < 2) return [];
  var rows = sh.getRange(2, 1, sh.getLastRow() - 1, 3).getValues();
  var out = [];
  for (var i = 0; i < rows.length; i++) {
    if (!String(rows[i][0]).trim()) continue;
    out.push({ id: String(rows[i][0]), text: String(rows[i][1]), done: rows[i][2] === true || String(rows[i][2]) === "TRUE" });
  }
  return out;
}

function nafTodoAdd(text) {
  var t = String(text == null ? "" : text).trim().slice(0, 60);
  if (!t) return json({ ok: false, error: "empty" });
  var sh = nafTodoSheet();
  if (nafTodos().length >= NAF_TODO_MAX) return json({ ok: false, error: "full" });
  sh.appendRow([Utilities.getUuid().slice(0, 8), clean(t), false, new Date()]);
  return json({ ok: true, todos: nafTodos() });
}

function nafTodoSet(id, how) {
  var want = String(id || "").trim();
  if (!want) return json({ ok: false, error: "empty" });
  var sh = nafTodoSheet();
  if (sh.getLastRow() < 2) return json({ ok: true, todos: [] });
  var ids = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) !== want) continue;
    var row = i + 2;
    if (how === "delete") sh.deleteRow(row);
    else sh.getRange(row, 3).setValue(!(sh.getRange(row, 3).getValue() === true));
    break;
  }
  return json({ ok: true, todos: nafTodos() });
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

// 배포된 코드가 최신인지 바깥에서 확인하는 용도입니다. 코드를 고치면 v를 올립니다.
function doGet() {
  return json({ ok: true, service: "consult-sheet", v: 4, tabs: [SHEET_NAME, SUB_SHEET_NAME, NAF_TODO_SHEET] });
}

// 셀 수식 실행 방지 + 길이 제한
function clean(v) {
  var s = String(v == null ? "" : v).slice(0, 200);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
