"use client";

import { type FC, useEffect, useState } from "react";
import type {
  CourseCategoryDTO,
  CreateCourseCategoryInputDTO,
} from "@/modules/subjects/domain/dto/SubjectDTO";
import Button from "@/shared-ui/component/Button";
import Modal from "@/shared-ui/component/Modal";
import SelectField from "@/shared-ui/component/SelectField";
import TextField from "@/shared-ui/component/TextField";

export interface CategoryModalProps {
  open: boolean;
  mode: "parent" | "subcategory";
  parentCategories: CourseCategoryDTO[];
  defaultParentId?: string | null;
  onClose: () => void;
  onSubmit: (data: CreateCourseCategoryInputDTO) => Promise<boolean>;
}

export const CategoryModal: FC<CategoryModalProps> = ({
  open,
  mode,
  parentCategories,
  defaultParentId,
  onClose,
  onSubmit,
}) => {
  const [name, setName] = useState("");
  const [idNumber, setIdNumber] = useState("");
  const [parentId, setParentId] = useState<string>("");
  const [isVisible, setIsVisible] = useState(true);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName("");
    setIdNumber("");
    setIsVisible(true);
    setError(null);
    if (mode === "subcategory") {
      setParentId(defaultParentId || parentCategories[0]?.id || "");
    } else {
      setParentId("");
    }
  }, [open, mode, defaultParentId, parentCategories]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError(
        mode === "subcategory"
          ? "Nama subkategori wajib diisi"
          : "Nama kategori induk wajib diisi",
      );
      return;
    }
    if (mode === "subcategory" && !parentId) {
      setError("Pilih Course Category (Induk) terlebih dahulu");
      return;
    }

    setIsLoading(true);
    setError(null);
    try {
      const ok = await onSubmit({
        name: name.trim(),
        idNumber: idNumber.trim() || undefined,
        parentId: mode === "subcategory" ? parentId : null,
        isVisible,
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
      title={
        mode === "subcategory"
          ? "Tambah Subcategory (Moodle Flow)"
          : "Tambah Course Category Induk"
      }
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

        {mode === "subcategory" && (
          <SelectField
            label="Course Category (Induk) *"
            value={parentId}
            onChange={(e) => setParentId(e.target.value)}
            size="sm"
          >
            <option value="">-- Pilih Kategori Induk --</option>
            {parentCategories.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.name}
                {cat.isVisible ? "" : " (Tersembunyi)"}
              </option>
            ))}
          </SelectField>
        )}

        <TextField
          label={
            mode === "subcategory"
              ? "Nama Subcategory *"
              : "Nama Course Category (Induk) *"
          }
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={
            mode === "subcategory"
              ? "Contoh: Kelas 9"
              : "Contoh: Tahun Ajaran 2026/2027"
          }
          required
        />

        <TextField
          label="ID Kategori (Opsional)"
          value={idNumber}
          onChange={(e) => setIdNumber(e.target.value)}
          placeholder={
            mode === "subcategory" ? "Contoh: KLS-9" : "Contoh: TA-2026"
          }
        />

        <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5 text-xs text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={isVisible}
            onChange={(e) => setIsVisible(e.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#0097a7] focus:ring-[#0097a7]"
          />
          <span>
            <strong className="block text-slate-800">
              {isVisible
                ? "Unhide (Tampil untuk Siswa)"
                : "Hide (Sembunyikan dari Siswa)"}
            </strong>
            <span className="text-[11px] text-slate-500">
              Jika Hide, seluruh Course ID di bawah{" "}
              {mode === "subcategory" ? "subkategori" : "kategori"} ini
              disembunyikan untuk Siswa, sementara Admin &amp; Guru tetap dapat
              melihatnya.
            </span>
          </span>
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
            Simpan {mode === "subcategory" ? "Subcategory" : "Kategori Induk"}
          </Button>
        </div>
      </form>
    </Modal>
  );
};

export default CategoryModal;
