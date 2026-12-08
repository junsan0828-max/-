import { useLocation } from "wouter";
import {
  UserPlus, TrendingUp, Zap, Globe, Layers, GraduationCap, User,
  BookOpen, CalendarCheck, MessageSquarePlus, ChevronRight, Wrench,
} from "lucide-react";
import { trpc } from "@/lib/trpc";

type MenuItem = {
  path: string;
  label: string;
  desc: string;
  icon: React.ElementType;
  color: string;
  bg: string;
  featureId?: string;
};

const MENU_SECTIONS: { title: string; items: MenuItem[] }[] = [
  {
    title: "회원 운영",
    items: [
      { path: "/leads", label: "상담 관리", desc: "상담 고객 등록 · 관리", icon: UserPlus, color: "text-blue-500", bg: "bg-blue-500/10" },
      { path: "/sessions", label: "수업 일지", desc: "수업 기록 모아보기", icon: BookOpen, color: "text-teal-500", bg: "bg-teal-500/10" },
      { path: "/booking", label: "예약 관리", desc: "수업 예약 · 취소 관리", icon: CalendarCheck, color: "text-orange-500", bg: "bg-orange-500/10", featureId: "booking" },
    ],
  },
  {
    title: "매출 · 성장",
    items: [
      { path: "/settlement", label: "성장분석실", desc: "매출 · 정산 · 손익 분석", icon: TrendingUp, color: "text-emerald-500", bg: "bg-emerald-500/10" },
      { path: "/sequences", label: "시퀀스 랩", desc: "운동 시퀀스 작성 · 공유", icon: Layers, color: "text-indigo-500", bg: "bg-indigo-500/10" },
      { path: "/academy", label: "성장 아카데미", desc: "FIT STEP 성장 콘텐츠", icon: GraduationCap, color: "text-amber-500", bg: "bg-amber-500/10" },
    ],
  },
  {
    title: "브랜딩",
    items: [
      { path: "/fitstep-plus-manage", label: "FIT STEP+", desc: "회원 전용 앱 관리", icon: Zap, color: "text-violet-500", bg: "bg-violet-500/10", featureId: "fitstep_plus" },
      { path: "/brand-page", label: "브랜드 페이지", desc: "트레이너 공개 페이지 편집", icon: Globe, color: "text-cyan-500", bg: "bg-cyan-500/10", featureId: "brand_page" },
    ],
  },
  {
    title: "계정 · 기타",
    items: [
      { path: "/profile", label: "내 프로필", desc: "계정 정보 · 설정", icon: User, color: "text-muted-foreground", bg: "bg-muted/30" },
      { path: "/feedback", label: "작업/오류 수정", desc: "버그 제보 · 작업 요청", icon: MessageSquarePlus, color: "text-muted-foreground", bg: "bg-muted/30" },
    ],
  },
];

export default function MenuPage() {
  const [, setLocation] = useLocation();
  const { data: wsStatus } = trpc.workshop.getStatus.useQuery();
  const featureConfigs = (wsStatus?.featureConfigs ?? {}) as Record<string, string>;
  const isActive = (id?: string) => !id || (featureConfigs[id] ?? "active") === "active";

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-semibold text-muted-foreground tracking-widest uppercase">FIT STEP</p>
        <h1 className="text-[22px] font-bold tracking-tight mt-0.5">전체 메뉴</h1>
      </div>

      {MENU_SECTIONS.map(section => (
        <div key={section.title} className="space-y-1.5">
          <p className="text-xs font-semibold text-muted-foreground px-1">{section.title}</p>
          <div className="space-y-1">
            {section.items.map(item => {
              const active = isActive(item.featureId);
              return (
                <button
                  key={item.path}
                  onClick={() => active && setLocation(item.path)}
                  className={`w-full flex items-center gap-3 px-4 py-3.5 rounded-2xl bg-card border border-border hover:bg-accent/40 active:scale-[0.98] transition-all text-left ${!active ? "opacity-50" : ""}`}
                >
                  <div className={`w-10 h-10 rounded-xl ${item.bg} flex items-center justify-center shrink-0`}>
                    <item.icon className={`h-5 w-5 ${item.color}`} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold">{item.label}</p>
                    <p className="text-xs text-muted-foreground mt-0.5">{item.desc}</p>
                  </div>
                  {active
                    ? <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0" />
                    : <span className="text-[10px] font-semibold text-muted-foreground shrink-0">준비중</span>
                  }
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
