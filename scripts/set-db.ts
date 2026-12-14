/**
 * Writes a real D1 database id into wrangler.jsonc.
 * Usage: bun scripts/set-db.ts <database-id>
 *
 * The id is an identifier, not a secret — it ships in the deployed config anyway.
 */
import { readFileSync, writeFileSync } from "node:fs";

const id = process.argv[2]?.trim();
if (!id) {
  console.error("usage: bun scripts/set-db.ts <database-id>");
  process.exit(1);
}
if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
  console.error("that does not look like a D1 id (expected a UUID like 1a2b3c4d-...-9f8e7d6c5b4a)");
  process.exit(1);
}

const path = "wrangler.jsonc";
const before = readFileSync(path, "utf8");
const after = before.replace(/"database_id":\s*"[^"]*"/, `"database_id": "${id}"`);
if (before === after) {
  console.error(`could not find a database_id field in ${path}`);
  process.exit(1);
}
writeFileSync(path, after);
console.log(`wrote database_id ${id} to ${path}`);
