import { prisma } from "@/libs/prisma";

/**
 * Resolves the normalized Set of Subject names assigned to a Teacher via SubjectTeacher.
 * Returns null when the teacher has no explicit SubjectTeacher assignments yet
 * (or if the SubjectTeacher table is not yet migrated) so legacy/unassigned setups keep working.
 */
export async function getAssignedSubjectNamesForTeacher(
  userId: string,
): Promise<Set<string> | null> {
  if (!userId || typeof prisma.subjectTeacher?.findMany !== "function") {
    return null;
  }

  try {
    const links = await prisma.subjectTeacher.findMany({
      where: { userId },
      include: {
        subject: {
          select: { name: true },
        },
      },
    });
    if (!Array.isArray(links) || links.length === 0) {
      return null;
    }

    const names = new Set<string>();
    for (const link of links) {
      const name = link.subject?.name?.trim().toLowerCase();
      if (name) {
        names.add(name);
      }
    }
    return names.size > 0 ? names : null;
  } catch {
    return null;
  }
}
