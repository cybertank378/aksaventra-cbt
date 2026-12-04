import { describe, expect, it } from "vitest";
import { validateEnv } from "@/core/env";
import { updateEnvContentForDbMode } from "../../../scripts/switch-db-mode.mjs";

describe("Dynamic Database Mode Switching (MariaDB <-> PostgreSQL)", () => {
  it("switches .env from MariaDB to PostgreSQL while preserving DATABASE_URL_MARIADB", () => {
    const initialEnv = [
      'DATABASE_PROVIDER="mariadb"',
      'DATABASE_URL="mysql://root:pass@localhost:3306/aksaventra_cbt"',
      'DATABASE_URL_PG="postgresql://postgres:pgpass@localhost:5432/aksaventra_cbt?schema=public"',
      'CBT_JWT_SECRET="secret_123456789012345678901234567890"',
    ].join("\n");

    const pgResult = updateEnvContentForDbMode(initialEnv, "postgresql");
    expect(pgResult.mode).toBe("postgresql");
    expect(pgResult.warnings).toEqual([]);
    expect(pgResult.content).toContain('DATABASE_PROVIDER="postgresql"');
    expect(pgResult.content).toContain(
      'DATABASE_URL="postgresql://postgres:pgpass@localhost:5432/aksaventra_cbt?schema=public"',
    );
    expect(pgResult.content).toContain(
      'DATABASE_URL_MARIADB="mysql://root:pass@localhost:3306/aksaventra_cbt"',
    );

    // Switching back to MariaDB restores the preserved MariaDB URL cleanly
    const mariaResult = updateEnvContentForDbMode(pgResult.content, "mariadb");
    expect(mariaResult.mode).toBe("mariadb");
    expect(mariaResult.warnings).toEqual([]);
    expect(mariaResult.content).toContain('DATABASE_PROVIDER="mariadb"');
    expect(mariaResult.content).toContain(
      'DATABASE_URL="mysql://root:pass@localhost:3306/aksaventra_cbt"',
    );
    expect(mariaResult.content).toContain(
      'DATABASE_URL_PG="postgresql://postgres:pgpass@localhost:5432/aksaventra_cbt?schema=public"',
    );
  });

  it("warns cleanly when switching to PostgreSQL without DATABASE_URL_PG configured", () => {
    const mariaOnlyEnv = [
      'DATABASE_PROVIDER="mariadb"',
      'DATABASE_URL="mysql://root:pass@localhost:3306/aksaventra_cbt"',
    ].join("\n");

    const res = updateEnvContentForDbMode(mariaOnlyEnv, "postgresql");
    expect(res.mode).toBe("postgresql");
    expect(res.content).toContain('DATABASE_PROVIDER="postgresql"');
    expect(res.content).toContain(
      'DATABASE_URL_MARIADB="mysql://root:pass@localhost:3306/aksaventra_cbt"',
    );
    expect(res.warnings.length).toBe(1);
    expect(res.warnings[0]).toContain("postgresql://");
  });

  it("reconciles DATABASE_PROVIDER and DATABASE_URL via validateEnv across both modes", () => {
    const pgResolved = validateEnv({
      DATABASE_PROVIDER: "postgresql",
      DATABASE_URL: "mysql://root:pass@localhost:3306/aksaventra_cbt",
      DATABASE_URL_PG:
        "postgresql://postgres:pass@localhost:5432/aksaventra_cbt",
      CBT_JWT_SECRET: "test_secret_1234567890",
      NODE_ENV: "test",
    });
    expect(pgResolved.DATABASE_PROVIDER).toBe("postgresql");
    expect(pgResolved.DATABASE_URL).toBe(
      "postgresql://postgres:pass@localhost:5432/aksaventra_cbt",
    );

    const mariaResolved = validateEnv({
      DATABASE_PROVIDER: "mariadb",
      DATABASE_URL: "postgresql://postgres:pass@localhost:5432/aksaventra_cbt",
      DATABASE_URL_MARIADB: "mysql://root:pass@localhost:3306/aksaventra_cbt",
      CBT_JWT_SECRET: "test_secret_1234567890",
      NODE_ENV: "test",
    });
    expect(mariaResolved.DATABASE_PROVIDER).toBe("mariadb");
    expect(mariaResolved.DATABASE_URL).toBe(
      "mysql://root:pass@localhost:3306/aksaventra_cbt",
    );

    const inferredMaria = validateEnv({
      DATABASE_URL: "mariadb://cbt:pass@127.0.0.1:3306/aksaventra_cbt",
      CBT_JWT_SECRET: "test_secret_1234567890",
      NODE_ENV: "test",
    });
    expect(inferredMaria.DATABASE_PROVIDER).toBe("mariadb");
  });
});
