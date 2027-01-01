/**
 * One-time migration: downloads every Vercel Blob URL still referenced by
 * the database — in a MediaAsset row, or anywhere inside a Document's saved
 * content (a course photo, a hero image, a video URL, …) — to local disk
 * under .data/uploads, then rewrites those references to the new local
 * /uploads/<filename> path this app now serves from.
 *
 * Run this once, on the machine or container where .data/uploads is the real
 * persistent volume — e.g. via Coolify's "Execute command" against the
 * running app — with DATABASE_URL pointing at the same database the app
 * uses:
 *
 *   npx tsx scripts/migrate-blob-uploads.ts
 *
 * Downloads each URL directly over HTTPS; no BLOB_READ_WRITE_TOKEN needed,
 * since every URL this app ever wrote was a public blob. Safe to re-run — a
 * URL already rewritten to /uploads/... no longer matches the Blob host
 * pattern, so a second run just reports nothing left to migrate.
 *
 * Restart (or redeploy) the app afterwards: content reads are cached by tag,
 * not by time, and only invalidate when the admin saves through the app —
 * this script updates the database directly, so the running process won't
 * see the change until it restarts.
 */
import { PrismaClient } from "@prisma/client";
import { mkdir, writeFile } from "fs/promises";
import path from "path";

const prisma = new PrismaClient();

const UPLOADS_DIR = path.join(process.cwd(), ".data", "uploads");
const BLOB_HOST = /\.blob\.vercel-storage\.com$/i;

function isBlobUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" && BLOB_HOST.test(parsed.hostname);
  } catch {
    return false;
  }
}

/** Turns a blob URL's own path into a filename safe for local disk, keeping
 *  it human-recognisable rather than hashing it. */
function filenameFor(url: string, seen: Set<string>): string {
  const base =
    path
      .basename(new URL(url).pathname)
      .replace(/[^A-Za-z0-9._-]/g, "-") || "file";

  let candidate = base;
  let i = 1;
  while (seen.has(candidate)) {
    const ext = path.extname(base);
    const stem = base.slice(0, base.length - ext.length);
    candidate = `${stem}-${i}${ext}`;
    i += 1;
  }
  seen.add(candidate);
  return candidate;
}

async function download(url: string, destPath: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  await writeFile(destPath, Buffer.from(await response.arrayBuffer()));
}

/** Recursively replaces every matching string leaf, returning a new value. */
function rewrite(value: unknown, map: Map<string, string>): unknown {
  if (typeof value === "string") return map.get(value) ?? value;
  if (Array.isArray(value)) return value.map((v) => rewrite(v, map));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, rewrite(v, map)]),
    );
  }
  return value;
}

async function main() {
  await mkdir(UPLOADS_DIR, { recursive: true });

  const [assets, docs] = await Promise.all([
    prisma.mediaAsset.findMany(),
    prisma.document.findMany(),
  ]);

  const parsedDocs = docs.map((doc) => {
    let data: unknown;
    try {
      data = JSON.parse(doc.data);
    } catch {
      data = {};
    }
    return { id: doc.id, data };
  });

  const urls = new Set<string>();
  for (const asset of assets) if (isBlobUrl(asset.url)) urls.add(asset.url);

  const collect = (value: unknown): void => {
    if (isBlobUrl(value)) urls.add(value);
    else if (Array.isArray(value)) value.forEach(collect);
    else if (value && typeof value === "object") Object.values(value).forEach(collect);
  };
  for (const doc of parsedDocs) collect(doc.data);

  console.log(`Found ${urls.size} Vercel Blob URL(s) still referenced.`);
  if (urls.size === 0) {
    console.log("Nothing to migrate.");
    return;
  }

  const seenFilenames = new Set<string>();
  const urlMap = new Map<string, string>();
  let failures = 0;

  for (const url of urls) {
    const filename = filenameFor(url, seenFilenames);
    try {
      await download(url, path.join(UPLOADS_DIR, filename));
      urlMap.set(url, `/uploads/${filename}`);
      console.log(`  \u2713 ${url} -> /uploads/${filename}`);
    } catch (error) {
      failures += 1;
      console.error(`  \u2717 ${url}: ${(error as Error).message}`);
    }
  }

  if (urlMap.size === 0) {
    console.log("Nothing downloaded successfully; the database is untouched.");
    return;
  }

  for (const asset of assets) {
    const next = urlMap.get(asset.url);
    if (!next) continue;
    await prisma.mediaAsset.update({ where: { id: asset.id }, data: { url: next } });
  }

  for (const doc of parsedDocs) {
    const rewritten = rewrite(doc.data, urlMap);
    if (JSON.stringify(rewritten) === JSON.stringify(doc.data)) continue;
    await prisma.document.update({
      where: { id: doc.id },
      data: { data: JSON.stringify(rewritten) },
    });
  }

  console.log(
    `\nDone: ${urlMap.size} file(s) migrated, ${failures} failed.` +
      (failures ? " Re-run to retry the failed ones." : ""),
  );
  console.log(
    "Restart (or redeploy) the app now so it stops serving cached content " +
      "from before this change.",
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
