import { expect, test, type Page } from '@playwright/test';

const errors: string[] = [];
test.beforeEach(async ({ page, request }) => {
  expect((await request.post('/api/demo/reset', { data: {} })).ok()).toBe(true);
  errors.length = 0;
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/fonts\.(googleapis|gstatic)/.test(m.text())) errors.push(`console: ${m.text()}`);
  });
});
test.afterEach(() => {
  expect(errors, 'browser console errors').toEqual([]);
});

const view = (page: Page, name: string) => page.getByRole('navigation', { name: 'Views' }).getByRole('button', { name });
const card = (page: Page) => page.getByTestId('decision-card').first();

async function approve(page: Page, id: string) {
  await view(page, 'Brand workspace').click();
  await page.getByTestId(`q-${id}`).click();
  await page.getByTestId('approve').click();
  await expect(page.getByTestId('toast')).toContainText('Approved as a draft');
}
async function publish(page: Page) {
  await page.getByTestId('publish').click();
  await expect(page.getByTestId('toast')).toContainText('published to the local decision service');
  await expect(page.getByTestId('toast')).toContainText('External destinations require connected adapters');
}

test('shopper view is the default: missing evidence → qualified answer + brand task; unrelated unknowns do not appear', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'A shopper asks their AI assistant for help' })).toBeVisible();
  await expect(page.getByText('Illustrative pilot · fictional data')).toBeVisible();
  await expect(page.getByTestId('rl-answer')).toContainText("Cairngorm 3L Shell is the closest match, but Ridgeline hasn't confirmed fits over a thick fleece.");
  await expect(page.getByTestId('rl-answer')).toContainText('Munro Packable is lighter and £45 cheaper, but limited to light rain.');
  await expect(page.getByTestId('rl-qual')).toContainText('passed to Ridgeline');
  await expect(page.getByText('Brand task created')).toBeVisible();
  await expect(card(page)).not.toContainText('helmet');
  await expect(page.getByTestId('rl-buy')).toHaveCount(0);
});

test('approval alone changes nothing; publication updates both the shopper card and the agent response', async ({ page }) => {
  await page.goto('/');
  await approve(page, 'kp-cg-layer');
  await expect(page.getByTestId('release-label')).toHaveText('release v1');
  await expect(page.getByTestId('preview')).toContainText('After publication');
  await view(page, 'Shopper experience').click();
  await expect(page.getByTestId('rl-qual')).toBeVisible(); // still the old, published answer

  await view(page, 'Brand workspace').click();
  await publish(page);
  await expect(page.getByTestId('release-label')).toHaveText('release v2');

  await view(page, 'Shopper experience').click();
  await expect(page.getByTestId('rl-ask')).toContainText('chest measurement');
  const c = card(page);
  await c.getByLabel('Chest (cm)').fill('30');
  await c.getByRole('button', { name: 'Check my size' }).click();
  await expect(page.locator('#hErr')).toContainText('between 70 and 140');
  await c.getByLabel('Chest (cm)').fill('96');
  await c.getByLabel('Preferred fit').selectOption('regular');
  await c.getByRole('button', { name: 'Check my size' }).click();
  await expect(page.getByTestId('rl-answer')).toContainText('Cairngorm 3L Shell is the better match for this trip.');
  await expect(page.getByTestId('rl-rec')).toContainText('Cairngorm 3L Shell · Size L');
  await expect(page.getByTestId('rl-rec')).toContainText('not a validated sizing model');
  await expect(page.getByTestId('rl-buy')).toBeVisible();

  // Agent channel (technical drawer) shows the same answer from the same release.
  await page.getByTestId('open-tech').click();
  await expect(page.getByTestId('agent-status')).toHaveText('Verified match');
  await expect(page.getByTestId('decision-json')).toContainText('"size": "L"');
  await expect(page.getByTestId('decision-json')).toContainText('"knowledge_version": "v2"');
});

test('£150 follow-up updates the budget, keeps the measurement and explains that nothing qualifies', async ({ page }) => {
  await page.goto('/');
  await page.getByText('Demo controls').click();
  await page.getByRole('button', { name: 'Shopper measurement shared' }).click();
  await expect(page.getByTestId('toast')).toContainText('measurement shared');
  await expect(page.getByTestId('rl-rec')).toContainText('Size L');
  await page.getByLabel('Message the assistant').fill('Actually my budget is £150. What would you recommend for the same trip?');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByTestId('assistant-reply').last()).toContainText('Updated your budget to £150');
  const latest = page.getByTestId('decision-card').last();
  await expect(latest.getByTestId('rl-answer')).toContainText("None of Ridgeline's options fit this request as stated.");
  await expect(latest.getByTestId('rl-answer')).toContainText('£185 is over budget');
  await expect(latest.getByTestId('rl-answer')).toContainText('Raising the budget to £185');
  await expect(latest.getByTestId('rl-mis')).toBeVisible();
  await expect(page.locator('main')).not.toContainText(/<=\s?140|70 and 140|chest_measurement_cm|Invalid arguments/);
  // Unsupported text gets a bounded clarification, not a fake answer.
  await page.getByLabel('Message the assistant').fill('what colours does it come in?');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByTestId('assistant-reply').last()).toContainText('I can update your budget');
});

test('text fallback agrees with the interactive card; purchase is a labelled demo handoff', async ({ page, request }) => {
  await request.post('/api/proposals/kp-cg-layer/approve', { data: {} });
  await request.post('/api/releases/publish', { data: {} });
  await request.put('/api/shopper-context', { data: { chest_measurement_cm: 96, preferred_fit: 'regular', layer: 'thick_fleece' } });
  await page.goto('/');
  const lead = await page.getByTestId('rl-answer').locator('h3').innerText();
  await page.getByRole('button', { name: 'Text only' }).click();
  await expect(page.getByTestId('text-fallback')).toContainText(lead);
  await expect(page.getByTestId('text-fallback')).toContainText('maps to L');
  await page.getByRole('button', { name: 'Interactive card' }).click();
  await page.getByRole('button', { name: 'Ridgeline site' }).click();
  await expect(page.getByRole('dialog')).toContainText('No order is placed');
  await page.getByRole('button', { name: 'Return to the conversation' }).click();
  await view(page, 'Business impact').click();
  await expect(page.getByTestId('journey')).toContainText('1 demo handoffs recorded');
});

test('negative scenario: unknown before, supported exclusion after the limitation is published', async ({ page }) => {
  await page.goto('/');
  await page.getByText('Demo controls').click();
  await page.getByRole('button', { name: /Alpine climbing/ }).click();
  await expect(page.getByTestId('rl-answer')).toContainText('No verified suitable Ridgeline product; relevant suitability remains unknown.');
  await approve(page, 'kp-cg-alpine');
  await publish(page);
  await view(page, 'Shopper experience').click();
  await expect(page.getByTestId('rl-answer')).toContainText('Not suitable: an approved limitation conflicts with the requirement.');
  await view(page, 'Business impact').click();
  await expect(page.getByTestId('quality')).toContainText('Excluded with an approved reason');
});

test('unsupported claim is blocked; evidence request becomes a persistent task', async ({ page }) => {
  await page.goto('/#brand');
  await page.getByTestId('q-kp-cg-subzero').click();
  await expect(page.getByTestId('approve')).toBeDisabled();
  await expect(page.getByTestId('risk-reason')).toContainText('High-risk claims cannot be approved');
  await page.getByTestId('request-evidence').click();
  await expect(page.getByTestId('evidence-task')).toContainText('awaiting response');
  await page.reload();
  await page.getByTestId('q-kp-cg-subzero').click();
  await expect(page.getByTestId('evidence-task')).toBeVisible();
});

test('business impact: controlled comparison applies the same context; journey names the information received', async ({ page, request }) => {
  await request.post('/api/proposals/kp-cg-layer/approve', { data: {} });
  await request.post('/api/releases/publish', { data: {} });
  await page.goto('/#impact');
  await expect(page.getByTestId('count-basic')).toHaveText('1 of 2 eligible');
  await expect(page.getByTestId('count-enriched')).toHaveText('2 of 2 eligible');
  await expect(page.getByTestId('count-service')).toHaveText('2 of 2 eligible');
  await expect(page.getByTestId('controlled')).toContainText('Chest 96 cm · regular fit');
  await expect(page.getByTestId('received')).toContainText('Chest 96 cm · regular fit');
  await expect(page.getByRole('tooltip', { includeHidden: true })).toContainText('eligible unbranded journeys');
  await expect(page.locator('main')).not.toContainText(/revenue lift|conversion rate|%/);
});

test('technical drawer keeps the agent journey and PAP tests, labelled accurately', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('open-tech').click();
  await page.getByTestId('run-agent').click();
  await expect(page.getByRole('heading', { name: /Scripted MCP journey/ })).toBeVisible();
  await expect(page.getByTestId('grade-args_valid')).toContainText('Pass');
  await page.getByRole('tab', { name: 'PAP discovery' }).click();
  await expect(page.getByText('not global product discovery')).toBeVisible();
  await page.getByTestId('pap-run').click();
  await expect(page.getByTestId('pap-status')).toHaveText('Complete');
  await page.getByLabel('Test condition').selectOption('domain');
  await page.getByTestId('pap-run').click();
  await expect(page.getByTestId('pap-trace')).toContainText('Organization domain does not match');
  await page.getByTestId('pap-blocked').click();
  await expect(page.getByTestId('pap-trace')).toContainText('Only public research tools are available');
  await page.getByRole('tab', { name: 'MCP call log' }).click();
  await expect(page.getByTestId('mcp-log')).toContainText('evaluate_product_requirements');
});

test('reset returns to a repeatable interview start', async ({ page }) => {
  await page.goto('/#brand');
  await page.getByTestId('q-kp-cg-layer').click();
  await page.getByTestId('approve').click();
  await page.getByTestId('publish').click();
  await expect(page.getByTestId('release-label')).toHaveText('release v2');
  await page.getByText('Demo controls').click();
  await page.getByTestId('reset').click();
  await expect(page.getByTestId('release-label')).toHaveText('release v1');
  await expect(page.getByRole('heading', { name: 'A shopper asks their AI assistant for help' })).toBeVisible();
  await expect(page.getByTestId('rl-qual')).toBeVisible();
});

test('responsive at 360px: no horizontal scroll on any view @mobile', async ({ page }) => {
  for (const hash of ['shopper', 'brand', 'impact']) {
    await page.goto(`/#${hash}`);
    await page.waitForLoadState('networkidle');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, hash).toBeLessThanOrEqual(1);
  }
});
