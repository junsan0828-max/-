/* 실시간 가동범위(ROM) 측정
   정상 가동범위: AAOS(미국정형외과학회) 관절 가동범위 기준값.
   카메라 2D 추정이라 몸이 카메라와 정확히 정면/측면이 아니면 각도가 작게 나옵니다. */

export interface RPt { x: number; y: number; visibility?: number }
export type RSide = "L" | "R";
export type RomKey = "shFlex" | "shExt" | "shAbd" | "elbow" | "hipFlex" | "hipAbd" | "knee";

export const ROMS: { key: RomKey; name: string; part: "upper" | "lower"; view: "front" | "side"; normal: number; how: string }[] = [
  { key: "shFlex", name: "어깨 앞으로 들기", part: "upper", view: "side", normal: 180, how: "옆으로 서서 팔꿈치를 편 채 팔을 앞으로 머리 위까지 올리세요" },
  { key: "shExt", name: "어깨 뒤로 뻗기", part: "upper", view: "side", normal: 60, how: "옆으로 서서 팔꿈치를 편 채 팔을 뒤로 뻗으세요. 상체가 숙여지지 않게" },
  { key: "shAbd", name: "어깨 옆으로 들기", part: "upper", view: "front", normal: 180, how: "정면으로 서서 양팔을 옆으로 머리 위까지 올리세요" },
  { key: "elbow", name: "팔꿈치 굽히기", part: "upper", view: "side", normal: 150, how: "옆으로 서서 팔을 몸통에 붙이고 손을 어깨 쪽으로 최대한 굽히세요" },
  { key: "hipFlex", name: "무릎 들어올리기 (고관절 굴곡)", part: "lower", view: "side", normal: 120, how: "옆으로 서서 무릎을 굽힌 채 가슴 쪽으로 최대한 들어올리세요. 상체는 세운 채로" },
  { key: "hipAbd", name: "다리 옆으로 벌리기", part: "lower", view: "front", normal: 45, how: "정면으로 서서 무릎을 편 채 한쪽 다리를 옆으로 들어올리세요. 상체가 기울지 않게" },
  { key: "knee", name: "무릎 굽히기", part: "lower", view: "side", normal: 135, how: "옆으로 서서 발뒤꿈치를 엉덩이 쪽으로 최대한 당기세요 (벽을 짚어도 됩니다)" },
];
export const ROM_OF = (k: RomKey) => ROMS.find((r) => r.key === k)!;

const IX = {
  L: { sh: 11, el: 13, wr: 15, hip: 23, kn: 25, an: 27, ear: 7 },
  R: { sh: 12, el: 14, wr: 16, hip: 24, kn: 26, an: 28, ear: 8 },
};
const ok = (p?: RPt, t = 0.5) => !!p && (p.visibility ?? 1) > t;

/** 두 벡터 사이 각도 (화면 비율 보정) */
function between(ax: number, ay: number, bx: number, by: number, asp: number): number {
  const v1x = ax * asp, v2x = bx * asp;
  const d = (v1x * v2x + ay * by) / (Math.hypot(v1x, ay) * Math.hypot(v2x, by) || 1);
  return (Math.acos(Math.max(-1, Math.min(1, d))) * 180) / Math.PI;
}
const vec = (a: RPt, b: RPt): [number, number] => [b.x - a.x, b.y - a.y];

/** 정면인지 측면인지: 어깨너비 / 몸통 길이 (화면 비율 보정) */
export function viewOf(lm: RPt[], asp: number): "front" | "side" | null {
  if (![23, 24].every((i) => ok(lm[i], 0.4))) {
    // 골반이 화면 밖: 어깨너비를 귀 사이 거리와 비교 (정면이면 어깨가 귀 사이의 2배 이상)
    if (![11, 12, 7, 8].every((i) => ok(lm[i], 0.4))) return null;
    const sw = Math.hypot((lm[11].x - lm[12].x) * asp, lm[11].y - lm[12].y);
    const ew = Math.hypot((lm[7].x - lm[8].x) * asp, lm[7].y - lm[8].y);
    return ew > 0.01 && sw / ew >= 1.8 ? "front" : sw / Math.max(ew, 0.01) <= 1.2 ? "side" : null;
  }
  if (![11, 12].every((i) => ok(lm[i], 0.4))) return null;
  const sw = Math.hypot((lm[11].x - lm[12].x) * asp, lm[11].y - lm[12].y);
  const tor = Math.hypot(((lm[11].x + lm[12].x) - (lm[23].x + lm[24].x)) / 2 * asp, ((lm[11].y + lm[12].y) - (lm[23].y + lm[24].y)) / 2);
  if (tor < 0.02) return null;
  const r = sw / tor;
  return r >= 0.35 ? "front" : r <= 0.25 ? "side" : null;
}

/** 측면일 때 카메라 쪽(잘 보이는 쪽) */
export function nearSideOf(lm: RPt[], key: RomKey): RSide {
  const ids = (s: RSide) => { const I = IX[s]; return ROM_OF(key).part === "upper" ? [I.sh, I.el, I.wr] : [I.hip, I.kn, I.an]; };
  const sc = (s: RSide) => ids(s).reduce((a, i) => a + (lm[i]?.visibility ?? 0), 0);
  return sc("R") > sc("L") ? "R" : "L";
}

/** 얼굴이 향한 쪽 (화면 x 기준 +1/-1). 코가 귀보다 앞 */
function facing(lm: RPt[]): 1 | -1 | 0 {
  const ear = ok(lm[7], 0.3) && ok(lm[8], 0.3) ? (lm[7].x + lm[8].x) / 2 : ok(lm[7], 0.3) ? lm[7].x : ok(lm[8], 0.3) ? lm[8].x : null;
  if (ear === null || !ok(lm[0], 0.3)) return 0;
  const d = lm[0].x - ear;
  return Math.abs(d) < 0.01 ? 0 : d > 0 ? 1 : -1;
}

/** 몸통 아래쪽 방향 (팔 각도의 기준선)
    1) 어깨 중앙 → 골반 중앙  2) 그쪽 어깨 → 골반
    3) 골반이 화면 밖일 때(가까이 선 경우): 정면이면 어깨선에 수직인 아래 방향, 측면이면 화면 수직 아래 */
export function trunkDown(lm: RPt[], s: RSide, asp: number): [number, number] | null {
  const I = IX[s];
  const need = (...ids: number[]) => ids.every((i) => ok(lm[i], 0.45));
  if (need(11, 12, 23, 24)) return [(lm[23].x + lm[24].x - lm[11].x - lm[12].x) / 2, (lm[23].y + lm[24].y - lm[11].y - lm[12].y) / 2];
  if (need(I.sh, I.hip)) return vec(lm[I.sh], lm[I.hip]);
  if (need(11, 12)) {
    const sx = (lm[12].x - lm[11].x) * asp, sy = lm[12].y - lm[11].y;
    const w = Math.hypot(sx, sy);
    // 어깨너비가 충분하면 정면으로 보고 어깨선의 수직 방향을 씁니다
    if (w > 0.08) { let px = -sy, py = sx; if (py < 0) { px = -px; py = -py; } return [px / asp, py]; }
  }
  if (need(I.sh)) return [0, 1];
  return null;
}

/** 한쪽의 가동 각도. 측정할 수 없으면 null */
export function romAngle(key: RomKey, lm: RPt[], s: RSide, asp: number): number | null {
  const I = IX[s];
  const need = (...ids: number[]) => ids.every((i) => ok(lm[i], 0.45));
  const td0 = () => trunkDown(lm, s, asp);
  switch (key) {
    case "shFlex": case "shAbd": case "shExt": {
      if (!need(I.sh, I.el)) return null;
      const td = td0(); if (!td) return null;
      const arm = vec(lm[I.sh], lm[I.el]);
      const a = between(td[0], td[1], arm[0], arm[1], asp);
      if (key === "shAbd") return a;
      // 앞/뒤 구분: 팔꿈치가 얼굴 쪽에 있으면 앞
      const f = facing(lm);
      if (f === 0) return key === "shFlex" ? a : null;
      const forward = Math.sign(arm[0]) === f || Math.abs(arm[0] * asp) < 0.01;
      if (key === "shFlex") return forward ? a : 0;
      return forward ? 0 : a;
    }
    case "elbow": {
      if (!need(I.sh, I.el, I.wr)) return null;
      const u = vec(lm[I.el], lm[I.sh]), f = vec(lm[I.el], lm[I.wr]);
      return 180 - between(u[0], u[1], f[0], f[1], asp);
    }
    case "hipFlex": {
      if (!need(I.hip, I.kn)) return null;
      const td = td0(); if (!td) return null;
      const th = vec(lm[I.hip], lm[I.kn]);
      return between(td[0], td[1], th[0], th[1], asp);
    }
    case "hipAbd": {
      if (!need(I.hip, I.kn)) return null;
      const td = td0(); if (!td) return null;
      const th = vec(lm[I.hip], lm[I.kn]);
      return between(td[0], td[1], th[0], th[1], asp);
    }
    case "knee": {
      if (!need(I.hip, I.kn, I.an)) return null;
      const t = vec(lm[I.kn], lm[I.hip]), sh = vec(lm[I.kn], lm[I.an]);
      return 180 - between(t[0], t[1], sh[0], sh[1], asp);
    }
  }
}

/** 화면에 각도 호를 그리기 위한 꼭짓점과 두 방향 (두 방향 사이 각 = 표시 각도) */
export function romGeom(key: RomKey, lm: RPt[], s: RSide, asp: number): { v: RPt; a: [number, number]; b: [number, number]; seg: [number, number][] } | null {
  const I = IX[s];
  const td = trunkDown(lm, s, asp) ?? [0, 1];
  const neg = (p: [number, number]): [number, number] => [-p[0], -p[1]];
  switch (key) {
    case "shFlex": case "shExt": case "shAbd": return { v: lm[I.sh], a: td, b: vec(lm[I.sh], lm[I.el]), seg: [[I.sh, I.el], [I.el, I.wr]] };
    case "elbow": return { v: lm[I.el], a: neg(vec(lm[I.el], lm[I.sh])), b: vec(lm[I.el], lm[I.wr]), seg: [[I.sh, I.el], [I.el, I.wr]] };
    case "hipFlex": case "hipAbd": return { v: lm[I.hip], a: td, b: vec(lm[I.hip], lm[I.kn]), seg: [[I.hip, I.kn], [I.kn, I.an]] };
    case "knee": return { v: lm[I.kn], a: neg(vec(lm[I.kn], lm[I.hip])), b: vec(lm[I.kn], lm[I.an]), seg: [[I.hip, I.kn], [I.kn, I.an]] };
  }
}

/** 정상 대비 % → 등급 */
export function romGrade(deg: number, normal: number): { pct: number; grade: "good" | "warn" | "bad"; label: string } {
  const pct = Math.round((deg / normal) * 100);
  return pct >= 90 ? { pct, grade: "good", label: "정상" } : pct >= 75 ? { pct, grade: "warn", label: "약간 제한" } : { pct, grade: "bad", label: "제한" };
}

/** 튀는 값 거르기: 최근 몇 프레임의 중앙값이 일정 시간 유지돼야 최대값으로 인정 */
export type Tracker = { buf: number[]; max: number; cur: number | null; holdV: number; holdAt: number };
export const newTracker = (): Tracker => ({ buf: [], max: 0, cur: null, holdV: 0, holdAt: 0 });
export function feed(tr: Tracker, v: number | null, now: number, holdMs = 250): void {
  if (v === null) { tr.cur = null; tr.buf = []; return; }
  tr.buf.push(v); if (tr.buf.length > 5) tr.buf.shift();
  const s = [...tr.buf].sort((a, b) => a - b), m = s[s.length >> 1];
  tr.cur = tr.cur === null ? m : tr.cur * 0.5 + m * 0.5;
  // 최대값: 비슷한 값(±4°)이 holdMs 이상 유지돼야 기록
  if (Math.abs(tr.cur - tr.holdV) > 4) { tr.holdV = tr.cur; tr.holdAt = now; }
  else if (now - tr.holdAt >= holdMs) tr.max = Math.max(tr.max, Math.min(tr.cur, tr.holdV + 4));
}
