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
    await expect(page.getByLabel('Email')).toBeVisible();
    await expect(page.getByLabel('Kata Sandi', { exact: true })).toBeVisible();

    await page.goto('/register');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByLabel('Email')).toBeVisible();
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

  test('protects all API routes with 401 when unauthenticated', async ({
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

    const postChat = await request.post('/api/chat', {
      data: { notebookId: 'demo', question: 'Tes' },
    });
    expect(postChat.status()).toBe(401);
  });
});
