"use client";

import { Clock, EyeOff, KeyRound, ShieldAlert } from "lucide-react";
import type React from "react";
import { type FC, useEffect, useMemo, useState } from "react";
import type {
  CourseCategoryDTO,
  SubjectDTO,
} from "@/modules/subjects/domain/dto/SubjectDTO";
import Button from "@/shared-ui/component/Button";
import SelectField from "@/shared-ui/component/SelectField";
import TextField from "@/shared-ui/component/TextField";

export interface CreateExamFormPayload {
  title: string;
  courseName: string;
  durationMinutes: number;
  maxStrikes: number;
  activeToken: string;
  timeOpen: string;
  timeClose: string;
  sebRequired: boolean;
}

interface CreateExamFormProps {
  isLoading: boolean;
  error: string | null;
  categories?: CourseCategoryDTO[];
  subjects?: SubjectDTO[];
  initialCourseName?: string;
  onSubmit: (payload: CreateExamFormPayload) => Promise<void>;
  onCancel: () => void;
}

export const CreateExamForm: FC<CreateExamFormProps> = ({
  isLoading,
  error,
  categories = [],
  subjects = [],
  initialCourseName,
  onSubmit,
  onCancel,
}) => {
  const [selectedParentId, setSelectedParentId] = useState("ALL");
  const [selectedSubcategoryId, setSelectedSubcategoryId] = useState("ALL");
  const [title, setTitle] = useState("");
  const [courseName, setCourseName] = useState(initialCourseName || "");
  const [durationMinutes, setDurationMinutes] = useState(90);
  const [maxStrikes, setMaxStrikes] = useState(3);
  const [activeToken, setActiveToken] = useState("");
  const [timeOpen, setTimeOpen] = useState("");
  const [timeClose, setTimeClose] = useState("");

  useEffect(() => {
    setTimeOpen(new Date().toISOString().slice(0, 16));
    setTimeClose(new Date(Date.now() + 86400000).toISOString().slice(0, 16));
  }, []);

  useEffect(() => {
    if (!initialCourseName) return;
    setCourseName(initialCourseName);
    const matched = subjects.find(
      (s) =>
        s.name.trim().toLowerCase() === initialCourseName.trim().toLowerCase(),
    );
    if (matched) {
      if (matched.parentCategoryId) {
        setSelectedParentId(matched.parentCategoryId);
      }
      if (
        matched.categoryId &&
        matched.categoryId !== matched.parentCategoryId
      ) {
        setSelectedSubcategoryId(matched.categoryId);
      }
    }
  }, [initialCourseName, subjects]);

  const parentCategories = useMemo(
    () => categories.filter((c) => !c.parentId),
    [categories],
  );

  const subcategories = useMemo(() => {
    if (selectedParentId === "ALL") {
      return categories.filter((c) => Boolean(c.parentId));
    }
    return categories.filter((c) => c.parentId === selectedParentId);
  }, [categories, selectedParentId]);

  const filteredSubjects = useMemo(() => {
    return subjects.filter((s) => {
      if (
        selectedSubcategoryId !== "ALL" &&
        s.categoryId !== selectedSubcategoryId
      ) {
        return false;
      }
      if (
        selectedParentId !== "ALL" &&
        s.parentCategoryId !== selectedParentId &&
        s.categoryId !== selectedParentId
      ) {
        return false;
      }
      return true;
    });
  }, [subjects, selectedParentId, selectedSubcategoryId]);

  const selectedSubject = useMemo(
    () =>
      subjects.find(
        (s) => s.name.trim().toLowerCase() === courseName.trim().toLowerCase(),
      ) ?? null,
    [subjects, courseName],
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSubmit({
      title,
      courseName,
      durationMinutes,
      maxStrikes,
      activeToken,
      timeOpen: new Date(timeOpen).toISOString(),
      timeClose: new Date(timeClose).toISOString(),
      sebRequired: false,
    });
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="flex flex-col gap-6 p-6 sm:p-8 rounded-3xl bg-white border border-slate-200 shadow-xs"
    >
      <div>
        <h2 className="text-lg font-bold text-slate-900">
          Buat Quiz / Naskah Ujian (Alur Moodle)
        </h2>
        <p className="text-xs text-slate-500">
          Alur Moodle:{" "}
          <strong className="text-slate-700">
            Course Category (Induk) -&gt; Subcategory -&gt; Course (Course ID)
            -&gt; Quiz
          </strong>
        </p>
      </div>

      {subjects.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-2xl border border-slate-200 bg-slate-50/70 p-4">
          <SelectField
            label="1. Course Category (Induk)"
            value={selectedParentId}
            onChange={(e) => {
              setSelectedParentId(e.target.value);
              setSelectedSubcategoryId("ALL");
            }}
            size="sm"
          >
            <option value="ALL">Semua Kategori Induk</option>
            {parentCategories.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.name}
                {cat.isVisible ? "" : " (Hide)"}
              </option>
            ))}
          </SelectField>

          <SelectField
            label="2. Subcategory"
            value={selectedSubcategoryId}
            onChange={(e) => setSelectedSubcategoryId(e.target.value)}
            size="sm"
          >
            <option value="ALL">Semua Subcategory</option>
            {subcategories.map((sub) => (
              <option key={sub.id} value={sub.id}>
                {sub.parentName ? `${sub.parentName} > ` : ""}
                {sub.name}
                {sub.isVisible ? "" : " (Hide)"}
              </option>
            ))}
          </SelectField>

          <div className="sm:col-span-2">
            <SelectField
              label="3. Pilih Course (Nama & Course ID) *"
              value={courseName}
              onChange={(e) => setCourseName(e.target.value)}
              size="sm"
            >
              <option value="">-- Pilih Course Moodle --</option>
              {filteredSubjects.map((sub) => (
                <option key={sub.id} value={sub.name}>
                  {sub.name}
                  {sub.courseIdNumber ? ` (ID: ${sub.courseIdNumber})` : ""}
                  {sub.effectiveVisible ? "" : " [Hide dari Siswa]"}
                </option>
              ))}
            </SelectField>
          </div>

          {selectedSubject && !selectedSubject.effectiveVisible && (
            <div className="sm:col-span-2 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
              <EyeOff className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
              <span>
                <strong>Status Hide Aktif:</strong> Subcategory atau Course{" "}
                <strong>{selectedSubject.name}</strong> sedang disembunyikan.
                Quiz ini tetap tampil untuk Admin &amp; Guru, dan baru muncul
                bagi Siswa setelah Subcategory &amp; Course di-Unhide.
              </span>
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="sm:col-span-2">
          <TextField
            id="exam-title"
            label="4. Nama / Judul Quiz Ujian (Wajib)"
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Contoh: Quiz PAS Ganjil"
            size="sm"
          />
        </div>

        <TextField
          id="course-name"
          label="Mata Pelajaran / Course Name *"
          type="text"
          required
          value={courseName}
          onChange={(e) => setCourseName(e.target.value)}
          placeholder="Contoh: Matematika"
          size="sm"
        />

        <TextField
          id="duration-mins"
          label="Durasi Pengerjaan (Menit)"
          type="number"
          min={10}
          max={360}
          value={durationMinutes}
          onChange={(e) => setDurationMinutes(Number(e.target.value))}
          leftIcon={Clock}
          size="sm"
        />
      </div>

      <div className="pt-4 border-t border-slate-100">
        <h2 className="text-sm font-bold text-slate-900 mb-1">
          Token &amp; Kebijakan Keamanan Ujian
        </h2>
        <p className="text-xs text-slate-500 mb-4">
          Konfigurasi token proyektor dan batas toleransi pelanggaran
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <TextField
            id="exam-token"
            label="Token Awal 6-Digit (Wajib)"
            type="text"
            required
            maxLengthValue={10}
            placeholder="Contoh: AKSA88"
            value={activeToken}
            onChange={(e) => setActiveToken(e.target.value.toUpperCase())}
            leftIcon={KeyRound}
            size="sm"
            className="font-mono font-bold tracking-widest text-[#0d2b5c] uppercase"
          />

          <TextField
            id="max-strikes"
            label="Batas Maksimal Strike Pelanggaran"
            type="number"
            min={1}
            max={10}
            value={maxStrikes}
            onChange={(e) => setMaxStrikes(Number(e.target.value))}
            leftIcon={ShieldAlert}
            size="sm"
          />

          <TextField
            id="time-open"
            label="Waktu Mulai Buka Ujian"
            type="datetime-local"
            required
            value={timeOpen}
            onChange={(e) => setTimeOpen(e.target.value)}
            size="sm"
          />

          <TextField
            id="time-close"
            label="Waktu Selesai / Tutup Ujian"
            type="datetime-local"
            required
            value={timeClose}
            onChange={(e) => setTimeClose(e.target.value)}
            size="sm"
          />
        </div>
      </div>

      {error && <p className="text-xs font-semibold text-rose-600">{error}</p>}

      <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
        <Button
          type="button"
          variant="outline"
          color="secondary"
          onClick={onCancel}
        >
          Batal
        </Button>
        <Button
          type="submit"
          variant="filled"
          color="primary"
          loading={isLoading}
        >
          Simpan &amp; Lanjutkan ke Penugasan Kelas
        </Button>
      </div>
    </form>
  );
};

export default CreateExamForm;
