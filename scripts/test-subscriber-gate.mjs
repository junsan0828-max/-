import fs from "node:fs";
const src = fs.readFileSync("server.js", "utf8");
const names = ["normEmail", "normPhone", "parseContact", "parseCsv", "parseSubRows"];
let code = "";
for (const n of names) {
  let i = src.indexOf("function " + n);
  const arrow = src.indexOf("const " + n + " =");
  if (arrow >= 0 && (i < 0 || arrow < i)) {
    const end = src.indexOf(";\n", arrow);
    code += src.slice(arrow, end + 1) + "\n";
    continue;
  }
  if (i < 0) throw new Error("missing " + n);
  let depth = 0, k = src.indexOf("{", i);
  for (; k < src.length; k++) { if (src[k] === "{") depth++; else if (src[k] === "}") { depth--; if (!depth) break; } }
  code += src.slice(i, k + 1) + "\n";
}
const mod = await import("data:text/javascript," + encodeURIComponent(code + "\nexport { normEmail, normPhone, parseContact, parseCsv, parseSubRows };"));

const csv = `"접수 시각","이름","휴대폰","이메일","구분","소속"
"2026. 12. 5 오전 11:43:38","홍길동","010-1234-5678","Hong@Naver.com","트레이너","자이언트짐"
"","","","","",""
"2026. 12. 6","김철수","+82 10 5555 6666","","관장",""
"안내","문의는 카카오톡","","","",""`;
const rows = mod.parseSubRows(csv);
console.log("rows:", JSON.stringify(rows));

const q = (s) => JSON.stringify(mod.parseContact(s));
console.log("trim/case email:", q(" HONG@naver.com "));
console.log("phone plain:", q("01012345678"));
console.log("phone +82:", q("+82 10-5555-6666"));
console.log("bad email:", q("a@b"));
console.log("input empty:", q("   "));

const hit = (c) => {
  const v = mod.parseContact(c);
  return rows.find((r) => (v.email && r.email === v.email) || (v.phone && r.phone === v.phone)) || null;
};
console.log("match email:", JSON.stringify(hit("hong@NAVER.com")));
console.log("match phone:", JSON.stringify(hit("010-5555-6666")));
console.log("no match:", JSON.stringify(hit("01000000000")));

// 헤더가 없는/다른 형식이어도 기본 열 순서로 읽는지
const csv2 = `이름,연락처,이메일\n박영희,01099998888,park@test.com`;
console.log("no-header-order:", JSON.stringify(mod.parseSubRows(csv2)));

// 빈 시트
console.log("empty sheet rows:", JSON.stringify(mod.parseSubRows(`"접수 시각","이름","휴대폰","이메일"`)));
