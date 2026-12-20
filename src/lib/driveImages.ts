// ==============================================================================
// SHARED GOOGLE DRIVE IMAGE LOADER & CACHE
// Uses sync-expense Service Account proxy (`fetch_drive_images`) in small
// batches (4 at a time so multi-MB camera photos never hit response limits),
// plus retry & Google Drive embed fallback URLs.
// ==============================================================================

import { useEffect, useState } from 'react';
import { ReceiptAttachment } from '../types';
import { fetchDriveImagesBase64, getReceiptImageUrl } from './supabase';

const driveMemoryCache: Record<string, string> = {};
const inflightRequests = new Map<string, Promise<Record<string, string>>>();
const failedDriveIds = new Set<string>();
const listeners = new Set<() => void>();

function notifyListeners() {
  listeners.forEach((fn) => fn());
}

export function getCachedDriveImage(driveFileId?: string): string {
  if (!driveFileId) return '';
  return driveMemoryCache[driveFileId] || '';
}

export function buildDriveThumbUrl(driveFileId?: string, size = 1600): string {
  if (!driveFileId) return '';
  return `https://drive.google.com/thumbnail?id=${encodeURIComponent(driveFileId)}&sz=w${size}`;
}

export function buildDriveEmbedUrl(driveFileId?: string): string {
  if (!driveFileId) return '';
  return `https://drive.google.com/file/d/${encodeURIComponent(driveFileId)}/preview`;
}

export function clearDriveFailure(fileIds: string[]): void {
  fileIds.forEach((id) => {
    const clean = (id || '').trim();
    if (clean) failedDriveIds.delete(clean);
  });
}

export async function ensureDriveImagesLoaded(
  fileIds: string[],
  options?: { forceRetry?: boolean }
): Promise<Record<string, string>> {
  if (options?.forceRetry) {
    clearDriveFailure(fileIds);
  }

  const cleanIds = Array.from(
    new Set(
      fileIds
        .map((id) => (id || '').trim())
        .filter((id) => id && !driveMemoryCache[id] && !failedDriveIds.has(id))
    )
  );
  if (cleanIds.length === 0) return driveMemoryCache;

  const missing: string[] = [];
  const waiters: Array<Promise<Record<string, string>>> = [];

  for (const id of cleanIds) {
    const existing = inflightRequests.get(id);
    if (existing) {
      waiters.push(existing);
    } else {
      missing.push(id);
    }
  }

  // Keep batches small (4) because raw mobile camera photos can be 3-6 MB each
  for (let i = 0; i < missing.length; i += 4) {
    const batch = missing.slice(i, i + 4);
    const p = fetchDriveImagesBase64(batch)
      .then((res) => {
        Object.entries(res).forEach(([k, v]) => {
          if (v) driveMemoryCache[k] = v;
        });
        batch.forEach((id) => {
          if (!res[id]) failedDriveIds.add(id);
          inflightRequests.delete(id);
        });
        notifyListeners();
        return res;
      })
      .catch(() => {
        // Don't permanently blacklist on transient network failures
        batch.forEach((id) => inflightRequests.delete(id));
        notifyListeners();
        return {};
      });

    batch.forEach((id) => inflightRequests.set(id, p));
    waiters.push(p);
  }

  await Promise.all(waiters);
  return driveMemoryCache;
}

export function useDriveImages(fileIds: string[]): {
  images: Record<string, string>;
  isLoading: boolean;
  retry: (ids?: string[]) => void;
} {
  const [, setTick] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const normalizedKey = Array.from(new Set(fileIds.filter(Boolean))).sort().join(',');

  useEffect(() => {
    const listener = () => setTick((t) => t + 1);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  useEffect(() => {
    const ids = normalizedKey ? normalizedKey.split(',') : [];
    const needsFetch = ids.some((id) => !driveMemoryCache[id] && !failedDriveIds.has(id));
    if (!needsFetch) {
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    setIsLoading(true);
    ensureDriveImagesLoaded(ids).finally(() => {
      if (!cancelled) setIsLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [normalizedKey]);

  const retry = (overrideIds?: string[]) => {
    const ids = overrideIds && overrideIds.length > 0
      ? overrideIds
      : normalizedKey
      ? normalizedKey.split(',')
      : [];
    if (ids.length === 0) return;
    setIsLoading(true);
    ensureDriveImagesLoaded(ids, { forceRetry: true }).finally(() => {
      setIsLoading(false);
    });
  };

  return { images: driveMemoryCache, isLoading, retry };
}

/**
 * Resolve best display URL for an attachment:
 * 1) Cached Service-Account Drive base64 image (guaranteed visible, no CORS/cookie failures)
 * 2) Supabase Storage public URL
 * 3) Google Drive thumbnail URL (fast fallback when proxy failed or hasn't returned yet)
 */
export function resolveAttachmentImageSrc(
  att: ReceiptAttachment,
  driveCache: Record<string, string>,
  failedUrls: Record<string, boolean> = {}
): string {
  if (att.drive_file_id && driveCache[att.drive_file_id]) {
    const cached = driveCache[att.drive_file_id];
    if (!failedUrls[cached]) return cached;
  }
  if (att.path) {
    const storageUrl = getReceiptImageUrl(att.path);
    if (storageUrl && !failedUrls[storageUrl]) {
      return storageUrl;
    }
  }
  if (att.drive_file_id) {
    const thumbUrl = buildDriveThumbUrl(att.drive_file_id, 1600);
    if (thumbUrl && !failedUrls[thumbUrl]) {
      return thumbUrl;
    }
  }
  return '';
}
