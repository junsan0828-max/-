// NAF 업무 페이지 버튼 목록. 서버에서만 읽고 브라우저 코드에는 포함되지 않습니다.
// 저장소가 공개라서 외부 주소(운영시스템·노션)는 코드에 적지 않고 Railway 환경변수에서 읽습니다.
//   NAF_OPS_URL        통합 운영시스템 주소 (상담관리 /leads 바로가기도 이 주소에서 만듭니다)
//   NAF_NOTION_URL     노션 컨설팅 신청자 데이터베이스 주소
//   NAF_SUB_SHEET_URL  평생구독 신청자 구글 시트 주소
// 값이 없거나 https:// 로 시작하지 않으면 그 버튼은 보이지 않습니다.
// lock: true = 로그인해야 열리는 페이지
const ext = (v) => (typeof v === "string" && /^https:\/\/[^\s"'<>]+$/.test(v.trim()) ? v.trim() : null);
const OPS = ext(process.env.NAF_OPS_URL);
const NOTION = ext(process.env.NAF_NOTION_URL);
const SUB_SHEET = ext(process.env.NAF_SUB_SHEET_URL);

// 운영시스템 하위 화면들의 주소를 만듭니다. 링크만 걸 뿐 데이터는 주고받지 않습니다.
// 운영시스템 주소(NAF_OPS_URL)를 바꾸면 아래가 전부 따라갑니다.
const opsPath = (p) => {
  if (!OPS) return null;
  try {
    const u = new URL(p, OPS);
    return u.protocol === "https:" ? u.href : null;
  } catch { return null; }
};
const OPS_LEADS = opsPath("/leads");
const OPS_MEMBERS = opsPath("/members");
const OPS_MEMBER_NEW = opsPath("/members/new");
const OPS_SCHEDULE = opsPath("/schedule");
const OPS_REVENUE = opsPath("/revenue");

export const NAF_GROUPS = [
  {
    title: "자이언트짐 통합운영",
    items: [
      OPS && { name: "통합 운영시스템", desc: "운영시스템 전체 화면", href: OPS },
      OPS_LEADS && { name: "상담관리", desc: "상담 대기 · 등록 현황", href: OPS_LEADS },
      OPS_MEMBERS && { name: "회원 관리", desc: "회원 목록 · 조회", href: OPS_MEMBERS },
      OPS_MEMBER_NEW && { name: "신규 회원 등록", desc: "회원 새로 등록하기", href: OPS_MEMBER_NEW },
      OPS_SCHEDULE && { name: "스케줄 관리", desc: "수업 일정 · 예약", href: OPS_SCHEDULE },
      OPS_REVENUE && { name: "장부 관리", desc: "매출 · 정산 현황", href: OPS_REVENUE },
      { name: "FIT STEP 어드민", desc: "서비스별 사용 현황·설정", href: "/admin", lock: true },
    ],
  },
  {
    title: "컨설팅 · 교육",
    items: [
      { name: "1% 트레이너 랜딩페이지", desc: "1:1 무료 컨설팅 · 팀 컨설팅 · 1블록 교육", href: "/academy" },
      NOTION && { name: "컨설팅 신청자 (노션)", desc: "1% 컨설팅 신청자 데이터베이스", href: NOTION },
    ],
  },
  {
    title: "수업 · 분석",
    items: [
      { name: "모션 메카닉 전문가용", desc: "가동범위 · 보행 분석 · 횟수 체크", href: "/motion-pro", lock: true },
      { name: "모션 메카닉 회원용", desc: "횟수 체크 · 게임 · 월간 순위", href: "/motion" },
      { name: "체형 분석 라인 드로잉", desc: "사진 위에 선을 그어 자세 분석", href: "/posture" },
      { name: "시퀀스 메이커", desc: "수업 시퀀스 만들고 공유", href: "/sequence" },
    ],
  },
  {
    title: "신문 · 제휴",
    items: [
      { name: "피트니스경영신문", desc: "독자 화면 · 기사 확인", href: "https://ifk.co.kr" },
      { name: "신문사 관리자", desc: "기사 · 게시판 관리 (/nad)", href: "https://ifk.co.kr/nad/" },
      { name: "인포크링크", desc: "프로필 링크 모음 (고객이 보는 화면)", href: "https://link.inpock.co.kr/naf" },
      { name: "인포크링크 관리자", desc: "구독 신청 링크 · 폼 관리", href: "https://link.inpock.co.kr/admin" },
      { name: "무료 평생구독 랜딩페이지", desc: "피트니스경영신문 구독 신청 받기", href: "/subscribe" },
      SUB_SHEET && { name: "평생구독 신청자 시트", desc: "신청자 명단 · 계정 발급 현황", href: SUB_SHEET },
    ],
  },
  {
    title: "회원 · 영업",
    items: [
      { name: "식단 플래너", desc: "회원 식단 만들기", href: "/" },
      { name: "전자 회원 계약서", desc: "계약서 작성 · 서명 · 공유", href: "/contract" },
      { name: "비포·애프터 메이커", desc: "체형 변화 홍보 이미지", href: "/before-after" },
    ],
  },
].map((g) => ({ ...g, items: g.items.filter(Boolean) }));

// ── 자주 쓰는 복사 문구 ──────────────────────────────────────────
// 매장 안내는 길고 자주 바뀌며 저장소가 공개라서 환경변수로 받습니다.
//   NAF_GYM1_TEXT  자이언트짐 1호점 안내 (주소 · 네이버 플레이스 · 준비물 안내)
//   NAF_GYM2_TEXT  자이언트짐 2호점 안내 (주소 · 무료주차 · 네이버 플레이스 · 준비물 안내)
// 줄바꿈은 그냥 엔터로 넣어도 되고, 한 줄로 쓸 때는 \n 으로 적으면 됩니다.
// 값이 없으면 그 버튼은 보이지 않습니다. 아래 링크 3개는 공개 주소라 코드에 둡니다.
const SITE = "https://noble-unity-production-8100.up.railway.app";
const snip = (v) => {
  const s = typeof v === "string" ? v.trim() : "";
  return s ? s.replace(/\\n/g, "\n") : null;
};
const GYM1 = snip(process.env.NAF_GYM1_TEXT);
const GYM2 = snip(process.env.NAF_GYM2_TEXT);

export const NAF_SNIPPETS = [
  GYM1 && { name: "자이언트짐 1호점 안내", desc: "주소 · 플레이스 · 준비물", body: GYM1 },
  GYM2 && { name: "자이언트짐 2호점 안내", desc: "주소 · 주차 · 플레이스", body: GYM2 },
  { name: "인포크링크", desc: "프로필 링크 모음", body: "https://link.inpock.co.kr/naf" },
  { name: "무료 평생구독 랜딩", desc: "피트니스경영신문 구독 신청", body: SITE + "/subscribe" },
  { name: "1% 트레이너 컨설팅", desc: "컨설팅 · 교육 신청", body: SITE + "/academy" },
].filter(Boolean);
