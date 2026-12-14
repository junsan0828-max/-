import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";

const eventTypeLabel: Record<string, string> = {
  notice: "공지",
  event: "이벤트",
  promotion: "프로모션",
  points: "이벤트",
  schedule: "스케줄",
};

const eventTypeStyle: Record<string, string> = {
  notice: "bg-[#0B1D3A]/15 text-[#0B1D3A]",
  event: "bg-green-500/20 text-green-400",
  promotion: "bg-orange-500/20 text-orange-400",
  points: "bg-green-500/20 text-green-600",
  schedule: "bg-indigo-500/20 text-indigo-400",
};

// ─── 스케줄 달력 뷰어 ─────────────────────────────────────────────────────────
type DayStatus = "open" | "closed" | "special" | "special2";
interface ScheduleData {
  year: number;
  month: number;
  days: Record<string, DayStatus>;
  hours: { weekday: string; saturday: string; sunday: string; special: string; special2?: string };
  notice: string;
}

const DAY_STATUS_LABEL: Record<DayStatus, string> = { open: "정상", closed: "휴무", special: "단축A", special2: "단축B" };
const DAY_STATUS_BG: Record<DayStatus, string> = {
  open: "bg-green-500/10 text-green-600",
  closed: "bg-red-500/10 text-red-500",
  special: "bg-amber-500/10 text-amber-600",
  special2: "bg-sky-500/10 text-sky-600",
};

function ScheduleCalendarView({ content }: { content: string }) {
  let data: ScheduleData;
  try { data = JSON.parse(content); } catch { return <p className="text-sm text-muted-foreground">스케줄 데이터를 불러올 수 없습니다.</p>; }

  const { year, month, days, hours, notice } = data;
  const daysInMonth = new Date(year, month, 0).getDate();
  const firstDow = new Date(year, month - 1, 1).getDay();
  const cells: (number | null)[] = [
    ...Array(firstDow).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];
  while (cells.length % 7 !== 0) cells.push(null);

  const hasSpecial = Object.values(days).includes("special");
  const hasSpecial2 = Object.values(days).includes("special2");

  return (
    <div className="space-y-4">
      {/* 범례 */}
      <div className="flex gap-3 flex-wrap">
        {(["open", "closed", "special", "special2"] as DayStatus[]).filter(s => (s !== "special" || hasSpecial) && (s !== "special2" || hasSpecial2)).map(s => (
          <div key={s} className="flex items-center gap-1.5">
            <span className={`w-3 h-3 rounded-sm ${DAY_STATUS_BG[s]}`} />
            <span className="text-xs text-muted-foreground">{DAY_STATUS_LABEL[s]}</span>
          </div>
        ))}
      </div>

      {/* 달력 */}
      <div className="rounded-xl border border-border overflow-hidden">
        <div className="grid grid-cols-7 bg-muted/40">
          {["일", "월", "화", "수", "목", "금", "토"].map((d, i) => (
            <div key={d} className={`text-center text-[10px] font-bold py-2 ${i === 0 ? "text-red-500" : i === 6 ? "text-primary" : "text-muted-foreground"}`}>{d}</div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-px bg-border">
          {cells.map((d, i) => {
            if (!d) return <div key={i} className="bg-background aspect-square" />;
            const status: DayStatus = days[String(d)] ?? "open";
            const dow = i % 7;
            return (
              <div key={d} className={`bg-background aspect-square flex flex-col items-center justify-center gap-0.5 ${DAY_STATUS_BG[status]}`}>
                <span className={`text-xs font-bold leading-none ${dow === 0 ? "text-red-500" : dow === 6 ? "text-primary" : ""}`}>{d}</span>
                <span className="text-[7px] font-semibold opacity-60 leading-none">{DAY_STATUS_LABEL[status]}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* 운영시간 */}
      <div className="bg-muted/30 rounded-xl p-4 space-y-2">
        <p className="text-xs font-bold text-foreground mb-2">운영시간</p>
        {([
          ["weekday", "월~금"],
          ["saturday", "토요일"],
          ["sunday", "일요일"],
          ...(hasSpecial ? [["special", "단축A"]] : []),
          ...(hasSpecial2 && hours.special2 ? [["special2", "단축B"]] : []),
        ] as [keyof typeof hours, string][]).map(([key, label]) => (
          <div key={key} className="flex justify-between items-center text-sm">
            <span className="text-muted-foreground">{label}</span>
            <span className="font-semibold tabular-nums">{hours[key]}</span>
          </div>
        ))}
      </div>

      {/* 안내사항 */}
      {notice && (
        <div className="bg-amber-500/10 border border-amber-500/20 rounded-xl px-4 py-3">
          <p className="text-xs font-bold text-amber-600 mb-1">안내사항</p>
          <p className="text-sm text-foreground whitespace-pre-wrap leading-relaxed">{notice}</p>
        </div>
      )}
    </div>
  );
}

export function GymPlusEventDetailContent({ eventId, onNavigateAway }: { eventId: number; onNavigateAway?: () => void }) {
  const { data: event, isLoading } = trpc.gymPlus.getEvent.useQuery({ id: eventId });

  if (isLoading) {
    return <div className="p-4 text-center text-muted-foreground text-sm">불러오는 중...</div>;
  }
  if (!event) {
    return (
      <div className="p-4 text-center">
        <p className="text-muted-foreground text-sm mb-4">이벤트를 찾을 수 없습니다</p>
        {onNavigateAway && <Button variant="ghost" size="sm" onClick={onNavigateAway}>목록으로</Button>}
      </div>
    );
  }


  return (
    // min-w-0: Dialog가 grid라서 자식이 내용(긴 URL 등)의 원래 폭만큼 커지려는 것을 막아
    // 화면이 좌우로 밀리지 않게 한다
    <div className="space-y-4 min-w-0">
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${eventTypeStyle[event.eventType ?? "notice"] ?? "bg-muted text-muted-foreground"}`}>
            {eventTypeLabel[event.eventType ?? "notice"] ?? event.eventType}
          </span>
          {event.isPinned ? <span className="text-xs bg-gray-100 text-gray-500 px-2 py-0.5 rounded-full font-medium">고정</span> : null}
        </div>
        <h1 className="font-bold text-xl leading-snug">{event.title}</h1>
        <p className="text-xs text-muted-foreground">{event.createdAt?.slice(0, 10)}</p>
        {event.startDate && event.endDate && (
          <p className="text-xs text-muted-foreground bg-muted px-3 py-1.5 rounded-lg inline-block">
            기간: {event.startDate} ~ {event.endDate}
          </p>
        )}
      </div>

      {event.eventType === "schedule" ? (
        <ScheduleCalendarView content={event.content} />
      ) : (
        <>
          {event.imageUrl && (
            <img src={event.imageUrl} alt={event.title} className="w-full rounded-xl object-cover" />
          )}
          <div className="bg-card border border-border rounded-xl p-4">
            <p className="text-sm text-foreground whitespace-pre-wrap break-words leading-relaxed">{event.content}</p>
          </div>
        </>
      )}

      {/* 블로그 글 링크 — 포인트 적립은 운영하지 않으므로 읽기 링크만 제공한다 */}
      {event.linkUrl && (
        <a
          href={event.linkUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-between w-full px-5 py-4 rounded-2xl bg-[#0B1D3A] text-white active:bg-[#162B52] transition-colors"
        >
          <p className="text-[15px] font-bold">블로그 글 보러가기</p>
          <svg viewBox="0 0 24 24" fill="none" strokeWidth={2} stroke="currentColor" className="w-5 h-5 text-white/70">
            <path strokeLinecap="round" strokeLinejoin="round" d="m8.25 4.5 7.5 7.5-7.5 7.5" />
          </svg>
        </a>
      )}
    </div>
  );
}

export default function GymPlusEventDetail({ eventId }: { eventId: number }) {
  const [, navigate] = useLocation();
  return (
    <div className="p-4 space-y-4">
      <button
        className="text-sm text-muted-foreground flex items-center gap-1"
        onClick={() => navigate("/gym-plus/events")}
      >
        ← 이벤트 목록
      </button>
      <GymPlusEventDetailContent eventId={eventId} onNavigateAway={() => navigate("/gym-plus/events")} />
    </div>
  );
}
