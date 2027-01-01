"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";
import { registerUpload } from "@/app/admin/actions";
import { isVideoType, rejectReason } from "@/lib/media";

export type Asset = {
  id: string;
  url: string;
  filename: string;
  alt: string;
  width: number | null;
  height: number | null;
};

type MediaContextValue = {
  assets: Asset[];
  /**
   * Uploads a file, adds it to the in-memory library, and returns its URL.
   * `onProgress` reports 0-100; a 64 MB video on a slow connection is a long
   * wait to spend looking at a button that just says "Uploading…".
   */
  upload: (
    file: File,
    onProgress?: (percentage: number) => void,
  ) => Promise<{ url: string } | { error: string }>;
};

const MediaContext = createContext<MediaContextValue | null>(null);

/**
 * Reads an asset's pixel dimensions in the browser.
 *
 * These used to come from sharp, server-side, back when the bytes passed
 * through us. They're a nicety in the media library, so anything that fails to
 * decode just reports nothing rather than failing the upload.
 */
async function measure(
  file: File,
): Promise<{ width: number | null; height: number | null }> {
  const none = { width: null, height: null };
  if (isVideoType(file.type) || file.type === "image/svg+xml") return none;

  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = reject;
      image.src = url;
    });
    return { width: image.naturalWidth, height: image.naturalHeight };
  } catch {
    return none;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Posts the file to our own upload route, reporting progress along the way.
 * Plain `fetch` has no upload-progress event, which is why this reaches for
 * `XMLHttpRequest` instead — the only way to report percentage complete for
 * a large video on a slow connection.
 */
function uploadWithProgress(
  file: File,
  onProgress?: (percentage: number) => void,
): Promise<{ url: string; filename: string }> {
  return new Promise((resolve, reject) => {
    const formData = new FormData();
    formData.append("file", file);

    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/media/upload");
    xhr.upload.onprogress = (event) => {
      if (onProgress && event.lengthComputable) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };
    xhr.onload = () => {
      let body: { url?: string; filename?: string; error?: string } = {};
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        // Falls through to the status check below.
      }
      if (xhr.status >= 200 && xhr.status < 300 && body.url && body.filename) {
        resolve({ url: body.url, filename: body.filename });
      } else {
        reject(new Error(body.error ?? "Upload failed."));
      }
    };
    xhr.onerror = () => reject(new Error("Upload failed."));
    xhr.send(formData);
  });
}

export function MediaProvider({
  initialAssets,
  children,
}: {
  initialAssets: Asset[];
  children: React.ReactNode;
}) {
  const [assets, setAssets] = useState(initialAssets);

  const upload = useCallback(async (
    file: File,
    onProgress?: (percentage: number) => void,
  ) => {
    // Checked here for a quick, specific message; the upload route and
    // `registerUpload` both re-check, since neither trusts the browser.
    const rejected = rejectReason(file);
    if (rejected) return { error: rejected };

    try {
      const uploaded = await uploadWithProgress(file, onProgress);
      const size = await measure(file);
      const result = await registerUpload({
        url: uploaded.url,
        filename: uploaded.filename,
        mimeType: file.type,
        size: file.size,
        width: size.width,
        height: size.height,
      });
      if (!result.ok) return { error: result.message };

      // Newest first, matching the media library's ordering.
      setAssets((current) => [result.asset, ...current]);
      return { url: result.asset.url };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Upload failed.";
      return { error: message };
    }
  }, []);

  const value = useMemo(() => ({ assets, upload }), [assets, upload]);

  return <MediaContext.Provider value={value}>{children}</MediaContext.Provider>;
}

export function useMedia() {
  const value = useContext(MediaContext);
  if (!value) throw new Error("useMedia must be used inside a MediaProvider.");
  return value;
}
