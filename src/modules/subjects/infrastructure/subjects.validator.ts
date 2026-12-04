import { z } from "zod";

export const createCategorySchema = z.object({
  name: z.string().trim().min(1, "Nama kategori wajib diisi"),
  idNumber: z.string().trim().optional(),
  parentId: z.string().trim().nullable().optional(),
  isVisible: z.boolean().optional(),
});

export const updateCategorySchema = z.object({
  name: z.string().trim().min(1, "Nama kategori wajib diisi").optional(),
  idNumber: z.string().trim().nullable().optional(),
  parentId: z.string().trim().nullable().optional(),
  isVisible: z.boolean().optional(),
});

export const createSubjectSchema = z.object({
  name: z.string().trim().min(1, "Nama mata pelajaran wajib diisi"),
  courseIdNumber: z.string().trim().optional(),
  shortName: z.string().trim().optional(),
  description: z.string().trim().optional(),
  isVisible: z.boolean().optional(),
  categoryId: z.string().trim().nullable().optional(),
  parentCategoryName: z.string().trim().optional(),
  subcategoryName: z.string().trim().optional(),
});

export const updateSubjectSchema = z.object({
  name: z.string().trim().min(1, "Nama mata pelajaran wajib diisi").optional(),
  courseIdNumber: z.string().trim().nullable().optional(),
  shortName: z.string().trim().nullable().optional(),
  description: z.string().trim().nullable().optional(),
  isVisible: z.boolean().optional(),
  categoryId: z.string().trim().nullable().optional(),
});
