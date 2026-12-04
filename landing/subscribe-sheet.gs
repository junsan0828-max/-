// 피트니스경영신문 무료 평생구독 신청 → 구글 시트 저장용 Apps Script
//
// 쓰는 법
//  1. 구글 드라이브에서 새 스프레드시트를 하나 만듭니다. (이름 예: 평생구독 신청자)
//  2. [확장 프로그램 > Apps Script]를 열고 이 코드를 전부 붙여넣습니다.
//  3. 오른쪽 위 [배포 > 새 배포] > 유형 '웹 앱'
//       실행 계정: 나
//       액세스 권한: 모든 사용자
//     → 배포하면 나오는 /exec 주소를 복사합니다.
//  4. 그 주소를 Railway 환경변수 SUBSCRIBE_SHEET_URL 에 넣고 다시 배포합니다.
//
// 코드를 고친 뒤에는 [배포 > 배포 관리]에서 기존 배포를 '편집'하고
// 버전을 '새 버전'으로 바꿔야 반영됩니다. 새 배포를 만들면 주소가 바뀝니다.

var SHEET_NAME = "평생구독 신청";
var NOTIFY_BY_EMAIL = true; // 새 신청이 들어오면 시트 소유자 이메일로 알림

var COLUMNS = [
  ["접수 시각", null],
  ["이름", "name"], ["휴대폰", "phone"], ["이메일", "email"],
  ["구분", "role"], ["소속", "center"], ["지역", "area"],
  ["개인정보 동의", "agree"], ["광고 수신 동의", "marketing"],
  ["계정 발급", null], ["발급일", null], ["메모", null]
];

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
    var d = JSON.parse(e.postData.contents);
    if (d.website) return json({ ok: true }); // 스팸 봇은 조용히 성공 처리
    if (!d.name ||
        !/^01[016789]-?\d{3,4}-?\d{4}$/.test(d.phone || "") ||
        !/^[^\s@]+@[^\s@]+\.[a-zA-Z]{2,}$/.test(d.email || "") ||
        d.agree !== "동의") {
      return json({ ok: false, error: "invalid" });
    }

    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sh = ss.getSheetByName(SHEET_NAME) || ss.insertSheet(SHEET_NAME);
    if (sh.getLastRow() === 0) {
      sh.appendRow(COLUMNS.map(function (c) { return c[0]; }));
      sh.setFrozenRows(1);
      sh.getRange(1, 1, 1, COLUMNS.length).setFontWeight("bold");
    }

    // 같은 이메일로 이미 신청했으면 중복 표시만 남기고 끝냅니다.
    if (isDuplicate(sh, d.email)) {
      sh.appendRow(COLUMNS.map(function (c) {
        if (c[0] === "접수 시각") return new Date();
        if (c[0] === "계정 발급") return "중복 신청";
        return c[1] ? clean(d[c[1]]) : "";
      }));
      return json({ ok: true });
    }

    sh.appendRow(COLUMNS.map(function (c) {
      if (c[0] === "접수 시각") return new Date();
      if (c[0] === "계정 발급") return "대기";
      return c[1] ? clean(d[c[1]]) : "";
    }));

    if (NOTIFY_BY_EMAIL) {
      try {
        MailApp.sendEmail(
          Session.getEffectiveUser().getEmail(),
          "[평생구독 신청] " + clean(d.name) + " · " + clean(d.role),
          COLUMNS.filter(function (c) { return c[1]; })
            .map(function (c) { return c[0] + ": " + clean(d[c[1]]); }).join("\n") +
          "\n\n시트: " + ss.getUrl()
        );
      } catch (mailErr) { /* 알림 실패는 접수에 영향 없음 */ }
    }
    return json({ ok: true });
  } catch (err) {
    return json({ ok: false, error: "server" });
  } finally {
    lock.releaseLock();
  }
}

// 이메일 열에서 같은 주소를 찾습니다.
function isDuplicate(sh, email) {
  var last = sh.getLastRow();
  if (last < 2) return false;
  var col = 0;
  for (var i = 0; i < COLUMNS.length; i++) if (COLUMNS[i][1] === "email") col = i + 1;
  if (!col) return false;
  var want = String(email).trim().toLowerCase();
  var vals = sh.getRange(2, col, last - 1, 1).getValues();
  for (var j = 0; j < vals.length; j++) {
    if (String(vals[j][0]).trim().toLowerCase() === want) return true;
  }
  return false;
}

function doGet() {
  return json({ ok: true, service: "subscribe-sheet" });
}

// 셀 수식 실행 방지 + 길이 제한
function clean(v) {
  var s = String(v == null ? "" : v).slice(0, 200);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
