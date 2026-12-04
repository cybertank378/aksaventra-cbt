"use client";

import { ArrowLeft } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { type FC, useEffect } from "react";
import type { UserRole } from "@/libs/enums";
import { useExamManagementApi } from "@/modules/exams/presentation/useExamManagementApi";
import { useSubjectsApi } from "@/modules/subjects/presentation/useSubjectsApi";
import Button from "@/shared-ui/component/Button";
import CreateExamForm, {
  type CreateExamFormPayload,
} from "../organisms/CreateExamForm";

export interface CreateExamSectionProps {
  userRole?: UserRole;
}

export const CreateExamSection: FC<CreateExamSectionProps> = ({
  userRole: _userRole,
}) => {
  const router = useRouter();
  const searchParams = useSearchParams();
  const preselectedCourse = searchParams.get("course") || undefined;
  const { createSchedule, isLoading, error } = useExamManagementApi();
  const { subjects, categories, fetchSubjects } = useSubjectsApi();

  useEffect(() => {
    void fetchSubjects();
  }, [fetchSubjects]);

  const handleSubmit = async (payload: CreateExamFormPayload) => {
    const newExamId = await createSchedule(payload);
    if (newExamId) {
      router.replace(`/dashboard/exams/${newExamId}/assign-groups`);
    }
  };

  const handleBack = () => {
    router.replace("/dashboard/exams");
  };

  return (
    <div className="flex flex-col gap-6 max-w-4xl mx-auto w-full">
      <div className="flex items-center justify-between">
        <Button
          type="button"
          variant="outline"
          color="secondary"
          size="sm"
          leftIcon={ArrowLeft}
          onClick={handleBack}
        >
          Kembali
        </Button>
      </div>

      <CreateExamForm
        isLoading={isLoading}
        error={error}
        categories={categories}
        subjects={subjects}
        initialCourseName={preselectedCourse}
        onSubmit={handleSubmit}
        onCancel={handleBack}
      />
    </div>
  );
};

export default CreateExamSection;
