import { api } from '@/lib/api';
import { getStudioCache, setStudioCache, STUDIO_CACHE_KEYS } from '@/lib/studioCache';
import { FileTransferRecord } from '@/types';

export interface ActiveTransferUploadState {
  uploading: boolean;
  progressPct: number;
  filename: string;
  title: string;
  fileSizeBytes: number;
  error: string | null;
  lastCompletedShareUrl: string | null;
}

const initialState: ActiveTransferUploadState = {
  uploading: false,
  progressPct: 0,
  filename: '',
  title: '',
  fileSizeBytes: 0,
  error: null,
  lastCompletedShareUrl: null,
};

let state: ActiveTransferUploadState = { ...initialState };
const listeners = new Set<() => void>();

function emit(patch: Partial<ActiveTransferUploadState>) {
  state = { ...state, ...patch };
  listeners.forEach((fn) => fn());
}

export function subscribeTransferUpload(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getTransferUploadSnapshot(): ActiveTransferUploadState {
  return state;
}

function uploadChunkWithProgress(
  url: string,
  body: Blob,
  contentType: string,
  onProgress: (loadedBytes: number) => void
): Promise<{ etag?: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url, true);
    xhr.setRequestHeader('Content-Type', contentType);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress(event.loaded);
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        const etag = xhr.getResponseHeader('etag') || xhr.getResponseHeader('ETag') || undefined;
        resolve({ etag });
      } else {
        reject(new Error(`Upload failed (${xhr.status})`));
      }
    };

    xhr.onerror = () => {
      reject(new Error('Network/CORS error while uploading to cloud storage'));
    };

    xhr.onabort = () => {
      reject(new Error('Upload was aborted'));
    };

    xhr.send(body);
  });
}

export async function startBackgroundFileTransfer(params: {
  file: File;
  title: string;
  message?: string;
  recipientEmail?: string;
  expiresInDays: number;
  password?: string;
  onSuccess?: (shareUrl: string) => void;
  onError?: (message: string) => void;
}): Promise<void> {
  if (state.uploading) {
    params.onError?.('An upload is already in progress.');
    return;
  }

  const { file } = params;
  const contentType = file.type || 'application/octet-stream';

  emit({
    uploading: true,
    progressPct: 0,
    filename: file.name,
    title: params.title.trim() || file.name,
    fileSizeBytes: file.size,
    error: null,
    lastCompletedShareUrl: null,
  });

  try {
    const init = await api.transfers.init({
      title: params.title.trim() || file.name,
      message: params.message?.trim() || undefined,
      recipientEmail: params.recipientEmail?.trim() || undefined,
      filename: file.name,
      mimeType: contentType,
      fileSizeBytes: file.size,
      expiresInDays: params.expiresInDays,
      password: params.password?.trim() || undefined,
    });

    const completedParts: Array<{ partNumber: number; etag?: string }> = [];

    if (init.multipart && init.parts && init.parts.length > 0) {
      const partSize = init.partSizeBytes;
      let uploadedBeforeCurrentPart = 0;

      for (let i = 0; i < init.parts.length; i++) {
        const part = init.parts[i];
        const start = (part.partNumber - 1) * partSize;
        const end = Math.min(file.size, start + partSize);
        const chunk = file.slice(start, end);

        const { etag } = await uploadChunkWithProgress(
          part.uploadUrl,
          chunk,
          contentType,
          (loaded) => {
            const totalLoaded = Math.min(file.size, uploadedBeforeCurrentPart + loaded);
            const pct = Math.min(99, Math.round((totalLoaded / file.size) * 100));
            emit({ progressPct: pct });
          }
        );

        uploadedBeforeCurrentPart += chunk.size;
        completedParts.push({ partNumber: part.partNumber, etag });
        const pct = Math.min(99, Math.round((uploadedBeforeCurrentPart / file.size) * 100));
        emit({ progressPct: pct });
      }
    } else if (init.uploadUrl) {
      await uploadChunkWithProgress(init.uploadUrl, file, contentType, (loaded) => {
        const pct = Math.min(99, Math.round((loaded / file.size) * 100));
        emit({ progressPct: pct });
      });
    }

    const done = await api.transfers.complete(
      init.transfer.id,
      completedParts.length > 0 ? completedParts : undefined
    );

    const freshListRes = await api.transfers.list().catch(() => null);
    if (freshListRes?.transfers) {
      setStudioCache(STUDIO_CACHE_KEYS.transfers, freshListRes.transfers);
      if (freshListRes.maxTransferBytes) {
        setStudioCache(STUDIO_CACHE_KEYS.transferMaxBytes, freshListRes.maxTransferBytes);
      }
    } else {
      const cached = getStudioCache<FileTransferRecord[]>(STUDIO_CACHE_KEYS.transfers) || [];
      setStudioCache(STUDIO_CACHE_KEYS.transfers, [
        done.transfer,
        ...cached.filter((t) => t.id !== done.transfer.id),
      ]);
    }

    emit({
      uploading: false,
      progressPct: 100,
      lastCompletedShareUrl: done.transfer.shareUrl,
    });
    params.onSuccess?.(done.transfer.shareUrl);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'File transfer failed';
    emit({
      uploading: false,
      error: msg,
    });
    params.onError?.(msg);
  }
}
