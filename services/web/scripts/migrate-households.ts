/**
 * Give households made before groups existed a group, a household space, and
 * records for their recipe box and collections. What it does, and how it picks up
 * after a failure: `src/server/household/migrate.ts`.
 *
 *   pnpm --filter @buttery/web migrate:households --dry-run
 *   pnpm --filter @buttery/web migrate:households
 *   pnpm --filter @buttery/web migrate:households --household <id>
 *
 * Exits 0 when nothing failed, even if households were skipped or members are
 * waiting: those need a person to sign in, not another try. Exits 1 when any
 * household failed. Safe to run again either way.
 *
 * It creates accounts on the group host, so it refuses a database or host that is
 * not on this machine unless given `--allow-remote`.
 */
import { parseArgs } from "node:util";
import { runnerImport } from "vite";

try {
  process.loadEnvFile();
} catch {
  // No .env file present — rely on the ambient environment.
}

type Migration = typeof import("../src/server/household/migrate.ts");
type HouseholdReport = Awaited<ReturnType<Migration["migrateHouseholds"]>>[number];

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

async function main(): Promise<number> {
  const { values: flags } = parseArgs({
    options: { "dry-run": { type: "boolean", default: false }, household: { type: "string" }, "allow-remote": { type: "boolean", default: false } },
  });
  const dryRun = flags["dry-run"];

  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set (expected services/web/.env).");
  const targets = [process.env.DATABASE_URL, process.env.GROUP_HOST_URL, process.env.BETTER_AUTH_URL].flatMap((url) => (url ? [new URL(url).hostname] : []));
  const remote = targets.filter((host) => !LOCAL_HOSTS.has(host));
  if (remote.length > 0 && !flags["allow-remote"]) throw new Error(`Refusing to run against ${remote.join(", ")}. Pass --allow-remote if you mean to.`);

  // The app's modules resolve as Vite resolves them, and read the environment as they load.
  const { module } = await runnerImport<Migration>("./src/server/household/migrate.ts", { configFile: false, logLevel: "warn" });

  console.log(dryRun ? "DRY RUN: nothing is written, and no server is asked." : "Migrating households.");
  const reports = await module.migrateHouseholds({ dryRun, householdId: flags.household, print: (line) => console.log(line) });
  summarise(reports, dryRun);
  return reports.some((report) => report.outcome === "failed") ? 1 : 0;
}

function summarise(reports: readonly HouseholdReport[], dryRun: boolean): void {
  const count = (outcome: HouseholdReport["outcome"]) => reports.filter((report) => report.outcome === outcome).length;
  const waiting = reports.reduce((n, report) => n + report.waiting.length, 0);
  console.log(`\nSummary: ${reports.length} household(s)`);
  console.log(`  ${dryRun ? "to migrate or finish" : "migrated or finished"}: ${count("finished")}`);
  console.log(`  nothing to do: ${count("unchanged")}`);
  console.log(`  skipped, an owner has to act: ${count("skipped")}`);
  console.log(`  failed: ${count("failed")}`);
  console.log(`  members ${dryRun ? "who would wait" : "waiting"} to sign in again: ${waiting}`);
}

let code = 1;
try {
  code = await main();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
}
// The connection pool would hold the process open.
process.exit(code);
