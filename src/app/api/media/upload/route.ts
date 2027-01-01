import { NextResponse } from "next/server";
import { mkdir, writeFile } from "fs/promises";
import path from "path";
import { randomUUID } from "crypto";
import { getSession } from "@/lib/auth";
import { ACCEPTED_TYPES, extensionFor, maxBytesFor, slugifyName } from "@/lib/media";
import { UPLOADS_DIR, publicUrlFor } from "@/lib/storage";

/**
 * Receives an upload and writes it to local persistent disk.
 *
 * Runs as a normal route handler rather than a server action: a server
 * action's request body is capped (`bodySizeLimit`, 1 MB by default), which
 * a background video clears easily, while a route handler has no such
 * Next.js-imposed limit — only whatever the host's own reverse proxy allows
 * through, which is effectively unbounded on a self-hosted container.
 *
 * The file's name on disk is generated here, not trusted from the client —
 * `slugifyName` plus a random suffix and the extension for its declared
 * content type, so nothing the browser sends ever becomes part of a
 * filesystem path directly.
 */
export async function POST(request: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "Malformed upload." }, { status: 400 });
  }

  const file = formData.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "No file received." }, { status: 400 });
  }

  if (!ACCEPTED_TYPES.includes(file.type)) {
    return NextResponse.json(
      { error: "That file type isn't supported." },
      { status: 400 },
    );
  }
  if (file.size > maxBytesFor(file.type)) {
    return NextResponse.json({ error: "That file is too large." }, { status: 400 });
  }

  const filename = `${slugifyName(file.name)}-${randomUUID().slice(0, 8)}.${extensionFor(file.type)}`;

  try {
    await mkdir(UPLOADS_DIR, { recursive: true });
    const bytes = Buffer.from(await file.arrayBuffer());
    await writeFile(path.join(UPLOADS_DIR, filename), bytes);
    return NextResponse.json({ url: publicUrlFor(filename), filename });
  } catch (error) {
    console.error("[media] upload failed", error);
    return NextResponse.json({ error: "Upload failed." }, { status: 500 });
  }
}
