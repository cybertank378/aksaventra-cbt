import { type NextRequest, NextResponse } from "next/server";
import { BaseController } from "@/core/base/BaseController";
import { Result } from "@/core/base/Result";
import { handleZodError } from "@/core/errors/handleZodError";
import {
  requireRequestRole,
  verifyRequestSession,
} from "@/security/serverAuth";
import type { SubjectsService } from "../application/service/SubjectsService";
import {
  createCategorySchema,
  createSubjectSchema,
  updateCategorySchema,
  updateSubjectSchema,
} from "./subjects.validator";
import { getAssignedSubjectNamesForTeacher } from "./teacherSubjectScope";

const SUBJECT_MANAGER_ROLES = ["ADMIN", "TEACHER"] as const;

export class SubjectsController extends BaseController {
  constructor(private readonly subjectsService: SubjectsService) {
    super();
  }

  public async getSubjects(request?: NextRequest): Promise<NextResponse> {
    try {
      const session = request ? await verifyRequestSession(request) : null;
      // Students only see courses whose parent Category, Subcategory, and Course are all visible.
      // Admin & Teacher always see both hidden and visible courses.
      const onlyStudentVisible = session?.role === "STUDENT";
      const teacherAssignedSubjects =
        session?.role === "TEACHER"
          ? await getAssignedSubjectNamesForTeacher(session.userId)
          : null;
      const detailed = request?.nextUrl.searchParams.get("detailed") === "true";
      if (detailed) {
        const subjects = await this.subjectsService.getAllDetailed({
          onlyStudentVisible,
        });
        const scopedSubjects = teacherAssignedSubjects
          ? subjects.filter((s) =>
              teacherAssignedSubjects.has(s.name.trim().toLowerCase()),
            )
          : subjects;
        return NextResponse.json(
          { success: true, data: scopedSubjects },
          { headers: { "Cache-Control": "no-store" } },
        );
      }
      const names = await this.subjectsService.getAllNames({
        onlyStudentVisible,
      });
      const scopedNames = teacherAssignedSubjects
        ? names.filter((n) =>
            teacherAssignedSubjects.has(n.trim().toLowerCase()),
          )
        : names;
      return NextResponse.json(
        { success: true, data: scopedNames },
        { headers: { "Cache-Control": "no-store" } },
      );
    } catch (err: unknown) {
      return this.handleUnexpectedError(err);
    }
  }

  public async getCategories(request?: NextRequest): Promise<NextResponse> {
    try {
      const session = request ? await verifyRequestSession(request) : null;
      const onlyStudentVisible = session?.role === "STUDENT";
      const categories = await this.subjectsService.getAllCategories({
        onlyStudentVisible,
      });
      return NextResponse.json(
        { success: true, data: categories },
        { headers: { "Cache-Control": "no-store" } },
      );
    } catch (err: unknown) {
      return this.handleUnexpectedError(err);
    }
  }

  public async createCategory(request: NextRequest): Promise<NextResponse> {
    try {
      const { errorResponse } = await requireRequestRole(
        request,
        SUBJECT_MANAGER_ROLES,
      );
      if (errorResponse) {
        return errorResponse;
      }
      const body = await request.json();
      const parsed = createCategorySchema.safeParse(body);
      if (!parsed.success) {
        return this.handleResult(Result.fail(handleZodError(parsed.error)));
      }
      const created = await this.subjectsService.createCategory(parsed.data);
      return NextResponse.json(
        { success: true, data: created },
        { status: 201 },
      );
    } catch (err: unknown) {
      return this.handleUnexpectedError(err);
    }
  }

  public async updateCategory(
    id: string,
    request: NextRequest,
  ): Promise<NextResponse> {
    try {
      const { errorResponse } = await requireRequestRole(
        request,
        SUBJECT_MANAGER_ROLES,
      );
      if (errorResponse) {
        return errorResponse;
      }
      const body = await request.json();
      const parsed = updateCategorySchema.safeParse(body);
      if (!parsed.success) {
        return this.handleResult(Result.fail(handleZodError(parsed.error)));
      }
      const updated = await this.subjectsService.updateCategory(
        id,
        parsed.data,
      );
      if (!updated) {
        return NextResponse.json(
          {
            success: false,
            error: { message: "Kategori course tidak ditemukan" },
          },
          { status: 404 },
        );
      }
      return NextResponse.json({ success: true, data: updated });
    } catch (err: unknown) {
      return this.handleUnexpectedError(err);
    }
  }

  public async deleteCategory(
    id: string,
    request: NextRequest,
  ): Promise<NextResponse> {
    try {
      const { errorResponse } = await requireRequestRole(
        request,
        SUBJECT_MANAGER_ROLES,
      );
      if (errorResponse) {
        return errorResponse;
      }
      const deleted = await this.subjectsService.deleteCategory(id);
      if (!deleted) {
        return NextResponse.json(
          {
            success: false,
            error: { message: "Kategori course tidak ditemukan" },
          },
          { status: 404 },
        );
      }
      return NextResponse.json({ success: true, data: { id } });
    } catch (err: unknown) {
      return this.handleUnexpectedError(err);
    }
  }

  public async getSubjectById(id: string): Promise<NextResponse> {
    try {
      const subject = await this.subjectsService.getById(id);
      if (!subject) {
        return NextResponse.json(
          {
            success: false,
            error: { message: "Mata pelajaran tidak ditemukan" },
          },
          { status: 404 },
        );
      }
      return NextResponse.json(
        { success: true, data: subject },
        { headers: { "Cache-Control": "no-store" } },
      );
    } catch (err: unknown) {
      return this.handleUnexpectedError(err);
    }
  }

  public async createSubject(request: NextRequest): Promise<NextResponse> {
    try {
      const { errorResponse } = await requireRequestRole(
        request,
        SUBJECT_MANAGER_ROLES,
      );
      if (errorResponse) {
        return errorResponse;
      }
      const body = await request.json();
      const parsed = createSubjectSchema.safeParse(body);
      if (!parsed.success) {
        return this.handleResult(Result.fail(handleZodError(parsed.error)));
      }
      const created = await this.subjectsService.create(parsed.data);
      return NextResponse.json(
        { success: true, data: created },
        { status: 201 },
      );
    } catch (err: unknown) {
      return this.handleUnexpectedError(err);
    }
  }

  public async updateSubject(
    id: string,
    request: NextRequest,
  ): Promise<NextResponse> {
    try {
      const { errorResponse } = await requireRequestRole(
        request,
        SUBJECT_MANAGER_ROLES,
      );
      if (errorResponse) {
        return errorResponse;
      }
      const body = await request.json();
      const parsed = updateSubjectSchema.safeParse(body);
      if (!parsed.success) {
        return this.handleResult(Result.fail(handleZodError(parsed.error)));
      }
      const updated = await this.subjectsService.update(id, parsed.data);
      if (!updated) {
        return NextResponse.json(
          {
            success: false,
            error: { message: "Mata pelajaran tidak ditemukan" },
          },
          { status: 404 },
        );
      }
      return NextResponse.json({ success: true, data: updated });
    } catch (err: unknown) {
      return this.handleUnexpectedError(err);
    }
  }

  public async deleteSubject(
    id: string,
    request?: NextRequest,
  ): Promise<NextResponse> {
    try {
      if (request) {
        const { errorResponse } = await requireRequestRole(
          request,
          SUBJECT_MANAGER_ROLES,
        );
        if (errorResponse) {
          return errorResponse;
        }
      }
      const deleted = await this.subjectsService.delete(id);
      if (!deleted) {
        return NextResponse.json(
          {
            success: false,
            error: { message: "Mata pelajaran tidak ditemukan" },
          },
          { status: 404 },
        );
      }
      return NextResponse.json({ success: true, data: { id } });
    } catch (err: unknown) {
      return this.handleUnexpectedError(err);
    }
  }
}
