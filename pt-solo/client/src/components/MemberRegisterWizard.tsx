import { useState, useEffect } from "react";
import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { UserPlus, RefreshCw, ChevronLeft, X, Check, Search, MessageSquare, PenLine } from "lucide-react";
import ContractSignFlow from "@/components/ContractSignFlow";

const DRAFT_KEY = "fitstep_member_draft";

const PRESET_PROGRAMS = ["PT", "필라테스", "그룹"];
const PRESET_SESSIONS = [10, 20, 30];

type Draft = {
  mode: "new" | "renew" | "consultation" | null;
  name: string;
  phone: string;
  gender: string;
  birthDate: string;
  visitRoute: string;
  consultMemo: string;
  programName: string;
  sessions: number | null;
  customSessions: string;
  paidAmount: string;
  membershipStart: string;
  membershipEnd: string;
  paymentMethod: string;
  step: number;
};

const EMPTY: Draft = {
  mode: null, name: "", phone: "", gender: "", birthDate: "", visitRoute: "", consultMemo: "",
  programName: "", sessions: null, customSessions: "", paidAmount: "", membershipStart: "", membershipEnd: "",
  paymentMethod: "", step: 1,
};

export function readDraft(): Draft | null {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const d = { ...EMPTY, ...(JSON.parse(raw) as Partial<Draft>) } as Draft;
    return d.name?.trim() ? d : null;
  } catch { return null; }
}

export function clearDraft() {
  try { localStorage.removeItem(DRAFT_KEY); } catch { /* 저장소 차단 환경 */ }
}

// Steps per mode (after mode selection, subSteps start at 1):
// new:          name(2) → phone(3) → program(4) → sessions(5) → amount(6) → payMethod(7)
// renew:        member(2) → program(3) → sessions(4) → amount(5) → payMethod(6)
// consultation: name(2) → phone(3) → route(4) → memo(5)
function getMaxStep(mode: Draft["mode"]): number {
  if (mode === "new") return 6;
  if (mode === "renew") return 5;
  if (mode === "consultation") return 4;
  return 0;
}

export default function MemberRegisterWizard({ open, onClose, resumeDraft }: {
  open: boolean;
  onClose: () => void;
  resumeDraft?: boolean;
}) {
  const [, navigate] = useLocation();
  const [d, setD] = useState<Draft>(EMPTY);
  const [done, setDone] = useState<{ id: number; name: string } | null>(null);
  const [signToken, setSignToken] = useState<string | null>(null);
  const [renewSearch, setRenewSearch] = useState("");
  const [renewTarget, setRenewTarget] = useState<{ id: number; name: string } | null>(null);

  const utils = trpc.useUtils();
  const createMutation = trpc.members.create.useMutation();
  const addPackageMutation = trpc.pt.addPackage.useMutation();
  const createLeadMutation = trpc.leads.create.useMutation();
  const createContractMutation = trpc.eContract.create.useMutation();
  const { data: lowSessions = [] } = trpc.members.getLowSessions.useQuery({ threshold: 6 }, { enabled: open && d.mode === "renew" });
  const { data: allMembers = [] } = trpc.members.list.useQuery(undefined, { enabled: open && d.mode === "renew" });

  useEffect(() => {
    if (!open) return;
    setDone(null);
    setRenewTarget(null);
    setRenewSearch("");
    setD(resumeDraft ? (readDraft() ?? EMPTY) : EMPTY);
  }, [open, resumeDraft]);

  function set<K extends keyof Draft>(k: K, v: Draft[K]) {
    setD(prev => ({ ...prev, [k]: v }));
  }

  function goNext() {
    setD(prev => ({ ...prev, step: prev.step + 1 }));
  }

  // Chip auto-advance: select a chip value then slide to next step after brief delay
  function pickChipAndNext(updater: (prev: Draft) => Partial<Draft>) {
    setD(prev => ({ ...prev, ...updater(prev) }));
    setTimeout(() => setD(prev => ({ ...prev, step: prev.step + 1 })), 160);
  }

  function handleClose() {
    if (!done && d.name.trim()) {
      try { localStorage.setItem(DRAFT_KEY, JSON.stringify(d)); } catch { /* 저장소 차단 환경 */ }
      toast("작성 중인 내용을 저장했어요.");
    }
    onClose();
  }

  const sessions = d.sessions ?? (parseInt(d.customSessions) || 0);

  async function startContractSigning() {
    const paid = d.paidAmount ? Number(d.paidAmount.replace(/[^0-9]/g, "")) : undefined;
    try {
      const r: any = await createContractMutation.mutateAsync({
        memberName: d.name.trim() || done?.name,
        memberPhone: d.phone.trim() || undefined,
        memberBirth: d.birthDate || undefined,
        programName: d.programName.trim() || undefined,
        programSessions: sessions || undefined,
        programPrice: paid,
        paymentDate: paid ? new Date().toISOString().slice(0, 10) : undefined,
        programStartDate: d.membershipStart || undefined,
        programEndDate: d.membershipEnd || undefined,
      });
      if (r?.token) setSignToken(r.token);
    } catch (err: any) {
      toast.error(err.message || "계약서를 만들지 못했어요.");
    }
  }

  async function submitNew() {
    if (!d.name.trim()) return;
    const payload: any = { name: d.name.trim(), grade: "basic", status: "active" };
    if (d.phone.trim()) payload.phone = d.phone.trim();
    if (d.gender) payload.gender = d.gender;
    if (d.birthDate) payload.birthDate = d.birthDate;
    if (d.visitRoute) payload.visitRoute = d.visitRoute;
    if (d.membershipStart) payload.membershipStart = d.membershipStart;
    if (d.membershipEnd) payload.membershipEnd = d.membershipEnd;
    if (sessions > 0) {
      payload.hasContract = true;
      payload.ptSessions = String(sessions);
      if (d.programName.trim()) payload.ptProgram = d.programName.trim();
      if (d.paidAmount) payload.paidAmount = Number(d.paidAmount.replace(/[^0-9]/g, ""));
      if (d.paymentMethod) payload.paymentMethod = d.paymentMethod;
    }
    try {
      const result = await createMutation.mutateAsync(payload);
      clearDraft();
      utils.members.list.invalidate();
      utils.dashboard.getStats.invalidate();
      setDone({ id: result.id, name: d.name.trim() });
    } catch (err: any) {
      toast.error(err.message || "등록에 실패했어요.");
    }
  }

  async function submitRenew() {
    if (!renewTarget || sessions <= 0) return;
    try {
      await addPackageMutation.mutateAsync({
        memberId: renewTarget.id,
        totalSessions: sessions,
        ...(d.programName.trim() ? { ptProgram: d.programName.trim() } : {}),
        ...(d.paidAmount ? { paymentAmount: Number(d.paidAmount.replace(/[^0-9]/g, "")) } : {}),
        ...(d.paymentMethod ? { paymentMethod: d.paymentMethod as any } : {}),
        ...(d.membershipStart ? { startDate: d.membershipStart } : {}),
        ...(d.membershipEnd ? { expiryDate: d.membershipEnd } : {}),
      });
      clearDraft();
      utils.members.list.invalidate();
      utils.dashboard.getStats.invalidate();
      setDone({ id: renewTarget.id, name: renewTarget.name });
    } catch (err: any) {
      toast.error(err.message || "재등록에 실패했어요.");
    }
  }

  async function submitConsultation() {
    if (!d.name.trim()) return;
    try {
      const payload: any = { name: d.name.trim() };
      if (d.phone.trim()) payload.phone = d.phone.trim();
      const noteParts: string[] = [];
      if (d.visitRoute) noteParts.push(`유입: ${d.visitRoute}`);
      if (d.consultMemo.trim()) noteParts.push(d.consultMemo.trim());
      if (noteParts.length > 0) payload.consultationNote = noteParts.join("\n");
      await createLeadMutation.mutateAsync(payload);
      clearDraft();
      utils.leads.invalidate();
      setDone({ id: 0, name: d.name.trim() });
    } catch (err: any) {
      toast.error(err.message || "상담 등록에 실패했어요.");
    }
  }

  if (!open) return null;

  const busy = createMutation.isPending || addPackageMutation.isPending || createLeadMutation.isPending;
  const renewCandidates = renewSearch.trim()
    ? (allMembers as any[]).filter(m => m.name.includes(renewSearch.trim()))
    : (lowSessions as any[]);

  const maxStep = getMaxStep(d.mode);
  const subStep = d.step - 1; // 0 at mode selection, 1+ after

  return (
    <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center">
      <div className="absolute inset-0 bg-black/60" onClick={handleClose} />
      <div
        className="relative w-full sm:w-[400px] sm:max-w-[calc(100vw-2rem)] bg-card border-t sm:border border-border sm:rounded-2xl rounded-t-3xl shadow-2xl flex flex-col"
        style={{ maxHeight: "min(calc(88dvh / var(--vz, 1)), 640px)" }}
      >
        {/* 헤더 */}
        <div className="flex items-center gap-2 px-4 py-3 border-b border-border shrink-0">
          {d.step > 1 && !done && (
            <button onClick={() => set("step", d.step - 1)} className="text-muted-foreground hover:text-foreground -ml-1 p-0.5">
              <ChevronLeft className="h-5 w-5" />
            </button>
          )}
          <span className="text-sm font-semibold flex-1">
            {done
              ? (d.mode === "consultation" ? "상담 등록 완료" : "등록 완료")
              : d.mode === "renew" ? "재등록"
              : d.mode === "consultation" ? "상담 등록"
              : "회원 등록"}
          </span>
          {!done && d.mode !== null && maxStep > 0 && (
            <span className="text-[11px] text-muted-foreground">{subStep} / {maxStep}</span>
          )}
          <button onClick={handleClose} className="text-muted-foreground hover:text-foreground p-0.5">
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 진행 바 */}
        {!done && d.mode !== null && maxStep > 0 && (
          <div className="h-0.5 bg-muted shrink-0">
            <div
              className="h-full bg-primary transition-all duration-300 ease-out"
              style={{ width: `${(subStep / maxStep) * 100}%` }}
            />
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-5 py-6 min-h-0">

          {/* ───── 완료 화면 ───── */}
          {done ? (
            <div className="space-y-5 text-center">
              <div className="w-14 h-14 rounded-full bg-green-500/10 flex items-center justify-center mx-auto">
                <Check className="h-7 w-7 text-green-500" />
              </div>
              <div>
                <p className="text-sm font-semibold">
                  {done.name} {d.mode === "consultation" ? "상담" : d.mode === "renew" ? "재등록" : "등록"} 완료
                </p>
                {d.mode !== "consultation" && sessions > 0 && (
                  <p className="text-xs text-muted-foreground mt-1">
                    {d.programName.trim() || "프로그램"} {sessions}회가 함께 등록됐어요.
                  </p>
                )}
                {d.mode === "consultation" && (
                  <p className="text-xs text-muted-foreground mt-1">상담 목록에 추가됐어요.</p>
                )}
              </div>
              <div className="space-y-2 pt-2">
                <p className="text-[11px] font-semibold text-muted-foreground">다음 할 일</p>
                {d.mode === "consultation" ? (
                  <button onClick={() => { navigate("/leads"); onClose(); }}
                    className="w-full py-3 rounded-xl bg-primary text-primary-foreground text-sm font-semibold hover:opacity-90">
                    상담 목록 보기
                  </button>
                ) : (<>
                  {sessions > 0 && (
                    <button onClick={startContractSigning} disabled={createContractMutation.isPending}
                      className="w-full flex items-center justify-center gap-1.5 py-3 rounded-xl bg-primary text-primary-foreground text-sm font-semibold hover:opacity-90 disabled:opacity-50">
                      <PenLine className="h-4 w-4" />
                      {createContractMutation.isPending ? "계약서 준비 중..." : "계약서 작성하고 서명받기"}
                    </button>
                  )}
                  <button onClick={() => { navigate(`/members/${done.id}`); onClose(); }}
                    className={`w-full py-3 rounded-xl text-sm font-semibold hover:opacity-90 ${
                      sessions > 0 ? "border border-border text-foreground hover:bg-accent/50" : "bg-primary text-primary-foreground"
                    }`}>
                    {d.mode === "renew" ? "입금 처리하기" : "첫 수업 기록하기"}
                  </button>
                </>)}
                <button onClick={onClose}
                  className="w-full py-3 rounded-xl border border-border text-sm font-medium text-muted-foreground hover:bg-accent/50">
                  나중에
                </button>
              </div>
            </div>
          ) : (
            <>

              {/* ───── 1단계: 모드 선택 ───── */}
              {d.step === 1 && (
                <div className="space-y-3">
                  <p className="text-base font-bold mb-4">어떤 건가요?</p>
                  <button onClick={() => setD(p => ({ ...p, mode: "consultation", step: 2 }))}
                    className="w-full flex items-center gap-3 p-4 rounded-2xl border border-border hover:border-primary hover:bg-accent/40 transition-colors text-left">
                    <div className="w-9 h-9 rounded-xl bg-violet-500/10 flex items-center justify-center shrink-0">
                      <MessageSquare className="h-4 w-4 text-violet-500" />
                    </div>
                    <div>
                      <p className="text-sm font-semibold">상담</p>
                      <p className="text-[11px] text-muted-foreground">상담 고객 정보 기록</p>
                    </div>
                  </button>
                  <button onClick={() => setD(p => ({ ...p, mode: "new", step: 2 }))}
                    className="w-full flex items-center gap-3 p-4 rounded-2xl border border-border hover:border-primary hover:bg-accent/40 transition-colors text-left">
                    <div className="w-9 h-9 rounded-xl bg-indigo-500/10 flex items-center justify-center shrink-0">
                      <UserPlus className="h-4 w-4 text-indigo-500" />
                    </div>
                    <div>
                      <p className="text-sm font-semibold">신규 등록</p>
                      <p className="text-[11px] text-muted-foreground">처음 등록하는 회원</p>
                    </div>
                  </button>
                  <button onClick={() => setD(p => ({ ...p, mode: "renew", step: 2 }))}
                    className="w-full flex items-center gap-3 p-4 rounded-2xl border border-border hover:border-primary hover:bg-accent/40 transition-colors text-left">
                    <div className="w-9 h-9 rounded-xl bg-teal-500/10 flex items-center justify-center shrink-0">
                      <RefreshCw className="h-4 w-4 text-teal-500" />
                    </div>
                    <div>
                      <p className="text-sm font-semibold">재등록</p>
                      <p className="text-[11px] text-muted-foreground">기존 회원에게 세션 추가</p>
                    </div>
                  </button>
                </div>
              )}

              {/* ───── 이름 (new 2단계 · consultation 2단계) ───── */}
              {d.step === 2 && (d.mode === "new" || d.mode === "consultation") && (
                <div className="flex flex-col gap-6">
                  <p className="text-2xl font-bold leading-snug">이름이 뭔가요?</p>
                  <input
                    autoFocus
                    value={d.name}
                    onChange={e => set("name", e.target.value)}
                    onKeyDown={e => { if (e.key === "Enter" && d.name.trim()) goNext(); }}
                    placeholder="홍길동"
                    className="w-full px-4 py-4 text-xl rounded-2xl border-2 border-border bg-background focus:outline-none focus:border-primary transition-colors"
                  />
                  <button onClick={goNext} disabled={!d.name.trim()}
                    className="w-full py-3.5 rounded-2xl bg-primary text-primary-foreground text-sm font-semibold disabled:opacity-40 hover:opacity-90 transition-opacity">
                    다음
                  </button>
                </div>
              )}

              {/* ───── 회원 선택 (renew 2단계) ───── */}
              {d.step === 2 && d.mode === "renew" && (
                <div className="space-y-3">
                  <p className="text-2xl font-bold leading-snug mb-2">누구를 재등록할까요?</p>
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                    <input value={renewSearch} onChange={e => setRenewSearch(e.target.value)} placeholder="회원 이름 검색"
                      className="w-full pl-9 pr-3 py-2.5 text-sm rounded-xl border border-border bg-background focus:outline-none focus:ring-2 focus:ring-primary/40" />
                  </div>
                  {!renewSearch.trim() && (
                    <p className="text-[11px] text-muted-foreground">잔여 6회 이하 · 재등록 안내가 필요한 회원</p>
                  )}
                  <div className="space-y-1.5 max-h-64 overflow-y-auto">
                    {renewCandidates.length === 0 && (
                      <p className="text-[11px] text-muted-foreground text-center py-6">
                        {renewSearch.trim() ? "검색 결과가 없어요." : "재등록 대상 회원이 없어요. 이름으로 검색해보세요."}
                      </p>
                    )}
                    {renewCandidates.slice(0, 30).map((m: any) => (
                      <button key={m.id}
                        onClick={() => {
                          setRenewTarget({ id: m.id, name: m.name });
                          setD(p => ({ ...p, name: m.name, step: 3 }));
                        }}
                        className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl border border-border hover:border-primary hover:bg-accent/40 transition-colors text-left">
                        <span className="text-sm font-medium">{m.name}</span>
                        {m.remainingSessions != null && (
                          <span className="text-[11px] text-muted-foreground">잔여 {m.remainingSessions}회</span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* ───── 연락처 (new 3단계 · consultation 3단계) ───── */}
              {d.step === 3 && (d.mode === "new" || d.mode === "consultation") && (
                <div className="flex flex-col gap-6">
                  <div>
                    <p className="text-2xl font-bold leading-snug">연락처가 있나요?</p>
                    <p className="text-sm text-muted-foreground mt-1.5">없으면 건너뛰세요.</p>
                  </div>
                  <input
                    autoFocus
                    value={d.phone}
                    onChange={e => set("phone", e.target.value)}
                    onKeyDown={e => { if (e.key === "Enter") goNext(); }}
                    placeholder="010-0000-0000"
                    inputMode="tel"
                    className="w-full px-4 py-4 text-xl rounded-2xl border-2 border-border bg-background focus:outline-none focus:border-primary transition-colors"
                  />
                  <div className="flex flex-col gap-2">
                    <button onClick={goNext}
                      className="w-full py-3.5 rounded-2xl bg-primary text-primary-foreground text-sm font-semibold hover:opacity-90 transition-opacity">
                      다음
                    </button>
                    <button onClick={() => { set("phone", ""); goNext(); }}
                      className="w-full py-2.5 rounded-2xl text-sm text-muted-foreground hover:text-foreground transition-colors">
                      건너뛰기
                    </button>
                  </div>
                </div>
              )}

              {/* ───── 프로그램 (new 4단계 · renew 3단계) ───── */}
              {((d.step === 4 && d.mode === "new") || (d.step === 3 && d.mode === "renew")) && (
                <div className="flex flex-col gap-5">
                  <div>
                    <p className="text-2xl font-bold leading-snug">어떤 프로그램인가요?</p>
                    <p className="text-sm text-muted-foreground mt-1.5">없으면 건너뛰세요.</p>
                  </div>
                  <div className="grid grid-cols-3 gap-2.5">
                    {PRESET_PROGRAMS.map(name => (
                      <button key={name}
                        onClick={() => pickChipAndNext(() => ({ programName: name }))}
                        className={`py-3.5 rounded-2xl text-sm font-bold border-2 transition-all ${
                          d.programName === name
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border text-foreground hover:border-primary/40"
                        }`}>{name}</button>
                    ))}
                  </div>
                  <input
                    value={d.programName}
                    onChange={e => set("programName", e.target.value)}
                    placeholder="직접 입력 (예: 재활 PT)"
                    className="w-full px-4 py-3 text-sm rounded-2xl border-2 border-border bg-background focus:outline-none focus:border-primary transition-colors"
                  />
                  <div className="flex flex-col gap-2">
                    <button onClick={goNext}
                      className="w-full py-3.5 rounded-2xl bg-primary text-primary-foreground text-sm font-semibold hover:opacity-90 transition-opacity">
                      다음
                    </button>
                    <button onClick={() => { set("programName", ""); goNext(); }}
                      className="w-full py-2.5 rounded-2xl text-sm text-muted-foreground hover:text-foreground transition-colors">
                      건너뛰기
                    </button>
                  </div>
                </div>
              )}

              {/* ───── 횟수 (new 5단계 · renew 4단계) ───── */}
              {((d.step === 5 && d.mode === "new") || (d.step === 4 && d.mode === "renew")) && (
                <div className="flex flex-col gap-5">
                  <div>
                    <p className="text-2xl font-bold leading-snug">몇 회 등록할까요?</p>
                    {d.mode === "new" && (
                      <p className="text-sm text-muted-foreground mt-1.5">없으면 건너뛰세요.</p>
                    )}
                  </div>
                  <div className="grid grid-cols-3 gap-2.5">
                    {PRESET_SESSIONS.map(n => (
                      <button key={n}
                        onClick={() => pickChipAndNext(() => ({ sessions: n, customSessions: "" }))}
                        className={`py-4 rounded-2xl text-base font-bold border-2 transition-all ${
                          d.sessions === n
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border text-foreground hover:border-primary/40"
                        }`}>{n}회</button>
                    ))}
                  </div>
                  <input
                    value={d.customSessions}
                    onChange={e => setD(prev => ({ ...prev, customSessions: e.target.value.replace(/[^0-9]/g, ""), sessions: null }))}
                    placeholder="직접 입력 (회수)"
                    inputMode="numeric"
                    className="w-full px-4 py-3 text-sm rounded-2xl border-2 border-border bg-background focus:outline-none focus:border-primary transition-colors"
                  />
                  <div className="flex flex-col gap-2">
                    <button onClick={goNext} disabled={d.mode === "renew" && sessions <= 0}
                      className="w-full py-3.5 rounded-2xl bg-primary text-primary-foreground text-sm font-semibold disabled:opacity-40 hover:opacity-90 transition-opacity">
                      다음
                    </button>
                    {d.mode === "new" && (
                      <button onClick={() => { setD(prev => ({ ...prev, sessions: null, customSessions: "" })); goNext(); }}
                        className="w-full py-2.5 rounded-2xl text-sm text-muted-foreground hover:text-foreground transition-colors">
                        건너뛰기
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* ───── 결제 금액 (new 6단계 · renew 5단계) ───── */}
              {((d.step === 6 && d.mode === "new") || (d.step === 5 && d.mode === "renew")) && (
                <div className="flex flex-col gap-6">
                  <div>
                    <p className="text-2xl font-bold leading-snug">결제 금액은요?</p>
                    <p className="text-sm text-muted-foreground mt-1.5">나중에 입력해도 돼요.</p>
                  </div>
                  <div className="relative">
                    <input
                      autoFocus
                      value={d.paidAmount}
                      onChange={e => set("paidAmount", e.target.value.replace(/[^0-9]/g, ""))}
                      onKeyDown={e => { if (e.key === "Enter") goNext(); }}
                      placeholder="0"
                      inputMode="numeric"
                      className="w-full px-4 py-4 text-xl rounded-2xl border-2 border-border bg-background focus:outline-none focus:border-primary transition-colors pr-14"
                    />
                    <span className="absolute right-4 top-1/2 -translate-y-1/2 text-muted-foreground text-base">원</span>
                  </div>
                  <div className="flex flex-col gap-2">
                    <button onClick={goNext}
                      className="w-full py-3.5 rounded-2xl bg-primary text-primary-foreground text-sm font-semibold hover:opacity-90 transition-opacity">
                      다음
                    </button>
                    <button onClick={() => { set("paidAmount", ""); goNext(); }}
                      className="w-full py-2.5 rounded-2xl text-sm text-muted-foreground hover:text-foreground transition-colors">
                      건너뛰기
                    </button>
                  </div>
                </div>
              )}

              {/* ───── 결제 방법 → 최종 (new 7단계 · renew 6단계) ───── */}
              {((d.step === 7 && d.mode === "new") || (d.step === 6 && d.mode === "renew")) && (
                <div className="flex flex-col gap-5">
                  <div>
                    <p className="text-2xl font-bold leading-snug">결제 방법은요?</p>
                    <p className="text-sm text-muted-foreground mt-1.5">선택하고 등록 완료를 눌러요.</p>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    {["카드", "현금", "계좌이체", "지역화폐"].map(pm => (
                      <button key={pm}
                        onClick={() => set("paymentMethod", d.paymentMethod === pm ? "" : pm)}
                        className={`py-3.5 rounded-2xl text-sm font-bold border-2 transition-all ${
                          d.paymentMethod === pm
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border text-foreground hover:border-primary/40"
                        }`}>{pm}</button>
                    ))}
                  </div>
                  <div className="flex flex-col gap-2 mt-1">
                    <button
                      onClick={d.mode === "renew" ? submitRenew : submitNew}
                      disabled={busy}
                      className="w-full py-3.5 rounded-2xl bg-primary text-primary-foreground text-sm font-semibold disabled:opacity-50 hover:opacity-90 transition-opacity">
                      {busy ? "등록 중..." : d.mode === "renew" ? "재등록 완료" : sessions > 0 ? "등록 완료" : "프로그램 없이 등록"}
                    </button>
                    {d.mode === "new" && sessions <= 0 && (
                      <p className="text-[11px] text-muted-foreground text-center">프로그램은 나중에 추가할 수 있어요.</p>
                    )}
                  </div>
                </div>
              )}

              {/* ───── 유입 경로 (consultation 4단계) ───── */}
              {d.step === 4 && d.mode === "consultation" && (
                <div className="flex flex-col gap-6">
                  <div>
                    <p className="text-2xl font-bold leading-snug">어떻게 오셨나요?</p>
                    <p className="text-sm text-muted-foreground mt-1.5">유입 경로를 간단히 적어요.</p>
                  </div>
                  <input
                    autoFocus
                    value={d.visitRoute}
                    onChange={e => set("visitRoute", e.target.value)}
                    onKeyDown={e => { if (e.key === "Enter") goNext(); }}
                    placeholder="인스타그램, 지인 소개, 현수막 등"
                    className="w-full px-4 py-4 text-base rounded-2xl border-2 border-border bg-background focus:outline-none focus:border-primary transition-colors"
                  />
                  <div className="flex flex-col gap-2">
                    <button onClick={goNext}
                      className="w-full py-3.5 rounded-2xl bg-primary text-primary-foreground text-sm font-semibold hover:opacity-90 transition-opacity">
                      다음
                    </button>
                    <button onClick={() => { set("visitRoute", ""); goNext(); }}
                      className="w-full py-2.5 rounded-2xl text-sm text-muted-foreground hover:text-foreground transition-colors">
                      건너뛰기
                    </button>
                  </div>
                </div>
              )}

              {/* ───── 메모 → 최종 (consultation 5단계) ───── */}
              {d.step === 5 && d.mode === "consultation" && (
                <div className="flex flex-col gap-5">
                  <div>
                    <p className="text-2xl font-bold leading-snug">상담 메모가 있나요?</p>
                    <p className="text-sm text-muted-foreground mt-1.5">목적, 특이사항 등 자유롭게 적어요.</p>
                  </div>
                  <textarea
                    autoFocus
                    value={d.consultMemo}
                    onChange={e => set("consultMemo", e.target.value)}
                    placeholder="예) 체중 감량 목적, 허리 통증 주의"
                    rows={4}
                    className="w-full px-4 py-3.5 text-sm rounded-2xl border-2 border-border bg-background focus:outline-none focus:border-primary transition-colors resize-none"
                  />
                  <div className="flex flex-col gap-2">
                    <button onClick={submitConsultation} disabled={busy}
                      className="w-full py-3.5 rounded-2xl bg-primary text-primary-foreground text-sm font-semibold disabled:opacity-50 hover:opacity-90 transition-opacity">
                      {busy ? "등록 중..." : "상담 등록 완료"}
                    </button>
                    <button onClick={() => { set("consultMemo", ""); submitConsultation(); }} disabled={busy}
                      className="w-full py-2.5 rounded-2xl text-sm text-muted-foreground hover:text-foreground transition-colors disabled:opacity-40">
                      메모 없이 등록
                    </button>
                  </div>
                </div>
              )}

            </>
          )}
        </div>
      </div>

      {signToken && (
        <ContractSignFlow
          token={signToken}
          onClose={() => setSignToken(null)}
          onSigned={() => {
            setSignToken(null);
            toast.success("계약서 서명이 완료됐어요.");
            onClose();
          }}
        />
      )}
    </div>
  );
}
