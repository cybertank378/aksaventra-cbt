import "dotenv/config";
import { z } from "zod";

export type DatabaseProvider = "postgresql" | "mariadb" | "mysql";

export const envSchema = z
  .object({
    DATABASE_URL: z
      .string({ message: "DATABASE_URL is required" })
      .min(1, { message: "DATABASE_URL is required" }),
    DATABASE_URL_PG: z.string().optional(),
    DATABASE_URL_MARIADB: z.string().optional(),
    DATABASE_PROVIDER: z.enum(["postgresql", "mariadb", "mysql"]).optional(),
    CBT_JWT_SECRET: z
      .string({ message: "CBT_JWT_SECRET is required" })
      .min(1, { message: "CBT_JWT_SECRET is required" }),
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
  })
  .transform((data) => {
    const lowerUrl = data.DATABASE_URL.trim().toLowerCase();
    const isUrlMaria =
      lowerUrl.startsWith("mysql:") || lowerUrl.startsWith("mariadb:");
    const isUrlPg =
      lowerUrl.startsWith("postgres:") || lowerUrl.startsWith("postgresql:");

    let resolvedProvider: DatabaseProvider =
      data.DATABASE_PROVIDER ?? (isUrlMaria ? "mariadb" : "postgresql");
    let resolvedUrl = data.DATABASE_URL.trim();

    // Reconcile provider and URL using explicit DATABASE_URL_PG / DATABASE_URL_MARIADB when available
    if (resolvedProvider === "postgresql" && isUrlMaria) {
      const pgFallback = data.DATABASE_URL_PG?.trim();
      if (
        pgFallback &&
        (pgFallback.toLowerCase().startsWith("postgres:") ||
          pgFallback.toLowerCase().startsWith("postgresql:"))
      ) {
        resolvedUrl = pgFallback;
      } else {
        resolvedProvider = "mariadb";
      }
    } else if (
      (resolvedProvider === "mariadb" || resolvedProvider === "mysql") &&
      isUrlPg
    ) {
      const mariaFallback = data.DATABASE_URL_MARIADB?.trim();
      if (
        mariaFallback &&
        (mariaFallback.toLowerCase().startsWith("mysql:") ||
          mariaFallback.toLowerCase().startsWith("mariadb:"))
      ) {
        resolvedUrl = mariaFallback;
      } else {
        resolvedProvider = "postgresql";
      }
    }

    return {
      ...data,
      DATABASE_URL: resolvedUrl,
      DATABASE_PROVIDER: resolvedProvider,
    };
  });

export type Env = z.infer<typeof envSchema>;

export function validateEnv(input: Record<string, unknown> = process.env): Env {
  const parsed = envSchema.safeParse(input);

  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `[${issue.path.join(".")}]: ${issue.message}`)
      .join("; ");
    throw new Error(`Environment validation failed: ${issues}`);
  }

  return parsed.data;
}

export const env: Env = validateEnv();
