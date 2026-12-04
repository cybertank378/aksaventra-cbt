import type { NextRequest } from "next/server";
import { subjectsController } from "../../_factory";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await context.params;
  return await subjectsController.updateCategory(id, request);
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await context.params;
  return await subjectsController.deleteCategory(id, request);
}
