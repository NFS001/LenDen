import { expect, test, type Locator } from '@playwright/test';

test.use({ baseURL: process.env.LENDEN_UI_URL || 'http://127.0.0.1:5194', channel: process.env.LENDEN_BROWSER });

test('password visibility is local to each field and never submits the form', async ({ page }) => {
  const posts: string[] = [];
  page.on('request', r => { if (r.method() === 'POST') posts.push(r.url()); });
  await page.goto('/login');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Switch to English').click();
  async function toggle(field: Locator) {
    const input = field.locator('input');
    await expect(input).toHaveAttribute('type', 'password');
    await input.fill('Example-password-42');
    await field.getByRole('button', { name: 'Show password' }).click();
    await expect(input).toHaveAttribute('type', 'text');
    await field.getByRole('button', { name: 'Hide password' }).press('Enter');
    await expect(input).toHaveAttribute('type', 'password');
    await expect(input).toHaveValue('Example-password-42');
  }
  await toggle(page.locator('.sign-in-form .password-field'));
  await button('Register business').click();
  await toggle(page.locator('.password-field'));
  await page.goto('/login');
  await page.setViewportSize({ width: 375, height: 750 });
  await button('Driver login').click();
  await toggle(page.locator('.password-field').first());
  await page.getByText('Register as a driver', { exact: true }).click();
  await toggle(page.locator('.driver-join .password-field'));
  expect(posts).toEqual([]);
});
