import { useState } from "react";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs } from "@/components/ui/tabs";

// ─── 회원 관리 ────────────────────────────────────────────────────────────────
export function GymPlusMembersAdmin() {
  const utils = trpc.useUtils();
  const { data: members, isLoading } = trpc.gymPlus.admin_listMembers.useQuery();
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState({
    username: "", password: "", name: "", phone: "", email: "",
    membershipType: "general" as "general" | "premium" | "vip",
    membershipStart: "", membershipEnd: "",
  });

  const createMutation = trpc.gymPlus.admin_createMember.useMutation({
    onSuccess: () => { utils.gymPlus.admin_listMembers.invalidate(); setShowForm(false); resetForm(); toast.success("회원이 생성되었습니다."); },
    onError: (err) => toast.error(err.message),
  });

  const updateMutation = trpc.gymPlus.admin_updateMember.useMutation({
    onSuccess: () => { utils.gymPlus.admin_listMembers.invalidate(); setShowForm(false); setEditingId(null); resetForm(); toast.success("회원 정보가 수정되었습니다."); },
    onError: (err) => toast.error(err.message),
  });

  const deleteMutation = trpc.gymPlus.admin_deleteMember.useMutation({
    onSuccess: () => { utils.gymPlus.admin_listMembers.invalidate(); toast.success("회원이 삭제되었습니다."); },
    onError: (err) => toast.error(err.message),
  });

  const [showSync, setShowSync] = useState(false);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const { data: syncCandidates } = trpc.gymPlus.admin_listMembersForSync.useQuery(undefined, { enabled: showSync });
  const syncMutation = trpc.gymPlus.admin_syncSelectedMembers.useMutation({
    onSuccess: (r) => { utils.gymPlus.admin_listMembers.invalidate(); toast.success(`동기화 완료: ${r.created}명 추가, ${r.skipped}명 스킵`); setShowSync(false); setSelectedIds([]); },
    onError: (err) => toast.error(err.message),
  });

  function resetForm() {
    setForm({ username: "", password: "", name: "", phone: "", email: "", membershipType: "general", membershipStart: "", membershipEnd: "" });
  }

  function openEdit(m: any) {
    setForm({ username: m.username, password: "", name: m.name, phone: m.phone ?? "", email: m.email ?? "", membershipType: m.membershipType ?? "general", membershipStart: m.membershipStart ?? "", membershipEnd: m.membershipEnd ?? "" });
    setEditingId(m.id);
    setShowForm(true);
  }

  function handleSubmit() {
    if (editingId) {
      updateMutation.mutate({ id: editingId, name: form.name, phone: form.phone || undefined, email: form.email || undefined, membershipType: form.membershipType, membershipStart: form.membershipStart || undefined, membershipEnd: form.membershipEnd || undefined, password: form.password || undefined, isActive: 1 });
    } else {
      if (!form.username || !form.password || !form.name) { toast.error("아이디, 비밀번호, 이름은 필수입니다."); return; }
      createMutation.mutate({ ...form, phone: form.phone || undefined, email: form.email || undefined, membershipStart: form.membershipStart || undefined, membershipEnd: form.membershipEnd || undefined });
    }
  }

  const membershipTypeLabel: Record<string, string> = { general: "일반", premium: "프리미엄", vip: "VIP" };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold text-muted-foreground">짐+ 회원 ({members?.length ?? 0}명)</p>
        <div className="flex gap-1.5">
          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setShowSync(true)}>회원 동기화</Button>
          <Button size="sm" className="h-7 text-xs" onClick={() => { resetForm(); setEditingId(null); setShowForm(true); }}>+ 회원 추가</Button>
        </div>
      </div>

      {/* 동기화 다이얼로그 */}
      <Dialog open={showSync} onOpenChange={(o) => { setShowSync(o); if (!o) setSelectedIds([]); }}>
        <DialogContent className="max-w-sm md:max-w-2xl max-h-[85vh] flex flex-col">
          <DialogHeader><DialogTitle>회원 동기화</DialogTitle></DialogHeader>
          <p className="text-xs text-muted-foreground">동기화할 회원을 선택하세요. 이미 계정이 있는 회원은 회색으로 표시됩니다.</p>
          <div className="flex gap-1.5 mb-1">
            <Button size="sm" variant="outline" className="h-6 text-[10px]" onClick={() => {
              const unsynced = (syncCandidates ?? []).filter(m => !m.alreadySynced && m.phone).map(m => m.id);
              setSelectedIds(unsynced);
            }}>전체 선택</Button>
            <Button size="sm" variant="outline" className="h-6 text-[10px]" onClick={() => setSelectedIds([])}>전체 해제</Button>
          </div>
          <div className="overflow-y-auto flex-1 space-y-1 pr-1">
            {!syncCandidates ? (
              <p className="text-xs text-muted-foreground text-center py-4">불러오는 중...</p>
            ) : syncCandidates.map(m => (
              <button
                key={m.id}
                className={`w-full flex items-center gap-2 p-2 rounded-lg text-left transition-colors ${m.alreadySynced ? "opacity-40 cursor-not-allowed" : selectedIds.includes(m.id) ? "bg-primary/20 border border-primary/40" : "bg-muted/40 hover:bg-muted"}`}
                onClick={() => {
                  if (m.alreadySynced) return;
                  setSelectedIds(prev => prev.includes(m.id) ? prev.filter(id => id !== m.id) : [...prev, m.id]);
                }}
              >
                <div className={`w-4 h-4 rounded border flex items-center justify-center flex-shrink-0 ${selectedIds.includes(m.id) ? "bg-primary border-primary" : "border-muted-foreground"}`}>
                  {selectedIds.includes(m.id) && <span className="text-[10px] text-primary-foreground">✓</span>}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-medium">{m.name}</p>
                  <p className="text-[10px] text-muted-foreground">{m.phone ?? "전화번호 없음"} {m.alreadySynced ? "· 이미 등록됨" : ""}</p>
                </div>
              </button>
            ))}
          </div>
          <div className="flex gap-2 pt-2 border-t">
            <Button variant="outline" className="flex-1 h-8 text-xs" onClick={() => setShowSync(false)}>취소</Button>
            <Button className="flex-1 h-8 text-xs" disabled={selectedIds.length === 0 || syncMutation.isPending}
              onClick={() => syncMutation.mutate({ memberIds: selectedIds })}>
              {syncMutation.isPending ? "동기화 중..." : `${selectedIds.length}명 동기화`}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {isLoading ? (
        <p className="text-sm text-muted-foreground text-center py-4">불러오는 중...</p>
      ) : members?.length === 0 ? (
        <p className="text-sm text-muted-foreground text-center py-4">등록된 회원이 없습니다</p>
      ) : (
        <div className="space-y-2">
          {[...(members ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'ko')).map((m) => (
            <div key={m.id} className="flex items-center justify-between bg-background/50 rounded-xl px-3 py-2.5">
              <div>
                <p className="text-sm font-medium">{m.name}</p>
                <p className="text-xs text-muted-foreground">{m.username} · {membershipTypeLabel[m.membershipType] ?? m.membershipType}</p>
                {m.membershipEnd && <p className="text-xs text-muted-foreground">만료: {m.membershipEnd.slice(0, 10)}</p>}
              </div>
              <div className="flex gap-1.5">
                <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => openEdit(m)}>수정</Button>
                <Button variant="destructive" size="sm" className="h-7 text-xs" onClick={() => { if (confirm(`${m.name} 회원을 삭제하시겠습니까?`)) deleteMutation.mutate({ id: m.id }); }}>삭제</Button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Dialog open={showForm} onOpenChange={(o) => { setShowForm(o); if (!o) { setEditingId(null); resetForm(); } }}>
        <DialogContent className="max-w-sm md:max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{editingId ? "회원 수정" : "짐+ 회원 추가"}</DialogTitle></DialogHeader>
          <div className="space-y-3 pb-2">
            {!editingId && (
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">아이디 *</Label>
                <Input value={form.username} onChange={(e) => setForm((p) => ({ ...p, username: e.target.value }))} className="h-8 text-sm" />
              </div>
            )}
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">{editingId ? "새 비밀번호 (변경 시에만)" : "비밀번호 *"}</Label>
              <Input type="password" value={form.password} onChange={(e) => setForm((p) => ({ ...p, password: e.target.value }))} className="h-8 text-sm" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">이름 *</Label>
              <Input value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} className="h-8 text-sm" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">연락처</Label>
                <Input value={form.phone} onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))} className="h-8 text-sm" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">이메일</Label>
                <Input value={form.email} onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))} className="h-8 text-sm" />
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">회원권 유형</Label>
              <Select value={form.membershipType} onValueChange={(v) => setForm((p) => ({ ...p, membershipType: v as any }))}>
                <SelectTrigger className="h-8 text-sm"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="general">일반</SelectItem>
                  <SelectItem value="premium">프리미엄</SelectItem>
                  <SelectItem value="vip">VIP</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">회원권 시작</Label>
                <Input type="date" value={form.membershipStart} onChange={(e) => setForm((p) => ({ ...p, membershipStart: e.target.value }))} className="h-8 text-sm" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">회원권 만료</Label>
                <Input type="date" value={form.membershipEnd} onChange={(e) => setForm((p) => ({ ...p, membershipEnd: e.target.value }))} className="h-8 text-sm" />
              </div>
            </div>
            <div className="flex gap-2 pt-1">
              <Button variant="outline" className="flex-1 h-8 text-sm" onClick={() => setShowForm(false)}>취소</Button>
              <Button className="flex-1 h-8 text-sm" onClick={handleSubmit} disabled={createMutation.isPending || updateMutation.isPending}>
                {createMutation.isPending || updateMutation.isPending ? "저장 중..." : "저장"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ─── 영상 관리 ────────────────────────────────────────────────────────────────
function getYoutubeEmbed(url: string): string | null {
  const m = url.match(/(?:(?:www\.|m\.)?youtube\.com\/(?:watch\?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([^&\n?#]+)/);
  return m ? `https://www.youtube.com/embed/${m[1]}?rel=0` : null;
}

export function GymPlusVideosAdmin() {
  const utils = trpc.useUtils();
  const { data: videos } = trpc.gymPlus.admin_listVideos.useQuery();
  const { data: categories } = trpc.gymPlus.admin_listCategories.useQuery();
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [newCatName, setNewCatName] = useState("");
  const [selectedVideo, setSelectedVideo] = useState<any | null>(null);
  const [detailDesc, setDetailDesc] = useState("");
  const [form, setForm] = useState({
    title: "", description: "", videoUrl: "", thumbnailUrl: "", duration: "",
    level: "beginner" as "beginner" | "intermediate" | "advanced",
    bodyPart: "", categoryId: "", isPublished: "1", sortOrder: "0",
    recommendedSets: "", recommendedReps: "", restSeconds: "",
  });

  const createMutation = trpc.gymPlus.admin_createVideo.useMutation({
    onSuccess: () => { utils.gymPlus.admin_listVideos.invalidate(); setShowForm(false); resetForm(); toast.success("영상이 추가되었습니다."); },
    onError: (err) => toast.error(err.message),
  });

  const updateMutation = trpc.gymPlus.admin_updateVideo.useMutation({
    onSuccess: () => { utils.gymPlus.admin_listVideos.invalidate(); setShowForm(false); setEditingId(null); resetForm(); toast.success("영상이 수정되었습니다."); },
    onError: (err) => toast.error(err.message),
  });

  const deleteMutation = trpc.gymPlus.admin_deleteVideo.useMutation({
    onSuccess: () => { utils.gymPlus.admin_listVideos.invalidate(); toast.success("영상이 삭제되었습니다."); },
    onError: (err) => toast.error(err.message),
  });

  const createCatMutation = trpc.gymPlus.admin_createCategory.useMutation({
    onSuccess: () => { utils.gymPlus.admin_listCategories.invalidate(); setNewCatName(""); toast.success("카테고리가 추가되었습니다."); },
    onError: (err) => toast.error(err.message),
  });

  const deleteCatMutation = trpc.gymPlus.admin_deleteCategory.useMutation({
    onSuccess: () => { utils.gymPlus.admin_listCategories.invalidate(); toast.success("카테고리가 삭제되었습니다."); },
    onError: (err) => toast.error(err.message),
  });

  function resetForm() {
    setForm({ title: "", description: "", videoUrl: "", thumbnailUrl: "", duration: "", level: "beginner", bodyPart: "", categoryId: "", isPublished: "1", sortOrder: "0", recommendedSets: "", recommendedReps: "", restSeconds: "" });
  }

  function openEdit(v: any) {
    setForm({
      title: v.title, description: v.description ?? "", videoUrl: v.videoUrl, thumbnailUrl: v.thumbnailUrl ?? "", duration: v.duration ?? "", level: v.level, bodyPart: v.bodyPart ?? "", categoryId: v.categoryId?.toString() ?? "", isPublished: v.isPublished.toString(), sortOrder: v.sortOrder.toString(),
      recommendedSets: v.recommendedSets?.toString() ?? "", recommendedReps: v.recommendedReps ?? "", restSeconds: v.restSeconds?.toString() ?? "",
    });
    setEditingId(v.id);
    setShowForm(true);
  }

  function handleSubmit() {
    const data = {
      ...form,
      categoryId: form.categoryId ? parseInt(form.categoryId) : undefined,
      isPublished: parseInt(form.isPublished),
      sortOrder: parseInt(form.sortOrder) || 0,
      duration: form.duration ? parseInt(form.duration) : undefined,
      recommendedSets: form.recommendedSets ? parseInt(form.recommendedSets) : undefined,
      recommendedReps: form.recommendedReps || undefined,
      restSeconds: form.restSeconds ? parseInt(form.restSeconds) : undefined,
    };
    if (!data.title || !data.videoUrl) { toast.error("제목과 영상 URL은 필수입니다."); return; }
    if (editingId) {
      updateMutation.mutate({ id: editingId, ...data });
    } else {
      createMutation.mutate(data);
    }
  }

  const levelLabel: Record<string, string> = { beginner: "초급", intermediate: "중급", advanced: "고급" };

  const formDialog = (
    <Dialog open={showForm} onOpenChange={(o) => { setShowForm(o); if (!o) { setEditingId(null); resetForm(); } }}>
      <DialogContent className="max-w-sm md:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{editingId ? "영상 수정" : "영상 추가"}</DialogTitle></DialogHeader>
        <div className="space-y-3 pb-2">
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">제목 *</Label>
            <Input value={form.title} onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))} className="h-8 text-sm" />
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">영상 URL (YouTube 또는 직접) *</Label>
            <Input placeholder="https://youtube.com/watch?v=..." value={form.videoUrl} onChange={(e) => setForm((p) => ({ ...p, videoUrl: e.target.value }))} className="h-8 text-sm" />
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">썸네일 URL</Label>
            <Input value={form.thumbnailUrl} onChange={(e) => setForm((p) => ({ ...p, thumbnailUrl: e.target.value }))} className="h-8 text-sm" />
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">설명</Label>
            <textarea value={form.description} onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))} rows={2} className="w-full bg-input border border-border rounded-lg p-2 text-sm text-foreground resize-none" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">카테고리</Label>
              <Select value={form.categoryId || "none"} onValueChange={(v) => setForm((p) => ({ ...p, categoryId: v === "none" ? "" : v }))}>
                <SelectTrigger className="h-8 text-sm"><SelectValue placeholder="선택" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">없음</SelectItem>
                  {categories?.map((c) => <SelectItem key={c.id} value={c.id.toString()}>{c.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">난이도</Label>
              <Select value={form.level} onValueChange={(v) => setForm((p) => ({ ...p, level: v as any }))}>
                <SelectTrigger className="h-8 text-sm"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="beginner">초급</SelectItem>
                  <SelectItem value="intermediate">중급</SelectItem>
                  <SelectItem value="advanced">고급</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">운동부위</Label>
              <Input placeholder="가슴" value={form.bodyPart} onChange={(e) => setForm((p) => ({ ...p, bodyPart: e.target.value }))} className="h-8 text-sm" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">길이</Label>
              <Input placeholder="10:30" value={form.duration} onChange={(e) => setForm((p) => ({ ...p, duration: e.target.value }))} className="h-8 text-sm" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">공개</Label>
              <Select value={form.isPublished} onValueChange={(v) => setForm((p) => ({ ...p, isPublished: v }))}>
                <SelectTrigger className="h-8 text-sm"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="1">공개</SelectItem>
                  <SelectItem value="0">비공개</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">추천 세트</Label>
              <Input type="number" placeholder="3" value={form.recommendedSets} onChange={(e) => setForm((p) => ({ ...p, recommendedSets: e.target.value }))} className="h-8 text-sm" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">추천 횟수</Label>
              <Input placeholder="12~15회" value={form.recommendedReps} onChange={(e) => setForm((p) => ({ ...p, recommendedReps: e.target.value }))} className="h-8 text-sm" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">휴식(초)</Label>
              <Input type="number" placeholder="60" value={form.restSeconds} onChange={(e) => setForm((p) => ({ ...p, restSeconds: e.target.value }))} className="h-8 text-sm" />
            </div>
          </div>
          <div className="flex gap-2 pt-1">
            <Button variant="outline" className="flex-1 h-8 text-sm" onClick={() => setShowForm(false)}>취소</Button>
            <Button className="flex-1 h-8 text-sm" onClick={handleSubmit} disabled={createMutation.isPending || updateMutation.isPending}>
              {createMutation.isPending || updateMutation.isPending ? "저장 중..." : "저장"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );

  /* ── 영상 상세 뷰 ── */
  if (selectedVideo) {
    const embedUrl = getYoutubeEmbed(selectedVideo.videoUrl);
    return (
      <div className="space-y-4">
        <div className="flex items-center gap-2">
          <button onClick={() => setSelectedVideo(null)} className="text-muted-foreground text-sm px-1">← 목록</button>
          <p className="text-sm font-semibold flex-1 line-clamp-1">{selectedVideo.title}</p>
          <Button variant="outline" size="sm" className="h-7 text-[10px] px-2" onClick={() => openEdit(selectedVideo)}>수정</Button>
          <Button variant="destructive" size="sm" className="h-7 text-[10px] px-2" onClick={() => { if (confirm("삭제?")) { deleteMutation.mutate({ id: selectedVideo.id }); setSelectedVideo(null); } }}>삭제</Button>
        </div>

        <div className="w-full bg-black aspect-video rounded-xl overflow-hidden">
          {embedUrl ? (
            <iframe src={embedUrl} className="w-full h-full" allowFullScreen allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" />
          ) : (
            <video src={selectedVideo.videoUrl} controls className="w-full h-full" playsInline />
          )}
        </div>

        <div className="flex gap-2 flex-wrap">
          <span className="text-[10px] bg-muted px-2 py-0.5 rounded-full">{levelLabel[selectedVideo.level ?? "beginner"]}</span>
          {selectedVideo.bodyPart && <span className="text-[10px] bg-muted px-2 py-0.5 rounded-full">{selectedVideo.bodyPart}</span>}
          <span className="text-[10px] bg-muted px-2 py-0.5 rounded-full">{selectedVideo.isPublished ? "공개" : "비공개"}</span>
          {(selectedVideo.recommendedSets || selectedVideo.recommendedReps || selectedVideo.restSeconds) && (
            <span className="text-[10px] bg-primary/10 text-primary px-2 py-0.5 rounded-full">
              {[
                selectedVideo.recommendedSets ? `${selectedVideo.recommendedSets}세트` : null,
                selectedVideo.recommendedReps ? `${selectedVideo.recommendedReps}` : null,
                selectedVideo.restSeconds ? `휴식 ${selectedVideo.restSeconds}초` : null,
              ].filter(Boolean).join(" · ")}
            </span>
          )}
        </div>

        <div className="space-y-2">
          <p className="text-xs font-semibold">운동 방법 소개</p>
          <textarea
            value={detailDesc}
            onChange={(e) => setDetailDesc(e.target.value)}
            rows={8}
            placeholder="운동 방법, 주의사항, 세트/횟수 안내 등을 입력하세요..."
            className="w-full bg-input border border-border rounded-xl p-3 text-sm text-foreground resize-none leading-relaxed"
          />
          <Button
            className="w-full h-9 text-sm"
            disabled={updateMutation.isPending}
            onClick={() => {
              updateMutation.mutate({
                id: selectedVideo.id,
                title: selectedVideo.title,
                videoUrl: selectedVideo.videoUrl,
                description: detailDesc,
                isPublished: selectedVideo.isPublished,
                sortOrder: selectedVideo.sortOrder ?? 0,
                level: selectedVideo.level,
                thumbnailUrl: selectedVideo.thumbnailUrl ?? undefined,
                bodyPart: selectedVideo.bodyPart ?? undefined,
                categoryId: selectedVideo.categoryId ?? undefined,
                duration: selectedVideo.duration ?? undefined,
              });
            }}
          >
            {updateMutation.isPending ? "저장 중..." : "저장"}
          </Button>
        </div>

        {formDialog}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* 카테고리 */}
      <div>
        <p className="text-xs font-semibold text-muted-foreground mb-2">카테고리 관리</p>
        <div className="flex gap-2 flex-wrap mb-2">
          {categories?.map((c) => (
            <div key={c.id} className="flex items-center gap-1 bg-muted px-2 py-1 rounded-full">
              <span className="text-xs">{c.name}</span>
              <button onClick={() => deleteCatMutation.mutate({ id: c.id })} className="text-red-400 text-[10px]">✕</button>
            </div>
          ))}
        </div>
        <div className="flex gap-2">
          <Input placeholder="카테고리명" value={newCatName} onChange={(e) => setNewCatName(e.target.value)} className="h-7 text-xs flex-1" />
          <Button size="sm" className="h-7 text-xs" onClick={() => { if (newCatName) createCatMutation.mutate({ name: newCatName }); }}>추가</Button>
        </div>
      </div>

      {/* 영상 목록 */}
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold text-muted-foreground">영상 목록 ({videos?.length ?? 0}개)</p>
        <Button size="sm" className="h-7 text-xs" onClick={() => { resetForm(); setEditingId(null); setShowForm(true); }}>+ 영상 추가</Button>
      </div>

      <div className="space-y-2">
        {videos?.map((v) => (
          <button
            key={v.id}
            className="w-full flex items-center gap-3 bg-background/50 rounded-xl p-3 text-left"
            onClick={() => { setSelectedVideo(v); setDetailDesc(v.description ?? ""); }}
          >
            {v.thumbnailUrl ? (
              <img src={v.thumbnailUrl} alt={v.title} className="w-12 h-8 object-cover rounded flex-shrink-0" />
            ) : (
              <div className="w-12 h-8 bg-muted rounded flex items-center justify-center flex-shrink-0 text-xs">▶</div>
            )}
            <div className="flex-1 min-w-0">
              <p className="text-xs font-medium line-clamp-1">{v.title}</p>
              <p className="text-[10px] text-muted-foreground">{v.level ? (levelLabel[v.level] ?? v.level) : ""} · {v.isPublished ? "공개" : "비공개"}</p>
            </div>
            <span className="text-muted-foreground text-xs flex-shrink-0">›</span>
          </button>
        ))}
      </div>

      {formDialog}
    </div>
  );
}

// ─── 포인트 신청 관리 ─────────────────────────────────────────────────────────
function GymPlusPointClaimsAdmin() {
  const utils = trpc.useUtils();
  const { data: claims, isLoading } = trpc.gymPlus.admin_listPointClaims.useQuery();
  const resolveMutation = trpc.gymPlus.admin_resolvePointClaim.useMutation({
    onSuccess: (_, vars) => {
      utils.gymPlus.admin_listPointClaims.invalidate();
      toast.success(vars.approve ? "포인트가 지급됐습니다." : "신청이 반려됐습니다.");
    },
    onError: (err) => toast.error(err.message),
  });

  const pending = (claims ?? []).filter(c => c.status === "pending");
  const done = (claims ?? []).filter(c => c.status !== "pending");

  if (isLoading) return <div className="text-sm text-muted-foreground py-6 text-center">불러오는 중...</div>;

  return (
    <div className="space-y-4">
      {pending.length === 0 && done.length === 0 && (
        <div className="text-sm text-muted-foreground text-center py-10 border border-dashed border-border rounded-xl">
          포인트 신청 내역이 없습니다
        </div>
      )}
      {pending.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-semibold text-foreground">대기 중 ({pending.length}건)</p>
          {pending.map(c => (
            <div key={c.id} className="border border-border rounded-xl p-4 bg-card space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold text-foreground">{c.memberName ?? "-"}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">{c.memberPhone ?? "-"}</p>
                  <p className="text-xs text-muted-foreground mt-1 line-clamp-1">{c.eventTitle}</p>
                </div>
                <span className="text-sm font-black text-[#1D4ED8] flex-shrink-0">+{(c.pointAmount ?? 0).toLocaleString("ko-KR")}P</span>
              </div>
              <p className="text-[10px] text-muted-foreground">{c.createdAt?.slice(0, 16)}</p>
              <div className="flex gap-2">
                <Button size="sm" className="flex-1 text-xs bg-[#1D4ED8] hover:bg-[#1a44c2]"
                  onClick={() => resolveMutation.mutate({ id: c.id, approve: true })}
                  disabled={resolveMutation.isPending}>
                  승인 · 포인트 지급
                </Button>
                <Button size="sm" variant="outline" className="text-xs text-red-500 hover:text-red-500"
                  onClick={() => resolveMutation.mutate({ id: c.id, approve: false })}
                  disabled={resolveMutation.isPending}>
                  반려
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
      {done.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-semibold text-muted-foreground">처리 완료 ({done.length}건)</p>
          {done.map(c => (
            <div key={c.id} className="border border-border rounded-xl p-3 bg-card/50">
              <div className="flex items-center justify-between gap-2">
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-medium text-foreground">{c.memberName ?? "-"} · {c.eventTitle}</p>
                  <p className="text-[10px] text-muted-foreground mt-0.5">{c.createdAt?.slice(0, 10)}</p>
                </div>
                <div className="flex items-center gap-2 flex-shrink-0">
                  <span className="text-xs font-semibold text-foreground">+{(c.pointAmount ?? 0).toLocaleString("ko-KR")}P</span>
                  <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-medium ${c.status === "approved" ? "bg-green-500/10 text-green-500" : "bg-red-500/10 text-red-400"}`}>
                    {c.status === "approved" ? "지급완료" : "반려"}
                  </span>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── 이벤트/공지 관리 ─────────────────────────────────────────────────────────
// ─── 스케줄 달력 빌더 ─────────────────────────────────────────────────────────
type DayStatus = "open" | "closed" | "special" | "special2";
interface ScheduleData {
  year: number;
  month: number; // 1-based
  days: Record<string, DayStatus>;
  hours: { weekday: string; saturday: string; sunday: string; special: string; special2: string };
  notice: string;
}

const SCHED_CYCLE: DayStatus[] = ["open", "closed", "special", "special2"];
const SCHED_LABEL: Record<DayStatus, string> = { open: "정상", closed: "휴무", special: "단축A", special2: "단축B" };
const SCHED_COLOR: Record<DayStatus, string> = {
  open: "bg-green-500/15 text-green-600 border-green-500/30",
  closed: "bg-red-500/15 text-red-500 border-red-500/30",
  special: "bg-amber-500/15 text-amber-600 border-amber-500/30",
  special2: "bg-sky-500/15 text-sky-600 border-sky-500/30",
};

function defaultSchedule(): ScheduleData {
  const now = new Date();
  return {
    year: now.getFullYear(),
    month: now.getMonth() + 2 <= 12 ? now.getMonth() + 2 : 1,
    days: {},
    hours: { weekday: "06:00 – 23:00", saturday: "08:00 – 18:00", sunday: "휴무", special: "10:00 – 18:00", special2: "" },
    notice: "",
  };
}

function getDaysInMonth(year: number, month: number) {
  return new Date(year, month, 0).getDate();
}

function getFirstDayOfWeek(year: number, month: number) {
  return new Date(year, month - 1, 1).getDay(); // 0=Sun
}

function ScheduleBuilder({ value, onChange }: { value: ScheduleData; onChange: (v: ScheduleData) => void }) {
  const { year, month, days, hours, notice } = value;
  const daysInMonth = getDaysInMonth(year, month);
  const firstDow = getFirstDayOfWeek(year, month);

  function toggleDay(d: number) {
    const key = String(d);
    const cur: DayStatus = days[key] ?? "open";
    const next = SCHED_CYCLE[(SCHED_CYCLE.indexOf(cur) + 1) % SCHED_CYCLE.length];
    onChange({ ...value, days: { ...days, [key]: next } });
  }

  function setAllWeekdays(status: DayStatus) {
    const newDays = { ...days };
    for (let d = 1; d <= daysInMonth; d++) {
      const dow = new Date(year, month - 1, d).getDay();
      if (dow !== 0 && dow !== 6) newDays[String(d)] = status;
    }
    onChange({ ...value, days: newDays });
  }

  const cells: (number | null)[] = [
    ...Array(firstDow).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];
  while (cells.length % 7 !== 0) cells.push(null);

  return (
    <div className="space-y-3">
      {/* 연/월 선택 */}
      <div className="flex gap-2 items-center">
        <select
          className="border border-border rounded-lg px-2 py-1 text-sm bg-background"
          value={year}
          onChange={e => onChange({ ...value, year: Number(e.target.value) })}
        >
          {[2026, 2027].map(y => <option key={y} value={y}>{y}년</option>)}
        </select>
        <select
          className="border border-border rounded-lg px-2 py-1 text-sm bg-background"
          value={month}
          onChange={e => onChange({ ...value, month: Number(e.target.value) })}
        >
          {Array.from({ length: 12 }, (_, i) => i + 1).map(m => <option key={m} value={m}>{m}월</option>)}
        </select>
        <span className="text-xs text-muted-foreground ml-auto">클릭으로 상태 변경</span>
      </div>

      {/* 빠른 설정 */}
      <div className="flex gap-1.5 flex-wrap">
        <span className="text-[10px] text-muted-foreground self-center">평일 일괄:</span>
        {SCHED_CYCLE.map(s => (
          <button key={s} onClick={() => setAllWeekdays(s)}
            className={`text-[10px] px-2 py-0.5 rounded-full border font-medium ${SCHED_COLOR[s]}`}
          >{SCHED_LABEL[s]}</button>
        ))}
      </div>

      {/* 달력 그리드 */}
      <div className="rounded-xl border border-border overflow-hidden">
        <div className="grid grid-cols-7 bg-muted/50">
          {["일", "월", "화", "수", "목", "금", "토"].map((d, i) => (
            <div key={d} className={`text-center text-[10px] font-bold py-1.5 ${i === 0 ? "text-red-500" : i === 6 ? "text-primary" : "text-muted-foreground"}`}>{d}</div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-px bg-border">
          {cells.map((d, i) => {
            if (!d) return <div key={i} className="bg-background aspect-square" />;
            const status: DayStatus = days[String(d)] ?? "open";
            const dow = (i % 7);
            return (
              <button
                key={d}
                onClick={() => toggleDay(d)}
                className={`bg-background aspect-square flex flex-col items-center justify-center gap-0.5 transition-colors hover:opacity-80 ${SCHED_COLOR[status]} border-0`}
              >
                <span className={`text-xs font-bold leading-none ${dow === 0 ? "text-red-500" : dow === 6 ? "text-primary" : ""}`}>{d}</span>
                <span className="text-[7px] font-semibold leading-none opacity-70">{SCHED_LABEL[status]}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 범례 */}
      <div className="flex gap-3">
        {SCHED_CYCLE.map(s => (
          <div key={s} className="flex items-center gap-1">
            <span className={`w-3 h-3 rounded-sm border ${SCHED_COLOR[s]}`} />
            <span className="text-[10px] text-muted-foreground">{SCHED_LABEL[s]}</span>
          </div>
        ))}
      </div>

      {/* 운영시간 */}
      <div className="space-y-2 bg-muted/30 rounded-xl p-3">
        <p className="text-xs font-semibold text-muted-foreground">운영시간</p>
        {([
          ["weekday", "월~금"] as const,
          ["saturday", "토요일"] as const,
          ["sunday", "일요일"] as const,
          ["special", "단축A"] as const,
          ["special2", "단축B"] as const,
        ]).map(([key, label]) => (
          <div key={key} className="flex items-center gap-2">
            <span className={`text-[11px] w-14 flex-shrink-0 font-medium ${key === "special" ? "text-amber-500" : key === "special2" ? "text-sky-500" : "text-muted-foreground"}`}>{label}</span>
            <input
              className="flex-1 border border-border rounded-lg px-2 py-1 text-xs bg-background"
              value={hours[key]}
              placeholder={key === "special2" ? "사용 안 하면 비워두세요" : ""}
              onChange={e => onChange({ ...value, hours: { ...hours, [key]: e.target.value } })}
            />
          </div>
        ))}
      </div>

      {/* 안내사항 */}
      <div className="space-y-1">
        <Label className="text-xs text-muted-foreground">안내사항 (선택)</Label>
        <textarea
          className="w-full border border-border rounded-lg p-2 text-xs bg-input text-foreground resize-none"
          rows={3}
          placeholder="특이사항, 공휴일 안내 등"
          value={notice}
          onChange={e => onChange({ ...value, notice: e.target.value })}
        />
      </div>
    </div>
  );
}

export function GymPlusEventsAdmin() {
  const utils = trpc.useUtils();
  const { data: events } = trpc.gymPlus.admin_listEvents.useQuery();
  const [eventsTab, setEventsTab] = useState<"list" | "claims">("list");
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [scheduleData, setScheduleData] = useState<ScheduleData>(defaultSchedule);
  const [sendPush, setSendPush] = useState(true);
  const [form, setForm] = useState({
    title: "", content: "", imageUrl: "", linkUrl: "",
    eventType: "notice" as "notice" | "event" | "promotion" | "points" | "schedule",
    pointAmount: "0",
    startDate: "", endDate: "", isPublished: "1", isPinned: "0",
  });

  const createMutation = trpc.gymPlus.admin_createEvent.useMutation({
    onSuccess: () => { utils.gymPlus.admin_listEvents.invalidate(); setShowForm(false); resetForm(); toast.success("이벤트/공지가 등록되었습니다."); },
    onError: (err) => toast.error(err.message),
  });

  const updateMutation = trpc.gymPlus.admin_updateEvent.useMutation({
    onSuccess: () => { utils.gymPlus.admin_listEvents.invalidate(); setShowForm(false); setEditingId(null); resetForm(); toast.success("이벤트/공지가 수정되었습니다."); },
    onError: (err) => toast.error(err.message),
  });

  const deleteMutation = trpc.gymPlus.admin_deleteEvent.useMutation({
    onSuccess: () => { utils.gymPlus.admin_listEvents.invalidate(); toast.success("삭제되었습니다."); },
    onError: (err) => toast.error(err.message),
  });

  function resetForm() {
    setForm({ title: "", content: "", imageUrl: "", linkUrl: "", eventType: "notice", pointAmount: "0", startDate: "", endDate: "", isPublished: "1", isPinned: "0" });
    setScheduleData(defaultSchedule());
    setSendPush(true); // 신규 등록은 앱푸시 기본 발송
  }

  function openEdit(e: any) {
    setSendPush(false); // 기존 글 수정 시 푸시 재발송은 기본 해제
    setForm({ title: e.title, content: e.eventType === "schedule" ? "" : e.content, imageUrl: e.imageUrl ?? "", linkUrl: e.linkUrl ?? "", eventType: e.eventType, pointAmount: String(e.pointAmount ?? 0), startDate: e.startDate ?? "", endDate: e.endDate ?? "", isPublished: e.isPublished.toString(), isPinned: e.isPinned.toString() });
    if (e.eventType === "schedule") {
      try { setScheduleData(JSON.parse(e.content)); } catch { setScheduleData(defaultSchedule()); }
    }
    setEditingId(e.id);
    setShowForm(true);
  }

  function handleSubmit() {
    const isSchedule = form.eventType === "schedule";
    const content = isSchedule ? JSON.stringify(scheduleData) : form.content;
    if (!form.title) { toast.error("제목은 필수입니다."); return; }
    if (!isSchedule && !content) { toast.error("내용은 필수입니다."); return; }
    const data = { ...form, content, isPublished: parseInt(form.isPublished), isPinned: parseInt(form.isPinned), pointAmount: parseInt(form.pointAmount) || 0, startDate: form.startDate || undefined, endDate: form.endDate || undefined, imageUrl: isSchedule ? undefined : (form.imageUrl || undefined), linkUrl: form.linkUrl || undefined };
    if (editingId) {
      updateMutation.mutate({ id: editingId, ...data });
    } else {
      createMutation.mutate({ ...data, sendPush: !editingId && sendPush });
    }
  }

  const typeLabel: Record<string, string> = { notice: "공지", event: "이벤트", promotion: "프로모션", points: "포인트", schedule: "스케줄" };

  return (
    <div className="space-y-3">
      {/* 서브탭 */}
      <div className="flex bg-muted rounded-xl p-1 gap-1">
        {([
          { key: "list", label: "이벤트 목록" },
          { key: "claims", label: "포인트 신청" },
        ] as const).map(t => (
          <button
            key={t.key}
            onClick={() => setEventsTab(t.key)}
            className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-colors ${eventsTab === t.key ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {eventsTab === "claims" && <GymPlusPointClaimsAdmin />}

      {eventsTab === "list" && (<>
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold text-muted-foreground">이벤트/공지 ({events?.length ?? 0}개)</p>
        <Button size="sm" className="h-7 text-xs" onClick={() => { resetForm(); setEditingId(null); setShowForm(true); }}>+ 등록</Button>
      </div>

      <div className="space-y-2">
        {events?.map((e) => (
          <div key={e.id} className="flex items-center gap-3 bg-background/50 rounded-xl p-3">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5 mb-0.5">
                <span className="text-[10px] text-muted-foreground">{e.eventType ? (typeLabel[e.eventType] ?? e.eventType) : ""}</span>
                {e.isPinned ? <span className="text-[9px] bg-yellow-500/20 text-yellow-400 px-1 rounded">고정</span> : null}
                {!e.isPublished ? <span className="text-[9px] bg-muted text-muted-foreground px-1 rounded">비공개</span> : null}
              </div>
              <p className="text-xs font-medium line-clamp-1">{e.title}</p>
              <p className="text-[10px] text-muted-foreground">{e.createdAt?.slice(0, 10)}</p>
            </div>
            <div className="flex gap-1.5 flex-shrink-0">
              <Button variant="outline" size="sm" className="h-6 text-[10px] px-2" onClick={() => openEdit(e)}>수정</Button>
              <Button variant="destructive" size="sm" className="h-6 text-[10px] px-2" onClick={() => { if (confirm("삭제?")) deleteMutation.mutate({ id: e.id }); }}>삭제</Button>
            </div>
          </div>
        ))}
        {!events?.length && <p className="text-xs text-muted-foreground text-center py-4">등록된 이벤트/공지가 없습니다</p>}
      </div>

      </>)}

      <Dialog open={showForm} onOpenChange={(o) => { setShowForm(o); if (!o) { setEditingId(null); resetForm(); } }}>
        <DialogContent className="max-w-sm md:max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{editingId ? "이벤트/공지 수정" : "이벤트/공지 등록"}</DialogTitle></DialogHeader>
          <div className="space-y-3 pb-2">
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">유형</Label>
              <Select value={form.eventType} onValueChange={(v) => {
                setForm((p) => ({ ...p, eventType: v as any, isPinned: v === "schedule" ? "1" : p.isPinned }));
                if (v === "schedule") setScheduleData(defaultSchedule());
              }}>
                <SelectTrigger className="h-8 text-sm"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="notice">공지</SelectItem>
                  <SelectItem value="event">이벤트</SelectItem>
                  <SelectItem value="points">포인트</SelectItem>
                  <SelectItem value="schedule">스케줄</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">제목 *</Label>
              <Input value={form.title} onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))} className="h-8 text-sm"
                placeholder={form.eventType === "schedule" ? "예: 9월 센터 운영 스케줄" : ""} />
            </div>
            {form.eventType === "schedule" ? (
              <ScheduleBuilder value={scheduleData} onChange={setScheduleData} />
            ) : (
              <>
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">내용 *</Label>
                  <textarea value={form.content} onChange={(e) => setForm((p) => ({ ...p, content: e.target.value }))} rows={4} className="w-full bg-input border border-border rounded-lg p-2 text-sm text-foreground resize-none" />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">이미지 URL</Label>
                  <Input value={form.imageUrl} onChange={(e) => setForm((p) => ({ ...p, imageUrl: e.target.value }))} className="h-8 text-sm" />
                </div>
              </>
            )}
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">링크 URL <span className="text-[10px] text-muted-foreground/60">(입력 시 클릭하면 해당 링크로 이동)</span></Label>
              <Input value={form.linkUrl} onChange={(e) => setForm((p) => ({ ...p, linkUrl: e.target.value }))} placeholder="https://..." className="h-8 text-sm" />
            </div>
            {form.eventType === "points" && (
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">적립 포인트 <span className="text-[10px] text-muted-foreground/60">(포인트 유형 이벤트에만 적용)</span></Label>
                <Input type="number" value={form.pointAmount} onChange={(e) => setForm((p) => ({ ...p, pointAmount: e.target.value }))} placeholder="예: 1000" className="h-8 text-sm" />
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">시작일</Label>
                <Input type="date" value={form.startDate} onChange={(e) => setForm((p) => ({ ...p, startDate: e.target.value }))} className="h-8 text-sm" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">종료일</Label>
                <Input type="date" value={form.endDate} onChange={(e) => setForm((p) => ({ ...p, endDate: e.target.value }))} className="h-8 text-sm" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">공개여부</Label>
                <Select value={form.isPublished} onValueChange={(v) => setForm((p) => ({ ...p, isPublished: v }))}>
                  <SelectTrigger className="h-8 text-sm"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="1">공개</SelectItem><SelectItem value="0">비공개</SelectItem></SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">고정여부</Label>
                <Select value={form.isPinned} onValueChange={(v) => setForm((p) => ({ ...p, isPinned: v }))}>
                  <SelectTrigger className="h-8 text-sm"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="0">일반</SelectItem><SelectItem value="1">고정</SelectItem></SelectContent>
                </Select>
              </div>
            </div>
            {!editingId && (
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={sendPush}
                  onChange={e => setSendPush(e.target.checked)}
                  className="w-4 h-4 accent-primary rounded"
                />
                <span className="text-xs text-foreground font-medium">앱 푸시 알림 발송</span>
                <span className="text-[10px] text-muted-foreground">(앱 알림 허용 회원에게 즉시 발송)</span>
              </label>
            )}
            <div className="flex gap-2 pt-1">
              <Button variant="outline" className="flex-1 h-8 text-sm" onClick={() => setShowForm(false)}>취소</Button>
              <Button className="flex-1 h-8 text-sm" onClick={handleSubmit} disabled={createMutation.isPending || updateMutation.isPending}>
                {createMutation.isPending || updateMutation.isPending ? "저장 중..." : "저장"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ─── 운동기록 관리 ────────────────────────────────────────────────────────────
export function GymPlusWorkoutLogsAdmin() {
  const utils = trpc.useUtils();
  const [selectedMemberId, setSelectedMemberId] = useState<number | null>(null);
  const [filterPt, setFilterPt] = useState(false);
  const [selectedLog, setSelectedLog] = useState<any | null>(null);
  const [videoModal, setVideoModal] = useState<{ logId: number; exIdx: number; currentUrl: string } | null>(null);
  const [videoUrl, setVideoUrl] = useState("");

  const { data: ptMembers } = trpc.gymPlus.admin_listPtMembers.useQuery();
  const { data: allMembers } = trpc.gymPlus.admin_listMembers.useQuery();
  const displayMembers = [...(filterPt ? (ptMembers ?? []) : (allMembers ?? []))].sort((a, b) => a.name.localeCompare(b.name, 'ko'));

  const { data: logs, isLoading } = trpc.gymPlus.admin_listWorkoutLogs.useQuery(
    selectedMemberId ? { gymPlusMemberId: selectedMemberId } : {},
  );

  const deleteMutation = trpc.gymPlus.admin_deleteWorkoutLog.useMutation({
    onSuccess: () => { utils.gymPlus.admin_listWorkoutLogs.invalidate(); toast.success("삭제되었습니다."); },
    onError: (err) => toast.error(err.message),
  });

  const updateMutation = trpc.gymPlus.admin_updateWorkoutLog.useMutation({
    onSuccess: () => { utils.gymPlus.admin_listWorkoutLogs.invalidate(); toast.success("저장되었습니다."); setVideoModal(null); },
    onError: (err) => toast.error(err.message),
  });

  function parseExercises(json: string | null | undefined): any[] {
    if (!json) return [];
    try { return JSON.parse(json); } catch { return []; }
  }

  function saveVideoUrl() {
    if (!videoModal || !selectedLog) return;
    const exercises = parseExercises(selectedLog.exercisesJson);
    exercises[videoModal.exIdx] = { ...exercises[videoModal.exIdx], videoUrl: videoUrl.trim() || undefined };
    updateMutation.mutate({ id: videoModal.logId, exercisesJson: JSON.stringify(exercises) });
    setSelectedLog({ ...selectedLog, exercisesJson: JSON.stringify(exercises) });
  }

  return (
    <div className="space-y-3">
      {/* 필터 */}
      <div className="flex items-center gap-2">
        <button
          className={`text-xs px-3 py-1 rounded-full border transition-colors ${!filterPt ? "bg-primary text-primary-foreground border-primary" : "border-border text-muted-foreground"}`}
          onClick={() => { setFilterPt(false); setSelectedMemberId(null); }}
        >전체 회원</button>
        <button
          className={`text-xs px-3 py-1 rounded-full border transition-colors ${filterPt ? "bg-primary text-primary-foreground border-primary" : "border-border text-muted-foreground"}`}
          onClick={() => { setFilterPt(true); setSelectedMemberId(null); }}
        >PT 회원만</button>
      </div>

      {/* 회원 선택 */}
      <select
        value={selectedMemberId ?? ""}
        onChange={(e) => setSelectedMemberId(e.target.value ? Number(e.target.value) : null)}
        className="w-full border border-border rounded-lg px-3 py-2 text-sm bg-background"
      >
        <option value="">전체 회원</option>
        {displayMembers.map((m: any) => (
          <option key={m.id} value={m.id}>{m.name}</option>
        ))}
      </select>

      {/* 기록 목록 */}
      <p className="text-xs text-muted-foreground">운동기록 {logs?.length ?? 0}건</p>
      {isLoading ? (
        <p className="text-sm text-muted-foreground text-center py-4">불러오는 중...</p>
      ) : !logs?.length ? (
        <p className="text-sm text-muted-foreground text-center py-4">운동기록이 없습니다</p>
      ) : (
        <div className="space-y-2">
          {logs.map((log) => {
            const exercises = parseExercises((log as any).exercisesJson);
            const isOpen = selectedLog?.id === log.id;
            return (
              <div key={log.id} className="bg-background/50 rounded-xl border border-border overflow-hidden">
                <button
                  className="w-full flex items-center gap-3 p-3 text-left"
                  onClick={() => setSelectedLog(isOpen ? null : { ...log, exercisesJson: (log as any).exercisesJson })}
                >
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-0.5">
                      <p className="text-xs font-semibold text-primary">{log.memberName ?? "알 수 없음"}</p>
                      <p className="text-[10px] text-muted-foreground">{log.logDate}</p>
                    </div>
                    <p className="text-xs font-medium">{log.title || "운동 기록"}</p>
                    <p className="text-[10px] text-muted-foreground">
                      {log.durationMinutes ? `${log.durationMinutes}분` : ""}
                      {log.caloriesBurned ? ` · ${log.caloriesBurned}kcal` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 flex-shrink-0">
                    <Button variant="destructive" size="sm" className="h-6 text-[10px] px-2"
                      onClick={(e) => { e.stopPropagation(); if (confirm("삭제?")) deleteMutation.mutate({ id: log.id }); }}
                    >삭제</Button>
                    <span className="text-muted-foreground text-xs">{isOpen ? "▲" : "▼"}</span>
                  </div>
                </button>

                {/* 운동 목록 (펼침) */}
                {isOpen && (
                  <div className="border-t border-border px-3 pb-3 pt-2 space-y-2">
                    {exercises.length === 0 ? (
                      <p className="text-xs text-muted-foreground">운동 종목 없음</p>
                    ) : exercises.map((ex: any, idx: number) => (
                      <div key={idx} className="flex items-center justify-between gap-2 bg-muted/40 rounded-lg px-3 py-2">
                        <div className="flex-1 min-w-0">
                          <p className="text-xs font-medium">{ex.name}</p>
                          {ex.sets?.length > 0 && (
                            <p className="text-[10px] text-muted-foreground">{ex.sets.length}세트</p>
                          )}
                        </div>
                        <Button
                          size="sm"
                          variant={ex.videoUrl ? "default" : "outline"}
                          className="h-6 text-[10px] px-2 flex-shrink-0"
                          onClick={() => { setVideoModal({ logId: log.id, exIdx: idx, currentUrl: ex.videoUrl ?? "" }); setVideoUrl(ex.videoUrl ?? ""); }}
                        >
                          {ex.videoUrl ? "영상수정" : "운동영상"}
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* 운동영상 URL 입력 모달 */}
      <Dialog open={!!videoModal} onOpenChange={(o) => { if (!o) setVideoModal(null); }}>
        <DialogContent className="max-w-sm md:max-w-xl">
          <DialogHeader><DialogTitle>운동영상 링크 등록</DialogTitle></DialogHeader>
          <p className="text-xs text-muted-foreground">YouTube 또는 영상 URL을 입력하세요. 회원이 해당 운동에서 영상을 확인할 수 있습니다.</p>
          <Input
            placeholder="https://youtube.com/watch?v=..."
            value={videoUrl}
            onChange={(e) => setVideoUrl(e.target.value)}
            className="h-9 text-sm"
          />
          <div className="flex gap-2">
            <Button variant="outline" className="flex-1 h-8 text-xs" onClick={() => setVideoModal(null)}>취소</Button>
            {videoModal?.currentUrl && (
              <Button variant="destructive" className="h-8 text-xs px-3" onClick={() => { setVideoUrl(""); saveVideoUrl(); }}>삭제</Button>
            )}
            <Button className="flex-1 h-8 text-xs" onClick={saveVideoUrl} disabled={updateMutation.isPending}>
              {updateMutation.isPending ? "저장 중..." : "저장"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ─── 미션 프로그램 관리 ───────────────────────────────────────────────────────
const PROGRAMS = ["12주 다이어트페이백"] as const;

const MISSION_TYPE_LABELS: Record<string, string> = {
  attendance: "🏃 출석 미션",
  cardio: "💧 유산소 미션",
  diet: "🥗 식단 미션",
  inbody: "📊 인바디 미션",
};

function MissionSubmissionReview() {
  const utils = trpc.useUtils();
  const { data: submissions, isLoading } = trpc.gymPlus.admin_listMissionSubmissions.useQuery();
  const reviewMut = trpc.gymPlus.admin_reviewMission.useMutation({
    onSuccess: () => utils.gymPlus.admin_listMissionSubmissions.invalidate(),
  });

  if (isLoading) return <p className="text-xs text-muted-foreground text-center py-4">로딩 중...</p>;
  if (!submissions?.length) return <p className="text-xs text-muted-foreground text-center py-4">검토 대기 중인 미션이 없습니다</p>;

  return (
    <div className="space-y-2">
      {submissions.map((s: any) => (
        <div key={s.id} className="bg-amber-50 border border-amber-200 rounded-lg p-3 space-y-2">
          <div className="flex items-start justify-between">
            <div>
              <p className="text-sm font-semibold">{s.name} <span className="text-xs text-muted-foreground">({s.phone})</span></p>
              <p className="text-xs text-blue-600">{MISSION_TYPE_LABELS[s.missionType] ?? s.missionType} · {s.weekNumber}주차</p>
              {s.note && <p className="text-xs text-gray-600 mt-1 bg-white rounded p-1.5">"{s.note}"</p>}
              <p className="text-[10px] text-muted-foreground mt-1">{s.submittedAt?.slice(0, 16).replace("T", " ")}</p>
            </div>
          </div>
          <div className="flex gap-2">
            <Button
              size="sm" className="h-8 flex-1 bg-green-600 hover:bg-green-700 text-xs"
              onClick={() => reviewMut.mutate({ submissionId: s.id, status: "approved" })}
              disabled={reviewMut.isPending}
            >
              승인
            </Button>
            <Button
              size="sm" variant="outline" className="h-8 flex-1 border-red-300 text-red-500 hover:bg-red-50 text-xs"
              onClick={() => reviewMut.mutate({ submissionId: s.id, status: "rejected" })}
              disabled={reviewMut.isPending}
            >
              반려
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}

export function GymPlusMissionsAdmin() {
  const utils = trpc.useUtils();
  const { data: progress, isLoading } = trpc.gymPlus.admin_listMissionProgress.useQuery();
  const { data: members } = trpc.gymPlus.admin_listMembers.useQuery();
  const setProgram = trpc.gymPlus.admin_setMemberProgram.useMutation({
    onSuccess: () => {
      utils.gymPlus.admin_listMissionProgress.invalidate();
      utils.gymPlus.admin_listMembers.invalidate();
      toast.success("프로그램이 배정되었습니다.");
    },
    onError: (err) => toast.error(`배정 실패: ${err.message}`),
  });
  const clearDietProgram = trpc.gymPlus.admin_clearDietProgram.useMutation({
    onSuccess: () => {
      utils.gymPlus.admin_listMissionProgress.invalidate();
      toast.success("프로그램 및 세션 데이터가 초기화되었습니다.");
    },
    onError: (err) => toast.error(`초기화 실패: ${err.message}`),
  });

  const [assignMemberId, setAssignMemberId] = useState<string>("");
  const [assignProgram, setAssignProgram] = useState<string>(PROGRAMS[0]);
  const [assignStartDate, setAssignStartDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [assigning, setAssigning] = useState(false);

  const handleAssign = () => {
    if (!assignMemberId) return;
    setAssigning(true);
    setProgram.mutate(
      { memberId: parseInt(assignMemberId), programName: assignProgram, programStartDate: assignStartDate },
      { onSettled: () => setAssigning(false) }
    );
  };

  const handleRemove = (memberId: number) => {
    if (!confirm("프로그램 참여를 해제하시겠습니까?")) return;
    setProgram.mutate({ memberId, programName: null, programStartDate: null });
  };

  return (
    <div className="space-y-4">
      {/* 프로그램 배정 */}
      <div className="bg-white border border-border rounded-lg p-4 space-y-3">
        <p className="text-sm font-semibold">회원 프로그램 배정</p>
        <div className="space-y-2">
          <select
            value={assignMemberId}
            onChange={(e) => setAssignMemberId(e.target.value)}
            className="w-full border border-border rounded-md px-3 py-2 text-sm bg-background"
          >
            <option value="">회원 선택</option>
            {(members ?? []).map((m: any) => (
              <option key={m.id} value={m.id}>{m.name} ({m.phone || m.username || "번호없음"})</option>
            ))}
          </select>
          <select
            value={assignProgram}
            onChange={(e) => setAssignProgram(e.target.value)}
            className="w-full border border-border rounded-md px-3 py-2 text-sm bg-background"
          >
            {PROGRAMS.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
          <div className="flex items-center gap-2">
            <label className="text-xs text-muted-foreground shrink-0">시작일</label>
            <input
              type="date"
              value={assignStartDate}
              onChange={(e) => setAssignStartDate(e.target.value)}
              className="flex-1 border border-border rounded-md px-3 py-2 text-sm bg-background"
            />
          </div>
          <Button size="sm" className="w-full" onClick={handleAssign} disabled={!assignMemberId || assigning}>
            {assigning ? "배정 중..." : "프로그램 배정"}
          </Button>
        </div>
      </div>

      {/* 미션 제출 심사 */}
      <div className="bg-white border border-border rounded-lg p-4 space-y-3">
        <p className="text-sm font-semibold">미션 제출 심사</p>
        <MissionSubmissionReview />
      </div>

      {/* 참여자 현황 */}
      <div className="space-y-2">
        <p className="text-sm font-semibold text-muted-foreground">프로그램 참여자 ({progress?.length ?? 0}명)</p>
        {isLoading && <p className="text-xs text-muted-foreground text-center py-4">로딩 중...</p>}
        {!isLoading && (progress?.length ?? 0) === 0 && (
          <p className="text-xs text-muted-foreground text-center py-4">참여자가 없습니다</p>
        )}
        {(progress ?? []).map((m: any) => (
          <div key={m.id} className="bg-white border border-border rounded-lg p-3 space-y-1">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-sm font-semibold">{m.name}</p>
                <p className="text-xs text-muted-foreground">{m.phone}</p>
                <p className="text-xs text-blue-600 mt-0.5">{m.programName}</p>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => {
                    if (!confirm("프로그램명과 세션 데이터까지 완전히 초기화하시겠습니까?")) return;
                    clearDietProgram.mutate({ id: m.id });
                  }}
                  className="text-xs text-orange-400 hover:text-orange-600 transition-colors"
                >
                  데이터 초기화
                </button>
                <button
                  onClick={() => handleRemove(m.id)}
                  className="text-xs text-red-400 hover:text-red-600 transition-colors"
                >
                  해제
                </button>
              </div>
            </div>
            <div className="flex gap-3 text-xs text-muted-foreground pt-1">
              <span>시작: {m.programStartDate?.slice(0, 10) ?? "-"}</span>
              <span>최근 체중: {m.latestWeight ? m.latestWeight.toFixed(1) + " kg" : "미기록"}</span>
              <span className="text-green-600">보상 {m.rewardCount ?? 0}회</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── 메인 어드민 짐+ 섹션 ─────────────────────────────────────────────────────
type GymPlusTab = "members" | "videos" | "events" | "logs" | "registrations" | "missions" | "membership_requests";

export default function GymPlusAdminSection() {
  const [activeTab, setActiveTab] = useState<GymPlusTab>("members");

  const { data: pendingMembershipRequests } = trpc.gymPlus.listMembershipRequests.useQuery(undefined, { refetchInterval: 30000 });
  const pendingCount = pendingMembershipRequests?.length ?? 0;

  const tabs: { key: GymPlusTab; label: string }[] = [
    { key: "members", label: "회원" },
    { key: "videos", label: "운동영상" },
    { key: "events", label: "이벤트/공지" },
    { key: "logs", label: "운동기록" },
    { key: "registrations", label: "등록신청" },
    { key: "missions", label: "미션프로그램" },
    { key: "membership_requests", label: `회원권신청${pendingCount > 0 ? ` (${pendingCount})` : ""}` },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-1 bg-muted p-1 rounded-xl">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            onClick={() => setActiveTab(tab.key)}
            className={`flex-1 py-1.5 text-xs font-medium rounded-lg transition-colors ${
              activeTab === tab.key ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === "members" && <GymPlusMembersAdmin />}
      {activeTab === "videos" && <GymPlusVideosAdmin />}
      {activeTab === "events" && <GymPlusEventsAdmin />}
      {activeTab === "logs" && <GymPlusWorkoutLogsAdmin />}
      {activeTab === "registrations" && <GymPlusRegistrationsAdmin />}
      {activeTab === "missions" && <GymPlusMissionsAdmin />}
      {activeTab === "membership_requests" && <GymPlusMembershipRequestsAdmin />}
    </div>
  );
}

// ─── 회원권 정지/해지/양도 신청 관리 ────────────────────────────────────────────
export function GymPlusMembershipRequestsAdmin() {
  const utils = trpc.useUtils();
  const { data: requests = [], isLoading } = trpc.gymPlus.listMembershipRequests.useQuery(undefined, { refetchInterval: 30000 });
  const processMut = trpc.gymPlus.processMembershipRequest.useMutation({
    onSuccess: () => utils.gymPlus.listMembershipRequests.invalidate(),
    onError: (e: any) => alert(e.message || "처리 실패"),
  });

  const [adminNotes, setAdminNotes] = useState<Record<number, string>>({});

  const typeLabel: Record<string, string> = { pause: "정지", cancel: "해지", transfer: "양도" };
  const typeBadge: Record<string, string> = {
    pause: "bg-blue-500/10 text-blue-600",
    cancel: "bg-red-500/10 text-red-600",
    transfer: "bg-purple-500/10 text-purple-600",
  };

  if (isLoading) return <div className="py-8 text-center text-sm text-muted-foreground">불러오는 중...</div>;

  if (requests.length === 0) {
    return (
      <div className="bg-card border border-border rounded-xl p-8 text-center">
        <p className="text-2xl mb-2">✅</p>
        <p className="text-sm text-muted-foreground">대기 중인 회원권 신청이 없습니다.</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold text-sm">회원권 신청 처리</h3>
        <span className="text-xs text-muted-foreground">{requests.length}건 대기중</span>
      </div>
      {requests.map((req: any) => (
        <div key={req.id} className="bg-card border border-border rounded-xl p-4 space-y-3">
          <div className="flex items-start justify-between">
            <div>
              <div className="flex items-center gap-2">
                <span className={`text-xs px-2 py-0.5 rounded-full font-semibold ${typeBadge[req.type] ?? ""}`}>
                  {typeLabel[req.type] ?? req.type} 신청
                </span>
                <span className="text-xs text-muted-foreground">{req.createdAt?.slice(0, 16)}</span>
              </div>
              <p className="font-semibold text-sm mt-1">{req.name}</p>
              <p className="text-xs text-muted-foreground">{req.phone}</p>
            </div>
          </div>

          {req.type === "pause" && (
            <div className="bg-muted/50 rounded-lg px-3 py-2 text-xs space-y-1">
              <div className="flex justify-between"><span className="text-muted-foreground">정지 기간</span><span className="font-medium">{req.pauseStartDate} ~ {req.pauseEndDate}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">정지 일수</span><span className="font-medium">{req.pauseDays}일</span></div>
            </div>
          )}

          {req.type === "cancel" && (
            <div className="bg-muted/50 rounded-lg px-3 py-2 text-xs space-y-1">
              <div className="flex justify-between"><span className="text-muted-foreground">해지 사유</span><span className="font-medium">{req.cancelReason}</span></div>
              {req.estimatedRefund !== null ? (
                <div className="flex justify-between"><span className="text-muted-foreground">예상 환불액</span><span className="font-semibold text-green-600">{req.estimatedRefund?.toLocaleString()}원</span></div>
              ) : (
                <div className="flex justify-between gap-2"><span className="text-muted-foreground shrink-0">예상 환불액</span><span className="font-medium text-orange-500 text-right">산정 불가 · 계약금액 미등록<br />계약서 확인 후 수기 계산 필요</span></div>
              )}
            </div>
          )}

          {req.type === "transfer" && (
            <div className="bg-muted/50 rounded-lg px-3 py-2 text-xs space-y-1">
              <div className="flex justify-between"><span className="text-muted-foreground">양도받을 분</span><span className="font-medium">{req.transfereeName}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">연락처</span><span className="font-medium">{req.transfereePhone}</span></div>
              <div className="flex justify-between"><span className="text-muted-foreground">직계가족</span><span className="font-medium">{req.isFamilyTransfer ? "예 (양도비 면제)" : "아니오"}</span></div>
            </div>
          )}

          <div>
            <input
              type="text"
              className="w-full border border-border rounded-lg px-3 py-2 text-xs bg-background"
              placeholder="관리자 메모 (선택)"
              value={adminNotes[req.id] ?? ""}
              onChange={(e) => setAdminNotes((prev) => ({ ...prev, [req.id]: e.target.value }))}
            />
          </div>

          <div className="flex gap-2">
            <button
              disabled={processMut.isPending}
              onClick={() => processMut.mutate({ id: req.id, action: "approved", adminNote: adminNotes[req.id] })}
              className="flex-1 bg-green-500 text-white rounded-xl py-2.5 text-sm font-semibold disabled:opacity-50"
            >
              승인
            </button>
            <button
              disabled={processMut.isPending}
              onClick={() => processMut.mutate({ id: req.id, action: "rejected", adminNote: adminNotes[req.id] })}
              className="flex-1 bg-red-500 text-white rounded-xl py-2.5 text-sm font-semibold disabled:opacity-50"
            >
              거절
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

export function GymPlusRegistrationsAdmin() {
  const utils = trpc.useUtils();
  const { data: requests = [], isLoading } = trpc.gymPlus.admin_listRegistrationRequests.useQuery();
  const updateMut = trpc.gymPlus.admin_updateRegistrationRequest.useMutation({ onSuccess: () => utils.gymPlus.admin_listRegistrationRequests.invalidate() });

  const statusLabel: Record<string, string> = { pending: "대기중", approved: "승인", rejected: "거절" };
  const statusColor: Record<string, string> = { pending: "text-yellow-600 bg-yellow-50", approved: "text-green-600 bg-green-50", rejected: "text-red-600 bg-red-50" };

  return (
    <div className="space-y-4">
      {/* 신청 목록 */}
      <div className="bg-card border border-border rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-border">
          <h3 className="text-sm font-bold">등록 신청 목록</h3>
        </div>
        {isLoading ? (
          <p className="p-4 text-sm text-muted-foreground">로딩 중...</p>
        ) : requests.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground text-center">신청 내역이 없습니다</p>
        ) : (
          <div className="divide-y divide-border">
            {requests.map((req: any) => (
              <div key={req.id} className="p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <div>
                    <span className="text-sm font-semibold">{req.name}</span>
                    <span className="text-xs text-muted-foreground ml-2">{req.phone}</span>
                  </div>
                  <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${statusColor[req.status]}`}>{statusLabel[req.status]}</span>
                </div>
                <div className="flex items-center gap-3 text-xs text-muted-foreground">
                  <span>{req.membershipPeriod}</span>
                  <span className="font-medium text-foreground">{Number(req.amount).toLocaleString()}원</span>
                  <span>{req.createdAt?.slice(0, 10)}</span>
                </div>
                {req.status === "approved" && req.membersId && (
                  <div className="bg-blue-50 border border-blue-100 rounded-lg px-3 py-2 text-xs space-y-0.5">
                    <p className="text-blue-700 font-semibold">✓ 통합운영시스템 자동 등록 완료</p>
                    <p className="text-blue-600">회원ID #{req.membersId} · 앱 초기 비밀번호: 전화번호 뒤 4자리</p>
                    <p className="text-blue-500">첫 방문 시 데스크에서 시작일·종료일 입력 필요</p>
                  </div>
                )}
                {req.signatureData && (
                  <details className="mt-1">
                    <summary className="text-xs text-primary cursor-pointer">서명 보기</summary>
                    <img src={req.signatureData} alt="서명" className="mt-1 w-full border border-border rounded-lg" />
                  </details>
                )}
                {req.status === "pending" && (
                  <div className="flex gap-2 pt-1">
                    <button
                      onClick={() => updateMut.mutate({ id: req.id, status: "approved" })}
                      className="flex-1 py-1.5 text-xs rounded-lg bg-green-50 text-green-600 font-medium hover:bg-green-100"
                    >
                      승인 (자동 등록)
                    </button>
                    <button
                      onClick={() => updateMut.mutate({ id: req.id, status: "rejected" })}
                      className="flex-1 py-1.5 text-xs rounded-lg bg-red-50 text-red-500 font-medium hover:bg-red-100"
                    >
                      거절
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── 상품 관리 + 구매 신청 ────────────────────────────────────────────────────
const CATEGORY_OPTIONS = [
  { value: "membership", label: "회원권" },
  { value: "pt", label: "PT" },
  { value: "supplement", label: "보충제" },
  { value: "goods", label: "용품" },
  { value: "other", label: "기타" },
];

const categoryLabel: Record<string, string> = Object.fromEntries(
  CATEGORY_OPTIONS.map(o => [o.value, o.label])
);

function formatPrice(n: number) {
  return n.toLocaleString("ko-KR") + "원";
}

const PAYMENT_METHOD_LABEL: Record<string, string> = {
  points: "포인트", cash: "현금", transfer: "계좌이체", card: "카드",
};
const REQUEST_LABEL: Record<string, string> = {
  pending: "대기중", approved: "승인", rejected: "거절",
};
const REQUEST_COLOR: Record<string, string> = {
  pending: "bg-yellow-500/10 text-yellow-500",
  approved: "bg-green-500/10 text-green-500",
  rejected: "bg-red-500/10 text-red-400",
};

function GymPlusPurchaseRequestsAdmin() {
  const utils = trpc.useUtils();
  const { data: requests, isLoading } = trpc.gymPlus.admin_listPurchaseRequests.useQuery({});
  const updateMutation = trpc.gymPlus.admin_updatePurchaseRequest.useMutation({
    onSuccess: () => { utils.gymPlus.admin_listPurchaseRequests.invalidate(); toast.success("상태가 업데이트되었습니다."); },
    onError: (err) => toast.error(err.message),
  });
  const chargePoints = trpc.gymPlus.admin_chargePoints.useMutation({
    onSuccess: () => toast.success("포인트가 충전되었습니다."),
    onError: (err) => toast.error(err.message),
  });
  const [chargeTarget, setChargeTarget] = useState<{ memberId: number; name: string } | null>(null);
  const [chargeAmount, setChargeAmount] = useState("");
  const [chargeReason, setChargeReason] = useState("");

  if (isLoading) return <div className="text-sm text-muted-foreground py-6 text-center">불러오는 중...</div>;

  return (
    <div className="space-y-4">
      <div className="flex justify-between items-center">
        <p className="text-xs text-muted-foreground">총 {requests?.length ?? 0}건</p>
        <Button size="sm" variant="outline" onClick={() => setChargeTarget({ memberId: -1, name: "" })}>
          포인트 충전
        </Button>
      </div>

      {(!requests || requests.length === 0) ? (
        <div className="text-sm text-muted-foreground text-center py-10 border border-dashed border-border rounded-xl">
          구매 신청 내역이 없습니다
        </div>
      ) : (
        <div className="space-y-3">
          {requests.map((r) => (
            <div key={r.id} className="border border-border rounded-xl p-4 bg-card space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold text-foreground">{r.productName}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {r.memberName ?? "-"} · {r.memberPhone ?? "-"}
                  </p>
                  {r.note && <p className="text-xs text-muted-foreground mt-0.5">메모: {r.note}</p>}
                </div>
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full flex-shrink-0 ${REQUEST_COLOR[r.status] ?? "bg-muted text-muted-foreground"}`}>
                  {REQUEST_LABEL[r.status] ?? r.status}
                </span>
              </div>
              <div className="flex items-center gap-3 text-xs text-muted-foreground">
                <span className="font-semibold text-foreground">{r.price.toLocaleString("ko-KR")}원</span>
                <span>{PAYMENT_METHOD_LABEL[r.paymentMethod] ?? r.paymentMethod}</span>
                {r.pointsUsed > 0 && <span className="text-primary">{r.pointsUsed.toLocaleString("ko-KR")}P 사용</span>}
                <span>{r.createdAt?.slice(0, 10) ?? ""}</span>
              </div>
              {r.status === "pending" && (
                <div className="flex gap-2 pt-1">
                  <Button size="sm" variant="outline" className="flex-1 text-xs text-green-600 hover:text-green-600"
                    onClick={() => updateMutation.mutate({ id: r.id, status: "approved" })}>
                    승인
                  </Button>
                  <Button size="sm" variant="outline" className="flex-1 text-xs text-red-500 hover:text-red-500"
                    onClick={() => updateMutation.mutate({ id: r.id, status: "rejected" })}>
                    거절
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* 포인트 충전 다이얼로그 */}
      <Dialog open={!!chargeTarget} onOpenChange={v => { if (!v) { setChargeTarget(null); setChargeAmount(""); setChargeReason(""); } }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>포인트 충전</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div>
              <Label className="text-xs text-muted-foreground">회원 ID</Label>
              <Input
                type="number"
                placeholder="회원 ID 입력"
                value={chargeTarget?.memberId === -1 ? "" : chargeTarget?.memberId ?? ""}
                onChange={e => setChargeTarget(p => p ? { ...p, memberId: parseInt(e.target.value) || -1 } : null)}
                className="mt-1 text-sm"
              />
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">충전 포인트 (음수 입력 시 차감)</Label>
              <Input type="number" value={chargeAmount} onChange={e => setChargeAmount(e.target.value)} placeholder="예: 10000" className="mt-1 text-sm" />
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">사유</Label>
              <Input value={chargeReason} onChange={e => setChargeReason(e.target.value)} placeholder="예: 이벤트 지급" className="mt-1 text-sm" />
            </div>
            <div className="flex gap-2">
              <Button className="flex-1" onClick={() => {
                const amount = parseInt(chargeAmount, 10);
                if (!chargeTarget || chargeTarget.memberId <= 0 || isNaN(amount)) { toast.error("회원 ID와 포인트를 입력하세요."); return; }
                chargePoints.mutate({ gymPlusMemberId: chargeTarget.memberId, amount, reason: chargeReason || undefined });
                setChargeTarget(null); setChargeAmount(""); setChargeReason("");
              }} disabled={chargePoints.isPending}>충전</Button>
              <Button variant="outline" className="flex-1" onClick={() => setChargeTarget(null)}>취소</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function GymPlusProductsAdmin() {
  const utils = trpc.useUtils();
  const { data: products, isLoading } = trpc.gymPlus.admin_listProducts.useQuery();
  const [adminTab, setAdminTab] = useState<"products" | "purchases">("products");
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState({
    name: "", description: "", price: "", originalPrice: "", pointPrice: "",
    category: "membership", imageUrl: "", badgeText: "",
    isActive: 1, sortOrder: 0,
  });

  const createMutation = trpc.gymPlus.admin_createProduct.useMutation({
    onSuccess: () => { utils.gymPlus.admin_listProducts.invalidate(); setShowForm(false); resetForm(); toast.success("상품이 등록되었습니다."); },
    onError: (err) => toast.error(err.message),
  });

  const updateMutation = trpc.gymPlus.admin_updateProduct.useMutation({
    onSuccess: () => { utils.gymPlus.admin_listProducts.invalidate(); setShowForm(false); setEditingId(null); resetForm(); toast.success("상품이 수정되었습니다."); },
    onError: (err) => toast.error(err.message),
  });

  const deleteMutation = trpc.gymPlus.admin_deleteProduct.useMutation({
    onSuccess: () => { utils.gymPlus.admin_listProducts.invalidate(); toast.success("상품이 삭제되었습니다."); },
    onError: (err) => toast.error(err.message),
  });

  const reorderMutation = trpc.gymPlus.admin_updateProduct.useMutation();

  function moveProduct(index: number, direction: -1 | 1) {
    if (!products) return;
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= products.length) return;
    const reordered = [...products];
    [reordered[index], reordered[targetIndex]] = [reordered[targetIndex], reordered[index]];
    // 기존 상품은 모두 sortOrder가 0이라 값만 맞바꾸면 순서가 안 바뀌므로, 화면에 보이는
    // 새 순서대로 0,1,2...를 다시 매겨 저장한다 (바뀐 것만 요청).
    Promise.all(
      reordered
        .map((p, i) => ({ p, i }))
        .filter(({ p, i }) => p.sortOrder !== i)
        .map(({ p, i }) => reorderMutation.mutateAsync({ id: p.id, sortOrder: i }))
    )
      .then(() => utils.gymPlus.admin_listProducts.invalidate())
      .catch((err) => toast.error(err.message));
  }

  function resetForm() {
    setForm({ name: "", description: "", price: "", originalPrice: "", pointPrice: "", category: "membership", imageUrl: "", badgeText: "", isActive: 1, sortOrder: 0 });
  }

  function openEdit(p: any) {
    setForm({
      name: p.name, description: p.description ?? "", price: String(p.price),
      originalPrice: p.originalPrice ? String(p.originalPrice) : "",
      pointPrice: p.pointPrice != null ? String(p.pointPrice) : "",
      category: p.category ?? "membership", imageUrl: p.imageUrl ?? "",
      badgeText: p.badgeText ?? "", isActive: p.isActive ?? 1, sortOrder: p.sortOrder ?? 0,
    });
    setEditingId(p.id);
    setShowForm(true);
  }

  function handleSubmit() {
    if (!form.name.trim()) { toast.error("상품명은 필수입니다."); return; }
    const price = parseInt(form.price, 10);
    if (isNaN(price) || price < 0) { toast.error("가격을 올바르게 입력해주세요."); return; }
    const basePayload = {
      name: form.name.trim(),
      description: form.description.trim() || undefined,
      price,
      originalPrice: form.originalPrice ? parseInt(form.originalPrice, 10) : undefined,
      category: form.category,
      imageUrl: form.imageUrl.trim() || undefined,
      badgeText: form.badgeText.trim() || undefined,
      isActive: form.isActive,
      sortOrder: form.sortOrder,
    };
    const pointPriceNum = form.pointPrice ? parseInt(form.pointPrice, 10) : undefined;
    if (editingId) {
      // 빈 값으로 지우면 null을 명시적으로 보내 포인트 구매를 비활성화한다
      updateMutation.mutate({ id: editingId, ...basePayload, pointPrice: pointPriceNum ?? null });
    } else {
      createMutation.mutate({ ...basePayload, pointPrice: pointPriceNum });
    }
  }

  function f(key: keyof typeof form, value: any) {
    setForm(p => ({ ...p, [key]: value }));
  }

  if (isLoading) return <div className="text-sm text-muted-foreground py-6 text-center">불러오는 중...</div>;

  return (
    <div className="space-y-4">
      {/* 탭 헤더 */}
      <div className="flex bg-muted rounded-xl p-1 gap-1">
        {([
          { key: "products", label: "상품 목록" },
          { key: "purchases", label: "구매 신청" },
        ] as const).map(t => (
          <button
            key={t.key}
            onClick={() => setAdminTab(t.key)}
            className={`flex-1 py-2 text-xs font-semibold rounded-lg transition-colors ${adminTab === t.key ? "bg-background text-foreground shadow-sm" : "text-muted-foreground"}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {adminTab === "purchases" && <GymPlusPurchaseRequestsAdmin />}

      {adminTab === "products" && (<>
      {/* 등록 버튼 */}
      <div className="flex justify-end">
        <Button size="sm" onClick={() => { resetForm(); setEditingId(null); setShowForm(true); }}>
          + 상품 등록
        </Button>
      </div>

      {/* 상품 목록 */}
      {(!products || products.length === 0) ? (
        <div className="text-sm text-muted-foreground text-center py-10 border border-dashed border-border rounded-xl">
          등록된 상품이 없습니다
        </div>
      ) : (
        <div className="space-y-3">
          {products.map((p, index) => (
            <div key={p.id} className={`border border-border rounded-xl p-4 ${p.isActive ? "bg-card" : "bg-muted/30"}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="flex flex-col gap-1 flex-shrink-0">
                  <button
                    type="button"
                    disabled={index === 0}
                    onClick={() => moveProduct(index, -1)}
                    className="w-6 h-6 rounded-md border border-border text-muted-foreground disabled:opacity-30 flex items-center justify-center text-xs"
                    aria-label="위로 이동"
                  >
                    ▲
                  </button>
                  <button
                    type="button"
                    disabled={index === products.length - 1}
                    onClick={() => moveProduct(index, 1)}
                    className="w-6 h-6 rounded-md border border-border text-muted-foreground disabled:opacity-30 flex items-center justify-center text-xs"
                    aria-label="아래로 이동"
                  >
                    ▼
                  </button>
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-foreground truncate">{p.name}</span>
                    {p.badgeText && (
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-primary/10 text-primary flex-shrink-0">
                        {p.badgeText}
                      </span>
                    )}
                    <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-muted text-muted-foreground flex-shrink-0">
                      {categoryLabel[p.category] ?? p.category}
                    </span>
                    {!p.isActive && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-red-500/10 text-red-400 flex-shrink-0">비활성</span>
                    )}
                  </div>
                  {p.description && (
                    <p className="text-xs text-muted-foreground mt-1 line-clamp-2">{p.description}</p>
                  )}
                  <div className="flex items-baseline gap-2 mt-2">
                    <span className="text-base font-bold text-foreground">{formatPrice(p.price)}</span>
                    {p.originalPrice && p.originalPrice > p.price && (
                      <span className="text-xs text-muted-foreground line-through">{formatPrice(p.originalPrice)}</span>
                    )}
                  </div>
                </div>
                {p.imageUrl && (
                  <img src={p.imageUrl} alt={p.name} className="w-16 h-16 object-cover rounded-lg flex-shrink-0 border border-border" />
                )}
              </div>
              <div className="flex gap-2 mt-3 pt-3 border-t border-border">
                <Button variant="outline" size="sm" className="flex-1 text-xs" onClick={() => openEdit(p)}>수정</Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="text-xs"
                  onClick={() => updateMutation.mutate({ id: p.id, isActive: p.isActive ? 0 : 1 })}
                >
                  {p.isActive ? "비활성화" : "활성화"}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="text-xs text-red-500 hover:text-red-500"
                  onClick={() => { if (confirm("정말 삭제하시겠습니까?")) deleteMutation.mutate({ id: p.id }); }}
                >
                  삭제
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 등록/수정 다이얼로그 */}
      <Dialog open={showForm} onOpenChange={(v) => { if (!v) { setShowForm(false); setEditingId(null); resetForm(); } }}>
        <DialogContent className="max-w-sm max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingId ? "상품 수정" : "상품 등록"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div>
              <Label className="text-xs text-muted-foreground">상품명 *</Label>
              <Input value={form.name} onChange={e => f("name", e.target.value)} placeholder="예: 3개월 회원권" className="mt-1 text-sm" />
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">카테고리</Label>
              <Select value={form.category} onValueChange={v => f("category", v)}>
                <SelectTrigger className="mt-1 text-sm h-9">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CATEGORY_OPTIONS.map(o => (
                    <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">판매가 (원) *</Label>
              <Input type="number" value={form.price} onChange={e => f("price", e.target.value)} placeholder="예: 80000" className="mt-1 text-sm" />
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">정가 (원) — 할인 전 가격 표시용</Label>
              <Input type="number" value={form.originalPrice} onChange={e => f("originalPrice", e.target.value)} placeholder="예: 100000 (선택사항)" className="mt-1 text-sm" />
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">포인트 가격 (P) — 비워두면 원 가격과 동일하게 자동 적용 (3,000원 미만 상품은 포인트 구매 불가)</Label>
              <Input type="number" value={form.pointPrice} onChange={e => f("pointPrice", e.target.value)} placeholder="예: 1000 (직접 지정 시 원 가격과 별도 적용)" className="mt-1 text-sm" />
              <p className="text-[10px] text-muted-foreground mt-1">비워두면 1P=1원으로 자동 적용됩니다. 특별 포인트 가격이 필요할 때만 직접 입력하세요.</p>
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">상품 설명</Label>
              <textarea
                value={form.description}
                onChange={e => f("description", e.target.value)}
                placeholder="상품에 대한 간단한 설명을 입력하세요"
                rows={3}
                className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">배지 텍스트 (예: 인기, 추천, BEST)</Label>
              <Input value={form.badgeText} onChange={e => f("badgeText", e.target.value)} placeholder="예: 인기" className="mt-1 text-sm" />
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">이미지 URL</Label>
              <Input value={form.imageUrl} onChange={e => f("imageUrl", e.target.value)} placeholder="https://..." className="mt-1 text-sm" />
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">노출 순서 (숫자 낮을수록 위)</Label>
              <Input type="number" value={form.sortOrder} onChange={e => f("sortOrder", parseInt(e.target.value) || 0)} className="mt-1 text-sm" />
            </div>
            <div className="flex items-center justify-between">
              <Label className="text-xs text-muted-foreground">활성화</Label>
              <button
                onClick={() => f("isActive", form.isActive ? 0 : 1)}
                className={`relative w-10 h-5.5 rounded-full transition-colors ${form.isActive ? "bg-primary" : "bg-muted"}`}
                style={{ height: "22px" }}
              >
                <span className={`absolute top-0.5 left-0.5 w-4.5 h-4.5 bg-white rounded-full shadow transition-transform ${form.isActive ? "translate-x-4.5" : ""}`}
                  style={{ width: "18px", height: "18px", transform: form.isActive ? "translateX(18px)" : "translateX(0)" }} />
              </button>
            </div>
            <div className="flex gap-2 pt-2">
              <Button
                className="flex-1"
                onClick={handleSubmit}
                disabled={createMutation.isPending || updateMutation.isPending}
              >
                {editingId ? "저장" : "등록"}
              </Button>
              <Button variant="outline" className="flex-1" onClick={() => { setShowForm(false); setEditingId(null); resetForm(); }}>
                취소
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
      </>)}
    </div>
  );
}

export function GymPlusSettingsAdmin() {
  const utils = trpc.useUtils();
  const { data: setting, isLoading } = trpc.gymPlus.getCheckinPointSetting.useQuery();
  const [pointInput, setPointInput] = useState("");
  const [editing, setEditing] = useState(false);

  const saveMutation = trpc.gymPlus.setCheckinPointSetting.useMutation({
    onSuccess: () => {
      utils.gymPlus.getCheckinPointSetting.invalidate();
      setEditing(false);
      toast.success("저장되었습니다.");
    },
    onError: (e) => toast.error(e.message),
  });

  const currentAmount = setting?.amount ?? 100;

  function startEdit() {
    setPointInput(String(currentAmount));
    setEditing(true);
  }

  function handleSave() {
    const val = parseInt(pointInput, 10);
    if (isNaN(val) || val < 0 || val > 10000) {
      toast.error("0~10,000 사이 숫자를 입력해주세요.");
      return;
    }
    saveMutation.mutate({ amount: val });
  }

  return (
    <div className="p-6 max-w-xl space-y-6">
      <div>
        <h2 className="text-lg font-bold">포인트 설정</h2>
        <p className="text-sm text-muted-foreground mt-0.5">회원이 키오스크(/kiosk)에서 출입 체크 시 자동으로 지급될 포인트를 설정합니다.</p>
      </div>

      <div className="bg-card border border-border rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-sm font-semibold">출입 체크인 포인트</p>
            <p className="text-xs text-muted-foreground mt-0.5">신규 출석 체크 완료 시 회원에게 지급</p>
          </div>
          {!editing && (
            <button onClick={startEdit} className="text-xs text-primary hover:underline">수정</button>
          )}
        </div>

        {isLoading ? (
          <p className="text-sm text-muted-foreground">로딩 중...</p>
        ) : editing ? (
          <div className="flex items-center gap-2">
            <Input
              type="number"
              min={0}
              max={10000}
              value={pointInput}
              onChange={(e) => setPointInput(e.target.value)}
              className="h-9 w-32 text-sm"
              placeholder="0"
            />
            <span className="text-sm text-muted-foreground">P</span>
            <Button size="sm" onClick={handleSave} disabled={saveMutation.isPending} className="h-9">저장</Button>
            <Button size="sm" variant="outline" onClick={() => setEditing(false)} className="h-9">취소</Button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <span className="text-3xl font-black text-primary">{currentAmount.toLocaleString("ko-KR")}</span>
            <span className="text-sm text-muted-foreground">P / 회</span>
            {currentAmount === 0 && (
              <span className="text-xs bg-muted text-muted-foreground px-2 py-0.5 rounded-full ml-2">비활성</span>
            )}
          </div>
        )}

        <div className="bg-muted/30 rounded-lg p-3 text-xs text-muted-foreground space-y-1">
          <p>• 회원이 키오스크(ziantgym.com/kiosk)에서 전화번호로 출입 체크 시 자동 적립됩니다.</p>
          <p>• 하루에 1회만 지급됩니다 (당일 중복 출입 체크 시 추가 적립 없음).</p>
          <p>• 0으로 설정하면 포인트 지급이 비활성화됩니다.</p>
          <p>• 적립 내역은 회원의 포인트 로그에서 확인할 수 있습니다.</p>
        </div>
      </div>

      {/* 키오스크 포인트 표시 토글 */}
      <KioskShowPointsToggle kioskShowPoints={setting?.kioskShowPoints ?? true} />

      {/* 키오스크 공지사항 */}
      <KioskNoticesEditor />

      {/* 다이어트페이백 미션 설정 */}
      <MissionSettingsEditor />
    </div>
  );
}

function MissionSettingsEditor() {
  const utils = trpc.useUtils();
  const { data, isLoading } = trpc.gymPlus.admin_getMissionSettings.useQuery();
  const [weightGoal, setWeightGoal] = useState("");
  const [rewardMonths, setRewardMonths] = useState("");
  const [periods, setPeriods] = useState("");
  const [editing, setEditing] = useState(false);

  const saveMut = trpc.gymPlus.admin_setMissionSettings.useMutation({
    onSuccess: () => {
      utils.gymPlus.admin_getMissionSettings.invalidate();
      setEditing(false);
      toast.success("미션 설정이 저장되었습니다.");
    },
    onError: (e) => toast.error(e.message),
  });

  function startEdit() {
    if (!data) return;
    setWeightGoal(String(data.weightGoal));
    setRewardMonths(String(data.rewardMonths));
    setPeriods(String(data.periods));
    setEditing(true);
  }

  function handleSave() {
    const wg = parseFloat(weightGoal);
    const rm = parseInt(rewardMonths, 10);
    const p = parseInt(periods, 10);
    if (isNaN(wg) || wg < 0.1 || wg > 10) { toast.error("감량 목표: 0.1~10kg"); return; }
    if (isNaN(rm) || rm < 1 || rm > 6) { toast.error("리워드: 1~6개월"); return; }
    if (isNaN(p) || p < 1 || p > 12) { toast.error("미션 회차: 1~12"); return; }
    saveMut.mutate({ weightGoal: wg, rewardMonths: rm, periods: p });
  }

  return (
    <div className="bg-card border border-border rounded-xl p-5 space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm font-semibold">다이어트페이백 미션 설정</p>
          <p className="text-xs text-muted-foreground mt-0.5">감량 목표 및 리워드 기준을 설정합니다</p>
        </div>
        {!editing && !isLoading && (
          <button onClick={startEdit} className="text-xs text-primary hover:underline">수정</button>
        )}
      </div>

      {isLoading ? (
        <p className="text-sm text-muted-foreground">로딩 중...</p>
      ) : editing ? (
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">감량 목표 (kg)</label>
              <Input
                type="number" step="0.1" min="0.1" max="10"
                value={weightGoal} onChange={(e) => setWeightGoal(e.target.value)}
                className="h-9 text-sm" placeholder="1.0"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">리워드 (개월)</label>
              <Input
                type="number" min="1" max="6"
                value={rewardMonths} onChange={(e) => setRewardMonths(e.target.value)}
                className="h-9 text-sm" placeholder="1"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs text-muted-foreground">미션 회차 수</label>
              <Input
                type="number" min="1" max="12"
                value={periods} onChange={(e) => setPeriods(e.target.value)}
                className="h-9 text-sm" placeholder="3"
              />
            </div>
          </div>
          <div className="flex gap-2">
            <Button size="sm" onClick={handleSave} disabled={saveMut.isPending} className="h-9">저장</Button>
            <Button size="sm" variant="outline" onClick={() => setEditing(false)} className="h-9">취소</Button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-3">
          {[
            { label: "감량 목표", value: `${data?.weightGoal ?? 1.0} kg`, desc: "달성 기준" },
            { label: "리워드", value: `${data?.rewardMonths ?? 1}개월 연장`, desc: "달성 시 지급" },
            { label: "미션 회차", value: `${data?.periods ?? 3}회차`, desc: "총 기간" },
          ].map((item) => (
            <div key={item.label} className="bg-muted/30 rounded-lg p-3 text-center">
              <p className="text-xs text-muted-foreground">{item.label}</p>
              <p className="text-base font-bold mt-0.5">{item.value}</p>
              <p className="text-[10px] text-muted-foreground">{item.desc}</p>
            </div>
          ))}
        </div>
      )}

      <div className="bg-muted/30 rounded-lg p-3 text-xs text-muted-foreground space-y-1">
        <p>• 감량 목표: 직전 회차 마지막 체중 대비 N kg 이상 감량 시 리워드 지급</p>
        <p>• 리워드: 달성 시 회원권 연장 개월 수</p>
        <p>• 미션 회차: 프로그램 총 회차 수 (각 회차 = 1개월)</p>
        <p>• 변경 사항은 이후 체중 기록부터 적용됩니다</p>
      </div>
    </div>
  );
}

function KioskShowPointsToggle({ kioskShowPoints }: { kioskShowPoints: boolean }) {
  const utils = trpc.useUtils();
  const { data: branchList } = trpc.admin.listBranches.useQuery();
  const { data: branchSettings } = trpc.gymPlus.getKioskShowPointsByBranch.useQuery();

  const toggleMutation = trpc.gymPlus.setKioskShowPoints.useMutation({
    onSuccess: () => {
      utils.gymPlus.getCheckinPointSetting.invalidate();
      utils.gymPlus.getKioskShowPointsByBranch.invalidate();
      toast.success("저장되었습니다.");
    },
    onError: (e) => toast.error(e.message),
  });

  const branches = branchList ?? [];

  function isEnabled(branchId: number) {
    if (branchSettings?.branches[branchId] !== undefined) return branchSettings.branches[branchId];
    return kioskShowPoints;
  }

  return (
    <div className="bg-card border border-border rounded-xl p-5 space-y-4">
      <div>
        <p className="text-sm font-semibold">키오스크 포인트 표시</p>
        <p className="text-xs text-muted-foreground mt-0.5">출입 체크 시 적립 포인트 및 누적 포인트를 화면에 표시합니다</p>
      </div>

      {/* 전체 기본값 */}
      <div className="flex items-center justify-between py-2">
        <p className="text-sm text-muted-foreground">전체 기본값</p>
        <button
          onClick={() => toggleMutation.mutate({ enabled: !kioskShowPoints })}
          disabled={toggleMutation.isPending}
          className={`relative w-11 h-6 rounded-full transition-colors ${kioskShowPoints ? "bg-primary" : "bg-muted"}`}
        >
          <span className={`block w-5 h-5 bg-white rounded-full shadow transition-transform absolute top-0.5 ${kioskShowPoints ? "translate-x-[22px]" : "translate-x-0.5"}`} />
        </button>
      </div>

      {/* 지점별 설정 */}
      {branches.length > 0 && (
        <div className="border-t border-border pt-3 space-y-2">
          <p className="text-xs text-muted-foreground font-medium">지점별 설정</p>
          {branches.map((b: { id: number; name: string }) => {
            const enabled = isEnabled(b.id);
            return (
              <div key={b.id} className="flex items-center justify-between py-1.5">
                <p className="text-sm">{b.name}</p>
                <button
                  onClick={() => toggleMutation.mutate({ enabled: !enabled, branchId: b.id })}
                  disabled={toggleMutation.isPending}
                  className={`relative w-11 h-6 rounded-full transition-colors ${enabled ? "bg-primary" : "bg-muted"}`}
                >
                  <span className={`block w-5 h-5 bg-white rounded-full shadow transition-transform absolute top-0.5 ${enabled ? "translate-x-[22px]" : "translate-x-0.5"}`} />
                </button>
              </div>
            );
          })}
        </div>
      )}

      <div className="bg-muted/30 rounded-lg p-3 text-xs text-muted-foreground space-y-1">
        <p>• 켜면: 출석 시 "+100P 적립" 및 "누적 포인트" 표시</p>
        <p>• 끄면: 포인트 적립은 계속되지만 키오스크 화면에 표시하지 않음</p>
        <p>• 지점별 설정이 없으면 전체 기본값을 따릅니다</p>
      </div>
    </div>
  );
}

function KioskNoticesEditor() {
  const utils = trpc.useUtils();
  const { data: notices, isLoading } = trpc.gymPlus.getKioskNotices.useQuery();
  const [editing, setEditing] = useState(false);
  const [items, setItems] = useState<string[]>([]);

  const saveMutation = trpc.gymPlus.setKioskNotices.useMutation({
    onSuccess: () => {
      utils.gymPlus.getKioskNotices.invalidate();
      setEditing(false);
      toast.success("저장되었습니다.");
    },
    onError: (e) => toast.error(e.message),
  });

  function startEdit() {
    setItems(notices?.length ? [...notices] : [""]);
    setEditing(true);
  }

  return (
    <div className="bg-card border border-border rounded-xl p-5 space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm font-semibold">키오스크 공지사항</p>
          <p className="text-xs text-muted-foreground mt-0.5">키오스크 화면 상단에 순환 표시됩니다 (최대 5개)</p>
        </div>
        {!editing && (
          <button onClick={startEdit} className="text-xs text-primary hover:underline">수정</button>
        )}
      </div>

      {isLoading ? (
        <p className="text-sm text-muted-foreground">로딩 중...</p>
      ) : editing ? (
        <div className="space-y-2">
          {items.map((item, i) => (
            <div key={i} className="flex gap-2">
              <Input
                value={item}
                onChange={(e) => {
                  const next = [...items];
                  next[i] = e.target.value;
                  setItems(next);
                }}
                placeholder={`공지사항 ${i + 1}`}
                className="h-9 text-sm flex-1"
                maxLength={100}
              />
              <Button
                size="sm"
                variant="outline"
                className="h-9 px-2 text-muted-foreground"
                onClick={() => setItems(items.filter((_, j) => j !== i))}
              >
                ✕
              </Button>
            </div>
          ))}
          {items.length < 5 && (
            <button
              onClick={() => setItems([...items, ""])}
              className="text-xs text-primary hover:underline"
            >
              + 공지 추가
            </button>
          )}
          <div className="flex gap-2 pt-1">
            <Button
              size="sm"
              onClick={() => saveMutation.mutate({ notices: items.filter(Boolean) })}
              disabled={saveMutation.isPending}
              className="h-9"
            >
              저장
            </Button>
            <Button size="sm" variant="outline" onClick={() => setEditing(false)} className="h-9">취소</Button>
          </div>
        </div>
      ) : (
        <div className="space-y-1.5">
          {notices?.length ? notices.map((n: string, i: number) => (
            <p key={i} className="text-sm text-foreground">• {n}</p>
          )) : (
            <p className="text-sm text-muted-foreground">등록된 공지사항이 없습니다</p>
          )}
        </div>
      )}
    </div>
  );
}

// ─── 통합운영시스템 연동 점검 ──────────────────────────────────────────────────
// memberId 연결이 끊긴 짐플러스 계정은 페이백 연장이 통합운영시스템에 반영되지 않는다.

function LinkIssueRow({ issue, onRefresh }: { issue: any; onRefresh: () => void }) {
  const [manualId, setManualId] = useState("");
  const linkMut = trpc.gymPlus.admin_linkGymPlusMember.useMutation({
    onSuccess: (res) => {
      toast.success(`연결 완료 (통합관리 회원 #${res.linkedMemberId})`);
      onRefresh();
    },
    onError: (err) => toast.error(err.message),
  });

  const count = issue.candidateCount ?? 0;
  const isAuto = issue.candidateId !== null && count === 1;
  const isAmbiguous = count > 1;

  return (
    <div className="border border-border rounded-lg p-3 space-y-2 bg-card">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-medium text-sm text-foreground">{issue.name || issue.username}</span>
            <span className="text-xs text-muted-foreground">{issue.phone || issue.username}</span>
            {issue.programName && (
              <span className="text-[10px] bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded">{issue.programName}</span>
            )}
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            {isAuto && (
              <>매칭: <span className="text-green-600 font-medium">{issue.candidateName}</span>
                {" "}(#{issue.candidateId} · {issue.candidateStatus === "active" ? "활성" : issue.candidateStatus})</>
            )}
            {isAmbiguous && <span className="text-amber-600 font-medium">전화번호가 같은 회원 {count}명 — 직접 선택 필요</span>}
            {!isAuto && !isAmbiguous && <span className="text-red-600 font-medium">일치하는 통합관리 회원 없음</span>}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isAuto ? (
            <Button
              size="sm"
              className="h-8"
              disabled={linkMut.isPending}
              onClick={() => linkMut.mutate({ gymPlusMemberId: issue.id })}
            >
              {linkMut.isPending ? "연결 중..." : "연결하기"}
            </Button>
          ) : (
            <>
              <Input
                value={manualId}
                onChange={(e) => setManualId(e.target.value)}
                placeholder="회원 ID"
                className="h-8 w-24 text-xs"
              />
              <Button
                size="sm"
                variant="outline"
                className="h-8"
                disabled={linkMut.isPending || !manualId.trim()}
                onClick={() => {
                  const id = parseInt(manualId, 10);
                  if (isNaN(id)) { toast.error("회원 ID를 숫자로 입력해 주세요."); return; }
                  linkMut.mutate({ gymPlusMemberId: issue.id, targetMemberId: id });
                }}
              >
                직접 연결
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function DietDiagnosePanel() {
  const [phone, setPhone] = useState("");
  const [query, setQuery] = useState<string | null>(null);
  const { data, isLoading } = trpc.gymPlus.admin_diagnoseDietMember.useQuery(
    { phone: query ?? "" },
    { enabled: !!query && query.replace(/\D/g, "").length >= 4 }
  );

  const ok = data?.verdict?.startsWith("정상");

  return (
    <div className="rounded-lg border border-border bg-card p-3 space-y-3">
      <div>
        <p className="text-sm font-medium text-foreground">다이어트페이백 연동 진단</p>
        <p className="text-xs text-muted-foreground mt-0.5">
          키오스크에서 거부될 때 어느 단계에서 끊겼는지 확인합니다.
        </p>
      </div>
      <div className="flex gap-2">
        <Input
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") setQuery(phone); }}
          placeholder="전화번호 (예: 010-1111-1111)"
          className="h-9 flex-1"
        />
        <Button size="sm" className="h-9" onClick={() => setQuery(phone)} disabled={phone.replace(/\D/g, "").length < 4}>
          진단
        </Button>
      </div>

      {isLoading && query && <p className="text-xs text-muted-foreground">조회 중...</p>}

      {data && (
        <div className="space-y-2 text-xs">
          <div className={`rounded-md px-3 py-2 font-medium ${ok ? "bg-green-50 text-green-700 border border-green-200" : "bg-amber-50 text-amber-800 border border-amber-200"}`}>
            {ok ? "✅" : "⚠️"} {data.verdict}
          </div>

          <div className="grid gap-2 md:grid-cols-2">
            <div className="rounded-md border border-border p-2 space-y-0.5">
              <p className="font-medium text-foreground mb-1">짐플러스 계정 {data.gymPlusCount > 1 && <span className="text-amber-600">({data.gymPlusCount}건 중복)</span>}</p>
              {data.gymPlus ? (
                <>
                  <p className="text-muted-foreground">#{data.gymPlus.id} {data.gymPlus.name}</p>
                  <p className="text-muted-foreground">phone: {data.gymPlus.phone || <span className="text-red-500">비어있음</span>}</p>
                  <p className="text-muted-foreground">아이디: {data.gymPlus.username}</p>
                  <p className="text-muted-foreground">
                    회원연결: {data.gymPlus.memberId ? `members #${data.gymPlus.memberId}` : <span className="text-red-500">없음</span>}
                  </p>
                  <p className="text-muted-foreground">
                    프로그램: {data.gymPlus.programName
                      ? `${data.gymPlus.programName} (${data.gymPlus.programStartDate})`
                      : <span className="text-red-500">없음</span>}
                  </p>
                </>
              ) : <p className="text-red-500">계정 없음</p>}
            </div>

            <div className="rounded-md border border-border p-2 space-y-0.5">
              <p className="font-medium text-foreground mb-1">통합관리 회원</p>
              {data.mainMembers.length > 0 ? data.mainMembers.map((m: any) => (
                <p key={m.id} className="text-muted-foreground">
                  #{m.id} {m.name} · {m.status} · 만료 {m.membershipEnd || "-"}
                </p>
              )) : <p className="text-red-500">일치하는 회원 없음</p>}
            </div>
          </div>

          <div className="rounded-md border border-border p-2 space-y-0.5">
            <p className="font-medium text-foreground mb-1">
              통합운영시스템 등록 (diet_programs)
              {!data.dietProgramsExists && <span className="text-red-500 ml-1">— 이 DB에 테이블 없음</span>}
            </p>
            {data.dietProgramsError && <p className="text-red-500">오류: {data.dietProgramsError}</p>}
            {data.dietProgramsExists && (
              data.dietPrograms.length > 0 ? data.dietPrograms.map((d: any) => (
                <p key={d.id} className="text-muted-foreground">
                  members #{d.memberId} · 시작 {d.startDate} · 시작체중 {d.startWeight}kg · {d.baseWeeks}주
                </p>
              )) : <p className="text-red-500">등록 없음</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function GymPlusLinkCheckAdmin() {
  const utils = trpc.useUtils();
  const { data, isLoading } = trpc.gymPlus.admin_listLinkIssues.useQuery();
  const refresh = () => utils.gymPlus.admin_listLinkIssues.invalidate();

  const autoLinkMut = trpc.gymPlus.admin_autoLinkGymPlusMembers.useMutation({
    onSuccess: (res) => {
      toast.success(res.linked > 0 ? `${res.linked}건 자동 연결 완료` : "자동 연결할 건이 없습니다.");
      refresh();
    },
    onError: (err) => toast.error(err.message),
  });

  if (isLoading) return <p className="text-sm text-muted-foreground p-4">불러오는 중...</p>;
  if (!data) return <p className="text-sm text-muted-foreground p-4">데이터를 불러올 수 없습니다.</p>;

  const linkRate = data.total > 0 ? Math.round((data.linkedCount / data.total) * 100) : 100;

  return (
    <div className="space-y-4">
      <DietDiagnosePanel />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Card><CardContent className="p-3 text-center">
          <p className={`text-2xl font-bold ${linkRate === 100 ? "text-green-600" : "text-amber-600"}`}>{linkRate}%</p>
          <p className="text-[11px] text-muted-foreground mt-0.5">연결률 ({data.linkedCount}/{data.total})</p>
        </CardContent></Card>
        <Card><CardContent className="p-3 text-center">
          <p className="text-2xl font-bold text-green-600">{data.autoFixable}</p>
          <p className="text-[11px] text-muted-foreground mt-0.5">자동 연결 가능</p>
        </CardContent></Card>
        <Card><CardContent className="p-3 text-center">
          <p className="text-2xl font-bold text-amber-600">{data.ambiguous}</p>
          <p className="text-[11px] text-muted-foreground mt-0.5">중복 — 선택 필요</p>
        </CardContent></Card>
        <Card><CardContent className="p-3 text-center">
          <p className="text-2xl font-bold text-red-600">{data.noMatch}</p>
          <p className="text-[11px] text-muted-foreground mt-0.5">매칭 없음</p>
        </CardContent></Card>
      </div>

      {data.unlinkedCount === 0 ? (
        <div className="rounded-lg border border-green-200 bg-green-50 p-6 text-center">
          <p className="text-green-700 font-medium">✅ 모든 짐플러스 계정이 통합운영시스템과 연결되어 있습니다.</p>
          <p className="text-xs text-green-600 mt-1">페이백 연장이 정상 반영됩니다.</p>
        </div>
      ) : (
        <>
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 flex items-center justify-between gap-3 flex-wrap">
            <div>
              <p className="text-sm font-medium text-amber-800">
                연결 끊긴 계정 {data.unlinkedCount}건 — 페이백 연장이 통합운영시스템에 반영되지 않습니다.
              </p>
              <p className="text-xs text-amber-700 mt-0.5">
                전화번호가 1명과만 일치하는 {data.autoFixable}건은 한 번에 연결할 수 있습니다.
              </p>
            </div>
            <Button
              size="sm"
              className="h-9 shrink-0"
              disabled={autoLinkMut.isPending || data.autoFixable === 0}
              onClick={() => autoLinkMut.mutate()}
            >
              {autoLinkMut.isPending ? "연결 중..." : `자동 연결 (${data.autoFixable}건)`}
            </Button>
          </div>

          <div className="space-y-2">
            {data.issues.map((issue: any) => (
              <LinkIssueRow key={issue.id} issue={issue} onRefresh={refresh} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}
