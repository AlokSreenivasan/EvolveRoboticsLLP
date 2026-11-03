import { Platform } from 'react-native';

import { putFile } from '@react-native-firebase/storage';

import { uploadPdfMultipart } from '../uploadPdfMultipart';
import { uploadResourceNotePdf } from '../storageService';

jest.mock('../uploadPdfMultipart', () => ({
  uploadPdfMultipart: jest.fn(() => Promise.resolve()),
}));

const auth = require('@react-native-firebase/auth') as {
  __createMockUser: () => { uid: string };
  __setMockUser: (user: unknown) => void;
};

function setPlatform(os: string) {
  Object.defineProperty(Platform, 'OS', {
    configurable: true,
    get: () => os,
  });
}

describe('uploadResourceNotePdf', () => {
  const originalOs = Platform.OS;

  beforeEach(() => {
    jest.clearAllMocks();
    auth.__setMockUser(auth.__createMockUser());
  });

  afterEach(() => {
    setPlatform(originalOs);
  });

  test('uploads an Android note PDF without a resumable putFile session', async () => {
    setPlatform('android');

    await uploadResourceNotePdf('note-1', 'file:///cache/note.pdf');

    expect(uploadPdfMultipart).toHaveBeenCalledWith(
      'resourceNotes/test-uid/note-1.pdf',
      'file:///cache/note.pdf',
    );
    expect(putFile).not.toHaveBeenCalled();
  });

  test('keeps putFile for iOS note PDFs', async () => {
    setPlatform('ios');

    await uploadResourceNotePdf('note-1', 'file:///cache/note.pdf');

    expect(uploadPdfMultipart).not.toHaveBeenCalled();
    expect(putFile).toHaveBeenCalledWith(
      expect.anything(),
      'file:///cache/note.pdf',
      { contentType: 'application/pdf' },
    );
  });
});
