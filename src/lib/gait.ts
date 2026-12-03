/* 보행 분석 (러닝머신 · 측면 촬영)
   입력: 시간(ms)과 MediaPipe 33점 좌표가 담긴 프레임들. 화면과 분리해 시험할 수 있게 둡니다.

   정상 범위 근거
   - 무릎 최대 굽힘(스윙) 약 60°, 디딜 때 무릎 굽힘 약 15°, 고관절 최대 신전 약 10~20°
     : Perry & Burnfield, Gait Analysis 계열 정상 보행 자료
   - 좌우 대칭비(큰 쪽 / 작은 쪽) 정상 0.98~1.08 : Patterson et al. 2010, Gait & Posture 31(2)
   - 보폭 시간 변동계수(CV) 건강한 성인 약 1.5~2%, 보통 3% 미만 : Beauchet 등 보행 변동성 연구
   - 카메라 추정 오차: 무릎·고관절 각도 약 3~5° (MediaPipe vs 광학식 모션캡처 비교 연구)
     → 판정 경계는 정상값에서 오차만큼 여유를 둡니다. */

export interface GaitPt { x: number; y: number; visibility?: number }
export type GaitFrame = { t: number; lm: GaitPt[] };
export type Side = "L" | "R";
export type Grade = "good" | "warn" | "bad" | "none";

const IDX = {
  L: { hip: 23, knee: 25, ankle: 27, heel: 29, toe: 31, sh: 11 },
  R: { hip: 24, knee: 26, ankle: 28, heel: 30, toe: 32, sh: 12 },
};
const vis = (p?: GaitPt) => (p?.visibility ?? 1);

/** b가 꼭짓점인 각도 (화면 비율 보정) */
function ang(a: GaitPt, b: GaitPt, c: GaitPt, asp: number): number {
  const v1x = (a.x - b.x) * asp, v1y = a.y - b.y, v2x = (c.x - b.x) * asp, v2y = c.y - b.y;
  const d = (v1x * v2x + v1y * v2y) / (Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y) || 1);
  return (Math.acos(Math.max(-1, Math.min(1, d))) * 180) / Math.PI;
}
const median = (xs: number[]) => { if (!xs.length) return 0; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const sd = (xs: number[]) => { const m = mean(xs); return Math.sqrt(mean(xs.map((x) => (x - m) ** 2))); };

/** 시간 기준 이동평균 (프레임 간격이 일정하지 않아도 됨) */
function smooth(t: number[], v: number[], halfMs: number): number[] {
  const out: number[] = []; let lo = 0, hi = 0, sum = 0;
  for (let i = 0; i < t.length; i++) {
    while (hi < t.length && t[hi] <= t[i] + halfMs) { sum += v[hi]; hi++; }
    while (t[lo] < t[i] - halfMs) { sum -= v[lo]; lo++; }
    out.push(sum / (hi - lo));
  }
  return out;
}

/** 봉우리 찾기: ±win 안에서 가장 크고, 더 깊은 쪽 골짜기보다 prom 이상 높은 점.
    (착지 직후 무릎이 충격을 흡수하며 생기는 작은 굴곡을 골짜기로 오해하지 않도록 깊은 쪽을 봅니다) */
function peaks(t: number[], v: number[], winMs: number, prom: number): number[] {
  const res: number[] = [];
  for (let i = 1; i < t.length - 1; i++) {
    let isMax = true, lo = Infinity;
    for (let j = i - 1; j >= 0 && t[j] >= t[i] - winMs; j--) { if (v[j] > v[i]) { isMax = false; break; } lo = Math.min(lo, v[j]); }
    if (!isMax) continue;
    let lo2 = Infinity;
    for (let j = i + 1; j < t.length && t[j] <= t[i] + winMs; j++) { if (v[j] >= v[i]) { isMax = false; break; } lo2 = Math.min(lo2, v[j]); }
    if (!isMax || !isFinite(lo) || !isFinite(lo2)) continue;
    if (v[i] - Math.min(lo, lo2) < prom) continue;
    if (res.length && t[i] - t[res[res.length - 1]] < winMs) continue;
    res.push(i);
  }
  return res;
}

/** 봉우리 시각을 앞뒤 프레임으로 포물선 보간 — 30fps에서도 걸음 시간을 1프레임(33ms)보다 정밀하게 */
function peakTime(t: number[], v: number[], i: number): number {
  if (i <= 0 || i >= t.length - 1) return t[i];
  const y0 = v[i - 1], y1 = v[i], y2 = v[i + 1];
  const den = y0 - 2 * y1 + y2;
  if (den >= 0) return t[i];
  const d = Math.max(-0.5, Math.min(0.5, (0.5 * (y0 - y2)) / den));
  return d >= 0 ? t[i] + d * (t[i + 1] - t[i]) : t[i] + d * (t[i] - t[i - 1]);
}

export type Metric = { key: string; name: string; value: number | null; unit: string; grade: Grade; normal: string; meaning: string };
export type GaitResult = {
  ok: boolean;
  reason?: string;
  near: Side;            // 카메라 쪽 다리 (각도를 잰 다리)
  dir: 1 | -1;           // 화면에서 걷는 방향
  strides: number;
  durationS: number;
  metrics: Metric[];
  curve: number[];       // 한 걸음(0~100%) 평균 무릎 굽힘, 51점
  curveSd: number[];
  hsPose: GaitPt[] | null;     // 대표 걸음의 착지 순간 자세
  swingPose: GaitPt[] | null;  // 대표 걸음의 무릎 최대 굽힘 순간 자세
  quality: number;             // 0~1, 관절이 잘 보인 비율
};

function grade3(v: number | null, goodFn: (v: number) => boolean, warnFn: (v: number) => boolean): Grade {
  if (v === null || !isFinite(v)) return "none";
  return goodFn(v) ? "good" : warnFn(v) ? "warn" : "bad";
}

export function analyzeGait(frames: GaitFrame[], asp: number): GaitResult {
  const fail = (reason: string): GaitResult => ({ ok: false, reason, near: "L", dir: 1, strides: 0, durationS: 0, metrics: [], curve: [], curveSd: [], hsPose: null, swingPose: null, quality: 0 });
  if (frames.length < 60) return fail("촬영된 장면이 너무 짧습니다. 30초 동안 걸어 주세요.");

  // 1) 카메라 쪽 다리: 하체 관절이 더 잘 보이는 쪽
  const score = (s: Side) => mean(frames.map((f) => [IDX[s].hip, IDX[s].knee, IDX[s].ankle, IDX[s].heel, IDX[s].toe].reduce((a, i) => a + vis(f.lm[i]), 0)));
  const near: Side = score("L") >= score("R") ? "L" : "R";
  const far: Side = near === "L" ? "R" : "L";
  const N = IDX[near], F = IDX[far];

  // 하체가 제대로 보인 프레임만 씁니다
  const good = frames.filter((f) => [N.hip, N.knee, N.ankle, N.heel, N.toe].every((i) => vis(f.lm[i]) > 0.4));
  const quality = good.length / frames.length;
  if (good.length < 60) return fail("다리가 잘 보이지 않습니다. 옆모습 전신이 화면에 다 들어오게, 손잡이에 다리가 가리지 않게 찍어 주세요.");

  // 2) 걷는 방향: 발끝이 향한 쪽
  const dir: 1 | -1 = median(good.map((f) => f.lm[N.toe].x - f.lm[N.heel].x)) >= 0 ? 1 : -1;

  // 3) 다리 길이(골반~발목)로 정규화
  const legLen = median(good.map((f) => Math.hypot((f.lm[N.hip].x - f.lm[N.ankle].x) * asp, f.lm[N.hip].y - f.lm[N.ankle].y)));
  if (legLen < 0.05) return fail("사람이 너무 작게 찍혔습니다. 카메라를 조금 더 가까이 놓아 주세요.");

  const t = good.map((f) => f.t);
  const hipX = (f: GaitFrame) => (f.lm[23].x + f.lm[24].x) / 2;
  // 발목이 골반보다 얼마나 앞에 있는지. 가장 앞일 때 ≈ 착지, 가장 뒤일 때 ≈ 발 떼기
  const fwd = (s: typeof N) => smooth(t, good.map((f) => ((f.lm[s.ankle].x - hipX(f)) * asp * dir) / legLen), 60);
  const pN = fwd(N), pF = fwd(F);
  const hsN = peaks(t, pN, 350, 0.25);
  const hsF = peaks(t, pF, 350, 0.25);
  const ptN = new Map(hsN.map((i) => [i, peakTime(t, pN, i)]));
  const dur = (a: number, b: number) => ptN.get(b)! - ptN.get(a)!;

  // 4) 한 걸음(같은 다리 착지 → 다음 착지) 묶기
  let strides: [number, number][] = [];
  for (let i = 0; i + 1 < hsN.length; i++) {
    const d = dur(hsN[i], hsN[i + 1]);
    if (d >= 700 && d <= 2200) strides.push([hsN[i], hsN[i + 1]]);
  }
  const medD = median(strides.map(([a, b]) => dur(a, b)));
  strides = strides.filter(([a, b]) => Math.abs(dur(a, b) - medD) <= medD * 0.25);
  if (strides.length < 6) return fail(`걸음을 ${strides.length}번밖에 찾지 못했습니다. 러닝머신 속도를 4~5km/h로 두고 30초 이상 걸어 주세요.`);

  const kneeFlex = good.map((f) => 180 - ang(f.lm[N.hip], f.lm[N.knee], f.lm[N.ankle], asp));
  const kneeS = smooth(t, kneeFlex, 40);
  // 허벅지 각도: 수직 아래 기준, 무릎이 앞이면 +, 뒤면 -
  const thigh = smooth(t, good.map((f) => (Math.atan2((f.lm[N.knee].x - f.lm[N.hip].x) * asp * dir, f.lm[N.knee].y - f.lm[N.hip].y) * 180) / Math.PI), 40);
  // 발 각도: 뒤꿈치→발끝, 발끝이 들리면 +
  const footA = good.map((f) => (Math.atan2(f.lm[N.heel].y - f.lm[N.toe].y, (f.lm[N.toe].x - f.lm[N.heel].x) * asp * dir) * 180) / Math.PI);
  // 상체 기울기: 골반→어깨, 앞으로 숙이면 +
  const trunk = good.map((f) => (Math.atan2((f.lm[N.sh].x - f.lm[N.hip].x) * asp * dir, f.lm[N.hip].y - f.lm[N.sh].y) * 180) / Math.PI);

  const sw: number[] = [], lr: number[] = [], hipExt: number[] = [], footHS: number[] = [], kneeHS: number[] = [];
  const curves: number[][] = [];
  for (const [a, b] of strides) {
    const T = t[b] - t[a];
    let swMax = -999, lrMax = -999, thMin = 999, swAt = a;
    for (let i = a; i <= b; i++) {
      const ph = (t[i] - t[a]) / T;
      if (kneeS[i] > swMax) { swMax = kneeS[i]; swAt = i; }
      if (ph <= 0.2 && kneeS[i] > lrMax) lrMax = kneeS[i];
      if (thigh[i] < thMin) thMin = thigh[i];
    }
    sw.push(swMax); lr.push(lrMax); hipExt.push(-thMin); kneeHS.push(kneeS[a]);
    // 착지 직전·직후 프레임 중 발끝이 가장 들린 값 (착지 순간을 정확히 못 잡아도 되게)
    const near3 = footA.filter((_, i) => Math.abs(t[i] - t[a]) <= 80);
    footHS.push(near3.length ? Math.max(...near3) : footA[a]);
    // 0~100% 무릎 곡선
    const c: number[] = [];
    let j = a;
    for (let k = 0; k <= 50; k++) {
      const tt = t[a] + (T * k) / 50;
      while (j < b && t[j + 1] < tt) j++;
      const j2 = Math.min(j + 1, b), span = t[j2] - t[j] || 1, w = Math.max(0, Math.min(1, (tt - t[j]) / span));
      c.push(kneeS[j] * (1 - w) + kneeS[j2] * w);
    }
    curves.push(c);
    void swAt;
  }

  // 5) 시간 지표
  const strideT = strides.map(([a, b]) => dur(a, b));
  const cadence = 120000 / mean(strideT);                 // 걸음/분 (한 stride = 두 걸음)
  const cv = (sd(strideT) / mean(strideT)) * 100;
  // 좌우 걸음 시간: 반대발 착지 → 이 발 착지
  const tN = hsN.map((i) => ptN.get(i)!), tF = hsF.map((i) => peakTime(t, pF, i));
  const stepN: number[] = [], stepF: number[] = [];
  for (const x of tN) { const prev = tF.filter((y) => y < x).pop(); if (prev !== undefined && x - prev < medD * 0.8) stepN.push(x - prev); }
  for (const x of tF) { const prev = tN.filter((y) => y < x).pop(); if (prev !== undefined && x - prev < medD * 0.8) stepF.push(x - prev); }
  const symRatio = stepN.length >= 4 && stepF.length >= 4
    ? Math.max(median(stepN), median(stepF)) / Math.min(median(stepN), median(stepF)) : null;
  const slower: Side | null = symRatio === null ? null : median(stepN) > median(stepF) ? near : far;

  const r1 = (v: number) => Math.round(v * 10) / 10;
  const sideName = near === "L" ? "왼" : "오른";
  const metrics: Metric[] = [
    { key: "cadence", name: "분당 걸음 수", value: Math.round(cadence), unit: "걸음/분", grade: "none", normal: "속도에 따라 다름 (4~5km/h에서 보통 100~120)", meaning: "다음 측정 때 같은 속도로 비교하는 기준입니다" },
    {
      key: "sym", name: "좌우 걸음 시간 대칭", value: symRatio === null ? null : Math.round(symRatio * 100) / 100, unit: "배",
      grade: grade3(symRatio, (v) => v <= 1.08, (v) => v <= 1.15), normal: "1.08 이하 (Patterson 2010)",
      meaning: symRatio === null ? "반대쪽 다리 착지를 충분히 찾지 못해 계산하지 않았습니다"
        : `${slower === "L" ? "왼" : "오른"}발로 넘어가는 걸음이 더 깁니다. 1.08을 넘으면 한쪽 다리에 체중을 싣는 시간이 짧다는 뜻 — 통증·근력 차이를 의심합니다`,
    },
    { key: "cv", name: "걸음 리듬 일정함", value: r1(cv), unit: "% 변동", grade: grade3(cv, (v) => v <= 3, (v) => v <= 5), normal: "3% 이하", meaning: "걸음마다 시간이 얼마나 들쭉날쭉한지. 높으면 균형·협응 저하 신호" },
    { key: "swing", name: `${sideName} 무릎 최대 굽힘`, value: Math.round(median(sw)), unit: "°", grade: grade3(median(sw), (v) => v >= 52, (v) => v >= 42), normal: "약 60° (52° 이상 정상)", meaning: "발을 앞으로 보낼 때 무릎을 접는 정도. 작으면 발끝이 끌리기 쉬움 (뻣뻣한 무릎 보행)" },
    { key: "lr", name: `${sideName} 디딜 때 무릎 굽힘`, value: Math.round(median(lr)), unit: "°", grade: grade3(median(lr), (v) => v >= 8 && v <= 28, (v) => v >= 3 && v <= 35), normal: "약 15° (8~28° 정상)", meaning: "착지 충격을 무릎으로 흡수하는 정도. 너무 작으면 충격이 그대로 관절로 전달됨" },
    { key: "hipext", name: `${sideName} 허벅지 뒤로 뻗기`, value: Math.round(median(hipExt)), unit: "°", grade: grade3(median(hipExt), (v) => v >= 8, (v) => v >= 3), normal: "약 10~20° (8° 이상 정상)", meaning: "발을 뒤로 밀어낼 때 고관절이 펴지는 정도. 작으면 고관절 앞쪽(장요근) 짧아짐·엉덩이 근육 약화 의심" },
    { key: "heel", name: `${sideName} 뒤꿈치 착지`, value: Math.round(median(footHS)), unit: "°", grade: grade3(median(footHS), (v) => v >= 10, (v) => v >= 3), normal: "발끝이 10° 이상 들린 채 착지", meaning: "작으면 발바닥 전체나 앞꿈치로 착지 — 발목 배측굴곡 제한·정강이 근육 약화 의심" },
    { key: "trunk", name: "상체 앞 숙임", value: Math.round(median(trunk)), unit: "°", grade: grade3(median(trunk), (v) => v >= -5 && v <= 8, (v) => v >= -10 && v <= 15), normal: "0~8°", meaning: "많이 숙이면 고관절 신전 부족을 상체로 보상하는 경우가 많음. 손잡이를 잡으면 값이 틀어집니다" },
  ];

  const curve = Array.from({ length: 51 }, (_, k) => mean(curves.map((c) => c[k])));
  const curveSd = Array.from({ length: 51 }, (_, k) => sd(curves.map((c) => c[k])));
  // 대표 걸음: 걸음 시간이 중앙값에 가장 가까운 것
  const rep = strides.reduce((best, s) => (Math.abs(dur(s[0], s[1]) - medD) < Math.abs(dur(best[0], best[1]) - medD) ? s : best));
  let swI = rep[0];
  for (let i = rep[0]; i <= rep[1]; i++) if (kneeS[i] > kneeS[swI]) swI = i;

  return {
    ok: true, near, dir, strides: strides.length, durationS: Math.round((t[t.length - 1] - t[0]) / 1000),
    metrics, curve, curveSd, hsPose: good[rep[0]].lm, swingPose: good[swI].lm, quality,
  };
}

/** 정상 보행의 무릎 굽힘 곡선(0~100%, 대략값). 그래프 배경용 */
export const NORMAL_KNEE = Array.from({ length: 51 }, (_, k) => {
  const p = k / 50;
  const lrBump = 15 * Math.exp(-(((p - 0.15) / 0.07) ** 2));
  const swing = 60 * Math.exp(-(((p - 0.72) / 0.12) ** 2));
  return 3 + lrBump + swing;
});

/* ════════════════════════════════════════════════════════════════
   후면 분석 (러닝머신 뒤에서 촬영) — 좌우 방향 움직임
   걷기 중 2D 영상의 정상 범위 자료가 적어서, 판정은 왼쪽·오른쪽 비교를 중심으로 합니다.
   - 골반 처짐: 교과서 정상 보행에서 디딘 다리 반대쪽 골반이 약 5° 내려감 (Perry 계열)
   - 몸통 기울기·무릎 안으로 모임: 걷기 기준 정상값 자료 부족 → 카메라 오차를 감안한 판단 기준
   ════════════════════════════════════════════════════════════════ */

export type RearPair = { key: string; name: string; unit: string; L: number | null; R: number | null; gL: Grade; gR: Grade; diff: number | null; gDiff: Grade; normal: string; meaning: string };
export type RearResult = {
  ok: boolean; reason?: string; strides: number; durationS: number; quality: number;
  pairs: RearPair[]; metrics: Metric[];
  pelvisCurve: number[]; trunkCurve: number[];   // 왼발 디딤 중간 → 다음 왼발 디딤 중간 (0~100%)
  poseL: GaitPt[] | null; poseR: GaitPt[] | null;
};

const PAIRS_LR: [number, number][] = [[11, 12], [13, 14], [15, 16], [23, 24], [25, 26], [27, 28], [29, 30], [31, 32], [7, 8]];
/** 뒤에서 찍으면 사람의 왼쪽이 화면 왼쪽입니다. 모델이 등 쪽에서 좌우를 헷갈리는 경우가 있어 골반 위치로 맞춥니다 */
function fixSides(lm: GaitPt[]): GaitPt[] {
  if (lm[23].x <= lm[24].x) return lm;
  const o = [...lm];
  for (const [a, b] of PAIRS_LR) { o[a] = lm[b]; o[b] = lm[a]; }
  return o;
}

export function analyzeGaitRear(frames: GaitFrame[], asp: number): RearResult {
  const fail = (reason: string): RearResult => ({ ok: false, reason, strides: 0, durationS: 0, quality: 0, pairs: [], metrics: [], pelvisCurve: [], trunkCurve: [], poseL: null, poseR: null });
  if (frames.length < 60) return fail("촬영된 장면이 너무 짧습니다. 30초 동안 걸어 주세요.");
  const need = [11, 12, 23, 24, 25, 26, 27, 28];
  const good = frames.filter((f) => need.every((i) => vis(f.lm[i]) > 0.4)).map((f) => ({ t: f.t, lm: fixSides(f.lm) }));
  const quality = good.length / frames.length;
  if (good.length < 60) return fail("몸이 잘 보이지 않습니다. 뒤에서 머리부터 발끝까지 화면에 다 들어오게 찍어 주세요.");

  const X = (p: GaitPt) => p.x * asp;
  const hipW = median(good.map((f) => Math.hypot(X(f.lm[24]) - X(f.lm[23]), f.lm[24].y - f.lm[23].y)));
  const legLen = median(good.map((f) => ((f.lm[27].y - f.lm[23].y) + (f.lm[28].y - f.lm[24].y)) / 2));
  if (hipW < 0.02 || legLen < 0.05) return fail("사람이 너무 작게 찍혔습니다. 카메라를 조금 더 가까이 놓아 주세요.");
  // 뒷모습인지: 어깨너비가 몸통 길이에 비해 충분히 넓어야 합니다
  const sw = median(good.map((f) => Math.abs(X(f.lm[12]) - X(f.lm[11]))));
  const torso = median(good.map((f) => (f.lm[23].y + f.lm[24].y - f.lm[11].y - f.lm[12].y) / 2));
  if (sw / torso < 0.3) return fail("옆모습으로 찍힌 것 같습니다. 후면 분석은 러닝머신 바로 뒤에서 찍어 주세요.");

  const t = good.map((f) => f.t);
  // 디딘 발은 카메라 쪽으로 내려오고, 떠 있는 발은 위로 올라갑니다 → 왼발이 더 아래 있을 때가 왼발 디딤 중간
  const dY = smooth(t, good.map((f) => (f.lm[27].y - f.lm[28].y) / legLen), 60);
  const span = (() => { const s = [...dY].sort((a, b) => a - b); return s[Math.floor(s.length * 0.95)] - s[Math.floor(s.length * 0.05)]; })();
  const mL = peaks(t, dY, 350, span * 0.35);
  const mR = peaks(t, dY.map((v) => -v), 350, span * 0.35);
  const ptL = mL.map((i) => peakTime(t, dY, i));
  let strides: [number, number][] = [];
  for (let i = 0; i + 1 < mL.length; i++) { const d = ptL[i + 1] - ptL[i]; if (d >= 700 && d <= 2200) strides.push([i, i + 1]); }
  const medD = median(strides.map(([a, b]) => ptL[b] - ptL[a]));
  strides = strides.filter(([a, b]) => Math.abs(ptL[b] - ptL[a] - medD) <= medD * 0.25);
  if (strides.length < 6) return fail(`걸음을 ${strides.length}번밖에 찾지 못했습니다. 러닝머신 속도를 4~5km/h로 두고 30초 이상 걸어 주세요.`);

  const deg = (r: number) => (r * 180) / Math.PI;
  // 골반 기울기: + 이면 오른쪽 골반이 낮음
  const pelvis = good.map((f) => deg(Math.atan2(f.lm[24].y - f.lm[23].y, X(f.lm[24]) - X(f.lm[23]))));
  const shoulder = good.map((f) => deg(Math.atan2(f.lm[12].y - f.lm[11].y, X(f.lm[12]) - X(f.lm[11]))));
  // 몸통 기울기: + 이면 어깨가 화면 오른쪽(사람의 오른쪽)으로
  const trunk = good.map((f) => deg(Math.atan2(((X(f.lm[11]) + X(f.lm[12])) - (X(f.lm[23]) + X(f.lm[24]))) / 2, ((f.lm[23].y + f.lm[24].y) - (f.lm[11].y + f.lm[12].y)) / 2)));
  const hipX = good.map((f) => (X(f.lm[23]) + X(f.lm[24])) / 2);
  const hipY = good.map((f) => (f.lm[23].y + f.lm[24].y) / 2);
  const pS = smooth(t, pelvis, 50), tS = smooth(t, trunk, 50), hxS = smooth(t, hipX, 50), hyS = smooth(t, hipY, 50);
  const pBase = median(pS), tBase = median(tS), hxBase = median(hxS);

  // 무릎 안으로 모임: 골반-발목 선에서 무릎이 몸 안쪽으로 벗어난 각도 (+ = 안쪽)
  const fppa = (f: GaitPt[], s: Side) => {
    const [h, k, a] = s === "L" ? [f[23], f[25], f[27]] : [f[24], f[26], f[28]];
    const inner = 180 - ang(h, k, a, asp);
    const lineX = X(h) + (X(a) - X(h)) * ((k.y - h.y) / ((a.y - h.y) || 1e-6));
    const medial = s === "L" ? X(k) > lineX : X(k) < lineX;
    return medial ? inner : -inner;
  };

  const win = (tc: number, T: number, lo: number, hi: number) => {
    const idx: number[] = [];
    for (let i = 0; i < t.length; i++) if (t[i] >= tc + lo * T && t[i] <= tc + hi * T) idx.push(i);
    return idx;
  };
  const evL = mL.map((i) => peakTime(t, dY, i)), evR = mR.map((i) => peakTime(t, dY.map((v) => -v), i));
  const collect = (ev: number[], s: Side) => {
    const drop: number[] = [], lean: number[] = [], knee: number[] = [], shift: number[] = [], ankX: number[] = [];
    for (const tc of ev) {
      const early = win(tc, medD, -0.25, 0.1), mid = win(tc, medD, -0.08, 0.08);
      if (early.length < 3 || mid.length < 2) continue;
      const sg = s === "L" ? 1 : -1;   // 왼발 디딤: 오른쪽 골반이 내려가면 + / 오른발 디딤: 반대
      drop.push(Math.max(...early.map((i) => sg * (pS[i] - pBase))));
      lean.push(Math.max(...early.map((i) => -sg * (tS[i] - tBase))));   // 디딘 쪽으로 기우는 양
      knee.push(median(mid.map((i) => fppa(good[i].lm, s))));
      shift.push(Math.max(...mid.map((i) => (-sg * (hxS[i] - hxBase)) / hipW)) * 100);
      ankX.push(median(mid.map((i) => X(good[i].lm[s === "L" ? 27 : 28]))));
    }
    return { drop, lean, knee, shift, ankX };
  };
  const cL = collect(evL, "L"), cR = collect(evR, "R");
  if (cL.drop.length < 4 || cR.drop.length < 4) return fail("양발 디딤을 충분히 찾지 못했습니다. 두 다리가 모두 보이게 정확히 뒤에서 찍어 주세요.");

  const r1 = (v: number) => Math.round(v * 10) / 10;
  const g = (v: number | null, good: number, warn: number): Grade => (v === null ? "none" : v <= good ? "good" : v <= warn ? "warn" : "bad");
  const pair = (key: string, name: string, unit: string, L: number, R: number, gd: number, wn: number, dGood: number, dWarn: number, normal: string, meaning: string): RearPair => {
    const d = Math.abs(L - R);
    return { key, name, unit, L: r1(L), R: r1(R), gL: g(L, gd, wn), gR: g(R, gd, wn), diff: r1(d), gDiff: g(d, dGood, dWarn), normal, meaning };
  };
  const pairs: RearPair[] = [
    pair("drop", "반대쪽 골반 처짐", "°", median(cL.drop), median(cR.drop), 5, 8, 2, 4,
      "약 5° 이하 (교과서 정상 보행)", "한 발로 디딜 때 반대쪽 골반이 내려가는 정도. 크면 디딘 쪽 엉덩이 옆 근육(중둔근) 약화를 의심합니다"),
    pair("lean", "몸통이 디딘 쪽으로 기울기", "°", Math.max(0, median(cL.lean)), Math.max(0, median(cR.lean)), 4, 8, 2, 4,
      "4° 이하 (판단 기준)", "골반이 처지는 걸 상체를 기울여 보상하는 패턴. 고관절 통증을 피할 때도 나타납니다"),
    pair("knee", "무릎 안으로 모임", "°", median(cL.knee), median(cR.knee), 5, 10, 3, 6,
      "5° 이하 (판단 기준)", "디딘 다리의 무릎이 골반-발목 선보다 안쪽으로 들어가는 정도. 크면 중둔근·외회전근 약화, 발이 안쪽으로 무너짐을 의심합니다"),
    pair("shift", "무게중심이 디딘 쪽으로 이동", "%", median(cL.shift), median(cR.shift), 999, 999, 15, 30,
      "좌우가 비슷할수록 좋음 (골반 너비 대비 %)", "디딜 때 골반이 그쪽으로 옮겨가는 양. 한쪽만 적으면 그 다리에 체중을 덜 싣는다는 뜻 — 통증·근력 차이를 의심합니다"),
  ];
  // 무게중심 이동은 크기보다 좌우 균형이 중요 → 작은 쪽 / 큰 쪽 비율로 판정
  {
    const a = Math.max(0, pairs[3].L ?? 0), b = Math.max(0, pairs[3].R ?? 0), ratio = Math.max(a, b) > 0 ? Math.min(a, b) / Math.max(a, b) : 1;
    pairs[3].gL = "none"; pairs[3].gR = "none";
    pairs[3].gDiff = ratio >= 0.8 ? "good" : ratio >= 0.6 ? "warn" : "bad";
    pairs[3].normal = "작은 쪽이 큰 쪽의 80% 이상 (골반 너비 대비 %)";
  }

  // 보폭 너비: 왼발 디딤 위치와 다음 오른발 디딤 위치의 좌우 거리 (골반 너비 대비)
  const widthR = (() => {
    const xsL = median(cL.ankX), xsR = median(cR.ankX);
    return (xsR - xsL) / hipW;
  })();
  const vert = median(strides.map(([a, b]) => {
    const ids = win(ptL[a], ptL[b] - ptL[a], 0, 1);
    const ys = ids.map((i) => hyS[i]);
    return ((Math.max(...ys) - Math.min(...ys)) / legLen) * 100;
  }));
  const shTilt = median(shoulder.map((v, i) => v - pelvis[i]));
  const metrics: Metric[] = [
    { key: "width", name: "보폭 너비", value: r1(widthR), unit: "× 골반 너비", grade: widthR < 0.15 ? "bad" : widthR < 0.35 || widthR > 1.4 ? "warn" : "good", normal: "골반 너비의 0.35~1.4배 (판단 기준)",
      meaning: widthR < 0.15 ? "발이 몸 가운데 선 근처나 반대편으로 넘어가며 디딥니다 — 엉덩이 바깥쪽·장경인대 부담" : widthR > 1.4 ? "발을 넓게 벌려 걷습니다 — 균형 불안을 보상하는 경우가 많습니다" : "발 디딤 간격이 적당합니다" },
    { key: "vert", name: "무게중심 위아래 움직임", value: r1(vert), unit: "% 다리 길이", grade: "none", normal: "약 4~6% (기록용)", meaning: "걸을 때 몸이 위아래로 출렁이는 양. 다음 측정 때 같은 속도로 비교하는 기준입니다" },
    { key: "sh", name: "어깨 높이 차 (골반 기준)", value: r1(Math.abs(shTilt)), unit: "°", grade: g(Math.abs(shTilt), 2, 4), normal: "2° 이하 (판단 기준)",
      meaning: Math.abs(shTilt) < 0.5 ? "양쪽 어깨 높이가 비슷합니다" : `${shTilt > 0 ? "오른" : "왼"}쪽 어깨가 더 낮습니다. 골반 기준으로 재서 휴대폰이 조금 기울어도 영향이 적습니다` },
  ];

  // 한 걸음 동안 골반·몸통 기울기 평균 곡선
  const curveOf = (sig: number[], base: number) => Array.from({ length: 51 }, (_, k) => mean(strides.map(([a, b]) => {
    const tt = ptL[a] + ((ptL[b] - ptL[a]) * k) / 50;
    let j = 0; while (j + 1 < t.length && t[j + 1] < tt) j++;
    return sig[j] - base;
  })));
  const nearIdx = (tc: number) => t.reduce((bi, v, i) => (Math.abs(v - tc) < Math.abs(t[bi] - tc) ? i : bi), 0);
  const rep = strides.reduce((best, s) => (Math.abs(ptL[s[1]] - ptL[s[0]] - medD) < Math.abs(ptL[best[1]] - ptL[best[0]] - medD) ? s : best));
  const rTc = evR.find((x) => x > ptL[rep[0]]) ?? evR[0];
  return {
    ok: true, strides: strides.length, durationS: Math.round((t[t.length - 1] - t[0]) / 1000), quality,
    pairs, metrics, pelvisCurve: curveOf(pS, pBase), trunkCurve: curveOf(tS, tBase),
    poseL: good[nearIdx(ptL[rep[0]])].lm, poseR: good[nearIdx(rTc)].lm,
  };
}
