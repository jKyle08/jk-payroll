// ==============================================================================
// PAYPULSE — MODULE 3, PHASE P5.1: REMEDIATION VERIFICATION SUITE
// Verifies the two P5.0 confirmed defects in live Chrome:
//   - P5.0-DEF-02 (High): Portal modal rendering + background inert isolation,
//     nested confirmation dialog, Escape/Tab/Shift+Tab, focus restoration, cleanup.
//   - P5.0-DEF-01 (Critical): Fail-closed POST /api/auth/switch-organization,
//     A -> B -> A propagation, failed/unauthorized switch rollback, rapid-click
//     locking, and stale Org-A response suppression.
// File: tests/e2e/p5-1-remediation-verification.spec.ts
// ==============================================================================

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';

const EVIDENCE_DIR = path.resolve('test-results/p5-1');

function ensureEvidenceDir(): void {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
}

function sha256Short(value: string | null | undefined): string | null {
  if (!value) return null;
  return crypto.createHash('sha256').update(value).digest('hex').slice(0, 16);
}

async function seedBrowserSession(page: Page, persona: 'orgA_admin' | 'multi_org_super') {
  const res = await page.request.get(`http://127.0.0.1:3417/__e2e/session/${persona}`);
  expect(res.ok()).toBeTruthy();
  const payload = await res.json();

  await page.addInitScript(
    ({ token, user }) => {
      window.localStorage.setItem('token', token);
      window.localStorage.setItem('currentUser', JSON.stringify(user));
    },
    { token: payload.token, user: payload.user }
  );

  return {
    tokenHash: sha256Short(payload.token),
  };
}

test.describe('Module 3 Phase P5.1 — Scoped Remediation Verification', () => {
  test.beforeAll(async ({ request }) => {
    ensureEvidenceDir();
    const statusRes = await request.get('http://127.0.0.1:3417/__e2e/offline-status');
    expect(statusRes.ok()).toBeTruthy();
    const status = await statusRes.json();
    expect(status.supabaseConfigured).toBe(false);
    expect(status.offlineUnitTestMode).toBe(true);
  });

  // ============================================================================
  // 1. P5.0-DEF-02 REMEDIATION: MODAL INERTNESS, STACKING, KEYBOARD & FOCUS
  // ============================================================================
  test('P5.1-MODAL-01: Portaled detail modal & stacked confirm dialog are interactive while background is inert', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${err.message}`));

    await seedBrowserSession(page, 'orgA_admin');
    await page.goto('/admin/organization-members');

    await expect(page.getByText('Alice Alpha')).toBeVisible({ timeout: 15_000 });

    // Open Detail Modal
    const detailsBtn = page.getByRole('button', { name: 'View details for Alice Alpha' });
    await detailsBtn.click();

    const detailDialog = page.locator('[role="dialog"][data-modal-container="true"]').first();
    await expect(detailDialog).toBeVisible({ timeout: 10_000 });
    await expect(detailDialog.getByText('alice.alpha@org-a.test')).toBeVisible({ timeout: 10_000 });
    await page.waitForTimeout(120);

    // 1. Verify Detail Modal has NO inert/aria-hidden ancestor, while #root > div IS inert
    const detailDomState = await page.evaluate(() => {
      const dialog = document.querySelector('[role="dialog"][data-modal-container="true"]') as HTMLElement | null;
      let hasInertAncestor = false;
      let hasAriaHiddenAncestor = false;
      let cur = dialog?.parentElement || null;
      while (cur) {
        if (cur.hasAttribute('inert') || (cur as any).inert) hasInertAncestor = true;
        if (cur.getAttribute('aria-hidden') === 'true') hasAriaHiddenAncestor = true;
        cur = cur.parentElement;
      }
      const rootChildren = Array.from(document.getElementById('root')?.children || []).map((c) => ({
        hasInert: c.hasAttribute('inert'),
        ariaHidden: c.getAttribute('aria-hidden'),
        containsDialog: Boolean(dialog && c.contains(dialog)),
      }));
      return {
        parentTag: dialog?.parentElement?.tagName.toLowerCase(),
        hasInertAncestor,
        hasAriaHiddenAncestor,
        rootChildren,
      };
    });

    expect(detailDomState.parentTag).toBe('body');
    expect(detailDomState.hasInertAncestor).toBe(false);
    expect(detailDomState.hasAriaHiddenAncestor).toBe(false);
    expect(detailDomState.rootChildren.length).toBeGreaterThan(0);
    expect(detailDomState.rootChildren.every((c) => c.hasInert && c.ariaHidden === 'true' && !c.containsDialog)).toBe(true);

    // 2. Focus close button inside modal & verify activeElement is inside dialog
    const closeBtn = detailDialog.getByRole('button', { name: 'Close modal' });
    await closeBtn.focus();
    const closeFocused = await page.evaluate(() => {
      const dialog = document.querySelector('[role="dialog"][data-modal-container="true"]');
      return Boolean(dialog && dialog.contains(document.activeElement));
    });
    expect(closeFocused).toBe(true);

    await page.screenshot({
      path: path.join(EVIDENCE_DIR, 'p5-1-modal-detail-interactive.png'),
      fullPage: true,
    });

    // 3. Open nested Deactivate Membership confirmation dialog
    const deactivateBtn = detailDialog.getByRole('button', { name: /Deactivate Membership/i });
    await expect(deactivateBtn).toBeVisible();
    await deactivateBtn.click();

    const allDialogs = page.locator('[role="dialog"][data-modal-container="true"]');
    await expect(allDialogs).toHaveCount(2, { timeout: 5_000 });
    const confirmDialog = allDialogs.nth(1);
    await expect(confirmDialog.getByText('Deactivate Organization Membership')).toBeVisible();
    await page.waitForTimeout(120);

    // Verify top dialog is interactive & underlying detail card is inert
    const stackedDomState = await page.evaluate(() => {
      const dialogs = Array.from(document.querySelectorAll('[role="dialog"][data-modal-container="true"]'));
      const firstCard = dialogs[0]?.querySelector('[tabindex="-1"]');
      const secondCard = dialogs[1]?.querySelector('[tabindex="-1"]');
      return {
        dialogCount: dialogs.length,
        detailCardInert: Boolean(firstCard?.hasAttribute('inert')),
        detailCardAriaHidden: firstCard?.getAttribute('aria-hidden'),
        confirmCardInert: Boolean(secondCard?.hasAttribute('inert')),
        confirmCardAriaHidden: secondCard?.getAttribute('aria-hidden'),
      };
    });

    expect(stackedDomState.dialogCount).toBe(2);
    expect(stackedDomState.detailCardInert).toBe(true);
    expect(stackedDomState.detailCardAriaHidden).toBe('true');
    expect(stackedDomState.confirmCardInert).toBe(false);
    expect(stackedDomState.confirmCardAriaHidden).toBeNull();

    // Verify typing into textarea inside confirmation dialog works
    const reasonBox = confirmDialog.locator('#deactivate-member-reason');
    await reasonBox.fill('P5.1 modal interactivity check');
    await expect(reasonBox).toHaveValue('P5.1 modal interactivity check');

    await page.screenshot({
      path: path.join(EVIDENCE_DIR, 'p5-1-modal-stacked-confirm.png'),
      fullPage: true,
    });

    // 4. Verify Tab and Shift+Tab keep focus strictly inside top confirmation dialog
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab');
      const insideTop = await page.evaluate(() => {
        const dialogs = document.querySelectorAll('[role="dialog"][data-modal-container="true"]');
        const top = dialogs[dialogs.length - 1];
        return Boolean(top && top.contains(document.activeElement));
      });
      expect(insideTop).toBe(true);
    }
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('Shift+Tab');
      const insideTop = await page.evaluate(() => {
        const dialogs = document.querySelectorAll('[role="dialog"][data-modal-container="true"]');
        const top = dialogs[dialogs.length - 1];
        return Boolean(top && top.contains(document.activeElement));
      });
      expect(insideTop).toBe(true);
    }

    // 5. Press Escape once: ONLY top confirmation dialog closes; Detail Modal stays open & un-inerted
    await page.keyboard.press('Escape');
    await expect(allDialogs).toHaveCount(1, { timeout: 5_000 });
    await expect(detailDialog.getByText('alice.alpha@org-a.test')).toBeVisible();
    // Allow Modal's 50ms focus restoration timer to settle
    await page.waitForTimeout(120);

    const afterFirstEscapeState = await page.evaluate(() => {
      const dialog = document.querySelector('[role="dialog"][data-modal-container="true"]');
      const card = dialog?.querySelector('[tabindex="-1"]');
      return {
        detailCardInert: Boolean(card?.hasAttribute('inert')),
        detailCardAriaHidden: card?.getAttribute('aria-hidden'),
        activeInsideDetail: Boolean(dialog && dialog.contains(document.activeElement)),
      };
    });
    expect(afterFirstEscapeState.detailCardInert).toBe(false);
    expect(afterFirstEscapeState.detailCardAriaHidden).toBeNull();
    expect(afterFirstEscapeState.activeInsideDetail).toBe(true);

    // 6. Close Detail Modal via its Close button -> zero stale inert/aria-hidden on #root
    await closeBtn.click();
    await expect(allDialogs).toHaveCount(0, { timeout: 5_000 });

    const postCloseCleanup = await page.evaluate(() => {
      const rootChildren = Array.from(document.getElementById('root')?.children || []).map((c) => ({
        hasInert: c.hasAttribute('inert'),
        ariaHidden: c.getAttribute('aria-hidden'),
      }));
      return {
        rootChildren,
        bodyOverflow: document.body.style.overflow,
      };
    });

    expect(postCloseCleanup.rootChildren.every((c) => !c.hasInert && c.ariaHidden === null)).toBe(true);
    expect(consoleErrors).toEqual([]);

    fs.writeFileSync(
      path.join(EVIDENCE_DIR, 'p5-1-modal-evidence.json'),
      JSON.stringify(
        {
          probe: 'P5.1-MODAL-01',
          detailDomState,
          stackedDomState,
          afterFirstEscapeState,
          postCloseCleanup,
          consoleErrors,
          passed: true,
        },
        null,
        2
      )
    );
  });

  // ============================================================================
  // 2. P5.0-DEF-01 REMEDIATION: ORG SWITCH A -> B -> A PROPAGATION
  // ============================================================================
  test('P5.1-ORGSWITCH-01: OrganizationSwitcherModal calls switch-organization, updates useAuth/JWT, and refetches Org B -> Org A', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const apiEvents: Array<{
      method: string;
      path: string;
      status: number;
      authTokenHash: string | null;
    }> = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${err.message}`));
    page.on('response', (res) => {
      const url = new URL(res.url());
      if (url.pathname.startsWith('/api/')) {
        const authHeader = res.request().headers()['authorization'] || '';
        const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
        apiEvents.push({
          method: res.request().method(),
          path: `${url.pathname}${url.search}`,
          status: res.status(),
          authTokenHash: sha256Short(bearer),
        });
      }
    });

    const initialSession = await seedBrowserSession(page, 'multi_org_super');
    await page.goto('/admin/organization-members');

    // Verify Org A initial state
    await expect(page.getByText('Alice Alpha')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('sidebar-org-switcher-button')).toContainText('Alpha Diagnostics Corp');

    // Switch A -> B via actual OrganizationSwitcherModal
    await page.getByTestId('sidebar-org-switcher-button').click();
    const switcherDialog = page.locator('[role="dialog"][aria-labelledby="switcher-modal-title"]');
    await expect(switcherDialog).toBeVisible({ timeout: 5_000 });
    await switcherDialog.getByText('Beta Logistics Group').first().click();

    // Wait for modal to close and Org B members to load
    await expect(switcherDialog).toBeHidden({ timeout: 10_000 });
    await expect(page.getByText('Bianca Beta')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Bruno Beta')).toBeVisible();
    await expect(page.getByText('Alice Alpha')).toHaveCount(0);
    await expect(page.getByText('Aaron Alpha')).toHaveCount(0);

    // Verify sidebar, page header pill, localStorage.currentUser, and token hash all agree on Org B
    const orgBState = await page.evaluate(() => {
      const user = JSON.parse(window.localStorage.getItem('currentUser') || 'null');
      return {
        sidebarOrg: (document.querySelector('[data-testid="sidebar-org-switcher-button"]')?.textContent || '').trim(),
        pageHeader: (document.querySelector('main h1')?.parentElement?.parentElement?.textContent || '').trim(),
        storedTenantId: user?.tenantId,
        storedOrgId: user?.organizationId,
        storedTenantCode: user?.tenantCode,
        storedTenantName: user?.tenantName,
      };
    });
    const orgBTokenHash = sha256Short(await page.evaluate(() => window.localStorage.getItem('token')));

    expect(orgBState.sidebarOrg).toContain('Beta Logistics Group');
    expect(orgBState.pageHeader).toContain('Beta Logistics Group');
    expect(orgBState.storedTenantId).toBe('55000000-0000-4000-8000-000000000002');
    expect(orgBState.storedOrgId).toBe('55000000-0000-4000-8000-000000000002');
    expect(orgBState.storedTenantCode).toBe('ORG-BETA');
    expect(orgBTokenHash).not.toBe(initialSession.tokenHash);

    await page.screenshot({
      path: path.join(EVIDENCE_DIR, 'p5-1-org-switch-to-b.png'),
      fullPage: true,
    });

    // Switch B -> A via actual OrganizationSwitcherModal
    await page.getByTestId('sidebar-org-switcher-button').click();
    await expect(switcherDialog).toBeVisible({ timeout: 5_000 });
    await switcherDialog.getByText('Alpha Diagnostics Corp').first().click();

    await expect(switcherDialog).toBeHidden({ timeout: 10_000 });
    await expect(page.getByText('Alice Alpha')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Bianca Beta')).toHaveCount(0);

    const orgAAgainState = await page.evaluate(() => {
      const user = JSON.parse(window.localStorage.getItem('currentUser') || 'null');
      return {
        sidebarOrg: (document.querySelector('[data-testid="sidebar-org-switcher-button"]')?.textContent || '').trim(),
        pageHeader: (document.querySelector('main h1')?.parentElement?.parentElement?.textContent || '').trim(),
        storedTenantId: user?.tenantId,
        storedTenantCode: user?.tenantCode,
      };
    });
    expect(orgAAgainState.sidebarOrg).toContain('Alpha Diagnostics Corp');
    expect(orgAAgainState.pageHeader).toContain('Alpha Diagnostics Corp');
    expect(orgAAgainState.storedTenantId).toBe('55000000-0000-4000-8000-000000000001');

    const switchCalls = apiEvents.filter((e) => e.path === '/api/auth/switch-organization');
    expect(switchCalls.length).toBe(2);
    expect(switchCalls.every((c) => c.status === 200)).toBe(true);
    expect(consoleErrors).toEqual([]);

    fs.writeFileSync(
      path.join(EVIDENCE_DIR, 'p5-1-org-switch-evidence.json'),
      JSON.stringify(
        {
          probe: 'P5.1-ORGSWITCH-01',
          initialTokenHash: initialSession.tokenHash,
          orgBTokenHash,
          orgBState,
          orgAAgainState,
          switchCallCount: switchCalls.length,
          apiEvents,
          consoleErrors,
          passed: true,
        },
        null,
        2
      )
    );
  });

  // ============================================================================
  // 3. P5.0-DEF-01 REGRESSION: FAILED SWITCH, RAPID CLICKS & STALE ORG-A RESPONSE
  // ============================================================================
  test('P5.1-ORGSWITCH-02: Failed switch retains Org A, rapid clicks stay single-flight, and stale Org-A response cannot overwrite Org B', async ({
    page,
  }) => {
    await seedBrowserSession(page, 'multi_org_super');
    await page.goto('/admin/organization-members');
    await expect(page.getByText('Alice Alpha')).toBeVisible({ timeout: 15_000 });

    const beforeTokenHash = sha256Short(await page.evaluate(() => window.localStorage.getItem('token')));

    // --- Case A: Backend rejects unauthorized/inactive target org (403 TENANT_ACCESS_DENIED) ---
    await page.route('**/api/auth/switch-organization', async (route) => {
      await route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({
          error: 'Access denied to requested organization',
          code: 'TENANT_ACCESS_DENIED',
        }),
      });
    });

    await page.getByTestId('sidebar-org-switcher-button').click();
    const switcherDialog = page.locator('[role="dialog"][aria-labelledby="switcher-modal-title"]');
    await expect(switcherDialog).toBeVisible();
    await switcherDialog.getByText('Beta Logistics Group').first().click();

    // Error toast appears; Org A remains active everywhere
    await expect(page.getByText('Organization Switch Failed')).toBeVisible({ timeout: 5_000 });
    await expect(page.getByText('Access denied to requested organization')).toBeVisible();

    // Close modal and verify Org A is completely preserved
    await switcherDialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(switcherDialog).toBeHidden();

    const afterFailedSwitch = await page.evaluate(() => {
      const user = JSON.parse(window.localStorage.getItem('currentUser') || 'null');
      return {
        sidebarOrg: (document.querySelector('[data-testid="sidebar-org-switcher-button"]')?.textContent || '').trim(),
        storedTenantId: user?.tenantId,
      };
    });
    const afterFailedTokenHash = sha256Short(await page.evaluate(() => window.localStorage.getItem('token')));

    expect(afterFailedSwitch.sidebarOrg).toContain('Alpha Diagnostics Corp');
    expect(afterFailedSwitch.storedTenantId).toBe('55000000-0000-4000-8000-000000000001');
    expect(afterFailedTokenHash).toBe(beforeTokenHash);
    await expect(page.getByText('Alice Alpha')).toBeVisible();

    await page.unroute('**/api/auth/switch-organization');

    // --- Case B: Stale Org-A list response + rapid overlapping clicks during A -> B switch ---
    let switchPostCount = 0;
    await page.route('**/api/auth/switch-organization', async (route) => {
      switchPostCount += 1;
      await new Promise((r) => setTimeout(r, 400));
      await route.continue();
    });

    let delayedOrgARequestCaptured = false;
    await page.route('**/api/organization-members*', async (route) => {
      const authHeader = route.request().headers()['authorization'] || '';
      const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
      const reqHash = sha256Short(bearer);
      // Delay the Org-A refresh request so it resolves AFTER Org B has already loaded
      if (reqHash === beforeTokenHash && !delayedOrgARequestCaptured) {
        delayedOrgARequestCaptured = true;
        await new Promise((r) => setTimeout(r, 1_400));
      }
      await route.continue();
    });

    // Trigger an Org-A refresh (delayed 1400ms), then immediately switch to Org B with rapid double-click
    await page.getByRole('button', { name: 'Refresh organization members' }).click();
    await page.getByTestId('sidebar-org-switcher-button').click();
    await expect(switcherDialog).toBeVisible();

    const betaRow = switcherDialog.getByText('Beta Logistics Group').first();
    await betaRow.click();
    await betaRow.click({ force: true }).catch(() => {});

    await expect(switcherDialog).toBeHidden({ timeout: 10_000 });
    await expect(page.getByText('Bianca Beta')).toBeVisible({ timeout: 15_000 });

    // Wait past the delayed Org-A response to confirm stale Org-A data never overwrites Org B
    await page.waitForTimeout(1_600);
    await expect(page.getByText('Bianca Beta')).toBeVisible();
    await expect(page.getByText('Alice Alpha')).toHaveCount(0);
    expect(switchPostCount).toBe(1);

    fs.writeFileSync(
      path.join(EVIDENCE_DIR, 'p5-1-failure-and-stale-evidence.json'),
      JSON.stringify(
        {
          probe: 'P5.1-ORGSWITCH-02',
          failedSwitchRetainedOrgA: true,
          delayedOrgARequestCaptured,
          switchPostCountOnRapidClick: switchPostCount,
          staleOrgADiscarded: true,
          passed: true,
        },
        null,
        2
      )
    );
  });
});
