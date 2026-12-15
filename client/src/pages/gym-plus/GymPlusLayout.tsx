import { type ReactNode, useState, useEffect } from "react";
import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import { formatMembershipType } from "@/lib/membership";
import GymPlusOnboarding from "./GymPlusOnboarding";

// 회원이 '알림 끄기'를 누른 사실을 기기에 남긴다.
// 브라우저 권한은 허용 상태로 남기 때문에, 이 플래그가 없으면
// 다음 접속 때 아래 훅이 그대로 재구독해 끄기가 풀린다.
export const PUSH_OPT_OUT_KEY = "gymplus_push_optout";

export function isPushOptedOut() {
  try { return localStorage.getItem(PUSH_OPT_OUT_KEY) === "1"; } catch { return false; }
}

export function setPushOptedOut(v: boolean) {
  try {
    if (v) localStorage.setItem(PUSH_OPT_OUT_KEY, "1");
    else localStorage.removeItem(PUSH_OPT_OUT_KEY);
  } catch { /* 저장 불가 환경(프라이빗 모드 등)에서는 무시 */ }
}

function usePushSubscription() {
  const { data: vapidData } = trpc.gymPlus.getPushVapidKey.useQuery();
  const subscribeMut = trpc.gymPlus.subscribePush.useMutation();
  const recordInstallMut = trpc.gymPlus.recordAppInstall.useMutation();

  useEffect(() => {
    // 홈화면 추가(PWA install) 이벤트 → 서버에 기록
    const installedHandler = () => { recordInstallMut.mutate(); };
    window.addEventListener("appinstalled", installedHandler);

    // 이미 standalone 모드로 실행 중이면 즉시 기록 (이전에 설치했지만 기록 안 된 경우)
    const isStandalone = (window.navigator as any).standalone === true
      || window.matchMedia("(display-mode: standalone)").matches;
    if (isStandalone) { recordInstallMut.mutate(); }

    return () => window.removeEventListener("appinstalled", installedHandler);
  }, []);

  useEffect(() => {
    if (!vapidData?.publicKey) return;
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;
    if (Notification.permission === "denied") return;
    if (isPushOptedOut()) return;

    const run = async () => {
      try {
        const reg = await navigator.serviceWorker.ready;
        const existing = await reg.pushManager.getSubscription();
        if (existing) {
          const keys = existing.toJSON().keys as { p256dh: string; auth: string };
          subscribeMut.mutate({ endpoint: existing.endpoint, p256dh: keys.p256dh, auth: keys.auth });
          return;
        }
        const perm = await Notification.requestPermission();
        if (perm !== "granted") return;
        const sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: vapidData.publicKey,
        });
        const keys = sub.toJSON().keys as { p256dh: string; auth: string };
        subscribeMut.mutate({ endpoint: sub.endpoint, p256dh: keys.p256dh, auth: keys.auth });
      } catch (e) {
        console.error("push subscribe error:", e);
      }
    };

    // 로그인 후 3초 뒤 요청 (사용자 경험 배려)
    const t = setTimeout(run, 3000);
    return () => clearTimeout(t);
  }, [vapidData?.publicKey]);
}

function daysUntil(dateStr: string | null | undefined) {
  if (!dateStr) return null;
  return Math.ceil((new Date(dateStr).getTime() - Date.now()) / 86400000);
}

function ExpiredMembershipModal({ onRenew, onLogout }: { onRenew: () => void; onLogout: () => void }) {
  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-5">
      <div className="bg-white rounded-3xl w-full max-w-sm p-6 space-y-5 shadow-2xl">
        <div className="w-14 h-14 rounded-2xl bg-red-50 flex items-center justify-center mx-auto">
          <svg viewBox="0 0 24 24" fill="none" strokeWidth={1.8} stroke="currentColor" className="w-7 h-7 text-red-500">
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126ZM12 15.75h.007v.008H12v-.008Z" />
          </svg>
        </div>
        <div className="text-center space-y-1.5">
          <h2 className="text-lg font-bold text-[#1a2b4b]">이용권이 만료되었습니다</h2>
          <p className="text-sm text-gray-500 leading-relaxed">
            회원권 만료로 앱 서비스 이용이 제한됩니다.<br />
            계속 이용하시려면 재등록이 필요합니다.
          </p>
        </div>
        <div className="bg-gray-50 rounded-2xl p-3.5 text-center">
          <p className="text-xs text-gray-500">문의사항은 헬스장 데스크로 연락 주세요</p>
        </div>
        <div className="space-y-2">
          <button
            onClick={onRenew}
            className="w-full h-11 rounded-xl bg-[#0B1D3A] text-white text-sm font-bold hover:bg-[#162B52] transition-colors"
          >
            재등록하기
          </button>
          <button
            onClick={onLogout}
            className="w-full h-10 rounded-xl text-gray-400 text-xs font-medium hover:text-gray-600 transition-colors"
          >
            로그아웃
          </button>
        </div>
      </div>
    </div>
  );
}

const navItems = [
  {
    path: "/gym-plus",
    label: "홈",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" strokeWidth={1.8} stroke="currentColor" className="w-5 h-5">
        <path strokeLinecap="round" strokeLinejoin="round" d="m2.25 12 8.954-8.955c.44-.439 1.152-.439 1.591 0L21.75 12M4.5 9.75v10.125c0 .621.504 1.125 1.125 1.125H9.75v-4.875c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125V21h4.125c.621 0 1.125-.504 1.125-1.125V9.75" />
      </svg>
    ),
  },
  {
    path: "/gym-plus/videos",
    label: "운동영상",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" strokeWidth={1.8} stroke="currentColor" className="w-5 h-5">
        <path strokeLinecap="round" strokeLinejoin="round" d="M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
        <path strokeLinecap="round" strokeLinejoin="round" d="M15.91 11.672a.375.375 0 0 1 0 .656l-5.603 3.113a.375.375 0 0 1-.557-.328V8.887c0-.286.307-.466.557-.328l5.603 3.113Z" />
      </svg>
    ),
  },
  {
    path: "/gym-plus/workout",
    label: "운동기록",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" strokeWidth={1.8} stroke="currentColor" className="w-5 h-5">
        <path strokeLinecap="round" strokeLinejoin="round" d="m3.75 13.5 10.5-11.25L12 10.5h8.25L9.75 21.75 12 13.5H3.75Z" />
      </svg>
    ),
  },
  {
    path: "/gym-plus/diet",
    label: "맞춤식단",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" strokeWidth={1.8} stroke="currentColor" className="w-5 h-5">
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 3v2.25m6.364.386-1.591 1.591M21 12h-2.25m-.386 6.364-1.591-1.591M12 18.75V21m-4.773-4.227-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0Z" />
      </svg>
    ),
  },
  {
    path: "/gym-plus/events",
    label: "이벤트",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" strokeWidth={1.8} stroke="currentColor" className="w-5 h-5">
        <path strokeLinecap="round" strokeLinejoin="round" d="M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 0 1 2.25-2.25h13.5A2.25 2.25 0 0 1 21 7.5v11.25m-18 0A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75m-18 0v-7.5A2.25 2.25 0 0 1 5.25 9h13.5A2.25 2.25 0 0 1 21 11.25v7.5" />
      </svg>
    ),
  },
  {
    path: "/gym-plus/profile",
    label: "인포데스크",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" strokeWidth={1.8} stroke="currentColor" className="w-5 h-5">
        <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 6a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0ZM4.501 20.118a7.5 7.5 0 0 1 14.998 0A17.933 17.933 0 0 1 12 21.75c-2.676 0-5.216-.584-7.499-1.632Z" />
      </svg>
    ),
  },
];

const dietPaybackNavItem = {
  path: "/gym-plus/diet-payback",
  label: "다이어트",
  icon: (
    <svg viewBox="0 0 24 24" fill="none" strokeWidth={1.8} stroke="currentColor" className="w-5 h-5">
      <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 3v11.25A2.25 2.25 0 0 0 6 16.5h2.25M3.75 3h-1.5m1.5 0h16.5m0 0h1.5m-1.5 0v11.25A2.25 2.25 0 0 1 18 16.5h-2.25m-7.5 0h7.5m-7.5 0-1 3m8.5-3 1 3m0 0 .5 1.5m-.5-1.5h-9.5m0 0-.5 1.5M9 11.25v1.5M12 9v3.75m3-6v6" />
    </svg>
  ),
};

function PwaInstallBanner() {
  const [installPrompt, setInstallPrompt] = useState<any>(null);
  const [showBanner, setShowBanner] = useState(false);
  const [showIosTip, setShowIosTip] = useState(false);

  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const isInStandaloneMode = (window.navigator as any).standalone === true
    || window.matchMedia("(display-mode: standalone)").matches;

  useEffect(() => {
    if (isInStandaloneMode) return;
    try { if (sessionStorage.getItem("pwa-install-dismissed")) return; } catch { return; }

    if (isIos) {
      setShowBanner(true);
      return;
    }

    const handler = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e);
      setShowBanner(true);
    };
    window.addEventListener("beforeinstallprompt", handler);
    return () => window.removeEventListener("beforeinstallprompt", handler);
  }, []);

  const dismiss = () => {
    setShowBanner(false);
    try { sessionStorage.setItem("pwa-install-dismissed", "1"); } catch { /* noop */ }
  };

  const handleInstall = async () => {
    if (isIos) { setShowIosTip(true); return; }
    if (!installPrompt) return;
    installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice;
    if (outcome === "accepted") setShowBanner(false);
    setInstallPrompt(null);
  };

  if (!showBanner) return null;

  return (
    <>
      <div className="bg-[#0B1D3A]/10 border-b border-[#0B1D3A]/20 px-4 py-2.5 flex items-center gap-3 shrink-0">
        <div className="w-7 h-7 bg-[#0B1D3A] rounded-lg flex items-center justify-center shrink-0">
          <span className="text-white font-black text-xs">G+</span>
        </div>
        <p className="text-xs text-[#1a2b4b] flex-1 font-medium">
          홈 화면에 추가하면 앱처럼 사용할 수 있어요
        </p>
        <button
          onClick={handleInstall}
          className="text-xs font-bold text-white bg-[#0B1D3A] px-3 py-1.5 rounded-lg shrink-0"
        >
          추가
        </button>
        <button onClick={dismiss} className="text-gray-400 shrink-0">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-4 h-4">
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      {showIosTip && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end justify-center p-4" onClick={() => setShowIosTip(false)}>
          <div className="bg-white rounded-3xl w-full max-w-sm p-6 space-y-4" onClick={e => e.stopPropagation()}>
            <h3 className="font-bold text-base text-[#1a2b4b] text-center">홈 화면에 추가하기</h3>
            <div className="space-y-3">
              <div className="flex items-start gap-3">
                <span className="w-6 h-6 rounded-full bg-[#0B1D3A] text-white text-xs font-bold flex items-center justify-center shrink-0">1</span>
                <p className="text-sm text-gray-600">하단의 <span className="font-semibold">공유 버튼</span> (□↑) 을 누르세요</p>
              </div>
              <div className="flex items-start gap-3">
                <span className="w-6 h-6 rounded-full bg-[#0B1D3A] text-white text-xs font-bold flex items-center justify-center shrink-0">2</span>
                <p className="text-sm text-gray-600"><span className="font-semibold">"홈 화면에 추가"</span>를 선택하세요</p>
              </div>
              <div className="flex items-start gap-3">
                <span className="w-6 h-6 rounded-full bg-[#0B1D3A] text-white text-xs font-bold flex items-center justify-center shrink-0">3</span>
                <p className="text-sm text-gray-600">오른쪽 상단 <span className="font-semibold">"추가"</span>를 누르면 완료!</p>
              </div>
            </div>
            <button
              onClick={() => { setShowIosTip(false); dismiss(); }}
              className="w-full h-11 rounded-xl bg-[#0B1D3A] text-white text-sm font-bold"
            >
              확인했어요
            </button>
          </div>
        </div>
      )}
    </>
  );
}

// PT 예약이 있는데 알림을 안 켠 회원에게만 노출한다.
// iOS는 홈 화면에 추가해야 웹푸시가 동작하므로 그 경우 추가 안내를 먼저 보여준다.
function PtPushPrompt() {
  const { data: schedules } = trpc.gymPlus.myUpcomingSchedules.useQuery();
  const [needsPush, setNeedsPush] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [showIosTip, setShowIosTip] = useState(false);

  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const isStandalone = (window.navigator as any).standalone === true
    || window.matchMedia("(display-mode: standalone)").matches;

  useEffect(() => {
    try { if (sessionStorage.getItem("pt-push-dismissed")) { setDismissed(true); return; } } catch { /* noop */ }
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
      // iOS 사파리는 홈 화면에 추가하기 전까지 PushManager가 없다 → 추가 안내 대상
      setNeedsPush(isIos && !isStandalone);
      return;
    }
    if (Notification.permission === "denied") return;
    navigator.serviceWorker.ready.then((reg) =>
      reg.pushManager.getSubscription().then((sub) => {
        setNeedsPush(!sub || isPushOptedOut());
      })
    ).catch(() => { /* noop */ });
  }, []);

  const dismiss = () => {
    setDismissed(true);
    try { sessionStorage.setItem("pt-push-dismissed", "1"); } catch { /* noop */ }
  };

  const handleEnable = async () => {
    if (isIos && !isStandalone) { setShowIosTip(true); return; }
    try {
      const perm = await Notification.requestPermission();
      if (perm !== "granted") { dismiss(); return; }
      setPushOptedOut(false);
      // 레이아웃의 구독 훅이 다시 돌도록 새로고침한다
      window.location.reload();
    } catch { dismiss(); }
  };

  if (dismissed || !needsPush) return null;
  if (!schedules || schedules.length === 0) return null;

  return (
    <>
      <div className="bg-[#0B1D3A] px-4 py-2.5 flex items-center gap-3 shrink-0">
        <span className="text-base shrink-0">🔔</span>
        <p className="text-xs text-white flex-1 font-medium leading-snug">
          PT 수업 알림을 받아보세요 · 수업 3시간 전에 알려드려요
        </p>
        <button
          onClick={handleEnable}
          className="text-xs font-bold text-[#0B1D3A] bg-white px-3 py-1.5 rounded-lg shrink-0"
        >
          {isIos && !isStandalone ? "설정" : "켜기"}
        </button>
        <button onClick={dismiss} className="text-white/50 shrink-0">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="w-4 h-4">
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      {showIosTip && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end justify-center p-4" onClick={() => setShowIosTip(false)}>
          <div className="bg-white rounded-3xl w-full max-w-sm p-6 space-y-4" onClick={e => e.stopPropagation()}>
            <h3 className="font-bold text-base text-[#1a2b4b] text-center">알림을 받으려면</h3>
            <p className="text-xs text-gray-500 text-center -mt-2">
              아이폰은 홈 화면에 추가해야 알림을 받을 수 있어요
            </p>
            <div className="space-y-3">
              {[
                "하단의 공유 버튼 (□↑) 을 누르세요",
                '"홈 화면에 추가"를 선택하세요',
                "홈 화면의 앱으로 들어와 알림을 켜주세요",
              ].map((text, i) => (
                <div key={i} className="flex items-start gap-3">
                  <span className="w-6 h-6 rounded-full bg-[#0B1D3A] text-white text-xs font-bold flex items-center justify-center shrink-0">{i + 1}</span>
                  <p className="text-sm text-gray-600">{text}</p>
                </div>
              ))}
            </div>
            <button
              onClick={() => { setShowIosTip(false); dismiss(); }}
              className="w-full h-11 rounded-xl bg-[#0B1D3A] text-white text-sm font-bold"
            >
              확인했어요
            </button>
          </div>
        </div>
      )}
    </>
  );
}

function ScheduleBanner() {
  const { data: schedules } = trpc.gymPlus.myUpcomingSchedules.useQuery(undefined, {
    refetchInterval: 60000,
  });
  const [, forceUpdate] = useState(0);

  useEffect(() => {
    const id = setInterval(() => forceUpdate(n => n + 1), 30000);
    return () => clearInterval(id);
  }, []);

  if (!schedules || schedules.length === 0) return null;

  const next = schedules[0];
  if (!next.scheduledTime) return null;

  const kstNow = new Date(Date.now() + 9 * 60 * 60 * 1000);
  const classDateTime = new Date(`${next.scheduledDate}T${next.scheduledTime}:00+09:00`);
  // classDateTime은 +09:00으로 파싱한 실제 시각이므로 Date.now()와 비교해야 한다.
  // kstNow(=now+9h)와 비교하면 9시간 어긋나 배너가 엉뚱한 때 뜬다.
  const diffMs = classDateTime.getTime() - Date.now();
  const diffMin = Math.floor(diffMs / 60000);

  if (diffMs < -60 * 60 * 1000) return null;
  if (diffMs > 24 * 60 * 60 * 1000) return null;

  const timeLabel = next.scheduledTime.slice(0, 5);
  const trainerLabel = next.trainerName ? ` (${next.trainerName} 트레이너)` : "";

  if (diffMs < 0) {
    const overMin = Math.abs(diffMin);
    return (
      <div className="bg-[#0B1D3A]/5 border-b border-[#0B1D3A]/25 px-4 py-2 flex items-center gap-2 shrink-0">
        <span>🏋️</span>
        <span className="text-xs font-semibold text-[#0B1D3A]">
          지금 수업 시간이에요!{trainerLabel} · {overMin}분 진행 중
        </span>
      </div>
    );
  }

  if (diffMin <= 180) {
    const h = Math.floor(diffMin / 60);
    const m = diffMin % 60;
    const remain = h > 0 ? `${h}시간${m > 0 ? ` ${m}분` : ""}` : `${m}분`;
    return (
      <div className="bg-orange-50 border-b border-orange-200 px-4 py-2 flex items-center gap-2 shrink-0">
        <span>⏰</span>
        <span className="text-xs font-semibold text-orange-700">
          오늘 {timeLabel} 수업{trainerLabel} — {remain} 전이에요!
        </span>
      </div>
    );
  }

  const isToday = next.scheduledDate === kstNow.toISOString().slice(0, 10);
  return (
    <div className="bg-amber-50 border-b border-amber-200 px-4 py-2 flex items-center gap-2 shrink-0">
      <span>📅</span>
      <span className="text-xs font-semibold text-amber-700">
        {isToday ? "오늘" : "내일"} {timeLabel} 수업이 있어요{trainerLabel}
      </span>
    </div>
  );
}

export default function GymPlusLayout({ children }: { children: ReactNode }) {
  const [location, navigate] = useLocation();
  const utils = trpc.useUtils();
  const [onboardingDone, setOnboardingDone] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  usePushSubscription();

  const { data: health, isLoading: healthLoading } = trpc.gymPlus.getHealth.useQuery();
  const { data: me } = trpc.gymPlus.memberMe.useQuery();

  const needsOnboarding = !healthLoading && !onboardingDone && (
    !health?.gymRulesAgreed || !health?.appGuideConfirmed || !health?.parqSubmittedAt
  );

  const daysLeft = daysUntil(me?.membershipEnd);
  // 만료된 회원은 '인포데스크(프로필)' 탭에서만 재등록을 진행할 수 있도록 다른 기능은 모달로 차단
  const isExpired = daysLeft !== null && daysLeft < 0;
  const showExpiredBlock = isExpired && location !== "/gym-plus/profile";

  const logoutMutation = trpc.gymPlus.memberLogout.useMutation({
    onSuccess: () => {
      utils.gymPlus.memberMe.invalidate();
      navigate("/gym-plus/login");
    },
  });

  const handleRenewFromBlock = () => {
    navigate("/gym-plus/profile?renew=1");
  };

  const handleNav = (path: string) => {
    navigate(path);
    setSidebarOpen(false);
  };

  return (
    <div className="gymplus-light min-h-screen flex flex-col max-w-md mx-auto" style={{ paddingTop: "env(safe-area-inset-top)" }}>
      {/* 헤더 */}
      <header className="bg-white border-b border-gray-100 px-5 py-3.5 flex items-center justify-between sticky top-0 z-20 shadow-sm">
        <button
          onClick={() => setSidebarOpen(true)}
          className="p-1 -ml-1 text-gray-500 hover:text-gray-700 transition-colors"
          aria-label="메뉴 열기"
        >
          <svg viewBox="0 0 24 24" fill="none" strokeWidth={2} stroke="currentColor" className="w-5 h-5">
            <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25h16.5" />
          </svg>
        </button>
        <button
          onClick={() => navigate("/gym-plus")}
          style={{ fontFamily: "'Cormorant Garamond', serif", letterSpacing: "0.12em" }}
          className="text-xl font-semibold text-[#1a2b4b]"
        >
          ZIANTGYM<span style={{ color: "hsl(221 83% 44%)" }}>+</span>
        </button>
        <div className="w-7" />
      </header>

      {/* PWA 홈화면 추가 배너 */}
      <PwaInstallBanner />

      {/* PT 회원 알림 허용 유도 배너 */}
      <PtPushPrompt />

      {/* 수업 알림 배너 */}
      <ScheduleBanner />

      {/* 콘텐츠 */}
      <main className="flex-1 overflow-y-auto bg-[#f8f9fc]">
        {children}
      </main>

      {/* 온보딩 모달 */}
      {needsOnboarding && (
        <GymPlusOnboarding
          health={health ?? null}
          onComplete={() => { setOnboardingDone(true); utils.gymPlus.getHealth.invalidate(); }}
        />
      )}

      {/* 회원권 만료 차단 모달 (인포데스크 탭 제외 전 기능 제한) */}
      {!needsOnboarding && showExpiredBlock && (
        <ExpiredMembershipModal
          onRenew={handleRenewFromBlock}
          onLogout={() => logoutMutation.mutate()}
        />
      )}

      {/* 사이드바 오버레이 */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/40 backdrop-blur-sm cursor-pointer"
          onClick={() => setSidebarOpen(false)}
          style={{ touchAction: "manipulation", WebkitTapHighlightColor: "transparent" }}
        />
      )}

      {/* 사이드바 */}
      <aside
        className="fixed top-0 left-0 h-full w-64 bg-white z-40 flex flex-col shadow-2xl transition-transform duration-300"
        style={{
          transform: sidebarOpen ? "translateX(0)" : "translateX(-100%)",
          maxWidth: "80vw",
        }}
      >
        {/* 사이드바 헤더 */}
        <div className="px-5 pb-6 border-b border-gray-100" style={{ paddingTop: "calc(env(safe-area-inset-top) + 2rem)" }}>
          <span
            style={{ fontFamily: "'Cormorant Garamond', serif", letterSpacing: "0.12em" }}
            className="text-xl font-semibold text-[#1a2b4b]"
          >
            ZIANTGYM<span style={{ color: "hsl(221 83% 44%)" }}>+</span>
          </span>
          {me && (
            <div className="mt-3">
              <p className="text-sm font-bold text-[#1a2b4b]">{me.name}님</p>
              <p className="text-xs text-gray-400 mt-0.5">{formatMembershipType(me.membershipType)}</p>
            </div>
          )}
        </div>

        {/* 네비게이션 항목 */}
        <nav className="flex-1 px-3 py-4 space-y-0.5 overflow-y-auto">
          {[...navItems, ...(me?.programName ? [dietPaybackNavItem] : [])].map((item) => {
            const isActive = location === item.path || (item.path !== "/gym-plus" && location.startsWith(item.path));
            return (
              <button
                key={item.path}
                onClick={() => handleNav(item.path)}
                className="w-full flex items-center gap-3 px-4 py-3 rounded-xl text-left transition-colors"
                style={{
                  background: isActive ? "hsl(221 83% 44% / 0.08)" : "transparent",
                  color: isActive ? "hsl(221 83% 44%)" : "#6b7280",
                }}
              >
                <span>{item.icon}</span>
                <span className="text-sm font-medium">{item.label}</span>
                {isActive && (
                  <span className="ml-auto w-1.5 h-1.5 rounded-full bg-[#0B1D3A]" />
                )}
              </button>
            );
          })}
        </nav>

        {/* 로그아웃 */}
        <div className="px-3 pb-8 border-t border-gray-100 pt-3">
          <button
            onClick={() => logoutMutation.mutate()}
            className="w-full flex items-center gap-3 px-4 py-3 rounded-xl text-gray-400 hover:text-gray-600 hover:bg-gray-50 transition-colors text-left"
          >
            <svg viewBox="0 0 24 24" fill="none" strokeWidth={1.8} stroke="currentColor" className="w-5 h-5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 9V5.25A2.25 2.25 0 0 0 13.5 3h-6a2.25 2.25 0 0 0-2.25 2.25v13.5A2.25 2.25 0 0 0 7.5 21h6a2.25 2.25 0 0 0 2.25-2.25V15M12 9l-3 3m0 0 3 3m-3-3h12.75" />
            </svg>
            <span className="text-sm font-medium">로그아웃</span>
          </button>
        </div>
      </aside>
    </div>
  );
}
