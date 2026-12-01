import { expect, test } from '@playwright/test';

test.describe('CoNote V1 critical guest, auth-guard, and API surface flows', () => {
  test('renders landing page, interactive 3-column preview, and transparent plans without AI model leaks', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');

    await expect(
      page.getByRole('heading', {
        level: 1,
        name: /Pahami materi kuliah lebih cepat/i,
      }),
    ).toBeVisible();

    // No AI model internals leaked in visible landing copy
    const bodyText = await page.locator('body').innerText();
    expect(bodyText.toLowerCase()).not.toContain('gemini');

    // Transparent pricing synced from POINT_PACKAGES
    await expect(page.getByText('Rp 49.000')).toBeVisible();
    await expect(page.getByText('Rp 15.000')).toBeVisible();
    await expect(page.getByText('Rp 59.000')).toBeVisible();

    // Interactive Studio collapse button
    const studioToggle = page.getByRole('button', {
      name: /Ciutkan panel Studio/i,
    });
    await expect(studioToggle).toHaveAttribute('aria-expanded', 'true');
    await studioToggle.click();
    await expect(
      page.getByRole('button', { name: /Buka panel Studio/i }),
    ).toHaveAttribute('aria-expanded', 'false');

    // Interactive Tanya AI / Chat Anggota tabs
    const groupTab = page.getByRole('tab', { name: 'Chat Anggota' });
    await groupTab.click();
    await expect(groupTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByText('Nadia Putri')).toBeVisible();

    const aiTab = page.getByRole('tab', { name: 'Tanya AI' });
    await aiTab.click();
    await expect(aiTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByText('1 poin terpakai')).toBeVisible();

    // Clicking citation [2] highlights corresponding source card
    await page.getByRole('button', { name: '[2]' }).click();
    const mp3Button = page.getByRole('button', {
      name: /Rekaman-Kuliah-Biokimia-W4\.mp3/i,
    });
    await expect(mp3Button).toHaveClass(/border-primary/);

    expect(errors).toEqual([]);
  });

  test('renders accessible /login and /register pages', async ({ page }) => {
    await page.goto('/login');
    await expect(
      page.getByRole('heading', { level: 1, name: /Masuk ke CoNote/i }),
    ).toBeVisible();
    const loginEmail = page.getByLabel('Email');
    const loginPassword = page.getByLabel('Kata Sandi', { exact: true });
    await expect(loginEmail).toBeVisible();
    await expect(loginPassword).toBeVisible();

    await loginPassword.focus();
    await loginPassword.blur();
    // Untouched empty blur must not mark field invalid prematurely
    await expect(loginPassword).toHaveAttribute('aria-invalid', 'false');

    const toggleBtn = page.getByRole('button', { name: /kata sandi/i });
    await expect(toggleBtn).toHaveAttribute('aria-pressed', 'false');
    await toggleBtn.click();
    await expect(toggleBtn).toHaveAttribute('aria-pressed', 'true');
    await toggleBtn.click();

    // Failed submit flags invalid required field and links error message
    await page.getByRole('button', { name: 'Masuk', exact: true }).click();
    await expect(loginEmail).toHaveAttribute('aria-invalid', 'true');
    await expect(loginEmail).toHaveAttribute('aria-describedby', /login-email-error/);
    await expect(loginPassword).toHaveAttribute('aria-invalid', 'true');
    await expect(loginPassword).toHaveAttribute('aria-describedby', /login-password-error/);

    const loginBtnBox = await page.getByRole('button', { name: 'Masuk', exact: true }).boundingBox();
    expect(loginBtnBox?.height ?? 0).toBeGreaterThanOrEqual(44);
    const toggleBox = await toggleBtn.boundingBox();
    expect(toggleBox?.height ?? 0).toBeGreaterThanOrEqual(36);
    expect(toggleBox?.width ?? 0).toBeGreaterThanOrEqual(44);

    await page.goto('/register');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const regEmail = page.getByLabel('Email');
    await expect(regEmail).toBeVisible();
    await expect(regEmail).toHaveAttribute('aria-invalid', 'false');

    await regEmail.fill('abc');
    await regEmail.blur();
    await expect(regEmail).toHaveAttribute('aria-invalid', 'true');
    await expect(regEmail).toHaveAttribute('aria-describedby', /register-email-error/);

    await regEmail.fill('valid@example.com');
    await expect(regEmail).toHaveAttribute('aria-invalid', 'false');

    const regBtnBox = await page.getByRole('button', { name: 'Buat Akun' }).boundingBox();
    expect(regBtnBox?.height ?? 0).toBeGreaterThanOrEqual(44);

    const dividerColor = await page
      .getByText('atau', { exact: true })
      .evaluate((el) => getComputedStyle(el).color);
    // slate-500 (not low-contrast slate-400) ensures >= 4.5:1 on white
    expect(dividerColor).not.toBe('oklch(0.704 0.04 256.788)');
  });

  test('redirects unauthenticated visitors from /notebooks and /billing to /login', async ({
    page,
  }) => {
    await page.goto('/notebooks');
    await page.waitForURL('**/login', { timeout: 15_000 });
    await expect(
      page.getByRole('heading', { level: 1, name: /Masuk ke CoNote/i }),
    ).toBeVisible();

    await page.goto('/billing');
    await page.waitForURL('**/login', { timeout: 15_000 });
    await expect(
      page.getByRole('heading', { level: 1, name: /Masuk ke CoNote/i }),
    ).toBeVisible();
  });

  test('protects all API routes with 401 when unauthenticated and enforces auth form POST method', async ({
    page,
    request,
  }) => {
    const getPoints = await request.get('/api/points');
    expect(getPoints.status()).toBe(401);

    const postPurchase = await request.post('/api/points/purchase', {
      data: { packageId: 'topup_100' },
    });
    expect(postPurchase.status()).toBe(401);

    const postProcess = await request.post('/api/sources/process', {
      data: { notebookId: 'demo', url: 'https://example.com' },
    });
    expect(postProcess.status()).toBe(401);

    const postUploadUrl = await request.post('/api/storage/upload-url', {
      data: { notebookId: 'demo', sourceId: 's1', fileName: 'a.pdf' },
    });
    expect(postUploadUrl.status()).toBe(401);

    const postUpload = await request.post('/api/storage/upload');
    expect(postUpload.status()).toBe(401);

    const getMedia = await request.get('/api/storage/media?path=sources-temp/x.pdf&sig=bad');
    expect(getMedia.status()).toBe(403);

    const postChat = await request.post('/api/chat', {
      data: { notebookId: 'demo', question: 'Tes' },
    });
    expect(postChat.status()).toBe(401);

    const postFriendSearch = await request.post('/api/friends/search', {
      data: { email: 'demo@example.com' },
    });
    expect(postFriendSearch.status()).toBe(401);

    const postFriendAccept = await request.post('/api/friends/accept', {
      data: { friendshipId: 'fs-1' },
    });
    expect(postFriendAccept.status()).toBe(401);

    const deleteNotebookRes = await request.delete('/api/notebooks/demo');
    expect(deleteNotebookRes.status()).toBe(401);

    const postStudio = await request.post('/api/studio/generate', {
      data: { notebookId: 'demo', type: 'summary' },
    });
    expect(postStudio.status()).toBe(401);

    const deleteStudio = await request.delete('/api/studio/out-1?notebookId=demo');
    expect(deleteStudio.status()).toBe(401);

    await page.goto('/login');
    await expect(page.locator('form')).toHaveAttribute('method', /post/i);
    await page.goto('/register');
    await expect(page.locator('form')).toHaveAttribute('method', /post/i);
  });
});
