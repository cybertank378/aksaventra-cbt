export interface CourseCategoryDTO {
  id: string;
  moodleCategoryId?: number | null;
  name: string;
  idNumber?: string | null;
  parentId?: string | null;
  parentName?: string | null;
  parentVisible?: boolean;
  depth: number;
  isVisible: boolean;
  effectiveVisible: boolean;
  sortOrder: number;
  courseCount: number;
  subcategoryCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateCourseCategoryInputDTO {
  name: string;
  idNumber?: string;
  parentId?: string | null;
  isVisible?: boolean;
}

export interface UpdateCourseCategoryInputDTO {
  name?: string;
  idNumber?: string | null;
  parentId?: string | null;
  isVisible?: boolean;
}

export interface SubjectDTO {
  id: string;
  moodleCourseId?: number | null;
  courseIdNumber?: string | null;
  name: string;
  shortName?: string | null;
  description?: string | null;
  isVisible: boolean;
  effectiveVisible: boolean;
  categoryId?: string | null;
  categoryName?: string | null;
  categoryVisible?: boolean;
  parentCategoryId?: string | null;
  parentCategoryName?: string | null;
  parentCategoryVisible?: boolean;
  questionCount: number;
  examCount: number;
  gradeLevels: string[];
  createdAt: string;
  updatedAt: string;
}

export interface SubjectDetailDTO extends SubjectDTO {
  questions: Array<{
    id: string;
    code: string;
    gradeLevel: string;
    type: string;
    points: number;
  }>;
  exams: Array<{
    id: string;
    title: string;
    durationSeconds: number;
    timeOpen: string;
  }>;
}

export interface CreateSubjectInputDTO {
  name: string;
  courseIdNumber?: string;
  shortName?: string;
  description?: string;
  isVisible?: boolean;
  categoryId?: string | null;
  parentCategoryName?: string;
  subcategoryName?: string;
}

export interface UpdateSubjectInputDTO {
  name?: string;
  courseIdNumber?: string | null;
  shortName?: string | null;
  description?: string | null;
  isVisible?: boolean;
  categoryId?: string | null;
}
