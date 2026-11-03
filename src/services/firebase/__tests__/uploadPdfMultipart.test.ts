import { getApp } from '@react-native-firebase/app';

import { wrapFirebaseError } from '../../../utils/firebase/errors';
import { toAdminWriteErrorMessage } from '../../../utils/admin/adminWriteErrorMessage';
import {
  PDF_UPLOAD_MAX_BYTES,
  assertPdfByteLength,
  buildPdfMultipartBody,
  pdfMultipartUploadUrl,
  uploadPdfMultipart,
} from '../uploadPdfMultipart';

const auth = require('@react-native-firebase/auth') as {
  __createMockUser: () => { uid: string };
  __setMockUser: (user: unknown) => void;
};

type RecordedRequest = {
  method: string;
  url: string;
  headers: Record<string, string>;
  responseType: string;
  body: unknown;
};

function installXhr(options: {
  fileBytes: Uint8Array;
  postStatus?: number;
  postBody?: string;
  failPosts?: number;
}) {
  const requests: RecordedRequest[] = [];
  let posts = 0;
  const failPosts = options.failPosts ?? 0;

  class FakeXHR {
    status = 0;
    response: unknown = null;
    responseText = '';
    responseType = '';
    timeout = 0;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    ontimeout: (() => void) | null = null;
    private method = '';
    private url = '';
    private headers: Record<string, string> = {};

    open(method: string, url: string) {
      this.method = method;
      this.url = url;
    }

    setRequestHeader(key: string, value: string) {
      this.headers[key] = value;
    }

    send(body?: unknown) {
      requests.push({
        method: this.method,
        url: this.url,
        headers: { ...this.headers },
        responseType: this.responseType,
        body,
      });
      if (this.method === 'GET') {
        this.status = 0;
        this.response = options.fileBytes.buffer.slice(
          options.fileBytes.byteOffset,
          options.fileBytes.byteOffset + options.fileBytes.byteLength,
        );
        this.onload?.();
        return;
      }
      posts += 1;
      if (posts <= failPosts) {
        this.onerror?.();
        return;
      }
      this.status = options.postStatus ?? 200;
      this.responseText = options.postBody ?? '{}';
      this.onload?.();
    }
  }

  const previous = global.XMLHttpRequest;
  global.XMLHttpRequest = FakeXHR as unknown as typeof XMLHttpRequest;
  return {
    requests,
    restore() {
      global.XMLHttpRequest = previous;
    },
  };
}

describe('uploadPdfMultipart', () => {
  beforeEach(() => {
    auth.__setMockUser(auth.__createMockUser());
    (getApp as jest.Mock).mockReturnValue({
      name: '[DEFAULT]',
      options: {
        storageBucket: 'gs://evolve.appspot.com',
        appId: '1:123:android:abc',
      },
      appCheck: () => ({
        getToken: jest.fn(() =>
          Promise.resolve({ token: 'mock-app-check-token' }),
        ),
      }),
    });
  });

  test('rejects an empty or oversized PDF before upload', () => {
    expect(() => assertPdfByteLength(0)).toThrow('The selected PDF is empty.');
    expect(() => assertPdfByteLength(PDF_UPLOAD_MAX_BYTES)).toThrow(
      'PDF must be smaller than 25 MB.',
    );
    expect(() => assertPdfByteLength(PDF_UPLOAD_MAX_BYTES - 1)).not.toThrow();
  });

  test('builds a single multipart body addressed to the storage object', () => {
    const fileBytes = Uint8Array.from([0x25, 0x50, 0x44, 0x46]);
    const { body, contentType } = buildPdfMultipartBody(
      'resourceNotes/uid/note.pdf',
      fileBytes,
    );
    const text = Buffer.from(body).toString('latin1');

    expect(contentType).toMatch(/^multipart\/related; boundary=/);
    expect(pdfMultipartUploadUrl('gs://evolve.appspot.com/', 'resourceNotes/uid/note.pdf')).toBe(
      'https://firebasestorage.googleapis.com/v0/b/evolve.appspot.com/o?name=resourceNotes%2Fuid%2Fnote.pdf',
    );
    expect(text).toContain(
      '{"name":"resourceNotes/uid/note.pdf","contentType":"application/pdf"}',
    );
    expect(text).toContain('%PDF');
  });

  test('posts the PDF once with auth and App Check headers', async () => {
    const xhr = installXhr({
      fileBytes: Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d]),
    });
    try {
      await uploadPdfMultipart(
        'resourceNotes/uid/note.pdf',
        'file:///cache/note.pdf',
      );
    } finally {
      xhr.restore();
    }

    const post = xhr.requests.find(request => request.method === 'POST');
    expect(xhr.requests.filter(request => request.method === 'POST')).toHaveLength(1);
    expect(post?.url).toBe(
      'https://firebasestorage.googleapis.com/v0/b/evolve.appspot.com/o?name=resourceNotes%2Fuid%2Fnote.pdf',
    );
    expect(post?.headers.Authorization).toBe('Firebase mock-id-token');
    expect(post?.headers['X-Firebase-AppCheck']).toBe('mock-app-check-token');
    expect(post?.headers['X-Firebase-GMPID']).toBe('1:123:android:abc');
    expect(post?.headers['Content-Type']).toMatch(/^multipart\/related; boundary=/);
    expect(post?.body).toBeInstanceOf(Uint8Array);
  });

  test('retries a dropped connection once', async () => {
    const xhr = installXhr({
      fileBytes: Uint8Array.from([1, 2, 3, 4]),
      failPosts: 1,
    });
    try {
      await uploadPdfMultipart(
        'resourceNotes/uid/note.pdf',
        'file:///cache/note.pdf',
      );
    } finally {
      xhr.restore();
    }

    expect(xhr.requests.filter(request => request.method === 'POST')).toHaveLength(2);
  });

  test('turns a rules denial into a Storage permission error', async () => {
    const xhr = installXhr({
      fileBytes: Uint8Array.from([1, 2, 3, 4]),
      postStatus: 403,
      postBody: JSON.stringify({
        error: { code: 403, message: 'Permission denied.' },
      }),
    });
    let caught: unknown;
    try {
      await uploadPdfMultipart(
        'resourceNotes/uid/note.pdf',
        'file:///cache/note.pdf',
      );
    } catch (error) {
      caught = error;
    } finally {
      xhr.restore();
    }

    const wrapped = wrapFirebaseError(
      caught,
      'UPLOAD_FAILED',
      'Failed to upload PDF note.',
    );
    expect(toAdminWriteErrorMessage(wrapped)).toContain(
      'Storage permission denied',
    );
    expect(toAdminWriteErrorMessage(wrapped)).not.toContain(
      'terminated the upload session',
    );
  });
});
