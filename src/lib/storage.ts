import "server-only";
import path from "path";
import { unlink } from "fs/promises";

/**
 * Media storage: local persistent disk, under `.data/uploads`.
 *
 * Deliberately outside `public/` — Next's static file server resolves the
 * set of files under `public/` once, when the server process starts, not
 * per request. A file written there after the process is already running
 * (i.e. every real upload) 404s until the next restart. `/uploads/<name>` is
 * instead served by src/app/uploads/[filename]/route.ts, a route handler
 * that reads the file fresh from disk on every request.
 *
 * This directory must sit on a persistent volume on whatever host runs the
 * app (see README.md's Coolify section) — without one, a redeploy starts
 * from an empty disk and every previously uploaded file 404s, even though
 * the database rows pointing at them are still there.
 */
export const UPLOADS_DIR = path.join(process.cwd(), ".data", "uploads");

export const publicUrlFor = (filename: string) => `/uploads/${filename}`;

/**
 * Maps a stored asset's public URL back to its file on disk — only ever a
 * bare filename under /uploads/, never an absolute path or anything with a
 * `..` segment that could climb out of UPLOADS_DIR.
 */
function localPathFor(url: string): string | null {
  if (!/^\/uploads\/[A-Za-z0-9._-]+$/.test(url)) return null;
  const filename = url.slice("/uploads/".length);
  return path.join(UPLOADS_DIR, filename);
}

export async function remove(url: string) {
  const filePath = localPathFor(url);
  if (!filePath) return;
  try {
    await unlink(filePath);
  } catch {
    // Already gone. Removing the database row is what matters.
  }
}
