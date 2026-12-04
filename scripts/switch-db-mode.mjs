import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import dotenv from "dotenv";

export function isPostgresUrl(url = "") {
  const lower = String(url).trim().toLowerCase();
  return lower.startsWith("postgres://") || lower.startsWith("postgresql://");
}

export function isMariaUrl(url = "") {
  const lower = String(url).trim().toLowerCase();
  return lower.startsWith("mysql://") || lower.startsWith("mariadb://");
}

function upsertEnvLine(content, key, value) {
  const safeVal = `"${String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  const regex = new RegExp(`^${key}=.*$`, "m");
  if (regex.test(content)) {
    return content.replace(regex, `${key}=${safeVal}`);
  }
  const suffix = content.length > 0 && !content.endsWith("\n") ? "\n" : "";
  return `${content}${suffix}${key}=${safeVal}\n`;
}

/**
 * Computes updated .env contents when switching explicitly between MariaDB and PostgreSQL.
 * Preserves both connection URLs via DATABASE_URL_MARIADB and DATABASE_URL_PG so switching
 * back and forth never loses credentials.
 */
export function updateEnvContentForDbMode(rawContent, targetMode) {
  const normalizedMode =
    targetMode === "mariadb" || targetMode === "mysql"
      ? "mariadb"
      : "postgresql";
  const parsed = dotenv.parse(rawContent);
  const currentUrl = (parsed.DATABASE_URL || "").trim();
  const savedPgUrl = (parsed.DATABASE_URL_PG || "").trim();
  const savedMariaUrl = (parsed.DATABASE_URL_MARIADB || "").trim();

  let updated = rawContent;
  const warnings = [];

  if (normalizedMode === "postgresql") {
    if (isMariaUrl(currentUrl) && !savedMariaUrl) {
      updated = upsertEnvLine(updated, "DATABASE_URL_MARIADB", currentUrl);
    }
    updated = upsertEnvLine(updated, "DATABASE_PROVIDER", "postgresql");

    if (isPostgresUrl(savedPgUrl)) {
      updated = upsertEnvLine(updated, "DATABASE_URL", savedPgUrl);
    } else if (!isPostgresUrl(currentUrl)) {
      warnings.push(
        "DATABASE_URL saat ini masih memakai skema MariaDB/MySQL. Isi DATABASE_URL atau DATABASE_URL_PG dengan URL postgresql://... sebelum menjalankan aplikasi.",
      );
    }
  } else {
    if (isPostgresUrl(currentUrl) && !savedPgUrl) {
      updated = upsertEnvLine(updated, "DATABASE_URL_PG", currentUrl);
    }
    updated = upsertEnvLine(updated, "DATABASE_PROVIDER", "mariadb");

    if (isMariaUrl(savedMariaUrl)) {
      updated = upsertEnvLine(updated, "DATABASE_URL", savedMariaUrl);
    } else if (!isMariaUrl(currentUrl)) {
      warnings.push(
        "DATABASE_URL saat ini masih memakai skema PostgreSQL. Isi DATABASE_URL atau DATABASE_URL_MARIADB dengan URL mysql://... sebelum menjalankan aplikasi.",
      );
    }
  }

  return {
    content: updated,
    mode: normalizedMode,
    warnings,
  };
}

function runCli() {
  dotenv.config();

  const arg = process.argv[2]?.toLowerCase();
  let mode = arg;

  if (!mode) {
    const providerEnv = process.env.DATABASE_PROVIDER?.toLowerCase();
    const dbUrl = process.env.DATABASE_URL?.toLowerCase() ?? "";

    if (
      providerEnv === "mariadb" ||
      providerEnv === "mysql" ||
      isMariaUrl(dbUrl)
    ) {
      mode = "mariadb";
    } else {
      mode = "postgresql";
    }
  }

  const isMaria = mode === "mariadb" || mode === "mysql";
  const normalizedMode = isMaria ? "mariadb" : "postgresql";
  const sourceFile = isMaria
    ? path.resolve("prisma/schema.mariadb.prisma")
    : path.resolve("prisma/schema.postgresql.prisma");
  const targetFile = path.resolve("prisma/schema.prisma");

  fs.copyFileSync(sourceFile, targetFile);
  console.log(
    `[aksaventra-db] Prisma schema updated to ${normalizedMode.toUpperCase()} (source: ${path.basename(sourceFile)})`,
  );

  // Sync .env DATABASE_PROVIDER & DATABASE_URL only when explicitly invoked via db:mode:pg / db:mode:mariadb
  if (arg) {
    const envPath = path.resolve(".env");
    if (fs.existsSync(envPath)) {
      const rawEnv = fs.readFileSync(envPath, "utf8");
      const result = updateEnvContentForDbMode(rawEnv, normalizedMode);
      if (result.content !== rawEnv) {
        fs.writeFileSync(envPath, result.content, "utf8");
        console.log(
          `[aksaventra-db] .env updated for ${normalizedMode.toUpperCase()} mode (DATABASE_PROVIDER="${normalizedMode}").`,
        );
      }
      for (const warn of result.warnings) {
        console.warn(`[aksaventra-db] WARNING: ${warn}`);
      }
    }
  }

  try {
    console.log(
      `[aksaventra-db] Running prisma generate for ${normalizedMode}...`,
    );
    execSync("npx prisma generate", { stdio: "inherit" });
    console.log(
      `[aksaventra-db] Prisma client successfully generated for ${normalizedMode}.`,
    );
  } catch (error) {
    console.error("[aksaventra-db] Failed to generate Prisma Client:", error);
    process.exit(1);
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  runCli();
}
