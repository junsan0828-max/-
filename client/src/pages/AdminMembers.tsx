import { useState, useMemo, useEffect } from "react";
import { useLocation } from "wouter";
import { trpc } from "../lib/trpc";
import { toast } from "sonner";
import { Search, ChevronRight, MapPin, Users, UserCheck, Clock, UserX, Pause, TrendingUp, TrendingDown, Minus, X, Wrench, Plus, Pencil } from "lucide-react";
import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer, Legend } from "recharts";

type TypeFilter = "all" | "PT" | "헬스" | "다이어트" | "종료";

// 다이어트 페이백은 PT 패키지가 없어 예전엔 전부 "헬스"로 묶였다. 매출 종류로 구분한다.
function memberType(
  packages: { packageName: string; totalSessions: number }[],
  status: string,
  hasPtRevenue?: boolean,
  hasDietRevenue?: boolean,
): "PT" | "헬스" | "다이어트" | "기타" {
  if (packages.length > 0 || hasPtRevenue) return "PT";
  if (hasDietRevenue) return "다이어트";
  if (status === "active") return "헬스";
  return "기타";
}

function calcMonths(start: string | null, end: string | null): number | null {
  if (!start || !end) return null;
  const s = new Date(start);
  const e = new Date(end);
  const diff = (e.getFullYear() - s.getFullYear()) * 12 + (e.getMonth() - s.getMonth());
  return diff > 0 ? diff : 1;
}

function bucketMonths(months: number): string {
  if (months <= 1) return "1개월";
  if (months <= 2) return "2개월";
  if (months <= 3) return "3개월";
  if (months <= 6) return "6개월";
  if (months <= 12) return "12개월";
  return "12개월+";
}

const MONTH_ORDER = ["1개월", "2개월", "3개월", "6개월", "12개월", "12개월+"];
const SESSION_ORDER = [10, 20, 30, 40, 50];

function StatsBar({ label, count, total, color }: { label: string; count: number; total: number; color: string }) {
  const pct = total > 0 ? Math.round((count / total) * 100) : 0;
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-xs">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-medium">{count}명 <span className="text-muted-foreground">({pct}%)</span></span>
      </div>
      <div className="h-2 bg-muted rounded-full overflow-hidden">
        <div className={`h-full rounded-full transition-all ${color}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

const SESSION_KEY = "admin_members_filter";

function loadFilter() {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { search: string; typeFilter: TypeFilter; branchFilter: number | null };
    if (!["all", "PT", "헬스", "다이어트", "종료"].includes(parsed.typeFilter)) parsed.typeFilter = "all";
    return parsed;
  } catch {
    return null;
  }
}

export default function AdminMembers() {
  const [, setLocation] = useLocation();
  const saved = loadFilter();
  const [search, setSearch] = useState(saved?.search ?? "");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>(saved?.typeFilter ?? "all");
  const [branchFilter, setBranchFilter] = useState<number | null>(saved?.branchFilter ?? null);

  useEffect(() => {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ search, typeFilter, branchFilter }));
  }, [search, typeFilter, branchFilter]);

  const { data: branchList } = trpc.gym.staff.listBranches.useQuery();
  const utils = trpc.useUtils();
  const fixMissingMutation = trpc.transfer.fixMissingTransferees.useMutation({
    onSuccess: (data) => {
      if (data.fixed.length > 0) utils.members.listAll.invalidate();
    },
    onError: (e) => console.error("[fixMissingTransferees 오류]", e.message),
  });
  const recomputeMutation = trpc.gym.revenue.recomputeMembershipEnd.useMutation({
    onSuccess: (data) => {
      toast.success(`만료일 재계산 완료 (${data.updated}명)`);
      utils.members.listAll.invalidate();
    },
    onError: (e) => toast.error(`재계산 오류: ${e.message}`),
  });
  const syncPtMutation = trpc.gym.revenue.syncPtPackages.useMutation({
    onSuccess: (data) => {
      const msg = [data.created > 0 && `${data.created}건 생성`, (data as any).updated > 0 && `${(data as any).updated}건 금액 수정`].filter(Boolean).join(", ");
      toast.success(`PT 프로그램 동기화 완료 ${msg ? `(${msg})` : "(변경 없음)"}`);
      utils.members.listAll.invalidate();
    },
    onError: (e) => toast.error(`동기화 오류: ${e.message}`),
  });
  const syncRevenueMutation = trpc.gym.revenue.syncRevenueFromPackages.useMutation({
    onSuccess: (data) => {
      const parts = [
        (data as any).linked > 0 && `${(data as any).linked}건 연결`,
        data.created > 0 && `${data.created}건 생성`,
      ].filter(Boolean).join(", ");
      toast.success(`장부 역동기화 완료 ${parts ? `(${parts})` : "(변경 없음)"}`);
      utils.members.listAll.invalidate();
    },
    onError: (e) => toast.error(`장부 동기화 오류: ${e.message}`),
  });
  const rollbackRevenueMutation = trpc.gym.revenue.rollbackSyncRevenue.useMutation({
    onSuccess: (data) => {
      toast.success(`롤백 완료 (${data.deleted}건 삭제)`);
      utils.members.listAll.invalidate();
    },
    onError: (e) => toast.error(`롤백 오류: ${e.message}`),
  });
  const deleteNullNameMutation = trpc.gym.revenue.deleteNullNameEntries.useMutation({
    onSuccess: (data) => toast.success(`이름 없는 장부 항목 ${data.deleted}건 삭제 완료`),
    onError: (e) => toast.error(`삭제 오류: ${e.message}`),
  });
  const deduplicateMutation = trpc.gym.revenue.deduplicateRevenue.useMutation({
    onSuccess: (data) => toast.success(data.deleted > 0 ? `중복 장부 항목 ${data.deleted}건 삭제 완료` : "중복 항목 없음"),
    onError: (e) => toast.error(`중복 제거 오류: ${e.message}`),
  });

  const [mergeResult, setMergeResult] = useState<string | null>(null);
  const [hideDuplicateBanner, setHideDuplicateBanner] = useState(false);
  const mergeMutation = trpc.admin.mergeDuplicateMembers.useMutation({
    onSuccess: (data) => {
      const ok = data.results.filter(r => r.status === "success");
      const fail = data.results.filter(r => r.status === "failed");
      if (fail.length === 0 && ok.length > 0) {
        toast.success(`중복 회원 ${ok.length}건 통합 완료`);
        setMergeResult(null);
        setHideDuplicateBanner(true);
      } else if (fail.length > 0) {
        const lines = ok.length > 0 ? [`성공 ${ok.length}건, 실패 ${fail.length}건`] : [`통합 실패 ${fail.length}건`];
        lines.push(...fail.map(r => `❌ ${r.name} (${r.delId}→${r.keepId}): ${r.error}`));
        setMergeResult(lines.join("\n"));
      } else {
        setMergeResult(null);
        toast.info("통합할 중복 회원이 없습니다");
      }
      if (ok.length > 0) utils.members.listAll.invalidate();
    },
    onError: (e) => setMergeResult(`오류: ${e.message}`),
  });
  const { data: allMembers, isLoading } = trpc.members.listAll.useQuery(
    branchFilter ? { branchId: branchFilter } : undefined
  );

  // 회원관리 페이지 열릴 때 완료된 양도양수 계약 중 회원 미생성 건 자동 보정
  useEffect(() => { fixMissingMutation.mutate(); }, []);

  const activeMembers = allMembers?.filter((m) => m.status !== "ended") ?? [];
  const endedMembers = allMembers?.filter((m) => m.status === "ended") ?? [];
  const ptMembers = activeMembers.filter((m) => memberType(m.packages, m.status, m.hasPtRevenue, m.hasDietRevenue) === "PT");
  const healthMembers = activeMembers.filter((m) => memberType(m.packages, m.status, m.hasPtRevenue, m.hasDietRevenue) === "헬스");

  // PT 횟수별 통계
  const sessionStats = (() => {
    const map = new Map<number, number>();
    for (const m of ptMembers) {
      for (const p of m.packages) {
        const bucket = SESSION_ORDER.find((s) => s === p.totalSessions) ?? p.totalSessions;
        map.set(bucket, (map.get(bucket) ?? 0) + 1);
      }
    }
    const total = Array.from(map.values()).reduce((a, b) => a + b, 0);
    const entries = SESSION_ORDER
      .filter((s) => map.has(s))
      .map((s) => ({ label: `${s}회`, count: map.get(s)!, total }));
    const others = Array.from(map.entries())
      .filter(([k]) => !SESSION_ORDER.includes(k))
      .reduce((a, [, v]) => a + v, 0);
    if (others > 0) entries.push({ label: "기타", count: others, total });
    return entries;
  })();

  // 헬스 개월별 통계
  const monthStats = (() => {
    const map = new Map<string, number>();
    for (const m of healthMembers) {
      const months = calcMonths(m.membershipStart, m.membershipEnd);
      if (months !== null) {
        const b = bucketMonths(months);
        map.set(b, (map.get(b) ?? 0) + 1);
      }
    }
    const total = Array.from(map.values()).reduce((a, b) => a + b, 0);
    return MONTH_ORDER.filter((k) => map.has(k)).map((k) => ({ label: k, count: map.get(k)!, total }));
  })();

  // 동일 이름+전화 회원 그룹핑 (합산 표시)
  type MemberRow = NonNullable<typeof allMembers>[0];
  const groupedMembers = useMemo(() => {
    if (!allMembers) return [];
    const map = new Map<string, MemberRow[]>();
    for (const m of allMembers) {
      const digits = m.phone?.replace(/\D/g, "") ?? "";
      const key = digits.length >= 7
        ? `${m.name.trim()}||${digits}`
        : `__solo_${m.id}`;
      const arr = map.get(key) ?? [];
      arr.push(m);
      map.set(key, arr);
    }
    return Array.from(map.values());
  }, [allMembers]);

  const filtered = useMemo(() => {
    if (!groupedMembers) return [];
    const q = search.trim().toLowerCase();
    const todayStr = new Date().toISOString().slice(0, 10);
    // 회원 1명이 "종료"인지: 해지(status=ended) 또는 기간 만료(잔여 PT 세션이 없고 membershipEnd가 지남)
    const isEndedOrExpired = (g: any) => {
      if (g.status === "ended") return true;
      const hasRemainingPt = (g.packages ?? []).some((p: any) => p.usedSessions < p.totalSessions);
      if (hasRemainingPt) return false;
      return !!g.membershipEnd && g.membershipEnd < todayStr;
    };
    const matched = groupedMembers.filter((group) => {
      const m = group[0];
      const isEnded = group.every(g => isEndedOrExpired(g));
      const qDigits = q.replace(/\D/g, "");
      const matchSearch =
        !q ||
        m.name.toLowerCase().includes(q) ||
        (qDigits.length > 0 && group.some(g => (g.phone ?? "").replace(/\D/g, "").includes(qDigits))) ||
        group.some(g => (g.trainerName ?? "").toLowerCase().includes(q)) ||
        group.some(g => (g.profileNote ?? "").toLowerCase().includes(q));
      const mTypes = group.map(g => memberType(g.packages, g.status, g.hasPtRevenue, g.hasDietRevenue));
      let matchType: boolean;
      if (typeFilter === "종료") {
        matchType = isEnded;
      } else if (typeFilter === "all") {
        matchType = !isEnded;
      } else {
        matchType = !isEnded && (
          mTypes.includes(typeFilter as any)
          || (typeFilter === "헬스" && mTypes.every(t => t === "기타"))
        );
      }
      return matchSearch && matchType;
    });
    // 검색어가 있을 때: 이름 일치 → 연락처 일치 → 기타(트레이너/메모) 순으로 정렬
    if (!q) return matched;
    return [...matched].sort((a, b) => {
      const aN = a[0].name.toLowerCase();
      const bN = b[0].name.toLowerCase();
      const aExact = aN === q;
      const bExact = bN === q;
      if (aExact !== bExact) return aExact ? -1 : 1;
      const aName = aN.includes(q);
      const bName = bN.includes(q);
      if (aName !== bName) return aName ? -1 : 1;
      const aPhone = a.some(g => (g.phone ?? "").replace(/\D/g, "").includes(q.replace(/\D/g, "")));
      const bPhone = b.some(g => (g.phone ?? "").replace(/\D/g, "").includes(q.replace(/\D/g, "")));
      if (aPhone !== bPhone) return aPhone ? -1 : 1;
      return aN.localeCompare(bN, "ko");
    });
  }, [groupedMembers, search, typeFilter]);

  const BAR_COLORS = [
    "bg-blue-500", "bg-indigo-500", "bg-violet-500", "bg-purple-500", "bg-fuchsia-500", "bg-pink-500",
  ];

  type StatModal = "total" | "active" | "expiringSoon" | "expired" | "paused" | "newThisMonth" | null;
  const [statModal, setStatModal] = useState<StatModal>(null);
  const [showDuplicatesOnly, setShowDuplicatesOnly] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);

  const duplicateGroups = useMemo(() =>
    groupedMembers.filter(g => g.length > 1),
  [groupedMembers]);

  // ── 통계 계산 ─────────────────────────────────────────────────────────────
  const stats = useMemo(() => {
    if (!allMembers) return null;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const todayStr = today.toISOString().slice(0, 10);

    const totalList = allMembers.filter(m => m.status !== "ended");
    const pausedList = allMembers.filter(m => m.status === "paused");

    const total = totalList.length;
    const paused = pausedList.length;

    const expiredList = totalList.filter(m => {
      if (m.status === "paused") return false;
      if (m.status === "inactive") return true;
      if (!m.membershipEnd) return false;
      return new Date(m.membershipEnd) < today;
    });
    const expired = expiredList.length;

    const activeList = totalList.filter(m => {
      if (m.status !== "active") return false;
      if (m.membershipEnd && new Date(m.membershipEnd) < today) return false;
      return true;
    });
    const active = activeList.length;

    const expiringSoonList = totalList.filter(m => {
      if (!m.membershipEnd || m.status !== "active") return false;
      const diff = Math.ceil((new Date(m.membershipEnd).getTime() - today.getTime()) / 86400000);
      return diff >= 0 && diff <= 7;
    });
    const expiringSoon = expiringSoonList.length;

    // 전월 대비 (신규 가입)
    const thisMonthStr = todayStr.slice(0, 7);
    const prevMonthDate = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    const prevMonthStr = prevMonthDate.toISOString().slice(0, 7);
    const newThisMonthList = totalList.filter(m => m.createdAt?.slice(0, 7) === thisMonthStr);
    const newThisMonth = newThisMonthList.length;
    const newPrevMonth = totalList.filter(m => m.createdAt?.slice(0, 7) === prevMonthStr).length;
    const newDiff = newThisMonth - newPrevMonth;

    const memberLists = { total: totalList, active: activeList, expiringSoon: expiringSoonList, expired: expiredList, paused: pausedList, newThisMonth: newThisMonthList };

    // 활성 회원 성별 비율
    const activeMembers = activeList;
    const genderMap: Record<string, number> = {};
    for (const m of activeMembers) {
      const g = m.gender === "male" ? "남성" : m.gender === "female" ? "여성" : "미등록";
      genderMap[g] = (genderMap[g] ?? 0) + 1;
    }
    const genderData = Object.entries(genderMap).map(([name, value]) => ({ name, value }));

    // 활성 회원 연령대
    const ageMap: Record<string, number> = {};
    for (const m of activeMembers) {
      if (!m.birthDate) { ageMap["미등록"] = (ageMap["미등록"] ?? 0) + 1; continue; }
      const birthYear = parseInt(m.birthDate.slice(0, 4));
      const birthMonth = parseInt(m.birthDate.slice(5, 7)) - 1;
      const birthDay = parseInt(m.birthDate.slice(8, 10));
      let age = today.getFullYear() - birthYear;
      if (today.getMonth() < birthMonth || (today.getMonth() === birthMonth && today.getDate() < birthDay)) age--;
      const decade = Math.floor(age / 10) * 10;
      const label = decade <= 9 ? "10대 미만" : `${decade}대`;
      ageMap[label] = (ageMap[label] ?? 0) + 1;
    }
    const AGE_ORDER = ["10대 미만", "10대", "20대", "30대", "40대", "50대", "60대", "70대", "80대 이상", "미등록"];
    const ageData = AGE_ORDER.filter(k => ageMap[k]).map(k => ({ name: k, value: ageMap[k] }));
    // 80대 이상 합산
    const over80 = Object.entries(ageMap).filter(([k]) => !AGE_ORDER.includes(k)).reduce((s, [, v]) => s + v, 0);
    if (over80 > 0) {
      const idx = ageData.findIndex(d => d.name === "80대 이상");
      if (idx >= 0) ageData[idx].value += over80;
      else ageData.push({ name: "80대 이상", value: over80 });
    }

    return { total, active, paused, expired, expiringSoon, newThisMonth, newPrevMonth, newDiff, genderData, ageData, memberLists };
  }, [allMembers]);

  const GENDER_COLORS = ["#3b82f6", "#ec4899", "#94a3b8"];
  const AGE_COLORS = ["#6366f1", "#8b5cf6", "#a78bfa", "#3b82f6", "#06b6d4", "#10b981", "#f59e0b", "#ef4444", "#94a3b8", "#64748b"];

  return (
    <div className="space-y-4 pb-20">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold">회원 관리</h1>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setLocation("/members/new")}
            className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-primary text-primary-foreground font-medium hover:opacity-90 transition-opacity"
          >
            <Plus className="h-3.5 w-3.5" />
            회원 등록
          </button>
        {/* 데이터 정리 도구 (평소엔 접어둠 — 데이터가 꼬였을 때만 사용) */}
        <div className="relative">
          <button
            onClick={() => setToolsOpen(v => !v)}
            className="flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-border text-muted-foreground hover:text-foreground transition-colors"
          >
            <Wrench className="h-3.5 w-3.5" />
            도구
          </button>
          {toolsOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setToolsOpen(false)} />
              <div className="absolute right-0 mt-2 z-50 w-52 bg-card border border-border rounded-xl shadow-lg p-1.5 space-y-0.5">
                <p className="px-2.5 py-1 text-[10px] text-muted-foreground">데이터 정리 (필요 시에만)</p>
                <button
                  onClick={() => { setToolsOpen(false); syncRevenueMutation.mutate(); }}
                  disabled={syncRevenueMutation.isPending}
                  className="w-full text-left text-xs px-2.5 py-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-accent transition-colors disabled:opacity-50"
                >
                  {syncRevenueMutation.isPending ? "동기화 중..." : "장부 역동기화"}
                </button>
                <button
                  onClick={() => { setToolsOpen(false); syncPtMutation.mutate(); }}
                  disabled={syncPtMutation.isPending}
                  className="w-full text-left text-xs px-2.5 py-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-accent transition-colors disabled:opacity-50"
                >
                  {syncPtMutation.isPending ? "동기화 중..." : "PT 프로그램 동기화"}
                </button>
                <button
                  onClick={() => { setToolsOpen(false); recomputeMutation.mutate(); }}
                  disabled={recomputeMutation.isPending}
                  className="w-full text-left text-xs px-2.5 py-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-accent transition-colors disabled:opacity-50"
                >
                  {recomputeMutation.isPending ? "재계산 중..." : "만료일 재계산"}
                </button>
                <div className="border-t border-border my-1" />
                <button
                  onClick={() => {
                    if (confirm("같은 회원·종류·날짜·금액이 중복된 장부 항목을 삭제합니다. 계속하시겠습니까?")) {
                      setToolsOpen(false); deduplicateMutation.mutate();
                    }
                  }}
                  disabled={deduplicateMutation.isPending}
                  className="w-full text-left text-xs px-2.5 py-2 rounded-lg text-red-400 hover:text-red-300 hover:bg-red-500/10 transition-colors disabled:opacity-50"
                >
                  {deduplicateMutation.isPending ? "처리 중..." : "중복 제거"}
                </button>
                <button
                  onClick={() => {
                    if (confirm("이름(customerName)이 없는 장부 항목을 모두 삭제합니다. 계속하시겠습니까?")) {
                      setToolsOpen(false); deleteNullNameMutation.mutate();
                    }
                  }}
                  disabled={deleteNullNameMutation.isPending}
                  className="w-full text-left text-xs px-2.5 py-2 rounded-lg text-red-400 hover:text-red-300 hover:bg-red-500/10 transition-colors disabled:opacity-50"
                >
                  {deleteNullNameMutation.isPending ? "삭제 중..." : "이름없음 삭제"}
                </button>
                <button
                  onClick={() => {
                    const today = new Date().toISOString().substring(0, 10);
                    const input = prompt("역동기화 실행 날짜를 입력하세요 (YYYY-MM-DD)\n해당 날짜에 생성된 PT 신규 장부 항목이 모두 삭제됩니다.", today);
                    if (!input) return;
                    if (!/^\d{4}-\d{2}-\d{2}$/.test(input)) { alert("날짜 형식이 올바르지 않습니다 (예: 2026-05-20)"); return; }
                    if (confirm(`${input}에 역동기화로 생성된 장부 항목을 모두 삭제합니다. 계속하시겠습니까?`)) {
                      setToolsOpen(false); rollbackRevenueMutation.mutate({ date: input });
                    }
                  }}
                  disabled={rollbackRevenueMutation.isPending}
                  className="w-full text-left text-xs px-2.5 py-2 rounded-lg text-red-400 hover:text-red-300 hover:bg-red-500/10 transition-colors disabled:opacity-50"
                >
                  {rollbackRevenueMutation.isPending ? "롤백 중..." : "역동기화 롤백"}
                </button>
              </div>
            </>
          )}
        </div>
        </div>
      </div>

      {/* 지점 필터 */}
      {branchList && branchList.length > 0 && (
        <div className="flex gap-2 flex-wrap">
          <button
            onClick={() => setBranchFilter(null)}
            className={`flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
              branchFilter === null ? "bg-primary text-primary-foreground border-primary" : "border-border text-muted-foreground hover:text-foreground"
            }`}
          >
            <MapPin className="h-3 w-3" /> 전체
          </button>
          {branchList.map((b) => (
            <button
              key={b.id}
              onClick={() => setBranchFilter(b.id)}
              className={`flex items-center gap-1 px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                branchFilter === b.id ? "bg-primary text-primary-foreground border-primary" : "border-border text-muted-foreground hover:text-foreground"
              }`}
            >
              <MapPin className="h-3 w-3" /> {b.name}
            </button>
          ))}
        </div>
      )}

      {/* ── 회원 통계 대시보드 ── */}
      {stats && (
        <div className="space-y-3">
          {/* 요약 카드 6개 */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {([
              { key: "total" as StatModal, label: "누적 회원", value: stats.total, icon: <Users className="h-4 w-4 text-primary" />, color: "border-primary/20 bg-primary/5" },
              { key: "active" as StatModal, label: "활성 회원", value: stats.active, icon: <UserCheck className="h-4 w-4 text-green-400" />, color: "border-green-500/20 bg-green-500/5" },
              { key: "expired" as StatModal, label: "만료 회원", value: stats.expired, icon: <UserX className="h-4 w-4 text-red-400" />, color: "border-red-500/20 bg-red-500/5" },
              { key: "expiringSoon" as StatModal, label: "만료 임박 (7일)", value: stats.expiringSoon, icon: <Clock className="h-4 w-4 text-yellow-400" />, color: "border-yellow-500/20 bg-yellow-500/5" },
              { key: "paused" as StatModal, label: "정지 회원", value: stats.paused, icon: <Pause className="h-4 w-4 text-orange-400" />, color: "border-orange-500/20 bg-orange-500/5" },
              {
                key: "newThisMonth" as StatModal,
                label: "이번달 신규",
                value: stats.newThisMonth,
                icon: stats.newDiff > 0 ? <TrendingUp className="h-4 w-4 text-emerald-400" /> : stats.newDiff < 0 ? <TrendingDown className="h-4 w-4 text-red-400" /> : <Minus className="h-4 w-4 text-muted-foreground" />,
                color: "border-border bg-card",
                sub: stats.newDiff > 0 ? <span className="text-xs text-emerald-400">↑ 전월 대비 +{stats.newDiff}명</span> : stats.newDiff < 0 ? <span className="text-xs text-red-400">↓ 전월 대비 {stats.newDiff}명</span> : <span className="text-xs text-muted-foreground">전월과 동일</span>,
              },
            ] as { key: StatModal; label: string; value: number; icon: React.ReactNode; color: string; sub?: React.ReactNode }[]).map((card) => (
              <button key={card.key} onClick={() => setStatModal(card.key)} className={`border rounded-xl p-3 text-left hover:opacity-80 transition-opacity ${card.color}`}>
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs text-muted-foreground">{card.label}</span>
                  {card.icon}
                </div>
                <p className="text-2xl font-bold text-foreground">{card.value}<span className="text-sm font-normal ml-0.5">명</span></p>
                {card.sub && <div className="mt-1">{card.sub}</div>}
              </button>
            ))}
          </div>

        </div>
      )}

      {/* 타입 필터 탭 */}
      <div className="flex gap-1 bg-card border border-border rounded-xl p-1">
        {(["all", "PT", "헬스", "다이어트", "종료"] as TypeFilter[]).map((t) => (
          <button
            key={t}
            onClick={() => setTypeFilter(t)}
            className={`flex-1 py-1.5 rounded-lg text-sm font-medium transition-colors ${
              typeFilter === t
                ? t === "종료" ? "bg-gray-600 text-white" : "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {t === "all" ? "전체" : t}
          </button>
        ))}
      </div>

      {/* PT 횟수별 통계 */}
      {typeFilter === "PT" && sessionStats.length > 0 && (
        <div className="bg-card border border-border rounded-xl p-4 space-y-3">
          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">횟수별 비율</p>
          {sessionStats.map((s, i) => (
            <StatsBar key={s.label} label={s.label} count={s.count} total={s.total} color={BAR_COLORS[i % BAR_COLORS.length]} />
          ))}
        </div>
      )}

      {/* 헬스 개월별 통계 */}
      {typeFilter === "헬스" && (
        <div className="bg-card border border-border rounded-xl p-4 space-y-3">
          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">개월별 비율</p>
          {monthStats.length > 0 ? (
            monthStats.map((s, i) => (
              <StatsBar key={s.label} label={s.label} count={s.count} total={s.total} color={BAR_COLORS[i % BAR_COLORS.length]} />
            ))
          ) : (
            <p className="text-xs text-muted-foreground">회원권 기간 데이터가 없습니다</p>
          )}
        </div>
      )}

      {/* 중복 회원 알림 배너 */}
      {duplicateGroups.length > 0 && !hideDuplicateBanner && (
        <div className={`w-full rounded-xl border px-4 py-3 ${showDuplicatesOnly ? "bg-amber-500/20 border-amber-500/50" : "bg-amber-500/10 border-amber-500/30"}`}>
          <div className="flex items-center justify-between gap-2">
            <button onClick={() => setShowDuplicatesOnly(v => !v)} className="flex items-center gap-2 flex-1 text-left text-amber-400">
              <span className="text-sm font-semibold">⚠ 중복 회원 {duplicateGroups.length}건</span>
              <span className="text-xs opacity-70">{duplicateGroups.map(g => g[0].name).join(", ")}</span>
            </button>
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => { setMergeResult(null); mergeMutation.mutate(); }}
                disabled={mergeMutation.isPending}
                className="text-xs px-2.5 py-1 rounded-lg bg-amber-500 text-white font-medium hover:bg-amber-400 disabled:opacity-50"
              >
                {mergeMutation.isPending ? "병합 중..." : "통합 실행"}
              </button>
              <button onClick={() => setShowDuplicatesOnly(v => !v)} className="text-xs text-amber-400">
                {showDuplicatesOnly ? "전체보기" : "중복만 보기"}
              </button>
              <button onClick={() => { setHideDuplicateBanner(true); setShowDuplicatesOnly(false); }} className="text-xs text-amber-400/60 hover:text-amber-400">
                닫기
              </button>
            </div>
          </div>
          {mergeResult && (
            <pre className="mt-2 text-[11px] text-amber-300/80 whitespace-pre-wrap leading-relaxed">{mergeResult}</pre>
          )}
        </div>
      )}

      {/* 검색 */}
      <div className="flex gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <input
            type="text"
            placeholder="회원명, 연락처, 트레이너, 메모 검색..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            className="w-full pl-9 pr-4 py-2.5 bg-input border border-border rounded-lg text-sm outline-none focus:ring-1 focus:ring-primary"
          />
        </div>
        {search && (
          <button
            onClick={() => setSearch("")}
            className="px-3 py-2.5 rounded-lg border border-border text-xs text-muted-foreground hover:text-foreground transition-colors"
          >
            초기화
          </button>
        )}
      </div>

      {/* 목록 */}
      <div className="space-y-2">
        {isLoading && (
          <p className="text-center text-muted-foreground py-8 text-sm">불러오는 중...</p>
        )}
        {!isLoading && (!filtered || filtered.length === 0) && (
          <p className="text-center text-muted-foreground py-8 text-sm">검색 결과가 없습니다</p>
        )}
        {(showDuplicatesOnly ? duplicateGroups : filtered)?.map((group) => {
          const primary = group.find(g => memberType(g.packages, g.status, g.hasPtRevenue, g.hasDietRevenue) === "PT") ?? group[0];
          const types = Array.from(new Set(group.map(g => memberType(g.packages, g.status, g.hasPtRevenue, g.hasDietRevenue))));
          const pkgLabel = group
            .flatMap(g => g.packages.map(p => p.packageName).filter(Boolean))
            .filter((v, i, a) => a.indexOf(v) === i)
            .join(", ");
          const trainerNames = Array.from(new Set(group.map(g => g.trainerName).filter(Boolean)));
          const isDuplicate = group.length > 1;
          const hasLocker = group.some(g => (g as any).lockerNumber);
          const hasUniform = group.some(g => (g as any).hasUniform);
          const isOnlyEtc = types.length === 1 && types[0] === "기타";
          const displayTypes = isOnlyEtc ? [] : types.filter(t => t !== "기타");
          const isPaused = group.some(g => g.status === "paused");
          const isEnded = group.every(g => g.status === "ended");
          const typeStyle = (t: string) =>
            t === "PT" ? "bg-blue-500/20 text-blue-400 border-blue-500/30"
            : t === "다이어트" ? "bg-purple-500/20 text-purple-400 border-purple-500/30"
            : "bg-green-500/20 text-green-400 border-green-500/30";

          // D-Day 계산
          const dDay = (() => {
            if (!primary.membershipEnd) return null;
            const today = new Date(); today.setHours(0, 0, 0, 0);
            const end = new Date(primary.membershipEnd); end.setHours(0, 0, 0, 0);
            const diff = Math.round((end.getTime() - today.getTime()) / 86400000);
            if (diff > 0) return { label: `D-${diff}`, urgent: diff <= 7 };
            if (diff === 0) return { label: "D-Day", urgent: true };
            return { label: `D+${Math.abs(diff)}`, urgent: false, expired: true };
          })();

          return (
            <div
              key={primary.id}
              role="button"
              tabIndex={0}
              onClick={() => setLocation(`/members/${primary.id}`)}
              onKeyDown={(e) => e.key === "Enter" && setLocation(`/members/${primary.id}`)}
              className="w-full text-left bg-card border border-border rounded-xl px-4 py-3 hover:bg-accent transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex-1 min-w-0">
                  {/* 이름 + 상태 뱃지 + D-Day */}
                  <div className="flex items-center gap-2 mb-1.5">
                    <span className="font-semibold text-sm">{primary.name}</span>
                    {isEnded && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded border font-medium bg-gray-500/20 text-gray-400 border-gray-500/30">마감</span>
                    )}
                    {!isEnded && isPaused && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded border font-medium bg-orange-500/20 text-orange-400 border-orange-500/30">정지</span>
                    )}
                    {isDuplicate && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded border bg-amber-500/10 text-amber-400 border-amber-500/30">통합</span>
                    )}
                    {dDay && (
                      <span className={`ml-auto text-[10px] font-medium tabular-nums ${dDay.expired ? "text-muted-foreground" : dDay.urgent ? "text-yellow-400" : "text-muted-foreground"}`}>
                        {dDay.label}
                      </span>
                    )}
                  </div>
                  {/* 타입 뱃지 + 패키지 이름 */}
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {displayTypes.map(t => (
                      <span key={t} className={`text-[10px] px-1.5 py-0.5 rounded font-medium border ${typeStyle(t)}`}>{t}</span>
                    ))}
                    {hasLocker && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded font-medium border bg-cyan-500/20 text-cyan-400 border-cyan-500/30">락커</span>
                    )}
                    {hasUniform && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded font-medium border bg-purple-500/20 text-purple-400 border-purple-500/30">운동복</span>
                    )}
                    {pkgLabel && <span className="text-xs text-muted-foreground truncate">{pkgLabel}</span>}
                  </div>
                  {/* 트레이너 + 기간 */}
                  {(trainerNames.length > 0 || primary.membershipStart) && (
                    <div className="flex items-center gap-1 text-xs text-muted-foreground mt-1">
                      {trainerNames.length > 0 && <span>{trainerNames.join(", ")}</span>}
                      {trainerNames.length > 0 && primary.membershipStart && <span>·</span>}
                      {primary.membershipStart && (
                        <span>
                          {primary.membershipStart}
                          {primary.membershipEnd ? ` ~ ${primary.membershipEnd}` : ""}
                        </span>
                      )}
                    </div>
                  )}
                  {/* 중복 상세 */}
                  {isDuplicate && (
                    <div className="mt-2 pt-2 border-t border-amber-500/20 space-y-1">
                      {group.map((g, i) => (
                        <div key={g.id} className="flex items-center gap-2 text-[11px] text-amber-400/80">
                          <span className="font-medium">#{i + 1}</span>
                          <span>ID {g.id}</span>
                          <span>·</span>
                          <span>{g.status === "active" ? "활성" : g.status === "paused" ? "정지" : "만료"}</span>
                          <span>·</span>
                          <span>패키지 {g.packages.length}개</span>
                          <span>·</span>
                          <span>등록 {g.createdAt?.slice(0, 10) ?? "-"}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    onClick={(e) => { e.stopPropagation(); setLocation(`/members/${primary.id}/edit`); }}
                    className="flex items-center gap-1 text-[11px] px-2 py-1 rounded-lg border border-border text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
                  >
                    <Pencil className="h-3 w-3" />
                    수정
                  </button>
                  <ChevronRight className="h-4 w-4 text-muted-foreground" />
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {filtered && filtered.length > 0 && (
        <p className="text-sm text-muted-foreground text-center py-2">
          합계 ({filtered.length}건)
        </p>
      )}

      {/* 통계 모달 */}
      {statModal && stats && (() => {
        const labelMap: Record<NonNullable<StatModal>, string> = {
          total: "전체 회원",
          active: "활성 회원",
          expiringSoon: "만료 임박 (7일)",
          expired: "만료 회원",
          paused: "정지 회원",
          newThisMonth: "이번달 신규",
        };
        const modalMembers = stats.memberLists[statModal];
        const today = new Date(); today.setHours(0, 0, 0, 0);
        return (
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }} onClick={() => setStatModal(null)}>
            <div className="bg-card border border-border rounded-t-2xl sm:rounded-2xl w-full max-w-lg flex flex-col" style={{ maxHeight: 'calc(75svh - env(safe-area-inset-bottom))' }} onClick={(e) => e.stopPropagation()}>
              {/* 모달 헤더 */}
              <div className="flex items-center justify-between px-4 py-3 border-b border-border">
                <span className="font-semibold text-sm">{labelMap[statModal]} <span className="text-muted-foreground font-normal">({modalMembers.length}명)</span></span>
                <button onClick={() => setStatModal(null)} className="p-1 rounded-lg hover:bg-accent transition-colors">
                  <X className="h-4 w-4" />
                </button>
              </div>
              {/* 모달 목록 */}
              <div className="overflow-y-auto flex-1 divide-y divide-border">
                {modalMembers.length === 0 && (
                  <p className="text-center text-muted-foreground py-8 text-sm">해당 회원이 없습니다</p>
                )}
                {modalMembers.map(m => {
                  const mType = memberType(m.packages, m.status, m.hasPtRevenue, m.hasDietRevenue);
                  const dDay = (() => {
                    if (!m.membershipEnd) return null;
                    const end = new Date(m.membershipEnd); end.setHours(0, 0, 0, 0);
                    const diff = Math.round((end.getTime() - today.getTime()) / 86400000);
                    if (diff > 0) return { label: `D-${diff}`, urgent: diff <= 7, expired: false };
                    if (diff === 0) return { label: "D-Day", urgent: true, expired: false };
                    return { label: `D+${Math.abs(diff)}`, urgent: false, expired: true };
                  })();
                  return (
                    <button
                      key={m.id}
                      onClick={() => { setStatModal(null); setLocation(`/members/${m.id}`); }}
                      className="w-full flex items-center gap-3 px-4 py-3 hover:bg-accent transition-colors text-left"
                    >
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-sm">{m.name}</span>
                          {m.status === "paused" && <span className="text-[10px] px-1 py-0.5 rounded border font-medium bg-orange-500/20 text-orange-400 border-orange-500/30">정지</span>}
                          {mType === "PT" && <span className="text-[10px] px-1 py-0.5 rounded border font-medium bg-blue-500/20 text-blue-400 border-blue-500/30">PT</span>}
                          {mType === "헬스" && <span className="text-[10px] px-1 py-0.5 rounded border font-medium bg-green-500/20 text-green-400 border-green-500/30">헬스</span>}
                          {mType === "다이어트" && <span className="text-[10px] px-1 py-0.5 rounded border font-medium bg-purple-500/20 text-purple-400 border-purple-500/30">다이어트</span>}
                        </div>
                        {m.trainerName && <p className="text-xs text-muted-foreground mt-0.5">{m.trainerName}</p>}
                      </div>
                      {dDay && (
                        <span className={`text-xs font-medium tabular-nums shrink-0 ${dDay.expired ? "text-muted-foreground" : dDay.urgent ? "text-yellow-400" : "text-muted-foreground"}`}>
                          {dDay.label}
                        </span>
                      )}
                      <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0" />
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })()}

    </div>
  );
}
