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
import { ManageSubjectsUseCase } from "../usecases/ManageSubjectsUseCase";

export class SubjectsService {
  private readonly manageSubjectsUseCase: ManageSubjectsUseCase;

  constructor(subjectsRepo: SubjectsRepositoryInterface) {
    this.manageSubjectsUseCase = new ManageSubjectsUseCase(subjectsRepo);
  }

  async getAllNames(options?: SubjectQueryOptions): Promise<string[]> {
    return await this.manageSubjectsUseCase.getAllNames(options);
  }

  async getAllDetailed(options?: SubjectQueryOptions): Promise<SubjectDTO[]> {
    return await this.manageSubjectsUseCase.getAllDetailed(options);
  }

  async getById(id: string): Promise<SubjectDetailDTO | null> {
    return await this.manageSubjectsUseCase.getById(id);
  }

  async create(input: CreateSubjectInputDTO): Promise<SubjectDTO> {
    return await this.manageSubjectsUseCase.create(input);
  }

  async update(
    id: string,
    input: UpdateSubjectInputDTO,
  ): Promise<SubjectDTO | null> {
    return await this.manageSubjectsUseCase.update(id, input);
  }

  async delete(id: string): Promise<boolean> {
    return await this.manageSubjectsUseCase.delete(id);
  }

  async getAllCategories(
    options?: SubjectQueryOptions,
  ): Promise<CourseCategoryDTO[]> {
    return await this.manageSubjectsUseCase.getAllCategories(options);
  }

  async createCategory(
    input: CreateCourseCategoryInputDTO,
  ): Promise<CourseCategoryDTO> {
    return await this.manageSubjectsUseCase.createCategory(input);
  }

  async updateCategory(
    id: string,
    input: UpdateCourseCategoryInputDTO,
  ): Promise<CourseCategoryDTO | null> {
    return await this.manageSubjectsUseCase.updateCategory(id, input);
  }

  async deleteCategory(id: string): Promise<boolean> {
    return await this.manageSubjectsUseCase.deleteCategory(id);
  }
}
