import { getApp } from '@react-native-firebase/app';
import { getToken } from '@react-native-firebase/app-check';
import { getAuth, getIdToken } from '@react-native-firebase/auth';

/** Matches storage.rules: request.resource.size < 25 MiB. */
export const PDF_UPLOAD_MAX_BYTES = 25 * 1024 * 1024;

const UPLOAD_TIMEOUT_MS = 10 * 60 * 1000;
const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504]);

export function assertPdfByteLength(byteLength: number): void {
  if (!Number.isFinite(byteLength) || byteLength <= 0) {
    throw new Error('The selected PDF is empty.');
  }
  if (byteLength >= PDF_UPLOAD_MAX_BYTES) {
    throw new Error('PDF must be smaller than 25 MB.');
  }
}

export function pdfMultipartUploadUrl(bucket: string, objectPath: string): string {
  const normalized = bucket.trim().replace(/^gs:\/\//, '').replace(/\/+$/, '');
  if (!normalized) {
    throw new Error('Firebase Storage bucket is not configured.');
  }
  if (!objectPath.trim()) {
    throw new Error('A storage path is required.');
  }
  return (
    `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(normalized)}/o` +
    `?name=${encodeURIComponent(objectPath)}`
  );
}

export function buildPdfMultipartBody(
  objectPath: string,
  fileBytes: Uint8Array,
): { body: Uint8Array; contentType: string } {
  const boundary = `evolve${Date.now().toString(16)}${Math.random()
    .toString(16)
    .slice(2)}`;
  const metadata = JSON.stringify({
    name: objectPath,
    contentType: 'application/pdf',
  });
  const encoder = new TextEncoder();
  const preBytes = encoder.encode(
    `--${boundary}\r\n` +
      'Content-Type: application/json; charset=utf-8\r\n\r\n' +
      `${metadata}\r\n` +
      `--${boundary}\r\n` +
      'Content-Type: application/pdf\r\n\r\n',
  );
  const closingBytes = encoder.encode(`\r\n--${boundary}--`);
  const body = new Uint8Array(
    preBytes.length + fileBytes.length + closingBytes.length,
  );
  body.set(preBytes, 0);
  body.set(fileBytes, preBytes.length);
  body.set(closingBytes, preBytes.length + fileBytes.length);
  return {
    body,
    contentType: `multipart/related; boundary=${boundary}`,
  };
}

function bytesFromResponse(response: unknown): Uint8Array | null {
  if (response instanceof ArrayBuffer) {
    return new Uint8Array(response);
  }
  if (ArrayBuffer.isView(response)) {
    return new Uint8Array(
      response.buffer,
      response.byteOffset,
      response.byteLength,
    );
  }
  return null;
}

function readLocalPdfBytes(localFileUri: string): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.onerror = () => reject(new Error('Failed to read the PDF file.'));
    xhr.onload = () => {
      const ok = xhr.status === 0 || (xhr.status >= 200 && xhr.status < 300);
      const bytes = bytesFromResponse(xhr.response);
      if (!ok || !bytes) {
        reject(new Error('Failed to read the PDF file.'));
        return;
      }
      try {
        assertPdfByteLength(bytes.byteLength);
      } catch (error) {
        reject(error);
        return;
      }
      resolve(bytes);
    };
    xhr.open('GET', localFileUri);
    xhr.responseType = 'arraybuffer';
    xhr.send();
  });
}

type UploadHeaders = Record<string, string>;

function postBytes(
  url: string,
  body: Uint8Array,
  headers: UploadHeaders,
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.timeout = UPLOAD_TIMEOUT_MS;
    xhr.onerror = () =>
      reject(
        new Error('Failed to upload PDF. Check your connection and try again.'),
      );
    xhr.ontimeout = () =>
      reject(
        new Error('Failed to upload PDF. Check your connection and try again.'),
      );
    xhr.onload = () => {
      if (xhr.status === 0) {
        reject(
          new Error(
            'Failed to upload PDF. Check your connection and try again.',
          ),
        );
        return;
      }
      resolve({
        status: xhr.status,
        body: typeof xhr.responseText === 'string' ? xhr.responseText : '',
      });
    };
    xhr.open('POST', url);
    Object.entries(headers).forEach(([key, value]) => {
      xhr.setRequestHeader(key, value);
    });
    xhr.send(body);
  });
}

export function storageRestError(status: number, body: string): Error {
  let serverMessage = '';
  try {
    const parsed = JSON.parse(body) as {
      error?: { message?: string };
    };
    if (typeof parsed.error?.message === 'string') {
      serverMessage = parsed.error.message.trim();
    }
  } catch {
    serverMessage = '';
  }

  if (status === 401) {
    const error = new Error(
      serverMessage || 'You must be signed in to upload a PDF.',
    );
    (error as { code?: string }).code = 'storage/unauthenticated';
    return error;
  }

  if (status === 403 || /permission/i.test(serverMessage)) {
    const error = new Error(
      serverMessage || 'User does not have permission to access this object.',
    );
    (error as { code?: string }).code = 'storage/unauthorized';
    return error;
  }

  if (/size|too large|entity too large/i.test(serverMessage)) {
    return new Error('PDF must be smaller than 25 MB.');
  }

  return new Error(
    serverMessage ||
      'Failed to upload PDF. Check your connection and try again.',
  );
}

async function readAuthToken(): Promise<string> {
  const user = getAuth().currentUser;
  if (!user) {
    throw new Error('You must be signed in to continue.');
  }
  const token = (await getIdToken(user, false))?.trim();
  if (!token) {
    throw new Error('You must be signed in to continue.');
  }
  return token;
}

async function readAppCheckToken(): Promise<string | null> {
  try {
    const result = await getToken(getApp().appCheck());
    const token = result?.token?.trim();
    return token || null;
  } catch (error) {
    if (__DEV__) {
      console.warn('[uploadPdfMultipart] App Check token unavailable', error);
    }
    return null;
  }
}

/**
 * Uploads a PDF with one multipart request.
 * Android putFile opens a resumable session; when Storage closes that session
 * the SDK reports storage/unknown "The server has terminated the upload session".
 */
export async function uploadPdfMultipart(
  objectPath: string,
  localFileUri: string,
): Promise<void> {
  const trimmedUri = localFileUri.trim();
  if (!trimmedUri) {
    throw new Error('A valid local PDF URI is required.');
  }

  const app = getApp();
  const bucket = app.options.storageBucket ?? '';
  const url = pdfMultipartUploadUrl(bucket, objectPath);
  const fileBytes = await readLocalPdfBytes(trimmedUri);
  const { body, contentType } = buildPdfMultipartBody(objectPath, fileBytes);
  const authToken = await readAuthToken();
  const appCheckToken = await readAppCheckToken();
  const headers: UploadHeaders = {
    Authorization: `Firebase ${authToken}`,
    'Content-Type': contentType,
    'X-Firebase-Storage-Version': 'rnfirebase/24.0.0',
  };
  const appId = app.options.appId?.trim();
  if (appId) {
    headers['X-Firebase-GMPID'] = appId;
  }
  if (appCheckToken) {
    headers['X-Firebase-AppCheck'] = appCheckToken;
  }

  let lastFailure: Error | null = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let result: { status: number; body: string };
    try {
      result = await postBytes(url, body, headers);
    } catch (error) {
      if (attempt === 1 || !(error instanceof Error)) {
        throw error;
      }
      lastFailure = error;
      continue;
    }

    if (result.status >= 200 && result.status < 300) {
      return;
    }
    const failure = storageRestError(result.status, result.body);
    if (!RETRYABLE_STATUS.has(result.status) || attempt === 1) {
      throw failure;
    }
    lastFailure = failure;
  }

  throw (
    lastFailure ??
    new Error('Failed to upload PDF. Check your connection and try again.')
  );
}
