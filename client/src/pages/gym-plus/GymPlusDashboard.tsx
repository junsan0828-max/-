import { useState } from "react";
import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { GymPlusEventDetailContent } from "./GymPlusEventDetail";
import { membershipTypeLabel } from "@/lib/membership";

const KAKAO_CHAT_URL = "http://pf.kakao.com/_ZZxais/chat";

const MISSION_HINT: Record<string, string> = {
  attendance: "이번 달 1~7일 출석 4일 이상 시 자동 달성",
  cardio: "운동탭에서 유산소운동 2회 기록 시 자동 달성",
  diet: "카카오채널에 식단 사진을 보내주세요",
  inbody: "카카오채널에 인바디 사진을 보내주세요",
};

const MISSION_TYPE_ICON: Record<string, string> = {
  attendance: "🏃",
  cardio: "💧",
  diet: "🥗",
  inbody: "📊",
};

function MissionWeekBanner() {
  const utils = trpc.useUtils();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const { data } = trpc.gymPlus.getWeeklyMissions.useQuery();
  const submitMut = trpc.gymPlus.submitWeeklyMission.useMutation({
    onSuccess: () => {
      setErrorMsg(null);
      utils.gymPlus.getWeeklyMissions.invalidate();
    },
    onError: (err) => {
      setErrorMsg(err.message || "미션 제출에 실패했습니다. 잠시 후 다시 시도해 주세요.");
      utils.gymPlus.getWeeklyMissions.invalidate();
    },
  });

  if (!data) return null;

  const currentWindow = data.currentWindow;
  if (!currentWindow) return null;

  const sub = currentWindow.submission;
  const missionType = currentWindow.type;
  // 출석·유산소는 기록을 서버가 자동 확인한다. 식단·인바디만 카카오채널 인증이 필요하다.
  const isAutoMission = missionType === "attendance" || missionType === "cardio";

  function handleCertify() {
    setErrorMsg(null);
    if (sub) { window.open(KAKAO_CHAT_URL, "_blank"); return; }
    submitMut.mutate({ missionType: missionType as any });
    if (!isAutoMission) window.open(KAKAO_CHAT_URL, "_blank");
  }

  const DATE_LABEL: Record<string, string> = {
    attendance: "1~7일", cardio: "8~14일", diet: "15~24일", inbody: "25~말일",
  };

  let statusBadge: React.ReactNode = null;
  if (sub?.status === "approved") {
    statusBadge = <span className="text-[10px] bg-green-100 text-green-700 px-2 py-0.5 rounded-full font-semibold">달성 완료 ✓</span>;
  } else if (sub?.status === "pending") {
    statusBadge = <span className="text-[10px] bg-amber-100 text-amber-700 px-2 py-0.5 rounded-full font-semibold">기록완료</span>;
  } else if (sub?.status === "rejected") {
    statusBadge = <span className="text-[10px] bg-red-100 text-red-700 px-2 py-0.5 rounded-full font-semibold">미달성</span>;
  }

  return (
    <div className="rounded-2xl overflow-hidden shadow-sm border border-[#0B1D3A]/20"
      style={{ background: "linear-gradient(135deg, hsl(221 83% 96%), hsl(221 83% 92%))" }}>
      <div className="px-4 py-3 border-b border-[#0B1D3A]/10 flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <span className="text-xs font-bold text-[#0B1D3A]">이번 달 미션</span>
          <span className="text-[10px] bg-[#0B1D3A] text-white px-1.5 py-0.5 rounded-full font-semibold">{DATE_LABEL[missionType]}</span>
        </div>
        {statusBadge}
      </div>
      <div className="px-4 py-3 flex items-center gap-3">
        <span className="text-2xl">{MISSION_TYPE_ICON[missionType]}</span>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-[#1a2b4b] leading-snug">{currentWindow.label}</p>
          <p className="text-[10px] text-gray-500 mt-0.5">{MISSION_HINT[missionType]}</p>
        </div>
        {sub?.status !== "approved" && (
          <button
            onClick={handleCertify}
            disabled={submitMut.isPending}
            className="shrink-0 px-3 py-2 rounded-xl text-xs font-bold text-white disabled:opacity-50 transition-opacity"
            style={{ background: "hsl(221 83% 44%)" }}
          >
            {submitMut.isPending ? "확인 중..." : isAutoMission ? "기록확인" : "인증하기"}
          </button>
        )}
      </div>
      {errorMsg && (
        <div className="px-4 pb-3 -mt-1">
          <p className="text-[11px] text-red-600 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
            ⚠️ {errorMsg}
          </p>
        </div>
      )}
    </div>
  );
}

function AttendanceCard({ logs }: { logs: { logDate: string; title?: string | null }[] }) {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth(); // 0-indexed
  const today = now.toISOString().slice(0, 10);

  // 이번 달 출석체크 날짜 set
  const checkedDates = new Set(
    logs
      .filter((l) => l.title === "출석체크" && l.logDate.startsWith(`${year}-${String(month + 1).padStart(2, "0")}`))
      .map((l) => l.logDate)
  );

  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstDayOfWeek = new Date(year, month, 1).getDay(); // 0=일
  const totalCount = checkedDates.size;

  const cells: (number | null)[] = [
    ...Array(firstDayOfWeek).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];

  const monthLabel = `${year}년 ${month + 1}월`;
  const DAY_LABELS = ["일", "월", "화", "수", "목", "금", "토"];

  return (
    <div className="rounded-2xl border border-[#0B1D3A]/15 bg-white shadow-sm overflow-hidden">
      <div className="px-4 pt-4 pb-3 flex items-center justify-between">
        <div>
          <p className="text-[11px] text-gray-400 font-medium tracking-widest uppercase mb-0.5">Attendance</p>
          <p className="text-sm font-bold text-[#1a2b4b]">{monthLabel} 출석 현황</p>
        </div>
        <div className="text-right">
          <p className="text-[26px] font-black text-[#0B1D3A] leading-none">{totalCount}<span className="text-sm font-semibold text-gray-400 ml-1">일</span></p>
          <p className="text-[10px] text-gray-400 mt-0.5">{daysInMonth}일 중</p>
        </div>
      </div>

      {/* 요일 헤더 */}
      <div className="px-3 pb-1 grid grid-cols-7 gap-0.5">
        {DAY_LABELS.map((d, i) => (
          <div key={d} className={`text-center text-[10px] font-semibold py-0.5 ${i === 0 ? "text-red-400" : i === 6 ? "text-blue-400" : "text-gray-400"}`}>{d}</div>
        ))}
      </div>

      {/* 날짜 그리드 */}
      <div className="px-3 pb-4 grid grid-cols-7 gap-0.5">
        {cells.map((day, idx) => {
          if (!day) return <div key={`empty-${idx}`} />;
          const dateStr = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
          const checked = checkedDates.has(dateStr);
          const isToday = dateStr === today;
          const isSun = (firstDayOfWeek + day - 1) % 7 === 0;
          const isSat = (firstDayOfWeek + day - 1) % 7 === 6;
          return (
            <div
              key={day}
              className={`aspect-square flex items-center justify-center rounded-full text-[11px] font-bold transition-colors
                ${checked ? "bg-[#0B1D3A] text-white" : isToday ? "border border-[#0B1D3A] text-[#0B1D3A]" : isSun ? "text-red-400" : isSat ? "text-blue-400" : "text-gray-500"}`}
            >
              {day}
            </div>
          );
        })}
      </div>

      <div className="px-4 pb-3 flex items-center gap-3 text-[10px] text-gray-400">
        <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-full bg-[#0B1D3A] inline-block" /> 출석</span>
        <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-full border border-[#0B1D3A] inline-block" /> 오늘</span>
      </div>
    </div>
  );
}

function daysUntil(dateStr: string | null | undefined) {
  if (!dateStr) return null;
  const diff = Math.ceil((new Date(dateStr).getTime() - Date.now()) / 86400000);
  return diff;
}

function getRenewalBonus(days: number | null) {
  if (days === null) return null;
  if (days >= 30) return { label: "재등록 시 2주 무료", desc: "만료 1개월 전 등록", color: "text-green-600" };
  if (days >= 5) return { label: "재등록 시 7일 무료", desc: "만료 1개월 이내 등록", color: "text-[#0B1D3A]" };
  if (days >= 0) return { label: "재등록 시 3일 무료", desc: "만료 5일 전 등록", color: "text-orange-500" };
  return null;
}

export default function GymPlusDashboard() {
  const [, navigate] = useLocation();
  const [selectedEventId, setSelectedEventId] = useState<number | null>(null);
  const { data: member } = trpc.gymPlus.memberMe.useQuery();
  const { data: events } = trpc.gymPlus.listEvents.useQuery({});
  const { data: logs } = trpc.gymPlus.listWorkoutLogs.useQuery({});

  const today = new Date().toISOString().slice(0, 10);
  const todayCheckedIn = logs?.some((l) => l.logDate === today && l.title === "출석체크");
  const daysLeft = daysUntil(member?.membershipEnd);
  const bonus = getRenewalBonus(daysLeft);

  const notices = (events ?? []).filter(e => e.eventType === "notice");
  const eventItems = (events ?? []).filter(e => e.eventType !== "notice");
  const displayItems = [
    ...notices.map(e => ({ ...e, _isNotice: true })),
    ...eventItems.map(e => ({ ...e, _isNotice: false })),
  ].slice(0, 6);

  const membershipColor =
    daysLeft === null ? "border-gray-100 bg-white" :
    daysLeft <= 0 ? "border-red-200 bg-red-50" :
    daysLeft <= 7 ? "border-orange-200 bg-orange-50" :
    "border-[#0B1D3A]/15 bg-[#EEF1F6]";

  const dayTextColor =
    daysLeft === null ? "text-gray-400" :
    daysLeft <= 0 ? "text-red-500" :
    daysLeft <= 7 ? "text-orange-500" :
    "text-[#0B1D3A]";

  const memberType = member?.membershipType ?? "general";

  return (
    <div className="p-4 space-y-6 pb-8">

      {/* 1. 환영 인사 */}
      <div className="pt-1 flex items-start justify-between">
        <div>
          <p className="text-[13px] text-gray-400 font-light tracking-wide">안녕하세요</p>
          <p className="text-[26px] font-extrabold text-[#1a2b4b] leading-tight mt-0.5">{member?.name ?? "회원"}님</p>
        </div>
        {member?.membershipType && (
          <span className="mt-1.5 text-[10px] font-bold px-2.5 py-1 rounded-full bg-[#0B1D3A]/10 text-[#0B1D3A] tracking-wide">
            {membershipTypeLabel[memberType] ?? memberType}
          </span>
        )}
      </div>

      {/* 2. 이번 달 출석 달력 */}
      <AttendanceCard logs={logs ?? []} />

      {/* 3. 회원권 D-day — 재등록 유도 구간이면 재등록 신청(결제) 창으로 바로 연결 */}
      {daysLeft !== null && (
        <button
          onClick={() => navigate(bonus ? "/gym-plus/profile?renew=1" : "/gym-plus/profile")}
          className={`w-full rounded-2xl border p-5 text-left transition-all hover:shadow-md ${membershipColor}`}
        >
          <div className="flex items-end justify-between gap-2">
            <div>
              <p className="text-[11px] text-gray-400 font-medium tracking-widest uppercase mb-2">Membership</p>
              {daysLeft > 0 ? (
                <p className={`font-black leading-none ${dayTextColor}`} style={{ fontSize: "2.75rem" }}>
                  D-{daysLeft}
                </p>
              ) : daysLeft === 0 ? (
                <p className={`font-black leading-none ${dayTextColor}`} style={{ fontSize: "2.75rem" }}>
                  D-day
                </p>
              ) : (
                <p className="text-[22px] font-bold text-red-500 leading-snug tracking-tight">
                  만료됨
                </p>
              )}
              {member?.membershipEnd && (
                <p className="text-[11px] text-gray-400 mt-2">
                  {member.membershipEnd} 만료
                </p>
              )}
            </div>
            {bonus ? (
              <div className="text-right pb-0.5">
                <p className={`text-[11px] font-bold leading-snug ${bonus.color}`}>{bonus.label}</p>
                <p className="text-[10px] text-gray-400 mt-1">{bonus.desc}</p>
                <p className="text-[11px] text-[#0B1D3A] font-semibold mt-2">재등록 →</p>
              </div>
            ) : (
              <p className="text-[11px] text-gray-400 pb-0.5">내 정보 보기 →</p>
            )}
          </div>
        </button>
      )}

      {/* 3. 공지 & 이벤트 (최대 6개) */}
      {displayItems.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <p className="text-[13px] font-bold text-[#1a2b4b] tracking-tight">공지 & 이벤트</p>
            <button className="text-[12px] text-[#0B1D3A] font-medium" onClick={() => navigate("/gym-plus/events")}>
              전체보기 →
            </button>
          </div>
          <div className="space-y-2">
            {displayItems.map((e) => (
              <button
                key={e.id}
                onClick={() => setSelectedEventId(e.id)}
                className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl border text-left transition-all hover:shadow-sm ${
                  e._isNotice
                    ? "bg-[#EEF1F6] border-[#0B1D3A]/15"
                    : "bg-white border-gray-100 shadow-[0_1px_4px_rgba(0,0,0,0.05)]"
                }`}
              >
                <span className={`text-[9px] font-bold px-2 py-0.5 rounded-full flex-shrink-0 tracking-wide ${
                  e._isNotice
                    ? "bg-[#0B1D3A] text-white"
                    : e.eventType === "promotion"
                    ? "bg-orange-400 text-white"
                    : e.eventType === "points"
                    ? "bg-purple-500 text-white"
                    : "bg-gray-200 text-gray-600"
                }`}>
                  {e._isNotice ? "공지" : e.eventType === "promotion" ? "프로모션" : e.eventType === "points" ? "포인트" : "이벤트"}
                </span>
                <p className="text-[13px] font-medium text-[#1a2b4b] line-clamp-1 flex-1">{e.title}</p>
                <svg viewBox="0 0 24 24" fill="none" strokeWidth={2} stroke="currentColor" className="w-3.5 h-3.5 text-gray-300 flex-shrink-0">
                  <path strokeLinecap="round" strokeLinejoin="round" d="m8.25 4.5 7.5 7.5-7.5 7.5" />
                </svg>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 4. 퀵 메뉴 2x2 그리드 */}
      <div className="space-y-2.5">
        <p className="text-[13px] font-bold text-[#1a2b4b] tracking-tight">메뉴</p>
        <div className="grid grid-cols-2 gap-3">

          {/* 운동영상 */}
          <button
            className="group bg-white border border-gray-100 rounded-2xl p-4 shadow-sm flex flex-col gap-3 hover:border-[#0B1D3A]/25 hover:shadow-md transition-all text-left"
            onClick={() => navigate("/gym-plus/videos")}
          >
            <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#0B1D3A] to-[#162B52] flex items-center justify-center shadow-sm">
              <svg viewBox="0 0 24 24" fill="none" strokeWidth={2} stroke="white" className="w-5 h-5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
                <path strokeLinecap="round" strokeLinejoin="round" d="M15.91 11.672a.375.375 0 0 1 0 .656l-5.603 3.113a.375.375 0 0 1-.557-.328V8.887c0-.286.307-.466.557-.328l5.603 3.113Z" />
              </svg>
            </div>
            <div>
              <p className="text-[13px] font-bold text-[#1a2b4b]">운동영상</p>
              {todayCheckedIn ? (
                <div className="flex items-center gap-1 mt-1">
                  <div className="w-1.5 h-1.5 rounded-full bg-green-500" />
                  <p className="text-[11px] text-green-600 font-medium">출석 완료</p>
                </div>
              ) : (
                <p className="text-[11px] text-[#0B1D3A] font-medium mt-1">출석하기 →</p>
              )}
            </div>
          </button>

          {/* 운동기록 */}
          <button
            className="group bg-white border border-gray-100 rounded-2xl p-4 shadow-sm flex flex-col gap-3 hover:border-[#0B1D3A]/25 hover:shadow-md transition-all text-left"
            onClick={() => navigate("/gym-plus/workout")}
          >
            <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#0B1D3A] to-[#162B52] flex items-center justify-center shadow-sm">
              <svg viewBox="0 0 24 24" fill="none" strokeWidth={2} stroke="white" className="w-5 h-5">
                <path strokeLinecap="round" strokeLinejoin="round" d="m3.75 13.5 10.5-11.25L12 10.5h8.25L9.75 21.75 12 13.5H3.75Z" />
              </svg>
            </div>
            <div>
              <p className="text-[13px] font-bold text-[#1a2b4b]">운동기록</p>
              <p className="text-[11px] text-gray-400 mt-1">기록 보기 →</p>
            </div>
          </button>

          {/* 식단관리 */}
          <button
            className="group bg-white border border-gray-100 rounded-2xl p-4 shadow-sm flex flex-col gap-3 hover:border-[#0B1D3A]/25 hover:shadow-md transition-all text-left"
            onClick={() => navigate("/gym-plus/diet")}
          >
            <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#0B1D3A] to-[#162B52] flex items-center justify-center shadow-sm">
              <svg viewBox="0 0 24 24" fill="none" strokeWidth={2} stroke="white" className="w-5 h-5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v2.25m6.364.386-1.591 1.591M21 12h-2.25m-.386 6.364-1.591-1.591M12 18.75V21m-4.773-4.227-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0Z" />
              </svg>
            </div>
            <div>
              <p className="text-[13px] font-bold text-[#1a2b4b]">식단관리</p>
              <p className="text-[11px] text-gray-400 mt-1">오늘 식단 →</p>
            </div>
          </button>

          {/* 내정보 */}
          <button
            className="group bg-white border border-gray-100 rounded-2xl p-4 shadow-sm flex flex-col gap-3 hover:border-[#0B1D3A]/25 hover:shadow-md transition-all text-left"
            onClick={() => navigate("/gym-plus/profile")}
          >
            <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#0B1D3A] to-[#162B52] flex items-center justify-center shadow-sm">
              <svg viewBox="0 0 24 24" fill="none" strokeWidth={2} stroke="white" className="w-5 h-5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 6a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0ZM4.501 20.118a7.5 7.5 0 0 1 14.998 0A17.933 17.933 0 0 1 12 21.75c-2.676 0-5.216-.584-7.499-1.632Z" />
              </svg>
            </div>
            <div>
              <p className="text-[13px] font-bold text-[#1a2b4b]">내정보</p>
              <p className="text-[11px] text-gray-400 mt-1">프로필 보기 →</p>
            </div>
          </button>

        </div>
      </div>

      {/* 공지 & 이벤트 모달 */}
      <Dialog open={selectedEventId !== null} onOpenChange={(open) => !open && setSelectedEventId(null)}>
        <DialogContent className="max-w-sm max-h-[85vh] overflow-y-auto overflow-x-hidden">
          <DialogTitle className="sr-only">공지 및 이벤트 상세</DialogTitle>
          {selectedEventId !== null && (
            <GymPlusEventDetailContent
              eventId={selectedEventId}
              onNavigateAway={() => setSelectedEventId(null)}
            />
          )}
        </DialogContent>
      </Dialog>

    </div>
  );
}
