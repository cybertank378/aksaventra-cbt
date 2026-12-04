import type {
  CourseCategoryDTO,
  CreateCourseCategoryInputDTO,
  CreateSubjectInputDTO,
  SubjectDetailDTO,
  SubjectDTO,
  UpdateCourseCategoryInputDTO,
  UpdateSubjectInputDTO,
} from "../dto/SubjectDTO";

export interface SubjectQueryOptions {
  onlyStudentVisible?: boolean;
}

export interface SubjectsRepositoryInterface {
  getAllDetailed(options?: SubjectQueryOptions): Promise<SubjectDTO[]>;
  getAllNames(options?: SubjectQueryOptions): Promise<string[]>;
  getById(id: string): Promise<SubjectDetailDTO | null>;
  create(data: CreateSubjectInputDTO): Promise<SubjectDTO>;
  update(id: string, data: UpdateSubjectInputDTO): Promise<SubjectDTO | null>;
  delete(id: string): Promise<boolean>;

  getAllCategories(options?: SubjectQueryOptions): Promise<CourseCategoryDTO[]>;
  createCategory(
    data: CreateCourseCategoryInputDTO,
  ): Promise<CourseCategoryDTO>;
  updateCategory(
    id: string,
    data: UpdateCourseCategoryInputDTO,
  ): Promise<CourseCategoryDTO | null>;
  deleteCategory(id: string): Promise<boolean>;
}
