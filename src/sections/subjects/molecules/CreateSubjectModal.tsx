"use client";

import { type FC, useEffect, useMemo, useState } from "react";
import type {
  CourseCategoryDTO,
  CreateSubjectInputDTO,
} from "@/modules/subjects/domain/dto/SubjectDTO";
import Button from "@/shared-ui/component/Button";
import Modal from "@/shared-ui/component/Modal";
import SelectField from "@/shared-ui/component/SelectField";
import TextField from "@/shared-ui/component/TextField";

export interface CreateSubjectModalProps {
  open: boolean;
  categories?: CourseCategoryDTO[];
  defaultCategoryId?: string | null;
  onClose: () => void;
  onSubmit: (data: CreateSubjectInputDTO) => Promise<boolean>;
}

export const CreateSubjectModal: FC<CreateSubjectModalProps> = ({
  open,
  categories = [],
  defaultCategoryId,
  onClose,
  onSubmit,
}) => {
  const [selectedParentId, setSelectedParentId] = useState("");
  const [selectedSubcategoryId, setSelectedSubcategoryId] = useState("");
  const [customParentName, setCustomParentName] = useState("");
  const [customSubcategoryName, setCustomSubcategoryName] = useState("");
  const [name, setName] = useState("");
  const [courseIdNumber, setCourseIdNumber] = useState("");
  const [shortName, setShortName] = useState("");
  const [description, setDescription] = useState("");
  const [isVisible, setIsVisible] = useState(true);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parentCategories = useMemo(
    () => categories.filter((c) => !c.parentId),
    [categories],
  );

  const subcategoriesForParent = useMemo(
    () =>
      selectedParentId
        ? categories.filter((c) => c.parentId === selectedParentId)
        : [],
    [categories, selectedParentId],
  );

  const activeCategoryObj = useMemo(() => {
    const id = selectedSubcategoryId || selectedParentId;
    return categories.find((c) => c.id === id) ?? null;
  }, [categories, selectedParentId, selectedSubcategoryId]);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (defaultCategoryId) {
      const target = categories.find((c) => c.id === defaultCategoryId);
      if (target?.parentId) {
        setSelectedParentId(target.parentId);
        setSelectedSubcategoryId(target.id);
      } else if (target) {
        setSelectedParentId(target.id);
        setSelectedSubcategoryId("");
      }
    } else if (parentCategories.length > 0 && !selectedParentId) {
      setSelectedParentId(parentCategories[0].id);
    }
  }, [open, defaultCategoryId, categories, parentCategories, selectedParentId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("Nama course / mata pelajaran wajib diisi");
      return;
    }

    const resolvedCategoryId =
      selectedSubcategoryId || selectedParentId || null;
    setIsLoading(true);
    setError(null);
    try {
      const ok = await onSubmit({
        name: name.trim(),
        courseIdNumber: courseIdNumber.trim() || undefined,
        shortName: shortName.trim() || courseIdNumber.trim() || undefined,
        description: description.trim() || undefined,
        isVisible,
        ...(resolvedCategoryId
          ? { categoryId: resolvedCategoryId }
          : {
              parentCategoryName: customParentName.trim() || undefined,
              subcategoryName: customSubcategoryName.trim() || undefined,
            }),
      });
      if (ok) {
        setName("");
        setCourseIdNumber("");
        setShortName("");
        setDescription("");
        setCustomParentName("");
        setCustomSubcategoryName("");
        setIsVisible(true);
        onClose();
      }
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Tambah Course / Mata Pelajaran"
      size="md"
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-4 py-1">
        <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
          Alur Moodle:{" "}
          <strong>
            Course Category (Induk) -&gt; Subcategory -&gt; Course (Course ID)
            -&gt; Quiz
          </strong>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-semibold">
            {error}
          </div>
        )}

        {parentCategories.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <SelectField
              label="1. Course Category (Induk)"
              value={selectedParentId}
              onChange={(e) => {
                setSelectedParentId(e.target.value);
                setSelectedSubcategoryId("");
              }}
              size="sm"
            >
              <option value="">-- Tanpa Kategori Induk --</option>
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
              disabled={!selectedParentId}
              size="sm"
            >
              <option value="">-- Pilih Subcategory (Opsional) --</option>
              {subcategoriesForParent.map((sub) => (
                <option key={sub.id} value={sub.id}>
                  {sub.name}
                  {sub.isVisible ? "" : " (Hide)"}
                </option>
              ))}
            </SelectField>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <TextField
              label="1. Course Category (Induk)"
              value={customParentName}
              onChange={(e) => setCustomParentName(e.target.value)}
              placeholder="Contoh: Tahun Ajaran 2026/2027"
            />
            <TextField
              label="2. Subcategory"
              value={customSubcategoryName}
              onChange={(e) => setCustomSubcategoryName(e.target.value)}
              placeholder="Contoh: Kelas 9"
            />
          </div>
        )}

        {activeCategoryObj && !activeCategoryObj.effectiveVisible && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-medium text-amber-900">
            Subkategori / Kategori <strong>{activeCategoryObj.name}</strong>{" "}
            sedang berstatus <strong>Hide</strong>. Course ini tetap tampil
            untuk Admin &amp; Guru, dan baru muncul untuk Siswa setelah
            Subkategori di-Unhide.
          </div>
        )}

        <TextField
          label="3. Nama Course / Mata Pelajaran *"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Contoh: Matematika"
          required
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <TextField
            label="Course ID (ID Number)"
            value={courseIdNumber}
            onChange={(e) => setCourseIdNumber(e.target.value)}
            placeholder="Contoh: MTK-9"
          />
          <TextField
            label="Kode Singkat (Short Name)"
            value={shortName}
            onChange={(e) => setShortName(e.target.value)}
            placeholder="Contoh: MTK-9"
          />
        </div>

        <TextField
          label="Deskripsi"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Ringkasan silabus atau keterangan course..."
        />

        <label className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5 text-xs font-medium text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={isVisible}
            onChange={(e) => setIsVisible(e.target.checked)}
            className="h-4 w-4 rounded border-slate-300 text-[#0097a7] focus:ring-[#0097a7]"
          />
          <span>Tampilkan course di Moodle &amp; CBT (Unhide / Visible)</span>
        </label>

        <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            Batal
          </Button>
          <Button
            type="submit"
            variant="filled"
            color="primary"
            size="sm"
            loading={isLoading}
          >
            Simpan Course
          </Button>
        </div>
      </form>
    </Modal>
  );
};

export default CreateSubjectModal;
