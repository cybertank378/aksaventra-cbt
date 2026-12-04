import type {
  CourseCategoryDTO,
  CreateCourseCategoryInputDTO,
  CreateSubjectInputDTO,
  SubjectDetailDTO,
  SubjectDTO,
  UpdateCourseCategoryInputDTO,
  UpdateSubjectInputDTO,
} from "../../domain/dto/SubjectDTO";
import type {
  SubjectQueryOptions,
  SubjectsRepositoryInterface,
} from "../../domain/interfaces/SubjectsRepositoryInterface";

export class ManageSubjectsUseCase {
  constructor(private readonly subjectsRepo: SubjectsRepositoryInterface) {}

  async getAllNames(options?: SubjectQueryOptions): Promise<string[]> {
    return await this.subjectsRepo.getAllNames(options);
  }

  async getAllDetailed(options?: SubjectQueryOptions): Promise<SubjectDTO[]> {
    return await this.subjectsRepo.getAllDetailed(options);
  }

  async getById(id: string): Promise<SubjectDetailDTO | null> {
    return await this.subjectsRepo.getById(id);
  }

  async create(input: CreateSubjectInputDTO): Promise<SubjectDTO> {
    if (!input.name || input.name.trim().length === 0) {
      throw new Error("Nama mata pelajaran wajib diisi");
    }
    return await this.subjectsRepo.create(input);
  }

  async update(
    id: string,
    input: UpdateSubjectInputDTO,
  ): Promise<SubjectDTO | null> {
    return await this.subjectsRepo.update(id, input);
  }

  async delete(id: string): Promise<boolean> {
    return await this.subjectsRepo.delete(id);
  }

  async getAllCategories(
    options?: SubjectQueryOptions,
  ): Promise<CourseCategoryDTO[]> {
    return await this.subjectsRepo.getAllCategories(options);
  }

  async createCategory(
    input: CreateCourseCategoryInputDTO,
  ): Promise<CourseCategoryDTO> {
    if (!input.name || input.name.trim().length === 0) {
      throw new Error("Nama kategori wajib diisi");
    }
    return await this.subjectsRepo.createCategory(input);
  }

  async updateCategory(
    id: string,
    input: UpdateCourseCategoryInputDTO,
  ): Promise<CourseCategoryDTO | null> {
    return await this.subjectsRepo.updateCategory(id, input);
  }

  async deleteCategory(id: string): Promise<boolean> {
    return await this.subjectsRepo.deleteCategory(id);
  }
}
