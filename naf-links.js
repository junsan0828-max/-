// NAF 업무 페이지 버튼 목록. 서버에서만 읽고 브라우저 코드에는 포함되지 않습니다.
// 저장소가 공개라서 외부 주소(운영시스템·노션)는 코드에 적지 않고 Railway 환경변수에서 읽습니다.
//   NAF_OPS_URL     통합 운영시스템 주소
//   NAF_NOTION_URL  노션 컨설팅 신청자 데이터베이스 주소
//   NAF_SUB_SHEET_URL  평생구독 신청자 구글 시트 주소
// 값이 없거나 https:// 로 시작하지 않으면 그 버튼은 보이지 않습니다.
// lock: true = 로그인해야 열리는 페이지
const ext = (v) => (typeof v === "string" && /^https:\/\/[^\s"'<>]+$/.test(v.trim()) ? v.trim() : null);
const OPS = ext(process.env.NAF_OPS_URL);
const NOTION = ext(process.env.NAF_NOTION_URL);
const SUB_SHEET = ext(process.env.NAF_SUB_SHEET_URL);

export const NAF_GROUPS = [
  {
    title: "운영",
    items: [
      OPS && { name: "통합 운영시스템", desc: "회원 관리", href: OPS },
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
