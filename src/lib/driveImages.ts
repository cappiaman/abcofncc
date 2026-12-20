// ==============================================================================
// SHARED GOOGLE DRIVE IMAGE LOADER & CACHE
// Uses sync-expense Service Account proxy (`fetch_drive_images`) so archived
// Google Drive screenshots render cleanly across all browsers & modals without
// third-party Drive cookie or hotlink blocks.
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

export async function ensureDriveImagesLoaded(fileIds: string[]): Promise<Record<string, string>> {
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

  for (let i = 0; i < missing.length; i += 25) {
    const batch = missing.slice(i, i + 25);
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
        batch.forEach((id) => inflightRequests.delete(id));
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

  return { images: driveMemoryCache, isLoading };
}

/**
 * Resolve best display URL for an attachment:
 * 1) Cached Service-Account Drive base64 image (guaranteed visible, no CORS/cookie failures)
 * 2) Unarchived Supabase Storage public URL
 * 3) Google Drive thumbnail URL (only if Storage failed & not yet failed)
 */
export function resolveAttachmentImageSrc(
  att: ReceiptAttachment,
  driveCache: Record<string, string>,
  failedUrls: Record<string, boolean> = {}
): string {
  if (att.drive_file_id && driveCache[att.drive_file_id]) {
    return driveCache[att.drive_file_id];
  }
  const storageUrl = !att.drive_file_id && att.path ? getReceiptImageUrl(att.path) : '';
  if (storageUrl && !failedUrls[storageUrl]) {
    return storageUrl;
  }
  if (att.path && !failedUrls[getReceiptImageUrl(att.path)]) {
    return getReceiptImageUrl(att.path);
  }
  return '';
}
