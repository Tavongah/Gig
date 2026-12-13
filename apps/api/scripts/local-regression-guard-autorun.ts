/**
 * Side-effect import for regression scripts that open Prisma.
 * Loads local env files without overriding an explicit DATABASE_URL, then refuses
 * every target except 127.0.0.1:55432/duts_gig_dev before application modules connect.
 */
import { config as loadEnv } from "dotenv";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assertLocalRegressionDatabase } from "./local-regression-guard.js";

const here = dirname(fileURLToPath(import.meta.url));
loadEnv({ path: resolve(here, "../../../.env") });
loadEnv({ path: resolve(here, "../.env") });
assertLocalRegressionDatabase();
