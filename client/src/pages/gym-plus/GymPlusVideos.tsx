import { useState, useEffect, useRef } from "react";
import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";

const levelLabel: Record<string, string> = {
  beginner: "초급",
  intermediate: "중급",
  advanced: "고급",
};

const levelColor: Record<string, string> = {
  beginner: "bg-green-500/20 text-green-600",
  intermediate: "bg-yellow-500/20 text-yellow-600",
  advanced: "bg-red-500/20 text-red-600",
};

function getYoutubeVideoId(url: string): string | null {
  const m = url?.match(/(?:(?:www\.|m\.)?youtube\.com\/(?:watch\?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([^&\n?#]+)/);
  return m ? m[1] : null;
}

// 영상 내 랜덤 프레임 썸네일 (1=25%, 2=50%, 3=75% 지점)
function getAutoThumbnail(videoId: number, videoUrl: string): string | null {
  const ytId = getYoutubeVideoId(videoUrl);
  if (!ytId) return null;
  const frame = (videoId % 3) + 1;
  return `https://img.youtube.com/vi/${ytId}/${frame}.jpg`;
}

function VideoCard({ v, onClick }: { v: any; onClick: () => void }) {
  const thumb = v.thumbnailUrl || getAutoThumbnail(v.id, v.videoUrl);
  return (
    <div
      className="bg-white border border-gray-100 rounded-xl overflow-hidden cursor-pointer hover:border-[#0B1D3A]/25 hover:shadow-md transition-all"
      onClick={onClick}
    >
      {thumb ? (
        <img src={thumb} alt={v.title} className="w-full aspect-video object-cover" />
      ) : (
        <div className="w-full aspect-video bg-gray-50 flex items-center justify-center">
          <svg viewBox="0 0 24 24" fill="none" strokeWidth={1.5} stroke="currentColor" className="w-8 h-8 text-gray-300">
            <path strokeLinecap="round" strokeLinejoin="round" d="M5.25 5.653c0-.856.917-1.398 1.667-.986l11.54 6.347a1.125 1.125 0 0 1 0 1.972l-11.54 6.347a1.125 1.125 0 0 1-1.667-.986V5.653Z" />
          </svg>
        </div>
      )}
      <div className="p-2.5 space-y-1">
        <p className="text-xs font-semibold line-clamp-2 leading-snug text-[#1a2b4b]">{v.title}</p>
        <div className="flex items-center gap-1 flex-wrap">
          <span className={`text-[9px] px-1.5 py-0.5 rounded-full font-medium ${levelColor[v.level ?? "beginner"] ?? ""}`}>
            {levelLabel[v.level ?? "beginner"] ?? v.level}
          </span>
          {v.bodyPart && <span className="text-[9px] text-gray-400">{v.bodyPart}</span>}
        </div>
        {(v.recommendedSets || v.recommendedReps) && (
          <p className="text-[9px] text-[#0B1D3A] font-medium">
            {[v.recommendedSets ? `${v.recommendedSets}세트` : null, v.recommendedReps].filter(Boolean).join(" · ")}
          </p>
        )}
        {v.duration && <p className="text-[9px] text-gray-400">{v.duration}</p>}
      </div>
    </div>
  );
}

export default function GymPlusVideos() {
  const [, navigate] = useLocation();
  const [selectedCategory, setSelectedCategory] = useState<number | undefined>();
  const [selectedLevel, setSelectedLevel] = useState<string | undefined>();
  const [selectedBodyPart, setSelectedBodyPart] = useState<string | undefined>();
  const [searchText, setSearchText] = useState("");

  const { data: categories } = trpc.gymPlus.listVideoCategories.useQuery();
  const { data: videos, isLoading } = trpc.gymPlus.listVideos.useQuery({
    categoryId: selectedCategory,
    level: selectedLevel,
  });
  const { data: logs, refetch: refetchLogs } = trpc.gymPlus.listWorkoutLogs.useQuery({});

  const checkInMut = trpc.gymPlus.simpleCheckIn.useMutation({
    onSuccess: (data) => {
      if (!data.alreadyCheckedIn) toast.success("출석 완료!");
      refetchLogs();
    },
    onError: (err) => toast.error(err.message),
  });

  const bodyPartOptions = Array.from(
    new Set((videos ?? []).map((v) => v.bodyPart).filter((b): b is string => !!b))
  ).sort();

  const filteredVideos = (videos ?? []).filter((v) => {
    if (selectedBodyPart && v.bodyPart !== selectedBodyPart) return false;
    if (searchText.trim()) {
      const q = searchText.trim().toLowerCase();
      if (!v.title.toLowerCase().includes(q) && !(v.bodyPart ?? "").toLowerCase().includes(q)) return false;
    }
    return true;
  });

  const today = new Date().toISOString().slice(0, 10);
  const todayCheckedIn = logs?.some((l) => l.logDate === today && l.title === "출석체크");

  const categoryParamApplied = useRef(false);
  useEffect(() => {
    if (categoryParamApplied.current || !categories) return;
    const wanted = new URLSearchParams(window.location.search).get("category");
    if (!wanted) return;
    categoryParamApplied.current = true;
    const match = categories.find((c) => c.name === wanted);
    if (match) {
      setSelectedCategory(match.id);
    }
  }, [categories]);

  return (
    <div className="flex flex-col h-full bg-white">

      {/* 출석 배너 */}
      <div className="px-4 pt-4 pb-0">
        {todayCheckedIn ? (
          <div className="flex items-center gap-3 bg-green-50 border border-green-100 rounded-2xl px-4 py-3">
            <div className="w-8 h-8 rounded-xl bg-green-500 flex items-center justify-center flex-shrink-0">
              <svg viewBox="0 0 24 24" fill="none" strokeWidth={2.5} stroke="white" className="w-4 h-4">
                <path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5" />
              </svg>
            </div>
            <div>
              <p className="text-[13px] font-bold text-green-700">오늘 출석 완료</p>
              <p className="text-[11px] text-green-500">수고하셨습니다. 오늘도 파이팅!</p>
            </div>
          </div>
        ) : (
          <button
            onClick={() => checkInMut.mutate()}
            disabled={checkInMut.isPending}
            className="w-full flex items-center gap-3 bg-[#0B1D3A] hover:bg-[#162B52] active:bg-[#162B52] disabled:opacity-60 rounded-2xl px-4 py-3.5 transition-colors"
            style={{ touchAction: "manipulation" }}
          >
            <div className="w-8 h-8 rounded-xl bg-white/20 flex items-center justify-center flex-shrink-0">
              <svg viewBox="0 0 24 24" fill="none" strokeWidth={2} stroke="white" className="w-4 h-4">
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75 11.25 15 15 9.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
              </svg>
            </div>
            <div className="flex-1 text-left">
              <p className="text-[13px] font-bold text-white">
                {checkInMut.isPending ? "처리 중..." : "출석하기"}
              </p>
              <p className="text-[11px] text-white/70">터치하면 오늘 출석이 기록됩니다</p>
            </div>
            <svg viewBox="0 0 24 24" fill="none" strokeWidth={2} stroke="white" className="w-4 h-4 opacity-60 flex-shrink-0">
              <path strokeLinecap="round" strokeLinejoin="round" d="m8.25 4.5 7.5 7.5-7.5 7.5" />
            </svg>
          </button>
        )}
      </div>

      {/* 영상 목록 */}
      <div className="p-4 space-y-4">
        <div className="relative">
          <svg viewBox="0 0 24 24" fill="none" strokeWidth={2} stroke="currentColor" className="w-4 h-4 text-gray-300 absolute left-3 top-1/2 -translate-y-1/2">
            <path strokeLinecap="round" strokeLinejoin="round" d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" />
          </svg>
          <input
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="영상 이름·부위로 검색"
            className="w-full bg-gray-50 border border-gray-100 rounded-xl pl-9 pr-3 py-2.5 text-sm placeholder:text-gray-300 focus:outline-none focus:ring-1 focus:ring-[#0B1D3A]/30"
          />
        </div>

        {categories && categories.length > 0 && (
          <div className="flex gap-2 overflow-x-auto pb-1 -mx-4 px-4">
            <button
              onClick={() => { setSelectedCategory(undefined); setSelectedBodyPart(undefined); }}
              className={`flex-shrink-0 px-3 py-1.5 rounded-full text-xs font-medium transition-colors ${
                !selectedCategory ? "bg-[#0B1D3A] text-white" : "bg-gray-100 text-gray-500"
              }`}
            >전체</button>
            {categories.map((c) => (
              <button key={c.id}
                onClick={() => { setSelectedCategory(selectedCategory === c.id ? undefined : c.id); setSelectedBodyPart(undefined); }}
                className={`flex-shrink-0 px-3 py-1.5 rounded-full text-xs font-medium transition-colors ${
                  selectedCategory === c.id ? "bg-[#0B1D3A] text-white" : "bg-gray-100 text-gray-500"
                }`}
              >{c.name}</button>
            ))}
          </div>
        )}

        <div className="flex gap-2">
          {([undefined, "beginner", "intermediate", "advanced"] as const).map((level) => (
            <button key={level ?? "all"}
              onClick={() => setSelectedLevel(level)}
              className={`px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                selectedLevel === level ? "bg-[#0B1D3A] text-white" : "bg-gray-100 text-gray-500"
              }`}
            >{level ? levelLabel[level] : "전체"}</button>
          ))}
        </div>

        {bodyPartOptions.length > 1 && (
          <div className="flex gap-2 overflow-x-auto pb-1 -mx-4 px-4">
            <button
              onClick={() => setSelectedBodyPart(undefined)}
              className={`flex-shrink-0 px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                !selectedBodyPart ? "bg-gray-800 text-white" : "bg-gray-50 text-gray-400 border border-gray-100"
              }`}
            >전체 부위</button>
            {bodyPartOptions.map((bp) => (
              <button key={bp}
                onClick={() => setSelectedBodyPart(selectedBodyPart === bp ? undefined : bp)}
                className={`flex-shrink-0 px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                  selectedBodyPart === bp ? "bg-gray-800 text-white" : "bg-gray-50 text-gray-400 border border-gray-100"
                }`}
              >{bp}</button>
            ))}
          </div>
        )}

        {isLoading ? (
          <div className="text-center py-10 text-gray-400 text-sm">불러오는 중...</div>
        ) : !videos || videos.length === 0 ? (
          <div className="text-center py-10 text-gray-400 text-sm">등록된 영상이 없습니다</div>
        ) : filteredVideos.length === 0 ? (
          <div className="text-center py-10 text-gray-400 text-sm">검색 결과가 없습니다</div>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            {filteredVideos.map((v) => (
              <VideoCard key={v.id} v={v} onClick={() => navigate(`/gym-plus/videos/${v.id}`)} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
