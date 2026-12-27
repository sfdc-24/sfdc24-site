const { test, expect } = require('@playwright/test');
const { install, open, expectPlain } = require('./conferences_plain_helper.cjs');

test.beforeEach(install);

test('the only action is the contact link, and it leads to the request form', async ({ page }) => {
  await open(page);
  await expect(page.locator('#conference-invite, .invite')).toHaveCount(0);
  await expect(page.locator('#conference-contact')).toHaveText('Contact the team');
  await expect(page.locator('#conference-contact')).toHaveAttribute('href', '/preview/?want=talk#apply');
  await expect(page.locator('main a[href^="mailto:"]')).toHaveCount(0);
});
