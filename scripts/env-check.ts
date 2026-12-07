import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  assessOperatorEnvironment,
  parseEnvFile,
  scanEnvFilesForKeys,
} from "./env-check-core";

/*
 * pnpm env:check [--file apps/web/.env.local]
 * pnpm env:check --all   (scan every .env* file in the repository root and
 *                          apps/web for signing keys; used by CI)
 *
 * Prints configuration readiness as status codes only. Never prints values,
 * URLs, hosts or secret lengths. Exit code 1 on any invalid/danger finding.
 */
const argv = process.argv.slice(2);
if (argv.includes("--all")) {
  const files: { file: string; text: string }[] = [];
  for (const dir of [".", "apps/web"]) {
    const names = (await readdir(dir, { withFileTypes: true }).catch(() => []))
      .filter((entry) => entry.isFile() && entry.name.startsWith(".env"))
      .map((entry) => entry.name)
      .sort();
    for (const name of names) {
      const file = join(dir, name);
      files.push({ file, text: await readFile(file, "utf8") });
    }
  }
  const findings = scanEnvFilesForKeys(files);
  for (const f of findings)
    console.log(`DANGER   ${f.file}: ${f.name}  ${f.reason}`);
  console.log(
    findings.length === 0
      ? `\nScanned ${files.length} env file(s): no signing keys or seed phrases. Values were not printed.`
      : `\n${findings.length} signing-material finding(s) in ${files.length} env file(s). Remove them; PrigenFi never needs a private key. Values were not printed.`,
  );
  process.exit(findings.length === 0 ? 0 : 1);
}
const fileIndex = argv.indexOf("--file");
let env: Record<string, string | undefined> = { ...process.env };
if (fileIndex !== -1) {
  const path = argv[fileIndex + 1];
  if (!path) throw new Error("--file requires a path");
  // File values override the shell for this check only; nothing is written.
  env = { ...env, ...parseEnvFile(await readFile(path, "utf8")) };
}
const checks = assessOperatorEnvironment(env);
const width = Math.max(...checks.map((c) => `${c.group}/${c.name}`.length));
for (const check of checks)
  console.log(
    `${check.status.toUpperCase().padEnd(8)} ${`${check.group}/${check.name}`.padEnd(width)}  ${check.detail}`,
  );
const failing = checks.filter(
  (c) => c.status === "invalid" || c.status === "danger",
);
console.log(
  failing.length === 0
    ? "\nNo invalid or dangerous configuration found. Values were not printed."
    : `\n${failing.length} configuration problem(s). Values were not printed.`,
);
process.exit(failing.length === 0 ? 0 : 1);
