"use client";

import { type FC, useEffect, useMemo, useState } from "react";
import type {
  CourseCategoryDTO,
  SubjectDTO,
  UpdateSubjectInputDTO,
} from "@/modules/subjects/domain/dto/SubjectDTO";
import Button from "@/shared-ui/component/Button";
import Modal from "@/shared-ui/component/Modal";
import SelectField from "@/shared-ui/component/SelectField";
import TextField from "@/shared-ui/component/TextField";

export interface EditSubjectModalProps {
  open: boolean;
  subject: SubjectDTO | null;
  categories?: CourseCategoryDTO[];
  onClose: () => void;
  onSave: (id: string, data: UpdateSubjectInputDTO) => Promise<boolean>;
}

export const EditSubjectModal: FC<EditSubjectModalProps> = ({
  open,
  subject,
  categories = [],
  onClose,
  onSave,
}) => {
  const [selectedParentId, setSelectedParentId] = useState("");
  const [selectedSubcategoryId, setSelectedSubcategoryId] = useState("");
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

  useEffect(() => {
    if (subject) {
      setName(subject.name);
      setCourseIdNumber(subject.courseIdNumber || "");
      setShortName(subject.shortName || "");
      setDescription(subject.description || "");
      setIsVisible(subject.isVisible ?? true);
      if (subject.categoryId) {
        const cat = categories.find((c) => c.id === subject.categoryId);
        if (cat?.parentId) {
          setSelectedParentId(cat.parentId);
          setSelectedSubcategoryId(cat.id);
        } else if (cat) {
          setSelectedParentId(cat.id);
          setSelectedSubcategoryId("");
        } else {
          setSelectedParentId(subject.parentCategoryId || "");
          setSelectedSubcategoryId(
            subject.categoryId !== subject.parentCategoryId
              ? subject.categoryId
              : "",
          );
        }
      } else {
        setSelectedParentId("");
        setSelectedSubcategoryId("");
      }
      setError(null);
    }
  }, [subject, categories]);

  if (!subject) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("Nama course / mata pelajaran wajib diisi");
      return;
    }

    const nextCategoryId = selectedSubcategoryId || selectedParentId || null;

    setIsLoading(true);
    setError(null);
    try {
      const ok = await onSave(subject.id, {
        name: name.trim(),
        courseIdNumber: courseIdNumber.trim() || null,
        shortName: shortName.trim() || null,
        description: description.trim() || null,
        isVisible,
        categoryId: nextCategoryId,
      });
      if (ok) {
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
      title="Edit Course / Mata Pelajaran"
      size="md"
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-4 py-1">
        {error && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-semibold">
            {error}
          </div>
        )}

        {parentCategories.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <SelectField
              label="Course Category (Induk)"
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
              label="Subcategory"
              value={selectedSubcategoryId}
              onChange={(e) => setSelectedSubcategoryId(e.target.value)}
              disabled={!selectedParentId}
              size="sm"
            >
              <option value="">-- Pilih Subcategory --</option>
              {subcategoriesForParent.map((sub) => (
                <option key={sub.id} value={sub.id}>
                  {sub.name}
                  {sub.isVisible ? "" : " (Hide)"}
                </option>
              ))}
            </SelectField>
          </div>
        )}

        <TextField
          label="Nama Course / Mata Pelajaran *"
          value={name}
          onChange={(e) => setName(e.target.value)}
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
            Simpan Perubahan
          </Button>
        </div>
      </form>
    </Modal>
  );
};

export default EditSubjectModal;
