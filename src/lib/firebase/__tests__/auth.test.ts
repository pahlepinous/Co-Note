import { describe, expect, it, vi } from 'vitest';

vi.mock('./config', () => ({ auth: {}, db: {} }));
vi.mock('../config', () => ({ auth: {}, db: {} }));

import { getAuthErrorMessage } from '../auth';

describe('getAuthErrorMessage', () => {
  it.each([
    [
      'auth/operation-not-allowed',
      'Metode masuk dengan email dan kata sandi belum diaktifkan di server.',
    ],
    [
      'auth/unauthorized-domain',
      'Domain aplikasi ini belum diizinkan untuk autentikasi.',
    ],
    [
      'auth/popup-blocked',
      'Pop-up masuk Google diblokir browser. Izinkan pop-up lalu coba lagi.',
    ],
    [
      'auth/account-exists-with-different-credential',
      'Email ini sudah terdaftar dengan metode masuk lain. Gunakan metode sebelumnya.',
    ],
    [
      'permission-denied',
      'Gagal menyimpan profil pengguna ke database karena izin akses ditolak.',
    ],
  ])('maps %s to a specific Indonesian error message', (code, expected) => {
    expect(getAuthErrorMessage({ code })).toBe(expected);
  });

  it('returns the generic message for unknown errors', () => {
    expect(getAuthErrorMessage({ code: 'auth/unknown-code' })).toBe(
      'Terjadi kesalahan saat autentikasi. Silakan coba lagi.',
    );
    expect(getAuthErrorMessage(null)).toBe(
      'Terjadi kesalahan saat autentikasi. Silakan coba lagi.',
    );
  });
});
