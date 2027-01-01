/**
 * Recovery script: re-downloads every file still sitting in the old Vercel
 * Blob store straight onto local disk (.data/uploads), by listing the store
 * directly rather than reading URLs out of the database.
 *
 * Why this exists alongside migrate-blob-uploads.ts: that script rewrites
 * the database as it goes, so once it's run, the Blob URLs it migrated are
 * gone from the database — there's nothing left there to point back at the
 * Blob store if the downloaded files are later lost (e.g. to a
 * misconfigured persistent volume). This script doesn't touch the database
 * at all; it just re-populates .data/uploads by filename, matching the
 * exact names the earlier migration already gave them, which is why it's
 * safe to run after the fact to patch up missing files.
 *
 * Run with the old store's token:
 *
 *   BLOB_READ_WRITE_TOKEN="<your token>" npm run restore:blob-files
 *
 * `@vercel/blob` is kept as a devDependency purely so this one script (and
 * its types) keep working — the running app itself has none of its own code
 * touching Blob any more, which is the whole point of having migrated off
 * it.
 *
 * Safe to re-run — an existing file is skipped rather than re-downloaded.
 */
import { list } from "@vercel/blob";
import { mkdir, writeFile, access } from "fs/promises";
import path from "path";

const UPLOADS_DIR = path.join(process.cwd(), ".data", "uploads");

function filenameFor(blobUrl: string, seen: Set<string>): string {
  const base =
    path
      .basename(new URL(blobUrl).pathname)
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

async function exists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) {
    console.error("Set BLOB_READ_WRITE_TOKEN before running this script.");
    process.exitCode = 1;
    return;
  }

  await mkdir(UPLOADS_DIR, { recursive: true });

  const seenFilenames = new Set<string>();
  let downloaded = 0;
  let skipped = 0;
  let failures = 0;
  let cursor: string | undefined;

  do {
    const page = await list({ token, cursor, limit: 1000 });

    for (const blob of page.blobs) {
      const filename = filenameFor(blob.url, seenFilenames);
      const destPath = path.join(UPLOADS_DIR, filename);

      if (await exists(destPath)) {
        skipped += 1;
        console.log(`  \u2014 ${filename} already on disk, skipping`);
        continue;
      }

      try {
        const response = await fetch(blob.url);
        if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
        await writeFile(destPath, Buffer.from(await response.arrayBuffer()));
        downloaded += 1;
        console.log(`  \u2713 ${blob.pathname} -> ${filename}`);
      } catch (error) {
        failures += 1;
        console.error(`  \u2717 ${blob.pathname}: ${(error as Error).message}`);
      }
    }

    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);

  console.log(
    `\nDone: ${downloaded} downloaded, ${skipped} already present, ${failures} failed.` +
      (failures ? " Re-run to retry the failed ones." : ""),
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
