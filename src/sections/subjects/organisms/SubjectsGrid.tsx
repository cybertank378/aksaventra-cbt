"use client";

import {
  BookOpen,
  ChevronRight,
  Edit3,
  Eye,
  EyeOff,
  FileText,
  Folder,
  FolderOpen,
  HelpCircle,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { type FC, useEffect, useMemo, useState } from "react";
import type { UserRole } from "@/libs/enums";
import type {
  CourseCategoryDTO,
  SubjectDTO,
} from "@/modules/subjects/domain/dto/SubjectDTO";
import { useSubjectsApi } from "@/modules/subjects/presentation/useSubjectsApi";
import { useSyncApi } from "@/modules/sync/presentation/useSyncApi";
import Badge from "@/shared-ui/component/Badge";
import Button from "@/shared-ui/component/Button";
import Pagination from "@/shared-ui/component/Pagination";
import SelectField from "@/shared-ui/component/SelectField";
import TextField from "@/shared-ui/component/TextField";
import {
  showErrorToast,
  showSuccessToast,
  showWarningToast,
} from "@/shared-ui/component/Toast";
import SubjectCodeBadge from "../atoms/SubjectCodeBadge";
import CategoryModal from "../molecules/CategoryModal";
import CreateSubjectModal from "../molecules/CreateSubjectModal";
import EditSubjectModal from "../molecules/EditSubjectModal";
import ViewSubjectModal from "../molecules/ViewSubjectModal";

export interface SubjectsGridProps {
  userRole?: UserRole;
}

export const SubjectsGrid: FC<SubjectsGridProps> = ({ userRole = "ADMIN" }) => {
  const router = useRouter();
  const canManageSubjects = userRole === "ADMIN" || userRole === "TEACHER";
  const {
    subjects,
    categories,
    isLoading,
    error,
    fetchSubjects,
    fetchSubjectById,
    createSubject,
    updateSubject,
    deleteSubject,
    createCategory,
    updateCategory,
    deleteCategory,
  } = useSubjectsApi();

  const { triggerPull, isLoading: isSyncingCourses } = useSyncApi();

  const [search, setSearch] = useState("");
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>("ALL");
  const [gradeFilter, setGradeFilter] = useState("ALL");
  const [visibilityFilter, setVisibilityFilter] = useState<
    "ALL" | "VISIBLE" | "HIDDEN"
  >("ALL");
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(12);
  const [createOpen, setCreateOpen] = useState(false);
  const [categoryModalState, setCategoryModalState] = useState<{
    open: boolean;
    mode: "parent" | "subcategory";
    defaultParentId?: string | null;
  }>({ open: false, mode: "parent" });
  const [viewingSubject, setViewingSubject] = useState<SubjectDTO | null>(null);
  const [editingSubject, setEditingSubject] = useState<SubjectDTO | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [togglingCatId, setTogglingCatId] = useState<string | null>(null);

  const handleToggleVisibility = async (subject: SubjectDTO) => {
    setTogglingId(subject.id);
    try {
      await updateSubject(subject.id, { isVisible: !subject.isVisible });
    } finally {
      setTogglingId(null);
    }
  };

  const handleToggleCategoryVisibility = async (
    category: CourseCategoryDTO,
  ) => {
    setTogglingCatId(category.id);
    try {
      await updateCategory(category.id, { isVisible: !category.isVisible });
    } finally {
      setTogglingCatId(null);
    }
  };

  const handleSyncCourses = async () => {
    try {
      const res = await triggerPull("course");
      if (res.success) {
        showSuccessToast(
          `Sinkronisasi kategori & course selesai: ${res.counts.courses} course disinkronkan dari Moodle.`,
        );
      } else {
        showWarningToast(
          `Sinkronisasi selesai dengan peringatan: ${res.errors.join("; ")}`,
        );
      }
      await fetchSubjects();
    } catch (err) {
      showErrorToast(
        err instanceof Error
          ? err.message
          : "Gagal menyinkronkan course dari Moodle",
      );
    }
  };

  useEffect(() => {
    fetchSubjects();
    const handleSynced = () => fetchSubjects();
    window.addEventListener("aksaventra:synced", handleSynced);
    return () => window.removeEventListener("aksaventra:synced", handleSynced);
  }, [fetchSubjects]);

  const parentCategories = useMemo(
    () => categories.filter((c) => !c.parentId),
    [categories],
  );

  const subcategoriesByParent = useMemo(() => {
    const map = new Map<string, CourseCategoryDTO[]>();
    for (const c of categories) {
      if (!c.parentId) continue;
      const list = map.get(c.parentId) ?? [];
      list.push(c);
      map.set(c.parentId, list);
    }
    return map;
  }, [categories]);

  const availableGrades = useMemo(() => {
    const set = new Set<string>();
    for (const s of subjects) {
      for (const g of s.gradeLevels) {
        set.add(g);
      }
    }
    return Array.from(set).sort();
  }, [subjects]);

  const filteredSubjects = useMemo(() => {
    return subjects.filter((s) => {
      if (search.trim()) {
        const q = search.toLowerCase();
        const matchName = s.name.toLowerCase().includes(q);
        const matchShort = (s.shortName || "").toLowerCase().includes(q);
        const matchCourseId = (s.courseIdNumber || "")
          .toLowerCase()
          .includes(q);
        const matchCat = (s.categoryName || "").toLowerCase().includes(q);
        if (!matchName && !matchShort && !matchCourseId && !matchCat) {
          return false;
        }
      }
      if (selectedCategoryId !== "ALL") {
        const matchDirect = s.categoryId === selectedCategoryId;
        const matchParent = s.parentCategoryId === selectedCategoryId;
        if (!matchDirect && !matchParent) {
          return false;
        }
      }
      if (gradeFilter !== "ALL" && !s.gradeLevels.includes(gradeFilter)) {
        return false;
      }
      if (visibilityFilter === "VISIBLE" && !s.effectiveVisible) {
        return false;
      }
      if (visibilityFilter === "HIDDEN" && s.effectiveVisible) {
        return false;
      }
      return true;
    });
  }, [subjects, search, selectedCategoryId, gradeFilter, visibilityFilter]);

  const totalPages = Math.max(
    1,
    Math.ceil(filteredSubjects.length / itemsPerPage),
  );
  const safeCurrentPage = Math.min(currentPage, totalPages);
  const paginatedSubjects = useMemo(
    () =>
      filteredSubjects.slice(
        (safeCurrentPage - 1) * itemsPerPage,
        safeCurrentPage * itemsPerPage,
      ),
    [filteredSubjects, safeCurrentPage, itemsPerPage],
  );

  return (
    <div className="flex flex-col gap-5 w-full">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-3xl bg-white border border-slate-200/90 shadow-2xs">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            Manajemen Course &amp; Kategori Moodle
          </h2>
          <p className="text-xs text-slate-500">
            Alur Moodle:{" "}
            <span className="font-semibold text-slate-700">
              Course Category (Induk) -&gt; Subcategory (Hide/Unhide) -&gt;
              Course (Course ID) -&gt; Quiz
            </span>
          </p>
        </div>

        {canManageSubjects && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              color="teal"
              size="sm"
              onClick={() => void handleSyncCourses()}
              disabled={isSyncingCourses}
            >
              <RefreshCw
                className={
                  isSyncingCourses
                    ? "h-3.5 w-3.5 animate-spin shrink-0"
                    : "h-3.5 w-3.5 shrink-0"
                }
              />
              <span>
                {isSyncingCourses
                  ? "Menyinkronkan..."
                  : "Sinkron Course Moodle"}
              </span>
            </Button>
            <Button
              type="button"
              variant="outline"
              color="secondary"
              size="sm"
              leftIcon={Folder}
              onClick={() =>
                setCategoryModalState({ open: true, mode: "parent" })
              }
            >
              Kategori Induk
            </Button>
            <Button
              type="button"
              variant="outline"
              color="primary"
              size="sm"
              leftIcon={FolderOpen}
              disabled={parentCategories.length === 0}
              onClick={() =>
                setCategoryModalState({
                  open: true,
                  mode: "subcategory",
                  defaultParentId:
                    selectedCategoryId !== "ALL" &&
                    parentCategories.some((p) => p.id === selectedCategoryId)
                      ? selectedCategoryId
                      : parentCategories[0]?.id,
                })
              }
            >
              Subcategory
            </Button>
            <Button
              type="button"
              variant="filled"
              color="primary"
              size="sm"
              leftIcon={Plus}
              onClick={() => setCreateOpen(true)}
            >
              Tambah Course
            </Button>
          </div>
        )}
      </div>

      {/* Moodle Course Category -> Subcategory Hierarchy Panel */}
      <div className="rounded-3xl bg-white border border-slate-200/90 p-4 sm:p-5 shadow-2xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-[#0d2b5c]">
              Struktur Kategori &amp; Subcategory Moodle
            </h3>
            <p className="text-[11px] text-slate-500">
              Toggle <strong>Hide / Unhide</strong> pada Subcategory untuk
              mengatur tampil/sembunyinya Course ID bagi <strong>Siswa</strong>{" "}
              (Admin &amp; Guru selalu melihat keduanya).
            </p>
          </div>

          {selectedCategoryId !== "ALL" && (
            <Button
              type="button"
              variant="outline"
              color="secondary"
              size="sm"
              onClick={() => {
                setSelectedCategoryId("ALL");
                setCurrentPage(1);
              }}
            >
              Tampilkan Semua Kategori
            </Button>
          )}
        </div>

        {parentCategories.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-4 text-xs text-slate-500">
            Belum ada Course Category tersinkronisasi. Klik{" "}
            <strong>Sinkron Course Moodle</strong> atau buat{" "}
            <strong>Kategori Induk</strong> (contoh:{" "}
            <em>Tahun Ajaran 2026/2027</em>) lalu tambahkan{" "}
            <strong>Subcategory</strong> (contoh: <em>Kelas 9</em>).
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {parentCategories.map((parent) => {
              const subs = subcategoriesByParent.get(parent.id) ?? [];
              const isParentSelected = selectedCategoryId === parent.id;
              return (
                <div
                  key={parent.id}
                  className={`rounded-2xl border p-3.5 transition-colors ${
                    isParentSelected
                      ? "border-[#0097a7] bg-teal-50/30"
                      : "border-slate-200 bg-slate-50/40"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedCategoryId(
                          isParentSelected ? "ALL" : parent.id,
                        );
                        setCurrentPage(1);
                      }}
                      className="flex items-center gap-2 text-left cursor-pointer group"
                    >
                      <Folder className="h-4 w-4 text-[#0d2b5c] shrink-0" />
                      <span className="text-xs font-bold text-slate-900 group-hover:text-[#0097a7]">
                        {parent.name}
                      </span>
                      <Badge
                        color={parent.isVisible ? "teal" : "gold"}
                        size="sm"
                        variant="soft"
                      >
                        {parent.isVisible ? "Unhide" : "Hide"}
                      </Badge>
                    </button>

                    {canManageSubjects && (
                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          color={parent.isVisible ? "secondary" : "teal"}
                          size="sm"
                          leftIcon={parent.isVisible ? EyeOff : Eye}
                          loading={togglingCatId === parent.id}
                          disabled={togglingCatId === parent.id}
                          onClick={() =>
                            void handleToggleCategoryVisibility(parent)
                          }
                          title={
                            parent.isVisible
                              ? "Hide Kategori Induk dari Siswa"
                              : "Unhide Kategori Induk untuk Siswa"
                          }
                        >
                          {parent.isVisible ? "Hide" : "Unhide"}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          color="primary"
                          size="sm"
                          leftIcon={Plus}
                          onClick={() =>
                            setCategoryModalState({
                              open: true,
                              mode: "subcategory",
                              defaultParentId: parent.id,
                            })
                          }
                        >
                          Sub
                        </Button>
                      </div>
                    )}
                  </div>

                  {subs.length > 0 ? (
                    <div className="mt-2.5 pl-4 border-l-2 border-slate-200 space-y-1.5">
                      {subs.map((sub) => {
                        const isSubSelected = selectedCategoryId === sub.id;
                        const subEffectiveVisible = sub.effectiveVisible;
                        return (
                          <div
                            key={sub.id}
                            className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-xs ${
                              isSubSelected
                                ? "border-[#0097a7] bg-white shadow-2xs"
                                : "border-slate-200/80 bg-white/80"
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedCategoryId(
                                  isSubSelected ? "ALL" : sub.id,
                                );
                                setCurrentPage(1);
                              }}
                              className="flex items-center gap-1.5 min-w-0 cursor-pointer text-left"
                            >
                              <FolderOpen className="h-3.5 w-3.5 text-[#0097a7] shrink-0" />
                              <span className="font-semibold text-slate-800 truncate">
                                {sub.name}
                              </span>
                              <span className="text-[11px] text-slate-400">
                                ({sub.courseCount} course)
                              </span>
                            </button>

                            <div className="flex items-center gap-1.5">
                              <Badge
                                color={subEffectiveVisible ? "teal" : "gold"}
                                size="sm"
                                variant="soft"
                              >
                                {subEffectiveVisible
                                  ? "Tampil (Siswa)"
                                  : "Hide (Siswa)"}
                              </Badge>

                              {canManageSubjects && (
                                <>
                                  <Button
                                    type="button"
                                    variant="outline"
                                    color={sub.isVisible ? "secondary" : "teal"}
                                    size="sm"
                                    leftIcon={sub.isVisible ? EyeOff : Eye}
                                    loading={togglingCatId === sub.id}
                                    disabled={togglingCatId === sub.id}
                                    onClick={() =>
                                      void handleToggleCategoryVisibility(sub)
                                    }
                                    title={
                                      sub.isVisible
                                        ? "Hide Subcategory (sembunyikan Course ID di dalamnya untuk Siswa)"
                                        : "Unhide Subcategory (tampilkan Course ID di dalamnya untuk Siswa)"
                                    }
                                  >
                                    {sub.isVisible ? "Hide" : "Unhide"}
                                  </Button>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    color="error"
                                    size="sm"
                                    leftIcon={Trash2}
                                    title="Hapus Subcategory"
                                    onClick={() => {
                                      if (
                                        confirm(
                                          `Hapus subkategori "${sub.name}"?`,
                                        )
                                      ) {
                                        void deleteCategory(sub.id);
                                      }
                                    }}
                                  />
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="mt-2 pl-4 text-[11px] text-slate-400">
                      Belum ada Subcategory (course dapat langsung berada di
                      kategori ini atau klik + Sub).
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 p-4 rounded-3xl bg-white border border-slate-200/90 shadow-2xs">
        <div className="flex-1 max-w-md">
          <TextField
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setCurrentPage(1);
            }}
            placeholder="Cari course, Course ID (MTK-9), atau subkategori..."
            leftIcon={Search}
            size="sm"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <SelectField
            value={visibilityFilter}
            onChange={(e) => {
              setVisibilityFilter(
                e.target.value as "ALL" | "VISIBLE" | "HIDDEN",
              );
              setCurrentPage(1);
            }}
            size="sm"
          >
            <option value="ALL">Semua Status Siswa</option>
            <option value="VISIBLE">Tampil untuk Siswa (Unhide)</option>
            <option value="HIDDEN">Tersembunyi dari Siswa (Hide)</option>
          </SelectField>
          <SelectField
            value={gradeFilter}
            onChange={(e) => {
              setGradeFilter(e.target.value);
              setCurrentPage(1);
            }}
            size="sm"
          >
            <option value="ALL">Semua Tingkat Kelas</option>
            {availableGrades.map((g) => (
              <option key={g} value={g}>
                Kelas {g}
              </option>
            ))}
          </SelectField>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-semibold">
          {error}
        </div>
      )}

      {/* Grid */}
      {isLoading && subjects.length === 0 ? (
        <div className="flex items-center justify-center p-12">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-slate-300 border-t-[#0097a7]" />
        </div>
      ) : filteredSubjects.length === 0 ? (
        <div className="p-12 text-center rounded-3xl bg-white border border-slate-200/90 text-slate-400">
          <BookOpen className="w-10 h-10 mx-auto text-slate-300 mb-2" />
          <p className="text-sm font-semibold text-slate-600">
            Belum ada course ditemukan pada filter ini.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {paginatedSubjects.map((s) => {
              const hiddenByCategory = s.isVisible && !s.effectiveVisible;
              const hierarchyLabel =
                s.parentCategoryName &&
                s.categoryName &&
                s.parentCategoryName !== s.categoryName
                  ? `${s.parentCategoryName} > ${s.categoryName}`
                  : s.categoryName || s.parentCategoryName || null;

              return (
                <div
                  key={s.id}
                  className="flex flex-col justify-between p-5 rounded-3xl bg-white border border-slate-200/90 shadow-xs hover:border-[#0097a7]/50 transition-all"
                >
                  <div>
                    {hierarchyLabel && (
                      <div className="mb-2 inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                        <Folder className="h-3 w-3 text-[#0097a7]" />
                        <span className="truncate max-w-[230px]">
                          {hierarchyLabel}
                        </span>
                      </div>
                    )}

                    <div className="flex items-start justify-between gap-2 mb-2">
                      <SubjectCodeBadge
                        name={s.name}
                        shortName={s.courseIdNumber || s.shortName}
                      />
                      <div className="flex flex-wrap items-center justify-end gap-1 shrink-0">
                        <Badge
                          color={s.effectiveVisible ? "teal" : "gold"}
                          size="sm"
                          variant="soft"
                        >
                          {s.effectiveVisible
                            ? "Tampil (Siswa)"
                            : hiddenByCategory
                              ? "Hide (Subkategori)"
                              : "Hide (Course)"}
                        </Badge>
                        {s.courseIdNumber && (
                          <Badge color="primary" size="sm" variant="soft">
                            ID: {s.courseIdNumber}
                          </Badge>
                        )}
                        {s.moodleCourseId && (
                          <Badge color="neutral" size="sm" variant="soft">
                            Moodle #{s.moodleCourseId}
                          </Badge>
                        )}
                      </div>
                    </div>

                    <p className="text-xs text-slate-500 mt-2 line-clamp-2">
                      {s.description || "Tidak ada deskripsi tambahan."}
                    </p>

                    {s.gradeLevels.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-3">
                        {s.gradeLevels.map((g) => (
                          <Badge key={g} color="neutral" size="sm">
                            Kelas {g}
                          </Badge>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-4 mt-4 border-t border-slate-100">
                    <div className="flex items-center gap-3 text-xs text-slate-600 font-semibold">
                      <span
                        className="flex items-center gap-1"
                        title="Jumlah Soal"
                      >
                        <HelpCircle className="w-3.5 h-3.5 text-[#0097a7]" />
                        {s.questionCount}
                      </span>
                      <span
                        className="flex items-center gap-1"
                        title="Jumlah Quiz / Ujian"
                      >
                        <FileText className="w-3.5 h-3.5 text-[#0d2b5c]" />
                        {s.examCount}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1">
                      {canManageSubjects && (
                        <>
                          <Button
                            type="button"
                            variant="outline"
                            color="teal"
                            size="sm"
                            rightIcon={ChevronRight}
                            onClick={() =>
                              router.push(
                                `/dashboard/exams/new?course=${encodeURIComponent(s.name)}`,
                              )
                            }
                            title="Buat Quiz / Ujian pada course ini"
                          >
                            Quiz
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            color={s.isVisible ? "secondary" : "teal"}
                            size="sm"
                            leftIcon={s.isVisible ? EyeOff : Eye}
                            onClick={() => void handleToggleVisibility(s)}
                            loading={togglingId === s.id}
                            disabled={togglingId === s.id}
                            title={
                              s.isVisible
                                ? "Hide course dari Siswa (Admin & Guru tetap melihat)"
                                : "Unhide course untuk Siswa"
                            }
                          >
                            {s.isVisible ? "Hide" : "Unhide"}
                          </Button>
                        </>
                      )}
                      <Button
                        type="button"
                        variant="outline"
                        color="secondary"
                        size="sm"
                        leftIcon={Eye}
                        onClick={() => setViewingSubject(s)}
                      >
                        Lihat
                      </Button>
                      {canManageSubjects && (
                        <>
                          <Button
                            type="button"
                            variant="outline"
                            color="primary"
                            size="sm"
                            leftIcon={Edit3}
                            onClick={() => setEditingSubject(s)}
                          >
                            Edit
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            color="error"
                            size="sm"
                            leftIcon={Trash2}
                            onClick={() => {
                              if (confirm(`Hapus course "${s.name}"?`)) {
                                deleteSubject(s.id);
                              }
                            }}
                            title="Hapus Course"
                          />
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 rounded-2xl bg-white border border-slate-200 px-4 py-2.5 shadow-2xs">
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-xs font-medium text-slate-500">
                Per halaman:
              </span>
              <SelectField
                value={String(itemsPerPage)}
                onChange={(e) => {
                  setItemsPerPage(Number(e.target.value));
                  setCurrentPage(1);
                }}
                size="sm"
              >
                <option value="12">12</option>
                <option value="24">24</option>
                <option value="50">50</option>
              </SelectField>
            </div>
            <div className="flex-1 w-full">
              <Pagination
                currentPage={safeCurrentPage}
                totalItems={filteredSubjects.length}
                itemsPerPage={itemsPerPage}
                onPageChangeAction={(page) => {
                  setCurrentPage(page);
                  if (typeof window !== "undefined") {
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }
                }}
              />
            </div>
          </div>
        </div>
      )}

      <CategoryModal
        open={categoryModalState.open}
        mode={categoryModalState.mode}
        parentCategories={parentCategories}
        defaultParentId={categoryModalState.defaultParentId}
        onClose={() =>
          setCategoryModalState((prev) => ({ ...prev, open: false }))
        }
        onSubmit={createCategory}
      />

      <CreateSubjectModal
        open={createOpen}
        categories={categories}
        defaultCategoryId={
          selectedCategoryId !== "ALL" ? selectedCategoryId : null
        }
        onClose={() => setCreateOpen(false)}
        onSubmit={createSubject}
      />

      <ViewSubjectModal
        open={Boolean(viewingSubject)}
        subject={viewingSubject}
        onClose={() => setViewingSubject(null)}
        onLoadDetail={fetchSubjectById}
        onEdit={canManageSubjects ? (sub) => setEditingSubject(sub) : undefined}
      />

      <EditSubjectModal
        open={Boolean(editingSubject)}
        subject={editingSubject}
        categories={categories}
        onClose={() => setEditingSubject(null)}
        onSave={async (id, data) => Boolean(await updateSubject(id, data))}
      />
    </div>
  );
};

export default SubjectsGrid;
