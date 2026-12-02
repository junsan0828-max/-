import { useEffect, useRef, useState, useCallback } from "react";
import { Activity, Play, Square, RotateCcw, Camera, Download, AlertTriangle, Maximize2, Minimize2, Repeat, ScanLine, Wrench, Timer, Trophy } from "lucide-react";
import { track } from "../lib/counter";
import GaitAnalysis from "./GaitAnalysis";
import RomCheck from "./RomCheck";
import { fetchTop, addRank, type Rank } from "../lib/rank";
import {
  GAMES, HOLDS, HOLD_OF, TGTS, TGT_OF, TEMPO_WORDS, TEMPO_PERIOD, TEMPO_DOWN, TEMPO_MAX, TEMPO_BEATS, TGT_TIMEOUT, HOLD_BREAK_MS,
  holdCheck, holdStep, newHold, spawnTarget, hitTarget, gradeTempo, splitDuel,
  type GameKind, type HoldKey, type TgtKey, type HoldState, type Target,
} from "../lib/games";

export type { Rank };

/* ── 관절 인덱스 (MediaPipe Pose 33점) ── */
const NOSE = 0;
const L = { shoulder: 11, elbow: 13, wrist: 15, hip: 23, knee: 25, ankle: 27, heel: 29, foot: 31 };
const R = { shoulder: 12, elbow: 14, wrist: 16, hip: 24, knee: 26, ankle: 28, heel: 30, foot: 32 };
const BONES: [number, number][] = [
  [11, 12], [11, 23], [12, 24], [23, 24],
  [11, 13], [13, 15], [12, 14], [14, 16],
  [23, 25], [25, 27], [24, 26], [26, 28],
  [27, 31], [28, 32], [0, 11], [0, 12],
];
const DOTS = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, 31, 32];

interface Pt { x: number; y: number; visibility?: number }
type Frame = Pt[];

function angle(a: Pt, b: Pt, c: Pt): number {
  const v1 = { x: a.x - b.x, y: a.y - b.y };
  const v2 = { x: c.x - b.x, y: c.y - b.y };
  const d = (v1.x * v2.x + v1.y * v2.y) / (Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y) || 1);
  return (Math.acos(Math.max(-1, Math.min(1, d))) * 180) / Math.PI;
}
const vis = (f: Frame, i: number) => (f[i]?.visibility ?? 1) > 0.5;   // 그리기·사람 감지용
const visA = (f: Frame, i: number) => (f[i]?.visibility ?? 1) > 0.35; // 각도 계산용 (팔 끝이 가장자리로 갈 때 대비)

interface Joint { key: string; name: string; side: "L" | "R"; idx: [number, number, number] }
const JOINTS: Joint[] = [
  { key: "lknee", name: "왼 무릎", side: "L", idx: [L.hip, L.knee, L.ankle] },
  { key: "rknee", name: "오른 무릎", side: "R", idx: [R.hip, R.knee, R.ankle] },
  { key: "lhip", name: "왼 고관절", side: "L", idx: [L.shoulder, L.hip, L.knee] },
  { key: "rhip", name: "오른 고관절", side: "R", idx: [R.shoulder, R.hip, R.knee] },
  { key: "lelbow", name: "왼 팔꿈치", side: "L", idx: [L.shoulder, L.elbow, L.wrist] },
  { key: "relbow", name: "오른 팔꿈치", side: "R", idx: [R.shoulder, R.elbow, R.wrist] },
  { key: "lsh", name: "왼 어깨", side: "L", idx: [L.elbow, L.shoulder, L.hip] },
  { key: "rsh", name: "오른 어깨", side: "R", idx: [R.elbow, R.shoulder, R.hip] },
  { key: "lankle", name: "왼 발목", side: "L", idx: [L.knee, L.ankle, L.foot] },
  { key: "rankle", name: "오른 발목", side: "R", idx: [R.knee, R.ankle, R.foot] },
  { key: "neck", name: "목", side: "L", idx: [NOSE, L.shoulder, L.hip] },
];
const PAIRS: [string, string, string][] = [
  ["무릎", "lknee", "rknee"], ["고관절", "lhip", "rhip"],
  ["발목", "lankle", "rankle"],
  ["팔꿈치", "lelbow", "relbow"], ["어깨", "lsh", "rsh"],
];
const mid = (f: Frame, a: number, b: number): Pt => ({ x: (f[a].x + f[b].x) / 2, y: (f[a].y + f[b].y) / 2 });
/** 관절 각도. 목은 코 - 어깨 중앙 - 골반 중앙으로 계산합니다. */
export function jointAngle(f: Frame, key: string): number | null {
  if (key === "neck") {
    if (!visA(f, NOSE) || !visA(f, L.shoulder) || !visA(f, R.shoulder) || !visA(f, L.hip) || !visA(f, R.hip)) return null;
    return angle(f[NOSE], mid(f, L.shoulder, R.shoulder), mid(f, L.hip, R.hip));
  }
  const j = JMAP[key]; if (!j) return null;
  const [a, b, c] = j.idx;
  return visA(f, a) && visA(f, b) && visA(f, c) ? angle(f[a], f[b], f[c]) : null;
}

/* ── 정면·측면 판별 ──
   어깨·골반 너비를 몸통 길이로 나눈 값. 정면에서는 넓고(0.35 이상), 측면에서는 좁습니다(0.24 이하). */
export type View = "front" | "side";
export function viewRatio(f: Frame, aspect = 1): number | null {
  if (!vis(f, L.shoulder) || !vis(f, R.shoulder) || !vis(f, L.hip) || !vis(f, R.hip)) return null;
  const w = (a: number, b: number) => Math.hypot((f[a].x - f[b].x) * aspect, f[a].y - f[b].y);
  const sm = mid(f, L.shoulder, R.shoulder), hm = mid(f, L.hip, R.hip);
  const torso = Math.hypot((sm.x - hm.x) * aspect, sm.y - hm.y);
  if (torso < 0.02) return null;
  return (w(L.shoulder, R.shoulder) + w(L.hip, R.hip)) / 2 / torso;
}
/** 애매한 구간에서는 직전 판정을 유지합니다 (화면이 깜빡이지 않도록) */
export function viewFrom(ratio: number | null, cur: View): View {
  if (ratio === null) return cur;
  if (ratio >= 0.35) return "front";
  if (ratio <= 0.24) return "side";
  return cur;
}
/** 측면일 때 카메라에 가까운(잘 보이는) 쪽 관절 */
export function nearerSide(f: Frame, lKey: string, rKey: string): string {
  const score = (k: string) => (JMAP[k]?.idx ?? []).reduce((a, i) => a + (f[i]?.visibility ?? 1), 0);
  return score(rKey) > score(lKey) ? rKey : lKey;
}

/* ── 횟수 체크: 종목을 고르지 않고 '가장 크게 움직이는 관절'을 찾아서 셉니다 ── */
type SigKey = "knee" | "hip" | "ankle" | "elbow" | "shoulder" | "neck";
type CountPart = "auto" | "upper" | "lower";
/** 자동으로 지켜보는 관절. min = 이보다 작게 움직이면 반복으로 보지 않는 각도 */
export const SIGNALS: { key: SigKey; name: string; group: "upper" | "lower"; l: string; r: string; ex: string; min: number }[] = [
  { key: "knee", name: "무릎", group: "lower", l: "lknee", r: "rknee", ex: "스쿼트·런지", min: 22 },
  { key: "hip", name: "고관절", group: "lower", l: "lhip", r: "rhip", ex: "데드리프트·힙힌지", min: 22 },
  { key: "ankle", name: "발목", group: "lower", l: "lankle", r: "rankle", ex: "카프레이즈·발목 가동", min: 14 },
  { key: "elbow", name: "팔꿈치", group: "upper", l: "lelbow", r: "relbow", ex: "숄더프레스·컬", min: 22 },
  { key: "shoulder", name: "어깨", group: "upper", l: "lsh", r: "rsh", ex: "레터럴 레이즈·프레스", min: 22 },
  { key: "neck", name: "목", group: "upper", l: "neck", r: "neck", ex: "목 가동·턱 당기기", min: 10 },
];
const JMAP: Record<string, Joint> = Object.fromEntries(JOINTS.map((j) => [j.key, j]));
const COUNT_PARTS: { key: CountPart; name: string; desc: string }[] = [
  { key: "auto", name: "전신", desc: "모든 관절" },
  { key: "upper", name: "상체", desc: "팔꿈치·어깨·목" },
  { key: "lower", name: "하체", desc: "무릎·고관절·발목" },
];
type Sig = { v: number; l: number; r: number; min: number; max: number; up: boolean; seen: boolean };
const newSigs = (): Record<SigKey, Sig> =>
  Object.fromEntries(SIGNALS.map((s) => [s.key, { v: 0, l: 0, r: 0, min: 999, max: -999, up: false, seen: false }])) as Record<SigKey, Sig>;
export const DECAY = 0.044;    // 기본 감쇠(프레임당). 관절 기준치에 비례해 조절합니다
export const decayOf = (minRom: number) => minRom * 0.002;  // 작게 움직이는 관절(목·발목)은 더 천천히
export const MIN_OF = (k: SigKey) => SIGNALS.find((s) => s.key === k)!.min;
const MIN_GAP = 420;     // 같은 횟수를 두 번 세지 않도록 최소 간격(ms)

/** 한 관절의 각도를 넣어 현재 값과 최근 범위를 갱신 */
export function feedSig(s: Sig, lv: number | null, rv: number | null, decay = DECAY): void {
  const vals = [lv, rv].filter((x): x is number => x !== null);
  if (!vals.length) return;
  const v = vals.reduce((a, b) => a + b, 0) / vals.length;
  s.v = v; s.l = lv ?? v; s.r = rv ?? v; s.seen = true;
  if (s.max < -900) { s.min = v; s.max = v; }
  else { s.min = Math.min(v, s.min + decay); s.max = Math.max(v, s.max - decay); }
}
export const rangeOf = (s?: Sig) => (s && s.seen && s.max > -900 ? s.max - s.min : 0);

/** 후보 중 가장 크게 움직이는 관절. 바꿀 땐 1.3배 이상 차이날 때만 (기준이 흔들리지 않도록) */
export function chooseDriver(sigs: Record<SigKey, Sig>, keys: SigKey[], cur: SigKey | null): SigKey | null {
  // 관절마다 정상 가동 범위가 달라서, '제 기준치의 몇 배로 움직였는지'로 비교합니다
  const score = (k: SigKey) => rangeOf(sigs[k]) / MIN_OF(k);
  const top = [...keys].sort((a, b) => score(b) - score(a))[0];
  if (!top || score(top) < 1) return cur && keys.includes(cur) && score(cur) >= 1 ? cur : null;
  if (!cur || !keys.includes(cur)) return top;
  if (top !== cur && score(top) > score(cur) * 1.3) return top;
  return cur;
}

/** 기준 관절이 한 번 왕복하면 true (굽혔다 펴든, 폈다 굽히든 같게 셉니다) */
export function repTick(s: Sig, now: number, lastRep: number, minRom: number): boolean {
  const r = rangeOf(s);
  if (r < minRom) return false;
  const lo = s.min + r * 0.3, hi = s.min + r * 0.7;
  if (!s.up && s.v > hi) { s.up = true; return now - lastRep > MIN_GAP; }
  if (s.up && s.v < lo) s.up = false;
  return false;
}

/* ── 랭킹 종목 (게임 모드 전용) ──
   랭킹은 같은 단위로 비교해야 하므로 기준 관절을 자동 선택하지 않고 종목별로 고정합니다.
   minRom = 이 종목으로 인정하는 최소 가동범위. 이보다 작게 움직이면 한 번도 세지 않습니다. */
export type ExKey = "squat" | "lunge" | "press" | "row";
// balance=false : 좌우가 다른 게 정상인 종목 (런지). 좌우 균형 점수를 매기지 않습니다.
export const EXERCISES: { key: ExKey; name: string; group: "upper" | "lower"; sig: SigKey; minRom: number; view: View; balance: boolean; tip: string }[] = [
  // 실측: 정면에서 제대로 한 스쿼트의 무릎 가동범위가 80°였습니다.
  // 반쪽 스쿼트(약 40°)를 걸러내도록 기준을 45°로 잡았습니다.
  { key: "squat", name: "스쿼트", group: "lower", sig: "knee", minRom: 45, view: "front", balance: true, tip: "정면에서 양 무릎이 보이게 서세요" },
  // 아래 두 종목은 측면 → 정면으로 바꾼 직후라 기준이 아직 실측 전입니다.
  // 안 세어지는 일이 없도록 낮게 잡아 두고, 결과의 '쓴 가동범위'를 보고 올립니다.
  { key: "lunge", name: "런지", group: "lower", sig: "knee", minRom: 30, view: "front", balance: false, tip: "정면에서 한 발 앞으로, 양 무릎이 보이게" },
  { key: "press", name: "숄더 프레스", group: "upper", sig: "elbow", minRom: 55, view: "front", balance: true, tip: "정면에서 팔꿈치 펴지는 정도를 봅니다" },
  { key: "row", name: "벤트오버로우", group: "upper", sig: "elbow", minRom: 26, view: "front", balance: true, tip: "정면에서 상체를 숙이고 양 팔꿈치가 보이게" },
];
export const EX_OF = (k: ExKey) => EXERCISES.find((e) => e.key === k)!;

/* ── 센터 랭킹 ──
   서버(Supabase)에 월별로 쌓고, 서버를 못 쓰면 이 기기 저장으로 대체합니다.
   기기 저장은 서버가 살아 있을 때도 캐시로 함께 갱신해 둡니다. */
const RANK_MAX = 3;
/** 한국시간 기준 'YYYY-MM'. 서버 쿼리와 같은 기준으로 월을 나눕니다 */
export const ymNow = () => new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 7);
const rankKey = (ex: string, dur: number) => `mc_rank_${ymNow()}_${ex}_${dur}`;
export function readRanks(ex: string, dur: number): Rank[] {
  try {
    const v = JSON.parse(localStorage.getItem(rankKey(ex, dur)) || "[]");
    return Array.isArray(v) ? v.filter((r) => r && typeof r.reps === "number").slice(0, RANK_MAX) : [];
  } catch { return []; }
}
export function writeRanks(ex: string, dur: number, list: Rank[]): void {
  try { localStorage.setItem(rankKey(ex, dur), JSON.stringify(list.slice(0, RANK_MAX))); } catch { /* 저장을 막은 기기에서는 넘어갑니다 */ }
}
/** 몇 위로 들어가는지. 0=1위, -1이면 순위 밖 */
export function rankPos(list: Rank[], reps: number): number {
  if (reps <= 0) return -1;
  const i = list.findIndex((r) => reps > r.reps);
  if (i >= 0) return i;
  return list.length < RANK_MAX ? list.length : -1;
}
/** 순위표에 끼워 넣고 상위 3개만 남김 */
export function insertRank(list: Rank[], at: number, entry: Rank): Rank[] {
  const next = [...list];
  next.splice(at, 0, entry);
  return next.slice(0, RANK_MAX);
}

type Stats = Record<string, { min: number; max: number; last: number }>;
const newStats = (): Stats => Object.fromEntries(JOINTS.map((j) => [j.key, { min: 999, max: -999, last: 0 }]));

type Mode = "count" | "analyze";
type AnalyzePart = "rom" | "upper" | "lower" | "full" | "gait";
const PARTS: { key: AnalyzePart; name: string; desc: string }[] = [
  { key: "rom", name: "가동범위", desc: "움직이면 관절 각도 실시간 표시" },
  { key: "upper", name: "상체", desc: "어깨·팔꿈치 정렬과 좌우 균형" },
  { key: "lower", name: "하체", desc: "고관절·무릎·발목 정렬" },
  { key: "full", name: "전신", desc: "머리부터 발까지 전체 정렬" },
  { key: "gait", name: "보행", desc: "러닝머신 측면 촬영 · 걸음 대칭·무릎·고관절" },
];

const card: React.CSSProperties = { background: "#fff", border: "1px solid #e2e8f0", borderRadius: 14, padding: 16 };

/** 사람의 기준점: 골반 중앙(없으면 어깨 중앙) */
function centerOf(f: Frame): Pt | null {
  if (vis(f, L.hip) && vis(f, R.hip)) return { x: (f[L.hip].x + f[R.hip].x) / 2, y: (f[L.hip].y + f[R.hip].y) / 2 };
  if (vis(f, L.shoulder) && vis(f, R.shoulder)) return { x: (f[L.shoulder].x + f[R.shoulder].x) / 2, y: (f[L.shoulder].y + f[R.shoulder].y) / 2 };
  return null;
}
/** 화면에 보이는 크기 = 가까이 있을수록 큼 */
function sizeOf(f: Frame): number {
  const pts = DOTS.filter((i) => vis(f, i)).map((i) => f[i]);
  if (pts.length < 4) return 0;
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  return Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
}
/** 한 사람의 뼈대를 지정한 색으로 그립니다 (2인 대결용) */
function skel(ctx: CanvasRenderingContext2D, f: Frame, w: number, h: number, color: string) {
  const px = (p: Pt) => ({ x: (1 - p.x) * w, y: p.y * h });
  ctx.save();
  ctx.lineWidth = Math.max(3, w / 220); ctx.strokeStyle = color; ctx.shadowColor = color; ctx.shadowBlur = 8;
  BONES.forEach(([a, b]) => {
    if (!vis(f, a) || !vis(f, b)) return;
    const p1 = px(f[a]), p2 = px(f[b]);
    ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
  });
  ctx.fillStyle = color;
  DOTS.forEach((i) => { if (!vis(f, i)) return; const p = px(f[i]); ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(5, w / 110), 0, Math.PI * 2); ctx.fill(); });
  ctx.restore();
}
const handsUpOf = (pose: Frame) => {
  const lw = pose[L.wrist], rw = pose[R.wrist], ns = pose[NOSE];
  return !!ns && vis(pose, NOSE) && (lw?.visibility ?? 0) > 0.35 && (rw?.visibility ?? 0) > 0.35 && lw.y < ns.y - 0.08 && rw.y < ns.y - 0.08;
};
const newSig = (): Sig => ({ v: 0, l: 0, r: 0, min: 999, max: -999, up: false, seen: false });
type DuelP = { sig: Sig; last: number; count: number; cmin: number; cmax: number };
const newDuelP = (): DuelP => ({ sig: newSig(), last: 0, count: 0, cmin: 999, cmax: -999 });
/** 게임·종목별 순위표 이름과 제한 시간. 2인 대결은 순위표가 없습니다 */
function boardOf(game: GameKind, ex: ExKey, hold: HoldKey, tgt: TgtKey, dur: number): { id: string; dur: number; unit: string; label: string } | null {
  if (game === "attack") return { id: ex, dur, unit: "회", label: `${EX_OF(ex).name} ${dur}초` };
  if (game === "tempo") return { id: `tempo_${ex}`, dur: 30, unit: "점", label: `템포 ${EX_OF(ex).name}` };
  if (game === "target") return { id: tgt, dur: 30, unit: "개", label: `${TGT_OF(tgt).name} 30초` };
  if (game === "hold") return { id: hold, dur: 0, unit: "초", label: `${HOLD_OF(hold).name} 버티기` };
  return null;
}

export default function MotionCheck({ pro = false }: { pro?: boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const landmarkerRef = useRef<{ detectForVideo: (v: HTMLVideoElement, t: number) => { landmarks?: Frame[] }; close?: () => void } | null>(null);
  const rafRef = useRef(0);
  const statsRef = useRef<Stats>(newStats());
  const recRef = useRef(false);
  const repRef = useRef<{ down: boolean; count: number; depth: number }>({ down: false, count: 0, depth: 999 });
  const sigRef = useRef<Record<SigKey, Sig>>(newSigs());
  const driverRef = useRef<SigKey | null>(null);
  const lastRepRef = useRef(0);
  const cPartRef = useRef<CountPart>("auto");
  const trackRef = useRef<Pt | null>(null);   // 지금 따라가는 사람의 위치
  const tapRef = useRef<Pt | null>(null);     // 화면을 눌러 고른 위치 (다음 프레임에 반영)
  const missRef = useRef(0);                  // 놓친 프레임 수
  const lockRef = useRef(false);              // 직접 고른 상태인지

  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [errMsg, setErrMsg] = useState("");
  const [recording, setRecording] = useState(false);
  const [live, setLive] = useState<{ name: string; l: number; r: number; diff: number; rom: number; single: boolean } | null>(null);
  const [cPart, setCPart] = useState<CountPart>("auto");
  const [viewSel, setViewSel] = useState<"auto" | View>("auto");
  const viewSelRef = useRef<"auto" | View>("auto");
  const viewRef = useRef<View>("front");
  const [viewNow, setViewNow] = useState<View>("front");
  const [basis, setBasis] = useState<string | null>(null);
  const [viewUsed, setViewUsed] = useState<View | null>(null);
  // 게임(타임 어택)
  const [gOn, setGOn] = useState(!pro);   // 회원용은 게임이 먼저, 트레이너용은 측정이 먼저
  const [dur, setDur] = useState(30);
  const [gPhase, setGPhase] = useState<"idle" | "ready" | "run" | "done">("idle");
  const gPhaseRef = useRef<"idle" | "ready" | "run" | "done">("idle");
  const [left, setLeft] = useState(0);
  const [gRes, setGRes] = useState<{ reps: number; full: number; balance: number | null; best: number; isBest: boolean; view: View; rom: number; minRom: number } | null>(null);
  const gRef = useRef({ startAt: 0, endAt: 0, full: 0, balOk: 0, balAll: 0, cmin: 999, cmax: -999, runAt: 0, grace: 0 });
  const acRef = useRef<AudioContext | null>(null);
  const [reps, setReps] = useState(0);
  const [result, setResult] = useState<Stats | null>(null);
  const [personIn, setPersonIn] = useState(false);
  const [people, setPeople] = useState(0);
  const [locked, setLocked] = useState(false);
  const [mode, setMode] = useState<Mode>("count");
  const [part, setPart] = useState<AnalyzePart>("rom");
  const stageRef = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  // 랭킹 종목 (게임 모드에서 기준 관절을 고정)
  const [ex, setEx] = useState<ExKey>("squat");
  const exRef = useRef<ExKey>("squat");
  const rankingRef = useRef(false);   // 게임 모드일 때만 종목 고정이 적용됩니다
  const [ranks, setRanks] = useState<Rank[]>([]);
  const ranksRef = useRef<Rank[]>([]);
  const [rankSrc, setRankSrc] = useState<"server" | "local">("local");
  const [nickBusy, setNickBusy] = useState(false);
  const [nickOpen, setNickOpen] = useState(false);
  const [nickPos, setNickPos] = useState(0);
  const [nickReps, setNickReps] = useState(0);
  const [nick, setNick] = useState("");
  // 양손 머리 위 감지 → 1초 유지하면 게임 시작
  const handsUpRef = useRef<number>(0); // hands-up 시작 timestamp (0 = 아님)
  const [clapTrigger, setClapTrigger] = useState(0);
  const [handsUpPct, setHandsUpPct] = useState(0); // 0~100
  const gOnRef = useRef(false);
  // 게임 종류와 게임별 상태
  const [game, setGame] = useState<GameKind>("attack");
  const gameRef = useRef<GameKind>("attack");
  const [holdKey, setHoldKey] = useState<HoldKey>("hold_squat");
  const holdKeyRef = useRef<HoldKey>("hold_squat");
  const [tgtKey, setTgtKey] = useState<TgtKey>("tgt_upper");
  const tgtKeyRef = useRef<TgtKey>("tgt_upper");
  const holdRef = useRef<HoldState>(newHold(0));
  const HOLD0 = { sec: 0, brk: 0, ok: false, started: false, hint: "" };
  const [holdView, setHoldView] = useState(HOLD0);
  const newTgt = () => ({ cur: null as Target | null, prev: null as Target | null, at: 0, wait: 0, hits: 0, miss: 0, rts: [] as number[] });
  const tgtRef = useRef(newTgt());
  const [hits, setHits] = useState(0);
  const newTempo = () => ({ used: new Set<number>(), score: 0, perfect: 0, good: 0, extra: 0, tick: 0, word: 0 });
  const tempoRef = useRef(newTempo());
  const [tempoView, setTempoView] = useState<{ score: number; grade: string; off: number; at: number } | null>(null);
  const [tempoWord, setTempoWord] = useState(0);
  const tempoBarRef = useRef<HTMLDivElement>(null);
  const duelRef = useRef<[DuelP, DuelP]>([newDuelP(), newDuelP()]);
  const DUEL0 = { a: 0, b: 0, inA: false, inB: false };
  const [duelView, setDuelView] = useState(DUEL0);
  const endReqRef = useRef(false);
  const [xRes, setXRes] = useState<{ title: string; score: string; isBest: boolean; tiles: { n: string; v: string }[]; note: string } | null>(null);
  const board = boardOf(game, ex, holdKey, tgtKey, dur);
  const boardRef = useRef(board);
  boardRef.current = board;
  const gDur = game === "attack" || game === "duel" ? dur : 30;

  useEffect(() => {
    document.title = pro ? "모션 메카닉 전문가용 · FIT STEP" : "모션 메카닉 · FIT STEP";
    if (!sessionStorage.getItem("mc-visited")) { sessionStorage.setItem("mc-visited", "1"); track("mc", "v"); }
    return () => { cancelAnimationFrame(rafRef.current); landmarkerRef.current?.close?.(); };
  }, []);

  useEffect(() => {
    const on = () => setFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", on);
    document.addEventListener("webkitfullscreenchange", on);
    return () => {
      document.removeEventListener("fullscreenchange", on);
      document.removeEventListener("webkitfullscreenchange", on);
    };
  }, []);

  async function toggleFull() {
    const el = stageRef.current; if (!el) return;
    try {
      if (document.fullscreenElement) { await document.exitFullscreen(); setFull(false); }
      else if (full) setFull(false);
      else if (el.requestFullscreen) await el.requestFullscreen({ navigationUI: "hide" });
      else setFull((v) => !v); // 전체화면을 막는 기기에서는 화면 꽉 채우기로 대체
    } catch { setFull((v) => !v); }
  }

  /** 전체화면으로 들어가기. requestFullscreen은 탭 제스처 안에서 바로 호출해야 합니다 */
  function enterFull() {
    const el = stageRef.current;
    if (document.fullscreenElement || full) return;
    if (el?.requestFullscreen) el.requestFullscreen({ navigationUI: "hide" }).catch(() => setFull(true));
    else setFull(true); // 전체화면을 막는 기기에서는 화면 꽉 채우기로 대체
  }
  /** 카메라 켜기 + 전체화면을 한 번에 (탭 한 번 줄이기) */
  function startCameraFull() {
    enterFull();
    void startCamera();
  }

  /** 화면을 누른 지점 → 영상 좌표(거울 보정) */
  function onStageTap(e: React.PointerEvent) {
    if (status !== "ready") return;
    if ((e.target as HTMLElement).closest("button")) return;
    const cv = canvasRef.current; if (!cv || !cv.width) return;
    const r = cv.getBoundingClientRect();
    const sc = full ? Math.min(r.width / cv.width, r.height / cv.height) : Math.max(r.width / cv.width, r.height / cv.height);
    const dw = cv.width * sc, dh = cv.height * sc;
    const x = (e.clientX - r.left - (r.width - dw) / 2) / dw;
    const y = (e.clientY - r.top - (r.height - dh) / 2) / dh;
    if (x < 0 || x > 1 || y < 0 || y > 1) return;
    tapRef.current = { x: 1 - x, y };
  }
  function autoSelect() {
    tapRef.current = null; trackRef.current = null; missRef.current = 0;
    lockRef.current = false; setLocked(false);
  }

  const draw = useCallback((f: Frame | null, others: Frame[], w: number, h: number) => {
    const cv = canvasRef.current; if (!cv) return;
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    const ctx = cv.getContext("2d")!;
    ctx.clearRect(0, 0, w, h);
    const px = (p: Pt) => ({ x: (1 - p.x) * w, y: p.y * h }); // 거울 보기

    // 측정 대상이 아닌 사람 — 흐리게
    ctx.save();
    ctx.strokeStyle = "rgba(148,163,184,.55)"; ctx.lineWidth = Math.max(2, w / 420);
    others.forEach((o) => {
      BONES.forEach(([a, b]) => {
        if (!vis(o, a) || !vis(o, b)) return;
        const p1 = px(o[a]), p2 = px(o[b]);
        ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
      });
    });
    ctx.restore();

    if (!f) return;

    // 측정 대상 표시
    const c = centerOf(f);
    if (c) {
      const p = px(c);
      ctx.save();
      ctx.strokeStyle = "#4ade80"; ctx.lineWidth = Math.max(2, w / 400); ctx.setLineDash([6, 6]);
      ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(20, w / 22), 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
    }

    ctx.lineWidth = Math.max(3, w / 220);
    ctx.strokeStyle = "#4ade80"; ctx.shadowColor = "#4ade80"; ctx.shadowBlur = 8;
    BONES.forEach(([a, b]) => {
      if (!vis(f, a) || !vis(f, b)) return;
      const p1 = px(f[a]), p2 = px(f[b]);
      ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.stroke();
    });
    ctx.fillStyle = "#86efac";
    DOTS.forEach((i) => { if (!vis(f, i)) return; const p = px(f[i]); ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(5, w / 110), 0, Math.PI * 2); ctx.fill(); });
    ctx.shadowBlur = 0;
    // 기준 관절 각도 숫자
    const dk = driverRef.current;
    const dSig = dk ? SIGNALS.find((s) => s.key === dk) : null;
    const annot: [number, number, number][] = dSig
      ? (dSig.l === dSig.r ? [JMAP[dSig.l].idx] : [JMAP[dSig.l].idx, JMAP[dSig.r].idx])
      : [[L.hip, L.knee, L.ankle], [R.hip, R.knee, R.ankle]];
    ctx.font = `700 ${Math.max(16, Math.round(w / 26))}px 'Noto Sans KR', sans-serif`;
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    annot.forEach(([a, b, c]) => {
      if (!vis(f, a) || !vis(f, b) || !vis(f, c)) return;
      const p = px(f[b]); const deg = Math.round(angle(f[a], f[b], f[c]));
      const t = `${deg}°`; const tw = ctx.measureText(t).width;
      ctx.fillStyle = "rgba(15,34,64,.78)";
      ctx.fillRect(p.x - tw / 2 - 8, p.y - 16, tw + 16, 32);
      ctx.fillStyle = "#ffffff"; ctx.fillText(t, p.x, p.y);
    });
  }, []);

  const loop = useCallback(() => {
    const v = videoRef.current, lm = landmarkerRef.current;
    if (!v || !lm || v.readyState < 2) { rafRef.current = requestAnimationFrame(loop); return; }
    let poses: Frame[] = [];
    try { poses = lm.detectForVideo(v, performance.now()).landmarks ?? []; } catch { poses = []; }

    // ── 측정할 사람 고르기 ──
    const cands = poses
      .map((p) => ({ p, c: centerOf(p), size: sizeOf(p) }))
      .filter((x): x is { p: Frame; c: Pt; size: number } => !!x.c && x.size > 0.08);
    setPeople(cands.length);
    const pool = cands;
    const gk: GameKind | null = gOnRef.current ? gameRef.current : null;
    const playing0 = gPhaseRef.current === "run";
    const vw0 = v.videoWidth || 640, vh0 = v.videoHeight || 480, aspV = vw0 / vh0;

    // ── 2인 대결: 화면을 반으로 나눠 양쪽 사람을 따로 셉니다 ──
    if (gk === "duel") {
      const [pa, pb] = splitDuel(cands);
      draw(null, [], vw0, vh0);
      const ctx = canvasRef.current?.getContext("2d");
      if (ctx) {
        ctx.save(); ctx.strokeStyle = "rgba(255,255,255,.4)"; ctx.setLineDash([12, 12]); ctx.lineWidth = Math.max(2, vw0 / 400);
        ctx.beginPath(); ctx.moveTo(vw0 / 2, 0); ctx.lineTo(vw0 / 2, vh0); ctx.stroke(); ctx.restore();
        if (pa) skel(ctx, pa.p, vw0, vh0, "#60a5fa");
        if (pb) skel(ctx, pb.p, vw0, vh0, "#fb923c");
      }
      const dfx = EX_OF(exRef.current), dsg = SIGNALS.find((x) => x.key === dfx.sig)!, now = performance.now();
      [pa, pb].forEach((pp, i) => {
        if (!pp) return;
        const P = duelRef.current[i];
        feedSig(P.sig, jointAngle(pp.p, dsg.l), jointAngle(pp.p, dsg.r), decayOf(dsg.min));
        if (!playing0) return;
        P.cmin = Math.min(P.cmin, P.sig.v); P.cmax = Math.max(P.cmax, P.sig.v);
        if (repTick(P.sig, now, P.last, dfx.minRom)) {
          P.last = now;
          // 끝까지 한 횟수만 (타임 어택과 같은 기준)
          const deep = P.cmax - P.cmin >= rangeOf(P.sig) * 0.85;
          P.cmin = P.sig.v; P.cmax = P.sig.v;
          if (deep) { P.count += 1; beep(i === 0 ? 1180 : 1480, 80); } else beep(440, 60);
        }
      });
      const D = duelRef.current;
      setDuelView({ a: D[0].count, b: D[1].count, inA: !!pa, inB: !!pb });
      setPersonIn(!!pa || !!pb); setLive(null);
      if (gPhaseRef.current === "idle" || gPhaseRef.current === "done") checkHandsUp(cands.map((c) => c.p));
      rafRef.current = requestAnimationFrame(loop);
      return;
    }

    let pick: { p: Frame; c: Pt; size: number } | null = null;
    const tap = tapRef.current;
    if (tap && cands.length) {
      // 누른 지점에서 가장 가까운 사람을 지정 (구역 밖이어도 허용)
      pick = cands.reduce((a, b) => (Math.hypot(b.c.x - tap.x, b.c.y - tap.y) < Math.hypot(a.c.x - tap.x, a.c.y - tap.y) ? b : a));
      tapRef.current = null; lockRef.current = true; setLocked(true);
    } else if (trackRef.current && pool.length) {
      // 직전 위치에서 가장 가까운 사람을 계속 따라감
      const t = trackRef.current;
      const near = pool.reduce((a, b) => (Math.hypot(b.c.x - t.x, b.c.y - t.y) < Math.hypot(a.c.x - t.x, a.c.y - t.y) ? b : a));
      if (Math.hypot(near.c.x - t.x, near.c.y - t.y) < 0.22) pick = near;
    }
    if (!pick && pool.length) {
      if (lockRef.current) {
        // 지정한 사람을 잠깐 놓친 경우: 약 1초간 기다렸다가 자동 선택으로 돌아감
        missRef.current += 1;
        if (missRef.current > 30) { lockRef.current = false; setLocked(false); trackRef.current = null; }
      }
      if (!lockRef.current) pick = pool.reduce((a, b) => (b.size > a.size ? b : a)); // 가장 크게(가까이) 보이는 사람
    }
    if (pick) { trackRef.current = pick.c; missRef.current = 0; }
    else if (!pool.length) { missRef.current += 1; if (missRef.current > 30) { trackRef.current = null; if (lockRef.current) { lockRef.current = false; setLocked(false); } } }

    const f: Frame | null = pick?.p ?? null;
    draw(f, cands.filter((x) => x.p !== f).map((x) => x.p), v.videoWidth || 640, v.videoHeight || 480);
    // 게임(랭킹) 모드에서는 종목이 정한 관절만 봅니다. 측정 모드에서는 부위 안에서 자동으로 고릅니다.
    const fx = rankingRef.current ? EX_OF(exRef.current) : null;
    const part = cPartRef.current;
    const sPool = fx
      ? SIGNALS.filter((s) => s.key === fx.sig)
      : SIGNALS.filter((s) => part === "auto" || s.group === part);

    // 그 부위의 관절이 하나라도 보이면 측정합니다 (상체만/하체만 나와도 동작)
    const ok = !!f && sPool.some((sg) => jointAngle(f!, sg.l) !== null || jointAngle(f!, sg.r) !== null);
    setPersonIn(ok);

    if (f && ok) {
      // 1) 관절별 각도 갱신 (좌우 평균 — 양팔/양다리 운동을 두 번 세지 않도록)
      // 1-1) 정면인지 측면인지 판별 (자동일 때만)
      const asp = (v.videoWidth || 640) / (v.videoHeight || 480);
      const vw = viewSelRef.current === "auto" ? viewFrom(viewRatio(f, asp), viewRef.current) : viewSelRef.current;
      if (vw !== viewRef.current) { viewRef.current = vw; setViewNow(vw); }

      sPool.forEach((sg) => {
        const sig = sigRef.current[sg.key];
        if (sg.l === sg.r) { feedSig(sig, jointAngle(f!, sg.l), null, decayOf(sg.min)); return; }
        if (vw === "side") {
          // 측면에서는 반대쪽이 가려지므로 카메라에 가까운 쪽만 씁니다
          feedSig(sig, jointAngle(f!, nearerSide(f!, sg.l, sg.r)), null, decayOf(sg.min));
        } else {
          feedSig(sig, jointAngle(f!, sg.l), jointAngle(f!, sg.r), decayOf(sg.min));
        }
      });

      // 2) 기준이 될 관절 — 랭킹 모드는 종목이 정한 관절로 고정
      driverRef.current = fx ? fx.sig : chooseDriver(sigRef.current, sPool.map((s) => s.key), driverRef.current);
      const dk = driverRef.current;
      const dSig = dk ? SIGNALS.find((s) => s.key === dk)! : null;
      const d = dk ? sigRef.current[dk] : null;
      setLive(d && dSig ? { name: dSig.name, l: Math.round(d.l), r: Math.round(d.r), diff: Math.round(Math.abs(d.l - d.r)), rom: Math.round(rangeOf(d)), single: dSig.l === dSig.r || viewRef.current === "side" } : null);

      // 3) 기준 관절이 한 번 왕복하면 1회 (굽혔다 펴든, 폈다 굽히든 동일)
      if (recRef.current) {
        JOINTS.forEach((j) => {
          const deg = jointAngle(f!, j.key);
          if (deg === null) return;
          const s = statsRef.current[j.key];
          s.min = Math.min(s.min, deg); s.max = Math.max(s.max, deg); s.last = deg;
        });
        const g = gRef.current, playing = gPhaseRef.current === "run";
        if (d && playing) {
          g.cmin = Math.min(g.cmin, d.v); g.cmax = Math.max(g.cmax, d.v);
          // 런지처럼 좌우가 다른 게 정상인 종목은 균형 점수를 매기지 않습니다
          if (viewRef.current === "front" && !(dSig && dSig.l === dSig.r) && (!fx || fx.balance)) {
            g.balAll += 1; if (Math.abs(d.l - d.r) <= 5) g.balOk += 1;   // 좌우 차이 5° 이내로 유지한 시간
          }
        }
        const counting = !gk || gk === "attack" || gk === "tempo";
        if (d && dk && counting && repTick(d, performance.now(), lastRepRef.current, fx ? fx.minRom : MIN_OF(dk))) {
          lastRepRef.current = performance.now();
          // 이번 한 번에 쓴 범위가 그동안 쓴 범위의 85% 이상이면 '끝까지' 1회
          const deep = g.cmax - g.cmin >= rangeOf(d) * 0.85;
          if (playing) { if (deep) g.full += 1; g.cmin = d.v; g.cmax = d.v; }
          if (gk === "tempo" && playing) {
            // 템포: 횟수 대신 박자에 얼마나 맞았는지 채점
            const T = tempoRef.current, tNow = performance.now();
            if (!deep) { beep(440, 70); setTempoView({ score: Math.max(0, T.score), grade: "shallow", off: 0, at: tNow }); }
            else {
              const r = gradeTempo(tNow, g.runAt, T.used);
              T.score += r.pts;
              if (r.grade === "perfect") T.perfect += 1;
              else if (r.grade === "good") T.good += 1;
              else if (r.grade === "double") T.extra += 1;
              beep(r.grade === "perfect" ? 1568 : r.grade === "good" ? 1175 : 392, 100);
              setTempoView({ score: Math.max(0, T.score), grade: r.grade, off: r.off, at: tNow });
            }
          }
          // 랭킹 모드는 끝까지 한 횟수만 셉니다 (반만 굽혀 빨리 하는 쪽이 이기지 않도록)
          else if (fx && playing && !deep) beep(440, 70);
          else {
            repRef.current.count += 1; setReps(repRef.current.count);
            if (playing) beep(deep ? 1320 : 880, deep ? 90 : 70);
          }
        }
      }
    } else setLive(null);
    if (gk === "hold" || gk === "target") setLive(null);   // 각도 표시는 이 게임들에선 방해만 됩니다

    // ── 버티기: 자세가 맞는 동안만 시간이 갑니다 ──
    if (gk === "hold" && playing0) {
      const hc = holdCheck(holdKeyRef.current, f, aspV);
      const H = holdRef.current;
      if (holdStep(H, hc.ok, performance.now())) endReqRef.current = true;
      setHoldView({ sec: Math.floor(H.ms / 100) / 10, brk: Math.min(1, H.brk / HOLD_BREAK_MS), ok: hc.ok, started: H.started, hint: hc.hint });
    }

    // ── 타겟 터치 ──
    if (gk === "target" && playing0) {
      const T = tgtRef.current, now = performance.now();
      if (f) {
        if (!T.cur && now >= T.wait) { const t = spawnTarget(f, tgtKeyRef.current, aspV, T.prev); if (t) { T.cur = t; T.at = now; } }
        if (T.cur && hitTarget(f, T.cur, aspV)) {
          T.hits += 1; T.rts.push(now - T.at); T.prev = T.cur; T.cur = null; T.wait = now + 150;
          setHits(T.hits); beep(1320, 80);
        }
      }
      if (T.cur && now - T.at > TGT_TIMEOUT) { T.prev = T.cur; T.cur = null; T.miss += 1; }
      const ctx = canvasRef.current?.getContext("2d");
      if (ctx && T.cur) {
        const cx = (1 - T.cur.X / aspV) * vw0, cy = T.cur.Y * vh0, rr = T.cur.r * vh0;
        const life = 1 - (now - T.at) / TGT_TIMEOUT;
        ctx.save();
        ctx.fillStyle = "rgba(250,204,21,.38)"; ctx.beginPath(); ctx.arc(cx, cy, rr, 0, Math.PI * 2); ctx.fill();
        ctx.lineWidth = Math.max(4, vw0 / 160); ctx.strokeStyle = "#facc15"; ctx.shadowColor = "#facc15"; ctx.shadowBlur = 14;
        ctx.beginPath(); ctx.arc(cx, cy, rr, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * life); ctx.stroke();
        ctx.fillStyle = "#fef08a"; ctx.beginPath(); ctx.arc(cx, cy, rr * 0.28, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
    }

    // ── 템포: 1초마다 메트로놈, 3초마다 높은 소리(박자) ──
    if (gk === "tempo" && playing0) {
      const T = tempoRef.current, el = performance.now() - gRef.current.runAt;
      const tick = Math.floor(el / 1000);
      if (tick !== T.tick && el < TEMPO_BEATS * TEMPO_PERIOD + 300) {
        T.tick = tick;
        const beat = tick % 3 === 0;
        beep(beat ? 1500 : 700, beat ? 130 : 60, beat ? 0.15 : 0.07);
      }
      const ph = el % TEMPO_PERIOD, word = ph < TEMPO_DOWN ? 0 : 1;
      if (word !== T.word) { T.word = word; setTempoWord(word); }
      if (tempoBarRef.current) tempoBarRef.current.style.width = `${(ph / TEMPO_PERIOD) * 100}%`;
    }

    // 양손 머리 위 감지: 양쪽 손목이 코보다 위에 있으면 카운트, 1초 유지 → 게임 시작
    if (gOnRef.current && (gPhaseRef.current === "idle" || gPhaseRef.current === "done")) {
      checkHandsUp(f ? [f] : cands.slice(0, 1).map((c) => c.p));
    }
    rafRef.current = requestAnimationFrame(loop);
  }, [draw]);

  /** 누군가 양손을 머리 위로 1초 들고 있으면 게임 시작 */
  function checkHandsUp(poses: Frame[]) {
    const up = poses.some(handsUpOf);
    if (!up) { if (handsUpRef.current) { handsUpRef.current = 0; setHandsUpPct(0); } return; }
    if (!handsUpRef.current) handsUpRef.current = Date.now();
    const pct = Math.min(100, Math.round(((Date.now() - handsUpRef.current) / 1000) * 100));
    setHandsUpPct(pct);
    if (pct >= 100) { handsUpRef.current = 0; setHandsUpPct(0); setClapTrigger((c) => c + 1); }
  }

  // 보행 분석은 자체 카메라를 쓰므로, 열 때 이 화면의 카메라를 끕니다 (휴대폰은 카메라 두 개를 동시에 못 씀)
  useEffect(() => {
    if (!(mode === "analyze" && (part === "gait" || part === "rom"))) return;
    cancelAnimationFrame(rafRef.current);
    const v = videoRef.current;
    (v?.srcObject as MediaStream | null)?.getTracks().forEach((t) => t.stop());
    if (v) v.srcObject = null;
    landmarkerRef.current?.close?.(); landmarkerRef.current = null;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    setFull(false); setStatus("idle"); recRef.current = false; setRecording(false);
  }, [mode, part]);

  async function startCamera() {
    setStatus("loading"); setErrMsg("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      const v = videoRef.current!;
      v.srcObject = stream;
      await v.play();
      const vision = await import("@mediapipe/tasks-vision");
      const files = await vision.FilesetResolver.forVisionTasks("/pose");
      landmarkerRef.current = await vision.PoseLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: "/pose/pose_landmarker_lite.task", delegate: "GPU" },
        runningMode: "VIDEO", numPoses: 4,
      }) as unknown as typeof landmarkerRef.current;
      setStatus("ready");
      rafRef.current = requestAnimationFrame(loop);
    } catch (e) {
      setStatus("error");
      const m = String((e as Error)?.name || e);
      setErrMsg(m.includes("NotAllowed") ? "카메라 사용이 거부되었습니다. 브라우저 설정에서 카메라를 허용해 주세요."
        : m.includes("NotFound") ? "카메라를 찾을 수 없습니다."
        : "카메라 또는 자세 인식을 시작하지 못했습니다. 크롬·사파리에서 다시 시도해 주세요.");
    }
  }

  function beep(freq: number, ms: number, vol = 0.09) {
    try {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ac = acRef.current ?? (acRef.current = new AC());
      if (ac.state === "suspended") ac.resume();
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = "sine"; o.frequency.value = freq; g.gain.value = vol;
      o.connect(g); g.connect(ac.destination);
      o.start();
      g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + ms / 1000);
      o.stop(ac.currentTime + ms / 1000);
    } catch { /* 소리를 막은 기기에서는 조용히 넘어갑니다 */ }
  }
  // 랭킹 모드는 게임 탭에서만. 종목·시간별로 순위표가 따로 쌓입니다.
  useEffect(() => { rankingRef.current = gOn && (game === "attack" || game === "tempo"); gameRef.current = game; }, [gOn, game]);
  useEffect(() => { ranksRef.current = ranks; }, [ranks]);

  /** 순위표 새로 읽기. 서버가 되면 서버 기준, 안 되면 이 기기 저장 기준 */
  const loadRanks = useCallback(async (id: string, d: number) => {
    const local = readRanks(id, d);
    setRanks(local); setRankSrc("local");
    const server = await fetchTop(id, d);
    if (!server || boardRef.current?.id !== id) return;   // 그사이 다른 순위표로 바꿨으면 버립니다
    setRanks(server); setRankSrc("server");
    writeRanks(id, d, server);   // 서버가 끊겼을 때 보여줄 캐시
  }, []);
  useEffect(() => { if (board) void loadRanks(board.id, board.dur); else setRanks([]); }, [board?.id, board?.dur, loadRanks]);

  function startGame() {
    if (status !== "ready") return;
    statsRef.current = newStats();
    repRef.current = { down: false, count: 0, depth: 999 };
    lastRepRef.current = 0;
    gRef.current = { startAt: performance.now() + 3000, endAt: 0, full: 0, balOk: 0, balAll: 0, cmin: 999, cmax: -999, runAt: 0, grace: 0 };
    setReps(0); setResult(null); setBasis(null); setViewUsed(null); setGRes(null); setXRes(null);
    setNickOpen(false);
    holdRef.current = newHold(0); tgtRef.current = newTgt(); tempoRef.current = newTempo(); duelRef.current = [newDuelP(), newDuelP()];
    setHoldView(HOLD0); setHits(0); setTempoView(null); setTempoWord(0); setDuelView(DUEL0); endReqRef.current = false;
    setLeft(3); setGPhase("ready"); gPhaseRef.current = "ready";
    beep(660, 120);
  }
  /** 타임 어택 외 게임의 결과. 순위표가 있으면 3위 안에 들었는지도 봅니다 */
  function finishOther(gk: GameKind) {
    const b = boardRef.current;
    track("mc", "u");
    if (gk === "duel") {
      const [A, B] = duelRef.current;
      const win = A.count === B.count ? "무승부" : A.count > B.count ? "왼쪽 승리" : "오른쪽 승리";
      setXRes({
        title: `2인 대결 · ${EX_OF(exRef.current).name} ${dur}초`, score: win, isBest: false,
        tiles: [{ n: "왼쪽 (파랑)", v: `${A.count}회` }, { n: "오른쪽 (주황)", v: `${B.count}회` }, { n: "차이", v: `${Math.abs(A.count - B.count)}회` }],
        note: "끝까지 한 횟수만 셉니다. 반만 하면 낮은 소리가 나고 세지 않습니다.",
      });
      beep(880, 160); setTimeout(() => beep(1100, 160), 170); setTimeout(() => beep(1320, 260), 340);
      return;
    }
    let score = 0, tiles: { n: string; v: string }[] = [], note = "";
    if (gk === "hold") {
      const H = holdRef.current;
      score = Math.floor(H.ms / 1000);
      const wob = H.brk > 0 ? Math.max(0, H.wobble - 1) : H.wobble;
      tiles = [{ n: "버틴 시간", v: `${(H.ms / 1000).toFixed(1)}초` }, { n: "흔들렸다 회복", v: `${wob}번` }];
      note = !H.started
        ? "자세를 잡지 못해 기록이 없습니다. 화면 안에 몸 전체가 보이는지 확인하고 다시 해 보세요."
        : `자세가 ${HOLD_BREAK_MS / 1000}초 넘게 무너지면 끝납니다. 흔들린 시간은 기록에서 뺍니다.`;
    } else if (gk === "target") {
      const T = tgtRef.current;
      score = T.hits;
      const avg = T.rts.length ? T.rts.reduce((a, x) => a + x, 0) / T.rts.length / 1000 : 0;
      tiles = [{ n: "맞힌 표적", v: `${T.hits}개` }, { n: "평균 반응", v: T.rts.length ? `${avg.toFixed(2)}초` : "—" }, { n: "놓친 표적", v: `${T.miss}개` }];
      note = `표적이 뜨고 ${TGT_TIMEOUT / 1000}초 안에 못 맞히면 다른 곳에 새로 뜹니다.`;
    } else if (gk === "tempo") {
      const T = tempoRef.current;
      score = Math.max(0, T.score);
      tiles = [
        { n: "점수", v: `${score} / ${TEMPO_MAX}` }, { n: "퍼펙트", v: `${T.perfect}번` },
        { n: "굿", v: `${T.good}번` }, { n: "놓친 박자", v: `${TEMPO_BEATS - T.perfect - T.good}번` },
      ];
      note = `퍼펙트 2점 · 굿 1점. 한 박자에 두 번 하면 -1점${T.extra ? ` (이번에 ${T.extra}번)` : ""}.`;
    }
    const pos = b ? rankPos(ranksRef.current, score) : -1;
    setXRes({ title: `${b?.label ?? ""} 결과`, score: `${score}${b?.unit ?? ""}`, isBest: pos === 0, tiles, note });
    if (pos >= 0) {
      setNickPos(pos); setNickReps(score); setNick(""); setNickOpen(true);
      beep(880, 160); setTimeout(() => beep(1100, 160), 170); setTimeout(() => beep(1320, 260), 340);
    } else { beep(880, 160); setTimeout(() => beep(1100, 220), 180); }
  }

  function finishGame() {
    recRef.current = false;
    gPhaseRef.current = "done"; setGPhase("done");
    if (gameRef.current !== "attack") { finishOther(gameRef.current); return; }
    const g = gRef.current, n = repRef.current.count;
    const list = ranksRef.current;
    const pos = rankPos(list, n);
    const dkNow = driverRef.current;
    setGRes({
      reps: n, full: g.full,
      balance: viewRef.current === "front" && g.balAll > 30 ? Math.round((g.balOk / g.balAll) * 100) : null,
      best: list[0]?.reps ?? 0, isBest: pos === 0, view: viewRef.current,
      rom: dkNow ? Math.round(rangeOf(sigRef.current[dkNow])) : 0,
      minRom: EX_OF(exRef.current).minRom,
    });
    const dk = driverRef.current;
    setResult(statsRef.current);
    setBasis(dk ? SIGNALS.find((x) => x.key === dk)!.name : null);
    setViewUsed(viewRef.current);
    track("mc", "u");
    if (pos >= 0) {
      setNickPos(pos); setNickReps(n); setNick(""); setNickOpen(true);
      beep(880, 160); setTimeout(() => beep(1100, 160), 170); setTimeout(() => beep(1320, 260), 340);
    } else {
      beep(880, 160); setTimeout(() => beep(1100, 220), 180);
    }
  }
  /** 순위표에 이름 올리기. 서버에 올리고 다시 읽어옵니다 */
  async function saveNick() {
    if (nickBusy) return;
    const name = (nick.trim() || "익명").slice(0, 8);
    const b = boardRef.current;
    if (!b) { setNickOpen(false); return; }
    setNickBusy(true);
    // 서버가 안 되더라도 이 기기에는 남도록 먼저 기록
    const local = insertRank(readRanks(b.id, b.dur), nickPos, { name, reps: nickReps, at: Date.now() });
    writeRanks(b.id, b.dur, local);
    setRanks(local);
    const ok = await addRank(b.id, b.dur, name, nickReps);
    if (ok) await loadRanks(b.id, b.dur);   // 다른 기기 기록까지 반영된 순위로 갱신
    setNickBusy(false); setNickOpen(false);
    track("mc", "s");
  }
  function stopGame() {
    recRef.current = false; endReqRef.current = false;
    gPhaseRef.current = "idle"; setGPhase("idle"); setLeft(0); setGRes(null); setXRes(null);
  }

  function startRec() {
    statsRef.current = newStats();
    repRef.current = { down: false, count: 0, depth: 999 };
    lastRepRef.current = 0;
    // 버튼을 누르기 전 움직임이 가동 범위를 부풀려 놓으므로 여기서 다시 잡습니다
    sigRef.current = newSigs(); driverRef.current = null;
    setReps(0); setResult(null); setBasis(null); setViewUsed(null); setRecording(true); recRef.current = true;
  }
  function stopRec() {
    recRef.current = false; setRecording(false);
    setResult(statsRef.current);
    const dk = driverRef.current;
    setBasis(dk ? SIGNALS.find((s) => s.key === dk)!.name : null);
    setViewUsed(viewRef.current);
    track("mc", "u");
  }
  useEffect(() => {
    if (gPhase !== "ready" && gPhase !== "run") return;
    let shown = -1;
    const id = setInterval(() => {
      const now = performance.now(), g = gRef.current;
      if (gPhaseRef.current === "ready") {
        const sLeft = Math.ceil((g.startAt - now) / 1000);
        if (sLeft <= 0) {
          const gk = gameRef.current;
          g.runAt = now; g.cmin = 999; g.cmax = -999;
          g.endAt = gk === "hold" ? Infinity : now + gDur * 1000;
          g.grace = gk === "tempo" ? 700 : 0;   // 마지막 박자(30초 정각)에 올라온 것까지 받기
          // 시작 직전 동작(머리 위로 손 들기 등)이 가동 범위를 부풀려 놓으므로 여기서 다시 잡습니다
          sigRef.current = newSigs(); driverRef.current = null; lastRepRef.current = 0;
          holdRef.current = newHold(now); tgtRef.current = newTgt(); tempoRef.current = newTempo(); duelRef.current = [newDuelP(), newDuelP()];
          recRef.current = true; gPhaseRef.current = "run"; setGPhase("run"); setLeft(gDur); beep(1000, 220);
        } else if (sLeft !== shown) { shown = sLeft; setLeft(sLeft); beep(660, 110); }
      } else {
        if (endReqRef.current) { endReqRef.current = false; finishGame(); return; }
        if (gameRef.current === "hold") return;   // 버티기는 시간 제한이 없습니다
        const sLeft = Math.max(0, Math.ceil((g.endAt - now) / 1000));
        if (sLeft !== shown) {
          shown = sLeft; setLeft(sLeft);
          if (sLeft > 0 && sLeft <= 3 && gameRef.current !== "tempo") beep(660, 110);   // 템포는 메트로놈과 겹치지 않게
        }
        if (now >= g.endAt + g.grace) finishGame();
      }
    }, 100);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gPhase, gDur]);

  useEffect(() => { gOnRef.current = gOn; }, [gOn]);
  useEffect(() => { if (clapTrigger > 0 && (gPhase === "idle" || gPhase === "done")) startGame(); }, [clapTrigger]);

  function resetAll() {
    setResult(null); setReps(0); setBasis(null); setViewUsed(null);
    statsRef.current = newStats(); repRef.current = { down: false, count: 0, depth: 999 };
    sigRef.current = newSigs(); driverRef.current = null; lastRepRef.current = 0;
  }

  const rom = (k: string) => { const s = result?.[k]; return s && s.max > -999 ? Math.round(s.max - s.min) : 0; };
  const moved = result ? JOINTS.map((j) => ({ ...j, rom: rom(j.key) })).sort((a, b) => b.rom - a.rom) : [];

  function saveResult() {
    if (!result) return;
    const lines = [
      "[모션 메카닉 · 횟수 체크]",
      `측정일: ${new Date().toLocaleString("ko-KR")}`,
      `부위: ${COUNT_PARTS.find((p) => p.key === cPart)?.name} · 시점: ${viewUsed === "side" ? "측면" : "정면"}`,
      `반복 횟수: ${reps}회${basis ? ` (기준 관절: ${basis})` : ""}`,
      "",
      "관절별 움직임 범위",
      ...moved.map((m) => `${m.name}: ${m.rom}°`),
      "",
      ...(viewUsed === "side"
        ? ["좌우 차이: 측면 측정이라 비교하지 않았습니다 (각도는 카메라에 가까운 쪽 기준)"]
        : ["좌우 차이", ...PAIRS.map(([n, l, r]) => `${n}: ${Math.abs(rom(l) - rom(r))}° (왼 ${rom(l)}° / 오른 ${rom(r)}°)`)]),
      "",
      "※ 카메라 추정값으로 몇 도 오차가 있으며, 의학적 진단이 아닙니다.",
    ].join("\n");
    const blob = new Blob([lines], { type: "text/plain;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `motion-${new Date().toISOString().slice(0, 10)}.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    track("mc", "s");
  }

  return (
    <div style={{ minHeight: "100dvh", background: "#f8fafc", fontFamily: "'Noto Sans KR', sans-serif", color: "#0f172a" }}>
      <header style={{ padding: "16px 16px 12px", display: "flex", alignItems: "center", gap: 10, maxWidth: 980, margin: "0 auto" }}>
        <div style={{ width: 46, height: 46, background: "#1e3a5f", borderRadius: 12, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}><Activity size={24} color="#86efac" /></div>
        <div>
          <p style={{ color: "#2563eb", fontSize: 10, fontWeight: 800, margin: "0 0 2px", letterSpacing: "0.12em" }}>FIT STEP</p>
          <h1 style={{ fontSize: 16, fontWeight: 700, margin: 0, display: "flex", alignItems: "center", gap: 7 }}>
            모션 메카닉
            {pro && <span style={{ background: "#1e3a5f", color: "#86efac", fontSize: 10.5, fontWeight: 800, borderRadius: 20, padding: "3px 9px", letterSpacing: "0.02em" }}>전문가용</span>}
          </h1>
        </div>
      </header>

      <main style={{ maxWidth: 980, margin: "0 auto", padding: "0 16px 120px", display: "flex", flexDirection: "column", gap: 14 }}>
        {pro && (
          <div style={{ display: "flex", gap: 8 }}>
            {([["count", "횟수 체크", Repeat], ["analyze", "자세 분석", ScanLine]] as const).map(([k, label, Icon]) => {
              const on = mode === k;
              return (
                <button key={k} onClick={() => setMode(k)} style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 7, padding: "13px 10px", borderRadius: 12, cursor: "pointer", fontSize: 15, fontWeight: 700, border: `1px solid ${on ? "#2563eb" : "#e2e8f0"}`, background: on ? "#eff6ff" : "#fff", color: on ? "#2563eb" : "#64748b" }}>
                  <Icon size={16} /> {label}
                </button>
              );
            })}
          </div>
        )}

        {mode === "count" && (
          <div style={{ display: "flex", gap: 8 }}>
            {([[false, "측정", ScanLine], [true, "게임", Timer]] as const).map(([k, label, Icon]) => {
              const on = gOn === k;
              return (
                <button key={String(k)} onClick={() => { stopGame(); setGOn(k); }} style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 7, padding: "11px 10px", borderRadius: 11, cursor: "pointer", fontSize: 14, fontWeight: 700, border: `1px solid ${on ? "#2563eb" : "#e2e8f0"}`, background: on ? "#eff6ff" : "#fff", color: on ? "#2563eb" : "#64748b" }}>
                  <Icon size={15} /> {label}
                </button>
              );
            })}
          </div>
        )}

        {mode === "count" && gOn && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(5, minmax(0, 1fr))", gap: 6 }}>
            {GAMES.map((gm) => {
              const on = game === gm.key;
              return (
                <button key={gm.key} disabled={gPhase === "ready" || gPhase === "run"}
                  onClick={() => {
                    setGame(gm.key); gameRef.current = gm.key; setGRes(null); setXRes(null);
                    if (gm.key === "hold") { const hv = HOLD_OF(holdKeyRef.current).view; setViewSel(hv); viewSelRef.current = hv; viewRef.current = hv; setViewNow(hv); }
                    else { const ev = EX_OF(exRef.current).view; setViewSel(ev); viewSelRef.current = ev; viewRef.current = ev; setViewNow(ev); }
                  }}
                  style={{ padding: "10px 2px", borderRadius: 11, cursor: gPhase === "run" ? "not-allowed" : "pointer", fontSize: 12.5, fontWeight: 800, lineHeight: 1.3, wordBreak: "keep-all", border: `1px solid ${on ? "#2563eb" : "#e2e8f0"}`, background: on ? "#2563eb" : "#fff", color: on ? "#fff" : "#475569" }}>
                  {gm.name}
                </button>
              );
            })}
          </div>
        )}

        {mode === "count" && gOn && game === "hold" && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 8 }}>
            {HOLDS.map((h) => {
              const on = holdKey === h.key;
              return (
                <button key={h.key} disabled={gPhase === "ready" || gPhase === "run"}
                  onClick={() => { setHoldKey(h.key); holdKeyRef.current = h.key; setViewSel(h.view); viewSelRef.current = h.view; viewRef.current = h.view; setViewNow(h.view); setXRes(null); }}
                  style={{ textAlign: "left", padding: "12px 12px", borderRadius: 12, cursor: "pointer", border: `1px solid ${on ? "#2563eb" : "#e2e8f0"}`, background: on ? "#eff6ff" : "#fff" }}>
                  <b style={{ display: "block", fontSize: 14, color: on ? "#2563eb" : "#0f172a", wordBreak: "keep-all" }}>{h.name}</b>
                  <span style={{ fontSize: 11, color: "#64748b" }}>{h.view === "side" ? "측면" : "정면"}</span>
                </button>
              );
            })}
          </div>
        )}

        {mode === "count" && gOn && game === "target" && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 8 }}>
            {TGTS.map((t) => {
              const on = tgtKey === t.key;
              return (
                <button key={t.key} disabled={gPhase === "ready" || gPhase === "run"}
                  onClick={() => { setTgtKey(t.key); tgtKeyRef.current = t.key; setXRes(null); }}
                  style={{ textAlign: "left", padding: "12px 14px", borderRadius: 12, cursor: "pointer", border: `1px solid ${on ? "#2563eb" : "#e2e8f0"}`, background: on ? "#eff6ff" : "#fff" }}>
                  <b style={{ display: "block", fontSize: 14.5, color: on ? "#2563eb" : "#0f172a" }}>{t.name}</b>
                  <span style={{ fontSize: 11, color: "#64748b" }}>{t.key === "tgt_upper" ? "상체 · 정면" : "전신 · 정면"}</span>
                </button>
              );
            })}
          </div>
        )}

        {mode === "count" && gOn && (game === "attack" || game === "tempo" || game === "duel") && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 8 }}>
            {EXERCISES.map((e) => {
              const on = ex === e.key;
              return (
                <button key={e.key} disabled={gPhase === "ready" || gPhase === "run"}
                  onClick={() => {
                    setEx(e.key); exRef.current = e.key;
                    sigRef.current = newSigs(); driverRef.current = null;
                    setViewSel(e.view); viewSelRef.current = e.view; viewRef.current = e.view; setViewNow(e.view);
                    setGRes(null); setXRes(null);
                  }}
                  style={{ textAlign: "left", padding: "12px 14px", borderRadius: 12, cursor: gPhase === "run" ? "not-allowed" : "pointer", border: `1px solid ${on ? "#2563eb" : "#e2e8f0"}`, background: on ? "#eff6ff" : "#fff" }}>
                  <b style={{ display: "block", fontSize: 14.5, color: on ? "#2563eb" : "#0f172a" }}>{e.name}</b>
                  <span style={{ fontSize: 11, color: "#64748b" }}>{e.group === "lower" ? "하체" : "상체"} · {e.view === "side" ? "측면" : "정면"}</span>
                </button>
              );
            })}
          </div>
        )}

        {mode === "count" && gOn && (
          <div style={{ ...card, padding: "11px 14px", display: "flex", gap: 8, alignItems: "flex-start", background: "#f8fafc" }}>
            <ScanLine size={15} color="#64748b" style={{ flexShrink: 0, marginTop: 2 }} />
            <p style={{ fontSize: 12.5, color: "#475569", lineHeight: 1.7, margin: 0 }}>
              {game === "attack" && <><b>{EX_OF(ex).name}</b> — {EX_OF(ex).tip}. 기준 관절은 <b>{SIGNALS.find((s) => s.key === EX_OF(ex).sig)!.name}</b>으로 고정됩니다.</>}
              {game === "tempo" && <><b>템포 {EX_OF(ex).name}</b> — 3초에 한 번 높은 &lsquo;삑&rsquo;이 박자입니다. <b>{TEMPO_WORDS[ex][0]} 2초 → {TEMPO_WORDS[ex][1]} 1초</b>, 다 {TEMPO_WORDS[ex][1] === "일어나" ? "일어난" : "올라온"} 순간이 높은 소리에 맞으면 퍼펙트(2점), 조금 어긋나면 굿(1점). 30초 동안 박자 10번, 최고 20점. 한 박자에 두 번 하면 -1점.</>}
              {game === "duel" && <><b>2인 대결 · {EX_OF(ex).name}</b> — 두 사람이 화면 <b>왼쪽·오른쪽</b>에 나란히 서세요. 가운데 점선이 경계입니다. 왼쪽은 파랑, 오른쪽은 주황으로 표시되고 각자 끝까지 한 횟수만 셉니다. 순위표 없이 승부만 냅니다.</>}
              {game === "hold" && <><b>{HOLD_OF(holdKey).name}</b> — {HOLD_OF(holdKey).tip}. 자세가 맞을 때만 시간이 가고, {HOLD_BREAK_MS / 1000}초 넘게 무너지면 끝납니다. 시간 제한은 없습니다.</>}
              {game === "target" && <><b>{TGT_OF(tgtKey).name}</b> — {TGT_OF(tgtKey).tip}. 30초 동안 맞힌 개수로 겨룹니다. {TGT_TIMEOUT / 1000}초 안에 못 맞히면 다른 곳에 새로 뜹니다.</>}
            </p>
          </div>
        )}

        {mode === "count" && !gOn && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 }}>
            {COUNT_PARTS.map((pt) => {
              const on = cPart === pt.key;
              return (
                <button key={pt.key} onClick={() => { setCPart(pt.key); cPartRef.current = pt.key; sigRef.current = newSigs(); driverRef.current = null; }} style={{ textAlign: "center", padding: "12px 8px", borderRadius: 12, cursor: "pointer", border: `1px solid ${on ? "#2563eb" : "#e2e8f0"}`, background: on ? "#eff6ff" : "#fff" }}>
                  <b style={{ display: "block", fontSize: 15, color: on ? "#2563eb" : "#0f172a" }}>{pt.name}</b>
                  <span style={{ fontSize: 11, color: "#64748b" }}>{pt.desc}</span>
                </button>
              );
            })}
          </div>
        )}

        {mode === "count" && (
          <div style={{ ...card, padding: "12px 14px", display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <b style={{ fontSize: 13.5 }}>촬영 시점</b>
            <div style={{ display: "flex", gap: 6 }}>
              {([["auto", "자동"], ["front", "정면"], ["side", "측면"]] as const).map(([k, label]) => {
                const on = viewSel === k;
                return (
                  <button key={k} onClick={() => { setViewSel(k); viewSelRef.current = k; if (k !== "auto") { viewRef.current = k; setViewNow(k); } }}
                    style={{ padding: "7px 14px", borderRadius: 9, cursor: "pointer", fontSize: 13, fontWeight: 700, border: `1px solid ${on ? "#2563eb" : "#e2e8f0"}`, background: on ? "#eff6ff" : "#fff", color: on ? "#2563eb" : "#64748b" }}>
                    {label}
                  </button>
                );
              })}
            </div>
            <span style={{ fontSize: 12.5, color: "#475569", marginLeft: "auto" }}>
              {viewSel === "auto" ? `지금 ${viewNow === "front" ? "정면" : "측면"}으로 인식 중` : `${viewNow === "front" ? "정면" : "측면"}으로 고정`}
            </span>
            <p style={{ fontSize: 12, color: "#64748b", lineHeight: 1.7, margin: 0, width: "100%" }}>
              {viewNow === "front"
                ? "정면: 좌우 차이를 볼 수 있습니다. 대신 앞뒤로 굽히는 깊이(스쿼트 깊이·힙힌지)는 납작하게 보여 각도가 실제보다 작게 나옵니다."
                : "측면: 굽히는 깊이가 정확합니다. 대신 반대쪽 팔다리가 가려져 좌우 비교는 할 수 없어, 카메라에 가까운 쪽만 측정합니다."}
            </p>
          </div>
        )}

        {mode === "analyze" && (
          <>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 8 }}>
              {PARTS.map((pt) => {
                const on = part === pt.key;
                return (
                  <button key={pt.key} onClick={() => setPart(pt.key)} style={{ textAlign: "left", padding: "12px 14px", borderRadius: 12, cursor: "pointer", border: `1px solid ${on ? "#2563eb" : "#e2e8f0"}`, background: on ? "#eff6ff" : "#fff" }}>
                    <b style={{ display: "block", fontSize: 14, color: on ? "#2563eb" : "#0f172a" }}>{pt.name}</b>
                    <span style={{ fontSize: 11.5, color: "#64748b" }}>{pt.desc}</span>
                  </button>
                );
              })}
            </div>
            {part !== "gait" && part !== "rom" && <div style={{ ...card, display: "flex", gap: 12, alignItems: "flex-start", background: "#f8fafc", borderStyle: "dashed" }}>
              <Wrench size={18} color="#64748b" style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                <b style={{ fontSize: 14, display: "block", marginBottom: 4 }}>{PARTS.find((x) => x.key === part)?.name} 분석 — 준비 중</b>
                <p style={{ fontSize: 13, color: "#475569", lineHeight: 1.7, margin: 0 }}>
                  어떤 항목을 어떤 기준으로 볼지 함께 정한 뒤 추가합니다. 아래 카메라로 관절 위치는 지금도 확인할 수 있습니다.
                </p>
              </div>
            </div>}
            {part === "gait" && <GaitAnalysis />}
            {part === "rom" && <RomCheck />}
          </>
        )}

        {!(mode === "analyze" && (part === "gait" || part === "rom")) && <div
          ref={stageRef}
          onPointerDown={onStageTap}
          style={full
            ? { position: "fixed", inset: 0, zIndex: 50, background: "#000", borderRadius: 0, overflow: "hidden" }
            : { position: "relative", background: "#0f172a", borderRadius: 16, overflow: "hidden", aspectRatio: "4 / 3" }}
        >
          <video ref={videoRef} playsInline muted style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: full ? "contain" : "cover", transform: "scaleX(-1)" }} />
          <canvas ref={canvasRef} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: full ? "contain" : "cover" }} />

          {status !== "ready" && (
            <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 12, padding: 20, textAlign: "center", color: "#e2e8f0" }}>
              <Camera size={34} color="#64748b" />
              {status === "loading" ? <p style={{ fontSize: 14 }}>카메라와 자세 인식을 준비하고 있습니다…</p> : status === "error" ? (
                <>
                  <p style={{ fontSize: 14, color: "#fca5a5", lineHeight: 1.7 }}>{errMsg}</p>
                  <button onClick={startCamera} style={{ background: "#2563eb", color: "#fff", border: "none", borderRadius: 10, padding: "12px 20px", fontSize: 15, fontWeight: 700, cursor: "pointer" }}>다시 시도</button>
                </>
              ) : (
                <>
                  <p style={{ fontSize: 14, lineHeight: 1.7 }}>정면에서 전신이 보이도록 카메라를 놓고 시작하세요.<br />영상은 이 기기 안에서만 처리되고 전송되지 않습니다.</p>
                  <button onClick={startCameraFull} style={{ background: "#2563eb", color: "#fff", border: "none", borderRadius: 10, padding: "14px 24px", fontSize: 16, fontWeight: 700, cursor: "pointer" }}>카메라 켜기</button>
                  <p style={{ fontSize: 12, color: "#94a3b8", margin: 0 }}>바로 전체화면으로 열립니다. 설정을 바꾸려면 오른쪽 위 ‘작게’를 누르세요.</p>
                </>
              )}
            </div>
          )}

          {status === "ready" && (
            <>
              <div style={{ position: "absolute", top: "calc(10px + env(safe-area-inset-top, 0px))", left: 10, right: full ? 90 : 10, display: gOn && mode === "count" && (gPhase === "ready" || gPhase === "run") ? "none" : "flex", gap: 8, alignItems: "flex-start", flexWrap: "wrap" }}>
                {mode === "analyze" && <span style={{ background: "rgba(37,99,235,.9)", color: "#fff", fontSize: 12, fontWeight: 700, borderRadius: 20, padding: "4px 10px" }}>{PARTS.find((x) => x.key === part)?.name} 보기</span>}
                {mode === "count" && <span style={{ background: "rgba(15,23,42,.8)", color: "#fff", fontSize: 12, fontWeight: 700, borderRadius: 20, padding: "4px 10px" }}>{viewNow === "front" ? "정면" : "측면"}{viewSel === "auto" ? " 자동" : " 고정"}</span>}
                {mode === "count" && live && <span style={{ background: "rgba(37,99,235,.9)", color: "#fff", fontSize: 12, fontWeight: 700, borderRadius: 20, padding: "4px 10px" }}>기준 {live.name} · 범위 {live.rom}°</span>}
                {recording && <span style={{ background: "#dc2626", color: "#fff", fontSize: 12, fontWeight: 700, borderRadius: 20, padding: "4px 10px" }}>● 측정 중</span>}
                {people > 1 && <span style={{ background: "rgba(15,23,42,.8)", color: "#fff", fontSize: 12, fontWeight: 700, borderRadius: 20, padding: "4px 10px" }}>{people}명 인식 · {locked ? "지정한 사람 측정" : "가까운 사람 측정"}</span>}
                {locked && <button onClick={autoSelect} style={{ background: "rgba(37,99,235,.92)", color: "#fff", border: "none", fontSize: 12, fontWeight: 700, borderRadius: 20, padding: "5px 11px", cursor: "pointer" }}>자동 선택으로</button>}
                {!personIn && <span style={{ background: "rgba(234,88,12,.9)", color: "#fff", fontSize: 12, fontWeight: 700, borderRadius: 20, padding: "4px 10px" }}>화면 안에 {cPart === "upper" ? "상체" : cPart === "lower" ? "하체" : "전신"}가 보이게 서 주세요</span>}
              </div>
              {full && (
                <button
                  onClick={toggleFull}
                  aria-label="화면 작게"
                  style={{ position: "absolute", top: "calc(10px + env(safe-area-inset-top, 0px))", right: 10, display: "flex", alignItems: "center", gap: 5, background: "rgba(15,23,42,.85)", border: "1px solid rgba(255,255,255,.2)", borderRadius: 10, padding: "9px 14px", color: "#fff", fontSize: 13, fontWeight: 700, cursor: "pointer" }}
                >
                  <Minimize2 size={15} /> 작게
                </button>
              )}

              {mode === "count" && !gOn && recording && (
                <div style={{ position: "absolute", inset: 0, display: "flex", justifyContent: "center", pointerEvents: "none" }}>
                  <div style={{ position: "absolute", top: "24%", textAlign: "center", color: "#fff", textShadow: "0 3px 18px rgba(0,0,0,.7)" }}>
                    <div style={{ fontSize: "min(24vw, 150px)", fontWeight: 800, lineHeight: 1, fontVariantNumeric: "tabular-nums" }}>{reps}</div>
                    <div style={{ fontSize: "min(6vw, 28px)", fontWeight: 700, opacity: 0.92 }}>회</div>
                  </div>
                </div>
              )}

              {mode === "count" && gOn && (gPhase === "idle" || gPhase === "done") && handsUpPct > 0 && (
                <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", pointerEvents: "none", gap: 12 }}>
                  <div style={{ fontSize: "min(14vw, 64px)" }}>🙌</div>
                  <div style={{ width: "min(40vw, 160px)", height: 8, background: "rgba(255,255,255,.3)", borderRadius: 4, overflow: "hidden" }}>
                    <div style={{ height: "100%", width: `${handsUpPct}%`, background: "#4ade80", borderRadius: 4, transition: "width 0.1s" }} />
                  </div>
                  <span style={{ color: "#fff", fontSize: 14, fontWeight: 700, textShadow: "0 2px 8px rgba(0,0,0,.7)" }}>손 유지 중…</span>
                </div>
              )}

              {mode === "count" && gOn && game === "duel" && (gPhase === "idle" || gPhase === "done") && (
                <div style={{ position: "absolute", top: "40%", left: 0, right: 0, display: "flex", pointerEvents: "none" }}>
                  {([[duelView.inA, "왼쪽", "#60a5fa"], [duelView.inB, "오른쪽", "#fb923c"]] as const).map(([here, label, color]) => (
                    <div key={label} style={{ flex: 1, textAlign: "center" }}>
                      <span style={{ background: here ? color : "rgba(15,23,42,.8)", color: "#fff", fontSize: 14, fontWeight: 800, borderRadius: 20, padding: "6px 14px" }}>{here ? `${label} 준비 완료` : `${label}에 서 주세요`}</span>
                    </div>
                  ))}
                </div>
              )}

              {mode === "count" && gOn && (gPhase === "ready" || gPhase === "run") && (
                <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", pointerEvents: "none" }}>
                  {gPhase === "ready" ? (
                    <div style={{ fontSize: "min(28vw, 180px)", fontWeight: 800, color: "#fff", textShadow: "0 4px 24px rgba(0,0,0,.6)" }}>{left}</div>
                  ) : (
                    <>
                      {game === "attack" && (
                        <div style={{ position: "absolute", top: "26%", textAlign: "center", color: "#fff", textShadow: "0 3px 18px rgba(0,0,0,.65)" }}>
                          <div style={{ fontSize: "min(22vw, 140px)", fontWeight: 800, lineHeight: 1, fontVariantNumeric: "tabular-nums" }}>{reps}</div>
                        </div>
                      )}

                      {game === "tempo" && (
                        <div style={{ position: "absolute", top: "14%", left: 16, right: 16, display: "flex", flexDirection: "column", alignItems: "center", gap: 10, color: "#fff", textShadow: "0 3px 18px rgba(0,0,0,.7)" }}>
                          <div style={{ fontSize: "min(20vw, 120px)", fontWeight: 900, lineHeight: 1, fontVariantNumeric: "tabular-nums" }}>{tempoView?.score ?? 0}<span style={{ fontSize: "0.3em", fontWeight: 700 }}>점</span></div>
                          <div style={{ fontSize: "min(11vw, 60px)", fontWeight: 900, color: tempoWord === 0 ? "#93c5fd" : "#fde047" }}>{TEMPO_WORDS[ex][tempoWord]}</div>
                          <div style={{ width: "min(70vw, 420px)", height: 14, borderRadius: 7, background: "rgba(255,255,255,.25)", overflow: "hidden", position: "relative" }}>
                            <div style={{ position: "absolute", left: `${(TEMPO_DOWN / TEMPO_PERIOD) * 100}%`, top: 0, bottom: 0, width: 3, background: "rgba(255,255,255,.8)" }} />
                            <div ref={tempoBarRef} style={{ height: "100%", width: "0%", background: tempoWord === 0 ? "#60a5fa" : "#facc15" }} />
                          </div>
                          {tempoView && performance.now() - tempoView.at < 1200 && (
                            <div style={{ fontSize: "min(9vw, 48px)", fontWeight: 900, color: tempoView.grade === "perfect" ? "#4ade80" : tempoView.grade === "good" ? "#fde047" : "#fca5a5" }}>
                              {tempoView.grade === "perfect" ? "PERFECT" : tempoView.grade === "good" ? `GOOD ${tempoView.off < 0 ? "빨라요" : "늦어요"}` : tempoView.grade === "double" ? "박자에 한 번만! -1" : tempoView.grade === "shallow" ? "끝까지!" : tempoView.off < 0 ? "너무 빨라요" : "너무 늦어요"}
                            </div>
                          )}
                        </div>
                      )}

                      {game === "target" && (
                        <div style={{ position: "absolute", top: "calc(10px + env(safe-area-inset-top, 0px))", left: 14, color: "#fde047", textShadow: "0 3px 18px rgba(0,0,0,.8)", lineHeight: 1 }}>
                          <div style={{ fontSize: "min(16vw, 96px)", fontWeight: 900, fontVariantNumeric: "tabular-nums" }}>{hits}</div>
                          <div style={{ fontSize: "min(5vw, 24px)", fontWeight: 700, marginTop: -4 }}>개</div>
                        </div>
                      )}

                      {game === "hold" && (
                        <div style={{ position: "absolute", top: "18%", left: 16, right: 16, display: "flex", flexDirection: "column", alignItems: "center", gap: 10, color: "#fff", textShadow: "0 3px 18px rgba(0,0,0,.7)" }}>
                          <div style={{ fontSize: "min(24vw, 150px)", fontWeight: 900, lineHeight: 1, fontVariantNumeric: "tabular-nums", color: holdView.ok ? "#fff" : "#fca5a5" }}>
                            {holdView.sec.toFixed(1)}<span style={{ fontSize: "0.28em", fontWeight: 700 }}>초</span>
                          </div>
                          <div style={{ fontSize: "min(7vw, 34px)", fontWeight: 800, color: holdView.ok ? "#4ade80" : "#fca5a5", textAlign: "center", wordBreak: "keep-all" }}>
                            {holdView.ok ? "버티는 중" : !holdView.started ? `자세를 잡으세요 · ${holdView.hint}` : holdView.hint || "자세가 무너졌어요"}
                          </div>
                          {holdView.started && !holdView.ok && (
                            <div style={{ width: "min(60vw, 320px)", height: 12, borderRadius: 6, background: "rgba(255,255,255,.25)", overflow: "hidden" }}>
                              <div style={{ height: "100%", width: `${holdView.brk * 100}%`, background: "#ef4444" }} />
                            </div>
                          )}
                        </div>
                      )}

                      {game === "duel" && (
                        <>
                          {([[duelView.a, duelView.inA, "왼쪽", "#60a5fa", "25%"], [duelView.b, duelView.inB, "오른쪽", "#fb923c", "75%"]] as const).map(([n, here, label, color, x]) => (
                            <div key={label} style={{ position: "absolute", top: "22%", left: x, transform: "translateX(-50%)", textAlign: "center", color, textShadow: "0 3px 18px rgba(0,0,0,.8)" }}>
                              <div style={{ fontSize: "min(20vw, 130px)", fontWeight: 900, lineHeight: 1, fontVariantNumeric: "tabular-nums" }}>{n}</div>
                              <div style={{ fontSize: "min(5vw, 22px)", fontWeight: 800 }}>{here ? label : `${label}에 서 주세요`}</div>
                            </div>
                          ))}
                        </>
                      )}

                      {/* 잔여 시간: 우측 상단('작게' 버튼 아래), 멀리서도 보이도록 크게 */}
                      {game !== "hold" && (
                        <div style={{ position: "absolute", top: full ? "calc(62px + env(safe-area-inset-top, 0px))" : 10, right: 14, textAlign: "right", color: left <= 5 ? "#fca5a5" : "#fff", textShadow: "0 3px 18px rgba(0,0,0,.8)", lineHeight: 1 }}>
                          <div style={{ fontSize: "min(16vw, 96px)", fontWeight: 900, fontVariantNumeric: "tabular-nums" }}>{left}</div>
                          <div style={{ fontSize: "min(5vw, 24px)", fontWeight: 700, marginTop: -4 }}>초</div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {full && mode === "count" && gOn && (
                <div style={{ position: "absolute", bottom: "calc(16px + env(safe-area-inset-bottom, 0px))", left: 16, right: 16, display: "flex", justifyContent: "center" }}>
                  {gPhase === "idle" || gPhase === "done" ? (
                    <button onClick={startGame} style={{ flex: 1, maxWidth: 260, display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: 16, borderRadius: 12, border: "none", background: "#2563eb", color: "#fff", fontSize: 16, fontWeight: 700, cursor: "pointer" }}><Play size={17} /> 시작</button>
                  ) : (
                    <button onClick={stopGame} style={{ flex: 1, maxWidth: 260, display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: 16, borderRadius: 12, border: "none", background: "#dc2626", color: "#fff", fontSize: 16, fontWeight: 700, cursor: "pointer" }}><Square size={16} /> 그만두기</button>
                  )}
                </div>
              )}

              {full && mode === "count" && !gOn && (
                <div style={{ position: "absolute", bottom: "calc(16px + env(safe-area-inset-bottom, 0px))", left: 16, right: 16, display: "flex", gap: 8, justifyContent: "center" }}>
                  {!recording ? (
                    <button onClick={startRec} style={{ flex: 1, maxWidth: 260, display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: 16, borderRadius: 12, border: "none", background: "#2563eb", color: "#fff", fontSize: 16, fontWeight: 700, cursor: "pointer" }}><Play size={17} /> 측정 시작</button>
                  ) : (
                    <button onClick={stopRec} style={{ flex: 1, maxWidth: 260, display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: 16, borderRadius: 12, border: "none", background: "#dc2626", color: "#fff", fontSize: 16, fontWeight: 700, cursor: "pointer" }}><Square size={16} /> 측정 끝</button>
                  )}
                </div>
              )}

              {live && !(gOn && mode === "count" && (game === "hold" || game === "target" || game === "duel")) && (
                <div style={{ position: "absolute", bottom: full ? "calc(86px + env(safe-area-inset-bottom, 0px))" : 10, left: 10, right: 10, display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap" }}>
                  {(live.single ? [[live.name, live.l]] : [[`왼 ${live.name}`, live.l], [`오른 ${live.name}`, live.r], ["좌우 차이", live.diff]]).map(([n, v], i) => (
                    <span key={n as string} style={{ background: i === 2 && (v as number) >= 10 ? "rgba(234,88,12,.92)" : "rgba(15,23,42,.8)", color: "#fff", fontSize: 13, borderRadius: 10, padding: "6px 12px", fontVariantNumeric: "tabular-nums" }}>
                      {n} <b>{v}°</b>
                    </span>
                  ))}
                </div>
              )}
            </>
          )}
        </div>}

        {status === "ready" && !(mode === "analyze" && (part === "gait" || part === "rom")) && (
          <div style={{ display: "flex", justifyContent: "flex-end" }}>
            <button
              onClick={toggleFull}
              aria-label={full ? "전체화면 끄기" : "전체화면"}
              style={{ display: "flex", alignItems: "center", gap: 6, background: "#0f172a", border: "none", borderRadius: 10, padding: "9px 16px", color: "#fff", fontSize: 13, fontWeight: 700, cursor: "pointer" }}
            >
              {full ? <Minimize2 size={15} /> : <Maximize2 size={15} />} {full ? "화면 작게" : "전체화면"}
            </button>
          </div>
        )}

        {status === "ready" && mode === "count" && gOn && (
          <div style={{ ...card, display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <b style={{ fontSize: 14 }}>제한 시간</b>
              {(game === "hold" || game === "target" || game === "tempo") && (
                <span style={{ fontSize: 13, color: "#64748b" }}>{game === "hold" ? "없음 — 무너질 때까지" : "30초 고정"}</span>
              )}
              {(game === "attack" || game === "duel") && [30, 60].map((d) => {
                const on = dur === d;
                return (
                  <button key={d} onClick={() => { stopGame(); setDur(d); }} disabled={gPhase === "ready" || gPhase === "run"}
                    style={{ padding: "7px 16px", borderRadius: 9, cursor: gPhase === "run" ? "not-allowed" : "pointer", fontSize: 13.5, fontWeight: 700, border: `1px solid ${on ? "#2563eb" : "#e2e8f0"}`, background: on ? "#eff6ff" : "#fff", color: on ? "#2563eb" : "#64748b" }}>
                    {d}초
                  </button>
                );
              })}
            </div>

            {/* 종목별·시간별 순위표 */}
            {board && <div style={{ borderTop: "1px solid #eef2f7", paddingTop: 12 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                <Trophy size={15} color="#2563eb" />
                <b style={{ fontSize: 13.5 }}>{board.label} · {Number(ymNow().slice(5))}월 순위</b>
                <span style={{ marginLeft: "auto", fontSize: 11, color: rankSrc === "server" ? "#16a34a" : "#94a3b8" }}>
                  {rankSrc === "server" ? "센터 전체" : "이 기기"}
                </span>
              </div>
              {rankSrc === "local" && (
                <p style={{ fontSize: 11.5, color: "#c2410c", background: "#fff7ed", border: "1px solid #fdba74", borderRadius: 8, padding: "8px 10px", margin: "0 0 8px", lineHeight: 1.6 }}>
                  센터 순위표에 연결되지 않아 <b>이 브라우저에만</b> 저장됩니다. 창을 닫거나 다른 기기로 열면 기록이 사라집니다.
                </p>
              )}
              {ranks.length === 0 ? (
                <p style={{ fontSize: 12.5, color: "#64748b", margin: 0 }}>아직 기록이 없습니다. 첫 번째 기록을 만들어 보세요.</p>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                  {ranks.map((r, i) => (
                    <div key={`${r.at}-${i}`} style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13.5, background: i === 0 ? "#eff6ff" : "#f8fafc", borderRadius: 8, padding: "9px 12px" }}>
                      <span style={{ fontSize: 15 }}>{["🥇", "🥈", "🥉"][i]}</span>
                      <b style={{ color: i === 0 ? "#2563eb" : "#0f172a" }}>{r.name}</b>
                      <b style={{ marginLeft: "auto", fontVariantNumeric: "tabular-nums" }}>{r.reps}{board.unit}</b>
                      <span style={{ fontSize: 11.5, color: "#94a3b8" }}>{new Date(r.at).toLocaleDateString("ko-KR", { month: "numeric", day: "numeric" })}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>}

            {gPhase === "idle" || gPhase === "done" ? (
              <>
                <button onClick={startGame} style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: 16, borderRadius: 12, border: "none", background: "#2563eb", color: "#fff", fontSize: 16, fontWeight: 700, cursor: "pointer" }}><Play size={17} /> {board ? board.label : `2인 대결 · ${EX_OF(ex).name} ${dur}초`} 시작</button>
                <p style={{ fontSize: 12, color: "#64748b", textAlign: "center", margin: 0 }}>
                  🙌 양손을 머리 위로 들고 1초 유지하면 자동으로 시작됩니다
                </p>
              </>
            ) : (
              <button onClick={stopGame} style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: 16, borderRadius: 12, border: "none", background: "#dc2626", color: "#fff", fontSize: 16, fontWeight: 700, cursor: "pointer" }}><Square size={16} /> 그만두기</button>
            )}
            <p style={{ fontSize: 12, color: "#64748b", lineHeight: 1.7, margin: 0 }}>
              3초 뒤 시작합니다.
              {(game === "attack" || game === "duel") && <> <b>끝까지 한 횟수만</b> 셉니다 — 반만 굽히면 낮은 소리가 나고 카운트되지 않습니다.</>}
              {board && <> 3위 안에 들면 이름을 적을 수 있습니다. 순위표는 <b>매월 1일에 새로 시작</b>합니다.</>}
            </p>
          </div>
        )}

        {xRes && mode === "count" && gOn && game !== "attack" && (
          <div style={{ ...card, border: "2px solid #2563eb", display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <Trophy size={18} color="#2563eb" />
              <b style={{ fontSize: 16 }}>{xRes.title}</b>
              {xRes.isBest && <span style={{ background: "#2563eb", color: "#fff", fontSize: 12, fontWeight: 800, borderRadius: 20, padding: "3px 10px" }}>1위!</span>}
              <b style={{ marginLeft: "auto", fontSize: 22, color: "#2563eb", fontVariantNumeric: "tabular-nums" }}>{xRes.score}</b>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(110px, 1fr))", gap: 8 }}>
              {xRes.tiles.map((x) => (
                <div key={x.n} style={{ background: "#f8fafc", borderRadius: 10, padding: "10px 12px" }}>
                  <p style={{ fontSize: 11.5, color: "#64748b", margin: "0 0 2px" }}>{x.n}</p>
                  <b style={{ fontSize: 19, color: "#0f172a", fontVariantNumeric: "tabular-nums" }}>{x.v}</b>
                </div>
              ))}
            </div>
            <p style={{ fontSize: 11.5, color: "#64748b", lineHeight: 1.7, margin: 0 }}>{xRes.note}</p>
            <button onClick={startGame} style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 6, padding: 13, borderRadius: 10, border: "1px solid #2563eb", background: "#fff", color: "#2563eb", fontSize: 14, fontWeight: 700, cursor: "pointer" }}><RotateCcw size={15} /> 한 번 더</button>
          </div>
        )}

        {gRes && mode === "count" && gOn && game === "attack" && (
          <div style={{ ...card, border: "2px solid #2563eb", display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Trophy size={18} color="#2563eb" />
              <b style={{ fontSize: 16 }}>{EX_OF(ex).name} {dur}초 결과</b>
              {gRes.isBest && <span style={{ background: "#2563eb", color: "#fff", fontSize: 12, fontWeight: 800, borderRadius: 20, padding: "3px 10px" }}>1위!</span>}
              <span style={{ marginLeft: "auto", fontSize: 12.5, color: "#64748b" }}>{gRes.view === "front" ? "정면" : "측면"} · {basis ?? "기준 없음"}</span>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(110px, 1fr))", gap: 8 }}>
              {[
                { n: "끝까지 한 횟수", v: `${gRes.reps}회` },
                { n: "분당 환산", v: `${Math.round((gRes.reps * 60) / dur)}회` },
                gRes.view === "front" && EX_OF(ex).balance
                  ? { n: "좌우 균형", v: gRes.balance === null ? "—" : `${gRes.balance}%` }
                  : { n: "기준 관절", v: basis ?? "—" },
                { n: "쓴 가동범위", v: `${gRes.rom}° / 기준 ${gRes.minRom}°` },
              ].map((x) => (
                <div key={x.n} style={{ background: "#f8fafc", borderRadius: 10, padding: "10px 12px" }}>
                  <p style={{ fontSize: 11.5, color: "#64748b", margin: "0 0 2px" }}>{x.n}</p>
                  <b style={{ fontSize: 19, color: "#0f172a", fontVariantNumeric: "tabular-nums" }}>{x.v}</b>
                </div>
              ))}
            </div>
            <p style={{ fontSize: 11.5, color: "#64748b", lineHeight: 1.7, margin: 0 }}>
              {!EX_OF(ex).balance
                ? "런지는 앞뒤 다리가 달라서 좌우 균형은 재지 않습니다. 한 번에 쓴 각도가 그 세트 최대 범위의 85% 이상일 때만 1회로 셉니다."
                : gRes.view === "side"
                  ? "측면이라 깊이를 봤습니다. 한 번에 쓴 각도가 그 세트에서 쓴 최대 범위의 85% 이상이면 '끝까지'로 셉니다."
                  : gRes.balance === null
                    ? "좌우 균형은 양쪽이 모두 보일 때 계산됩니다. 전신이 화면에 들어오게 서 주세요."
                    : "정면이라 좌우 균형을 봤습니다. 측정 시간 중 좌우 차이가 5° 이내였던 비율입니다."}
            </p>
            <button onClick={startGame} style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 6, padding: 13, borderRadius: 10, border: "1px solid #2563eb", background: "#fff", color: "#2563eb", fontSize: 14, fontWeight: 700, cursor: "pointer" }}><RotateCcw size={15} /> 한 번 더</button>
          </div>
        )}

        {/* 3위 안에 들었을 때 이름 적는 창 */}
        {nickOpen && (
          <div style={{ position: "fixed", inset: 0, zIndex: 60, background: "rgba(15,23,42,.72)", display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
            <div style={{ ...card, width: "100%", maxWidth: 380, display: "flex", flexDirection: "column", gap: 14 }}>
              <div style={{ textAlign: "center" }}>
                <div style={{ fontSize: 44, lineHeight: 1.1 }}>{["🥇", "🥈", "🥉"][nickPos]}</div>
                <b style={{ fontSize: 20, display: "block", marginTop: 6 }}>{nickPos + 1}위 기록!</b>
                <p style={{ fontSize: 13.5, color: "#475569", margin: "6px 0 0" }}>
                  {board?.label} · <b style={{ color: "#2563eb", fontSize: 16 }}>{nickReps}{board?.unit}</b>
                </p>
              </div>
              <div>
                <label htmlFor="mc-nick" style={{ fontSize: 12.5, color: "#475569", display: "block", marginBottom: 6 }}>순위표에 올릴 이름 (최대 8자)</label>
                <input
                  id="mc-nick" value={nick} onChange={(e) => setNick(e.target.value.slice(0, 8))}
                  onKeyDown={(e) => { if (e.key === "Enter") saveNick(); }}
                  placeholder="예: 민지, 회원님 별명" maxLength={8} autoFocus
                  style={{ width: "100%", boxSizing: "border-box", padding: "13px 14px", borderRadius: 10, border: "1px solid #cbd5e1", fontSize: 16, fontFamily: "inherit" }}
                />
                <p style={{ fontSize: 11.5, color: "#94a3b8", margin: "7px 0 0", lineHeight: 1.6 }}>
                  센터 순위표에 올라갑니다. 실명 대신 별명을 쓰셔도 됩니다. 이름과 횟수만 저장되고 영상은 저장되지 않습니다.
                </p>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button onClick={() => setNickOpen(false)} disabled={nickBusy} style={{ flex: 1, padding: 14, borderRadius: 10, border: "1px solid #e2e8f0", background: "#fff", color: "#475569", fontSize: 14, fontWeight: 700, cursor: nickBusy ? "not-allowed" : "pointer" }}>건너뛰기</button>
                <button onClick={saveNick} disabled={nickBusy} style={{ flex: 2, padding: 14, borderRadius: 10, border: "none", background: nickBusy ? "#93b4f0" : "#2563eb", color: "#fff", fontSize: 15, fontWeight: 700, cursor: nickBusy ? "not-allowed" : "pointer" }}>{nickBusy ? "올리는 중…" : "순위표에 올리기"}</button>
              </div>
            </div>
          </div>
        )}

        {status === "ready" && mode === "count" && !gOn && (
          <div style={{ display: "flex", gap: 8 }}>
            {!recording ? (
              <button onClick={startRec} style={{ flex: 2, display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: 16, borderRadius: 12, border: "none", background: "#2563eb", color: "#fff", fontSize: 16, fontWeight: 700, cursor: "pointer" }}><Play size={17} /> 측정 시작</button>
            ) : (
              <button onClick={stopRec} style={{ flex: 2, display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: 16, borderRadius: 12, border: "none", background: "#dc2626", color: "#fff", fontSize: 16, fontWeight: 700, cursor: "pointer" }}><Square size={16} /> 측정 끝</button>
            )}
            <button onClick={resetAll} style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 6, padding: 16, borderRadius: 12, border: "1px solid #e2e8f0", background: "#fff", color: "#475569", fontSize: 15, fontWeight: 700, cursor: "pointer" }}><RotateCcw size={15} /> 초기화</button>
          </div>
        )}

        {mode === "count" && status === "ready" && (
          <div style={{ ...card, padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <b style={{ fontSize: 13.5 }}>측정할 사람</b>
              <span style={{ fontSize: 12.5, color: "#475569" }}>{people === 0 ? "아직 인식된 사람이 없습니다" : locked ? `${people}명 중 직접 지정한 사람을 측정 중` : `${people}명 인식 · 가장 가까운 사람 자동 선택`}</span>
              {locked && <button onClick={autoSelect} style={{ marginLeft: "auto", padding: "7px 12px", borderRadius: 9, border: "1px solid #e2e8f0", background: "#fff", color: "#2563eb", fontSize: 12.5, fontWeight: 700, cursor: "pointer" }}>자동 선택으로</button>}
            </div>
            <p style={{ fontSize: 12, color: "#64748b", lineHeight: 1.7, margin: 0 }}>
              여러 명이 보이면 <b>가장 크게(가까이) 보이는 사람</b>을 자동으로 고릅니다. 다른 사람을 재려면 <b>화면에서 그 사람을 한 번 누르세요</b> — 지정하면 계속 그 사람만 따라갑니다.
            </p>
            <div style={{ borderTop: "1px solid #eef2f7", paddingTop: 10 }}>
              <b style={{ fontSize: 13.5, display: "block", marginBottom: 4 }}>세는 방식</b>
              <p style={{ fontSize: 12, color: "#64748b", lineHeight: 1.7, margin: 0 }}>
                운동 종목을 고르지 않습니다. 선택한 부위에서 <b>가장 크게 움직이는 관절</b>을 자동으로 잡고, 그 관절이 한 번 왕복하면 1회입니다.
                {" "}목·어깨·팔꿈치·고관절·무릎·발목 여섯 관절을 모두 지켜보다가, 스쿼트면 무릎, 데드리프트면 고관절, 컬·프레스면 팔꿈치, 레터럴 레이즈면 어깨, 카프레이즈면 발목이 저절로 기준이 됩니다.
                {" "}운동을 바꾸면 몇 회 안에 기준 관절도 따라 바뀝니다. 관절마다 기준치가 있어 그보다 작게 움직이면(가만히 서서 숨 쉬는 정도) 세지 않습니다.
              </p>
            </div>
          </div>
        )}

        {mode === "count" && result && (
          <div style={{ ...card, display: "flex", flexDirection: "column", gap: 14 }}>
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
              <b style={{ fontSize: 16 }}>측정 결과</b>
              <span style={{ fontSize: 14, color: "#475569" }}>
                {basis && <span style={{ fontSize: 12.5, color: "#64748b", marginRight: 8 }}>기준 {basis}</span>}
                반복 <b style={{ color: "#2563eb", fontSize: 20 }}>{reps}</b>회
              </span>
            </div>

            <div>
              <p style={{ fontSize: 13, fontWeight: 700, marginBottom: 8 }}>많이 움직인 관절</p>
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {moved.map((m) => (
                  <div key={m.key} style={{ display: "grid", gridTemplateColumns: "74px 1fr 46px", alignItems: "center", gap: 8 }}>
                    <span style={{ fontSize: 12, color: "#475569" }}>{m.name}</span>
                    <span style={{ height: 14, background: "#f1f5f9", borderRadius: 7, overflow: "hidden" }}>
                      <i style={{ display: "block", height: "100%", width: `${Math.min(100, (m.rom / Math.max(1, moved[0].rom)) * 100)}%`, background: m.rom >= 20 ? "#2563eb" : "#cbd5e1", borderRadius: 7 }} />
                    </span>
                    <b style={{ fontSize: 13, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{m.rom}°</b>
                  </div>
                ))}
              </div>
              <p style={{ fontSize: 11, color: "#64748b", marginTop: 8 }}>움직임 범위 = 측정 중 가장 펴진 각도와 가장 굽힌 각도의 차이입니다.</p>
            </div>

            {viewUsed === "side" ? (
              <div style={{ background: "#f8fafc", borderRadius: 10, padding: "12px 14px" }}>
                <p style={{ fontSize: 13, fontWeight: 700, margin: "0 0 4px" }}>좌우 차이 — 측면에서는 측정하지 않습니다</p>
                <p style={{ fontSize: 12, color: "#64748b", lineHeight: 1.7, margin: 0 }}>
                  측면에서는 반대쪽 팔다리가 몸에 가려져 좌우를 비교할 수 없습니다. 좌우 차이를 보려면 <b>정면</b>에서 한 세트 더 측정해 주세요.
                  {" "}위 각도는 카메라에 가까운 쪽 기준입니다.
                </p>
              </div>
            ) : (
            <div>
              <p style={{ fontSize: 13, fontWeight: 700, marginBottom: 8 }}>좌우 차이</p>
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {PAIRS.map(([n, l, r]) => {
                  const d = Math.abs(rom(l) - rom(r));
                  const big = d >= 10;
                  return (
                    <div key={n} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, background: big ? "#fff7ed" : "#f8fafc", borderRadius: 8, padding: "9px 12px" }}>
                      <span style={{ width: 54, color: "#475569" }}>{n}</span>
                      <span style={{ color: "#64748b", fontVariantNumeric: "tabular-nums" }}>왼 {rom(l)}° · 오른 {rom(r)}°</span>
                      <b style={{ marginLeft: "auto", color: big ? "#c2410c" : "#0f172a", fontVariantNumeric: "tabular-nums" }}>{d}°</b>
                    </div>
                  );
                })}
              </div>
              <p style={{ fontSize: 11, color: "#64748b", marginTop: 8 }}>좌우 차이가 10° 이상이면 주황색으로 표시합니다. 정면에서는 앞뒤로 굽히는 깊이가 실제보다 작게 나오니, 깊이는 측면에서 다시 재 주세요.</p>
            </div>
            )}

            <button onClick={saveResult} style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 6, padding: 13, borderRadius: 10, border: "1px solid #e2e8f0", background: "#fff", color: "#2563eb", fontSize: 14, fontWeight: 700, cursor: "pointer" }}><Download size={15} /> 결과 저장 (텍스트)</button>
          </div>
        )}

        {!(mode === "analyze" && (part === "gait" || part === "rom")) && <div style={{ ...card, display: "flex", gap: 10, alignItems: "flex-start", background: "#fff7ed", border: "1px solid #fdba74" }}>
          <AlertTriangle size={16} color="#ea580c" style={{ flexShrink: 0, marginTop: 2 }} />
          <p style={{ fontSize: 12.5, color: "#7c2d12", lineHeight: 1.7, margin: 0 }}>
            카메라로 추정한 값이라 각도에 몇 도 오차가 있습니다. 운동 경과를 회원에게 설명하는 자료이며 <b>의학적 진단이 아닙니다</b>.
            정면 촬영이라 무릎·고관절을 앞뒤로 굽히는 깊이는 정확하지 않을 수 있습니다. 전신이 보이고 밝은 곳에서, 몸에 붙는 옷으로 측정하면 더 정확합니다.
          </p>
        </div>}
      </main>
    </div>
  );
}
