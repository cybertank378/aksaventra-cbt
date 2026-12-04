"use client";

import { useCallback, useState } from "react";
import { showErrorToast, showSuccessToast } from "@/shared-ui/component/Toast";
import type {
  CourseCategoryDTO,
  CreateCourseCategoryInputDTO,
  CreateSubjectInputDTO,
  SubjectDetailDTO,
  SubjectDTO,
  UpdateCourseCategoryInputDTO,
  UpdateSubjectInputDTO,
} from "../domain/dto/SubjectDTO";

export function useSubjectsApi() {
  const [subjects, setSubjects] = useState<SubjectDTO[]>([]);
  const [categories, setCategories] = useState<CourseCategoryDTO[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchCategories = useCallback(async () => {
    try {
      const res = await fetch("/api/subjects/categories", {
        cache: "no-store",
      });
      const json = await res.json();
      if (json.success && Array.isArray(json.data)) {
        setCategories(json.data);
      }
    } catch {
      // Keep current categories silently on transient network error
    }
  }, []);

  const fetchSubjects = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const [subRes, catRes] = await Promise.all([
        fetch("/api/subjects?detailed=true", { cache: "no-store" }),
        fetch("/api/subjects/categories", { cache: "no-store" }).catch(
          () => null,
        ),
      ]);
      const json = await subRes.json();
      if (json.success && Array.isArray(json.data)) {
        setSubjects(json.data);
      } else {
        setError(json.error?.message || "Gagal memuat mata pelajaran");
      }
      if (catRes) {
        const catJson = await catRes.json().catch(() => null);
        if (catJson?.success && Array.isArray(catJson.data)) {
          setCategories(catJson.data);
        }
      }
    } catch {
      setError("Gangguan jaringan saat memuat mata pelajaran");
    } finally {
      setIsLoading(false);
    }
  }, []);

  const fetchSubjectById = useCallback(
    async (id: string): Promise<SubjectDetailDTO | null> => {
      try {
        const res = await fetch(`/api/subjects/${id}`, {
          cache: "no-store",
        });
        const json = await res.json();
        if (json.success && json.data) {
          return json.data as SubjectDetailDTO;
        }
        return null;
      } catch {
        return null;
      }
    },
    [],
  );

  const createSubject = useCallback(
    async (input: CreateSubjectInputDTO): Promise<boolean> => {
      setIsLoading(true);
      setError(null);
      try {
        const res = await fetch("/api/subjects", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        });
        const json = await res.json();
        if (json.success && json.data) {
          showSuccessToast(`Course "${json.data.name}" berhasil disimpan`);
          await fetchSubjects();
          return true;
        }
        const msg = json.error?.message || "Gagal membuat course";
        showErrorToast(msg);
        setError(msg);
        return false;
      } catch {
        const msg = "Gangguan jaringan saat membuat course";
        showErrorToast(msg);
        setError(msg);
        return false;
      } finally {
        setIsLoading(false);
      }
    },
    [fetchSubjects],
  );

  const updateSubject = useCallback(
    async (
      id: string,
      input: UpdateSubjectInputDTO,
    ): Promise<SubjectDTO | null> => {
      setIsLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/subjects/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        });
        const json = await res.json();
        if (json.success && json.data) {
          setSubjects((prev) => prev.map((s) => (s.id === id ? json.data : s)));
          const isVisibilityOnly =
            input.isVisible !== undefined &&
            input.name === undefined &&
            input.shortName === undefined &&
            input.courseIdNumber === undefined &&
            input.categoryId === undefined &&
            input.description === undefined;
          showSuccessToast(
            isVisibilityOnly
              ? input.isVisible
                ? "Course ditampilkan (Unhide) di CBT & Moodle"
                : "Course disembunyikan (Hide) dari Siswa di CBT & Moodle"
              : "Course berhasil diperbarui",
          );
          return json.data as SubjectDTO;
        }
        const msg = json.error?.message || "Gagal memperbarui course";
        showErrorToast(msg);
        setError(msg);
        return null;
      } catch {
        const msg = "Gangguan jaringan saat memperbarui course";
        showErrorToast(msg);
        setError(msg);
        return null;
      } finally {
        setIsLoading(false);
      }
    },
    [],
  );

  const deleteSubject = useCallback(async (id: string): Promise<boolean> => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/subjects/${id}`, { method: "DELETE" });
      const json = await res.json();
      if (json.success) {
        setSubjects((prev) => prev.filter((s) => s.id !== id));
        showSuccessToast("Course berhasil dihapus");
        return true;
      }
      const msg = json.error?.message || "Gagal menghapus course";
      showErrorToast(msg);
      setError(msg);
      return false;
    } catch {
      const msg = "Gangguan jaringan saat menghapus course";
      showErrorToast(msg);
      setError(msg);
      return false;
    } finally {
      setIsLoading(false);
    }
  }, []);

  const createCategory = useCallback(
    async (input: CreateCourseCategoryInputDTO): Promise<boolean> => {
      setIsLoading(true);
      setError(null);
      try {
        const res = await fetch("/api/subjects/categories", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        });
        const json = await res.json();
        if (json.success && json.data) {
          showSuccessToast(
            `${input.parentId ? "Subkategori" : "Kategori Induk"} "${json.data.name}" berhasil disimpan`,
          );
          await fetchSubjects();
          return true;
        }
        const msg = json.error?.message || "Gagal membuat kategori";
        showErrorToast(msg);
        setError(msg);
        return false;
      } catch {
        const msg = "Gangguan jaringan saat membuat kategori";
        showErrorToast(msg);
        setError(msg);
        return false;
      } finally {
        setIsLoading(false);
      }
    },
    [fetchSubjects],
  );

  const updateCategory = useCallback(
    async (
      id: string,
      input: UpdateCourseCategoryInputDTO,
    ): Promise<CourseCategoryDTO | null> => {
      setIsLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/subjects/categories/${id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        });
        const json = await res.json();
        if (json.success && json.data) {
          const updated = json.data as CourseCategoryDTO;
          const isVisibilityOnly =
            input.isVisible !== undefined &&
            input.name === undefined &&
            input.parentId === undefined &&
            input.idNumber === undefined;
          const label = updated.parentId ? "Subkategori" : "Kategori Induk";
          showSuccessToast(
            isVisibilityOnly
              ? input.isVisible
                ? `${label} "${updated.name}" di-Unhide: Course di dalamnya kini tampil untuk Siswa.`
                : `${label} "${updated.name}" di-Hide: Course di dalamnya tersembunyi dari Siswa (tetap tampil untuk Admin & Guru).`
              : `${label} "${updated.name}" berhasil diperbarui`,
          );
          await fetchSubjects();
          return updated;
        }
        const msg = json.error?.message || "Gagal memperbarui kategori";
        showErrorToast(msg);
        setError(msg);
        return null;
      } catch {
        const msg = "Gangguan jaringan saat memperbarui kategori";
        showErrorToast(msg);
        setError(msg);
        return null;
      } finally {
        setIsLoading(false);
      }
    },
    [fetchSubjects],
  );

  const deleteCategory = useCallback(
    async (id: string): Promise<boolean> => {
      setIsLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/subjects/categories/${id}`, {
          method: "DELETE",
        });
        const json = await res.json();
        if (json.success) {
          showSuccessToast("Kategori berhasil dihapus");
          await fetchSubjects();
          return true;
        }
        const msg = json.error?.message || "Gagal menghapus kategori";
        showErrorToast(msg);
        setError(msg);
        return false;
      } catch {
        const msg = "Gangguan jaringan saat menghapus kategori";
        showErrorToast(msg);
        setError(msg);
        return false;
      } finally {
        setIsLoading(false);
      }
    },
    [fetchSubjects],
  );

  return {
    subjects,
    categories,
    isLoading,
    error,
    fetchSubjects,
    fetchCategories,
    fetchSubjectById,
    createSubject,
    updateSubject,
    deleteSubject,
    createCategory,
    updateCategory,
    deleteCategory,
  };
}
