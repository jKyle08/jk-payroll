// ==============================================================================
// PAYPULSE — MODULE 3, PHASE P5.0: DIAGNOSTIC BROWSER PREFLIGHT PROBES
// Executes strictly the two authorized diagnostic probes:
//   - P5-B-01: Inline Modal Inertness
//   - P5-A-10: Organization Switcher Propagation
//
// Strictly read-only with respect to application source. Captures structured
// redacted evidence, screenshots, and Playwright traces for PO review.
// File: tests/e2e/p5-0-diagnostic-probes.spec.ts
// ==============================================================================

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';

const EVIDENCE_DIR = path.resolve('test-results/p5-0');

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
    redactedUser: {
      userId: payload.user.userId,
      tenantId: payload.user.tenantId,
      organizationId: payload.user.organizationId,
      tenantName: payload.user.tenantName,
      tenantCode: payload.user.tenantCode,
      isTenantAdmin: payload.user.isTenantAdmin,
      isSuperAdmin: payload.user.isSuperAdmin,
    },
  };
}

test.describe('Module 3 Phase P5.0 — Diagnostic Browser Preflight', () => {
  test.beforeAll(async ({ request }) => {
    ensureEvidenceDir();
    // Verify offline safety invariant on the running local API server
    const statusRes = await request.get('http://127.0.0.1:3417/__e2e/offline-status');
    expect(statusRes.ok()).toBeTruthy();
    const status = await statusRes.json();
    expect(status.paypulseEnv).toBe('test');
    expect(status.nodeEnv).toBe('test');
    expect(status.runHostedSupabaseTests).toBe('false');
    expect(status.allowLocalJwt).toBe('true');
    expect(status.supabaseConfigured).toBe(false);
    expect(status.offlineUnitTestMode).toBe(true);
    fs.writeFileSync(
      path.join(EVIDENCE_DIR, 'offline-safety-evidence.json'),
      JSON.stringify(status, null, 2)
    );
  });

  // ============================================================================
  // DIAGNOSTIC PROBE P5-B-01: INLINE MODAL INERTNESS
  // ============================================================================
  test('P5-B-01: Inline Modal Inertness (Detail Modal + Stacked Confirm Dialog)', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      consoleErrors.push(`pageerror: ${err.message}`);
    });

    await seedBrowserSession(page, 'orgA_admin');
    await page.goto('/admin/organization-members');

    // Wait for Org A member list to render
    await expect(page.getByText('Alice Alpha')).toBeVisible({ timeout: 15_000 });

    // Open Member Detail Modal for Alice Alpha
    const detailsBtn = page.getByRole('button', { name: 'View details for Alice Alpha' });
    await expect(detailsBtn).toBeVisible();
    await detailsBtn.click();

    // Wait for modal container and detail content to render
    const detailDialog = page.locator('[role="dialog"][data-modal-container="true"]').first();
    await expect(detailDialog).toBeVisible({ timeout: 10_000 });
    await expect(detailDialog.getByText('alice.alpha@org-a.test')).toBeVisible({
      timeout: 10_000,
    });
    // Allow Modal's 50ms focus timer to fire
    await page.waitForTimeout(150);

    await page.screenshot({
      path: path.join(EVIDENCE_DIR, 'p5-b-01-detail-modal.png'),
      fullPage: true,
    });

    // Inspect DOM hierarchy, ancestor inert/aria-hidden attributes, and activeElement
    const detailInspection = await page.evaluate(() => {
      const dialog = document.querySelector('[role="dialog"][data-modal-container="true"]');
      const ancestors: Array<{
        tag: string;
        id: string;
        role: string | null;
        dataModalContainer: string | null;
        hasInertAttr: boolean;
        inertProp: boolean;
        ariaHidden: string | null;
        classPreview: string;
      }> = [];

      let el: HTMLElement | null = dialog as HTMLElement | null;
      while (el) {
        ancestors.push({
          tag: el.tagName.toLowerCase(),
          id: el.id || '',
          role: el.getAttribute('role'),
          dataModalContainer: el.getAttribute('data-modal-container'),
          hasInertAttr: el.hasAttribute('inert'),
          inertProp: Boolean((el as any).inert),
          ariaHidden: el.getAttribute('aria-hidden'),
          classPreview: (el.className || '').toString().slice(0, 80),
        });
        el = el.parentElement;
      }

      const rootEl = document.getElementById('root');
      const rootChildren = rootEl
        ? Array.from(rootEl.children).map((c) => ({
            tag: c.tagName.toLowerCase(),
            id: c.id || '',
            hasInertAttr: c.hasAttribute('inert'),
            inertProp: Boolean((c as any).inert),
            ariaHidden: c.getAttribute('aria-hidden'),
            containsDialog: Boolean(dialog && c.contains(dialog)),
          }))
        : [];

      const closeBtn = dialog?.querySelector('button[aria-label="Close modal"]') as HTMLElement | null;
      if (closeBtn) {
        closeBtn.focus();
      }
      const activeAfterCloseFocus = document.activeElement
        ? {
            tag: document.activeElement.tagName.toLowerCase(),
            ariaLabel: document.activeElement.getAttribute('aria-label'),
            text: (document.activeElement.textContent || '').trim().slice(0, 60),
            isInsideDialog: Boolean(dialog && dialog.contains(document.activeElement)),
          }
        : null;

      return {
        dialogFound: Boolean(dialog),
        hasInertAncestor: ancestors.slice(1).some((a) => a.hasInertAttr || a.inertProp),
        hasAriaHiddenAncestor: ancestors.slice(1).some((a) => a.ariaHidden === 'true'),
        ancestors,
        rootChildren,
        activeAfterCloseFocus,
      };
    });

    // Attempt real Playwright pointer click on Deactivate Membership button inside the modal
    let deactivateClickSucceeded = false;
    let deactivateClickError: string | null = null;
    let stackedInspection: any = null;

    try {
      const deactivateBtn = detailDialog.getByRole('button', {
        name: /Deactivate Membership/i,
      });
      await deactivateBtn.click({ timeout: 3_000 });
      deactivateClickSucceeded = true;

      // If click succeeded, inspect the stacked confirmation dialog
      await page.waitForTimeout(150);
      await page.screenshot({
        path: path.join(EVIDENCE_DIR, 'p5-b-01-stacked-confirm.png'),
        fullPage: true,
      });

      stackedInspection = await page.evaluate(() => {
        const dialogs = Array.from(
          document.querySelectorAll('[role="dialog"][data-modal-container="true"]')
        );
        return {
          dialogCount: dialogs.length,
          dialogs: dialogs.map((d, idx) => ({
            index: idx,
            hasInertAttr: d.hasAttribute('inert'),
            ariaHidden: d.getAttribute('aria-hidden'),
            textPreview: (d.textContent || '').trim().slice(0, 80),
          })),
        };
      });
    } catch (err: any) {
      deactivateClickError = String(err?.message || err).slice(0, 500);
    }

    // If stacked confirmation dialog opened, dismiss it with Escape first so detail modal is topmost again
    if (deactivateClickSucceeded) {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(150);
    }

    // Attempt real Playwright click on Close button inside the detail modal
    let closeClickSucceeded = false;
    let closeClickError: string | null = null;
    try {
      const closeBtn = detailDialog.locator('button[aria-label="Close modal"]');
      await closeBtn.click({ timeout: 3_000 });
      closeClickSucceeded = true;
    } catch (err: any) {
      closeClickError = String(err?.message || err).slice(0, 500);
    }

    const evidence = {
      probe: 'P5-B-01',
      timestamp: new Date().toISOString(),
      detailInspection,
      deactivateClickSucceeded,
      deactivateClickError,
      closeClickSucceeded,
      closeClickError,
      stackedInspection,
      consoleErrors,
      confirmedDefect:
        detailInspection.hasInertAncestor ||
        !detailInspection.activeAfterCloseFocus?.isInsideDialog ||
        !closeClickSucceeded,
    };

    fs.writeFileSync(
      path.join(EVIDENCE_DIR, 'p5-b-01-evidence.json'),
      JSON.stringify(evidence, null, 2)
    );
    console.log('[P5-B-01 EVIDENCE]', JSON.stringify(evidence, null, 2));

    // Diagnostic probe always records full evidence; assert that inspection actually ran
    expect(detailInspection.dialogFound).toBe(true);
  });

  // ============================================================================
  // DIAGNOSTIC PROBE P5-A-10: ORGANIZATION SWITCHER PROPAGATION
  // ============================================================================
  test('P5-A-10: Organization Switcher Propagation (Org A -> Org B -> Org A)', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const apiEvents: Array<{
      phase: string;
      method: string;
      path: string;
      status: number | null;
      authTokenHash: string | null;
    }> = [];

    let currentPhase = 'initial_org_a';

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      consoleErrors.push(`pageerror: ${err.message}`);
    });

    page.on('response', (res) => {
      const url = new URL(res.url());
      if (url.pathname.startsWith('/api/')) {
        const authHeader = res.request().headers()['authorization'] || '';
        const rawBearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
        apiEvents.push({
          phase: currentPhase,
          method: res.request().method(),
          path: `${url.pathname}${url.search}`,
          status: res.status(),
          authTokenHash: sha256Short(rawBearer),
        });
      }
    });

    await seedBrowserSession(page, 'multi_org_super');
    await page.goto('/admin/organization-members');

    // Wait for Org A members to render
    await expect(page.getByText('Alice Alpha')).toBeVisible({ timeout: 15_000 });

    const captureClientState = async () => {
      return await page.evaluate(() => {
        const rawUser = window.localStorage.getItem('currentUser');
        const parsedUser = rawUser ? JSON.parse(rawUser) : null;
        const rawToken = window.localStorage.getItem('token');
        const sidebarOrgBtn = document.querySelector('[data-testid="sidebar-org-switcher-button"]');
        const tableRows = Array.from(document.querySelectorAll('tbody tr')).map((tr) =>
          (tr.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120)
        );
        const pageHeaderText = (document.querySelector('main h1')?.parentElement?.parentElement?.textContent || '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 200);
        return {
          sidebarOrgText: (sidebarOrgBtn?.textContent || '').replace(/\s+/g, ' ').trim(),
          pageHeaderText,
          storedUserRedacted: parsedUser
            ? {
                tenantId: parsedUser.tenantId,
                organizationId: parsedUser.organizationId,
                tenantName: parsedUser.tenantName,
                tenantCode: parsedUser.tenantCode,
                isSuperAdmin: parsedUser.isSuperAdmin,
              }
            : null,
          hasToken: Boolean(rawToken),
          tokenLength: rawToken ? rawToken.length : 0,
          renderedRows: tableRows,
        };
      });
    };

    const getTokenHash = async () => {
      const raw = await page.evaluate(() => window.localStorage.getItem('token'));
      return sha256Short(raw);
    };

    const beforeState = await captureClientState();
    const beforeTokenHash = await getTokenHash();

    await page.screenshot({
      path: path.join(EVIDENCE_DIR, 'p5-a-10-before-org-a.png'),
      fullPage: true,
    });

    // Open the actual OrganizationSwitcherModal via sidebar switcher button
    currentPhase = 'switch_a_to_b';
    const switcherBtn = page.getByTestId('sidebar-org-switcher-button');
    await expect(switcherBtn).toBeVisible({ timeout: 5_000 });
    await switcherBtn.click();

    // Wait for OrganizationSwitcherModal and select Beta Logistics Group (or Stellar Tech fallback)
    const switcherDialog = page.locator('[role="dialog"][aria-labelledby="switcher-modal-title"]');
    await expect(switcherDialog).toBeVisible({ timeout: 5_000 });
    await page.waitForTimeout(300);

    // Check which Org B is listed (live fetched Beta Logistics Group or fallback Stellar Tech Innovations)
    const betaOption = switcherDialog.getByText('Beta Logistics Group').first();
    const stellarOption = switcherDialog.getByText('Stellar Tech Innovations').first();
    let selectedTargetOrgName = '';

    if (await betaOption.isVisible().catch(() => false)) {
      selectedTargetOrgName = 'Beta Logistics Group';
      await betaOption.click();
    } else if (await stellarOption.isVisible().catch(() => false)) {
      selectedTargetOrgName = 'Stellar Tech Innovations';
      await stellarOption.click();
    } else {
      throw new Error('No secondary organization option found in OrganizationSwitcherModal');
    }

    // Wait briefly to observe whether any switch API or organization-members refetch occurs
    await page.waitForTimeout(1_000);

    const afterSwitchToBState = await captureClientState();
    const afterSwitchToBTokenHash = await getTokenHash();

    await page.screenshot({
      path: path.join(EVIDENCE_DIR, 'p5-a-10-after-switch-to-org-b.png'),
      fullPage: true,
    });

    // Attempt reverse switch B -> A
    currentPhase = 'switch_b_to_a';
    await switcherBtn.click();
    await expect(switcherDialog).toBeVisible({ timeout: 5_000 });
    await page.waitForTimeout(300);

    const alphaOption = switcherDialog.getByText('Alpha Diagnostics Corp').first();
    const apexOption = switcherDialog.getByText('Apex Health Systems').first();
    if (await alphaOption.isVisible().catch(() => false)) {
      await alphaOption.click();
    } else if (await apexOption.isVisible().catch(() => false)) {
      await apexOption.click();
    }

    await page.waitForTimeout(1_000);
    const afterSwitchBackToAState = await captureClientState();
    const afterSwitchBackToATokenHash = await getTokenHash();

    await page.screenshot({
      path: path.join(EVIDENCE_DIR, 'p5-a-10-after-switch-back-to-org-a.png'),
      fullPage: true,
    });

    const switchApiCalls = apiEvents.filter((e) => e.path.includes('switch-organization'));
    const membersRefetchesAfterSwitch = apiEvents.filter(
      (e) => e.phase === 'switch_a_to_b' && e.path.startsWith('/api/organization-members')
    );

    const orgARowsStillVisibleUnderOrgB = afterSwitchToBState.renderedRows.some(
      (r) => r.includes('Alice Alpha') || r.includes('Aaron Alpha')
    );
    const orgBRowsVisibleUnderOrgB = afterSwitchToBState.renderedRows.some(
      (r) => r.includes('Bianca Beta') || r.includes('Bruno Beta')
    );

    const evidence = {
      probe: 'P5-A-10',
      timestamp: new Date().toISOString(),
      selectedTargetOrgName,
      beforeState,
      beforeTokenHash,
      afterSwitchToBState,
      afterSwitchToBTokenHash,
      tokenChangedOnSwitch: beforeTokenHash !== afterSwitchToBTokenHash,
      storedUserUpdatedToOrgB:
        beforeState.storedUserRedacted?.tenantId !==
        afterSwitchToBState.storedUserRedacted?.tenantId,
      switchApiCallCount: switchApiCalls.length,
      membersRefetchesAfterSwitchCount: membersRefetchesAfterSwitch.length,
      orgARowsStillVisibleUnderOrgB,
      orgBRowsVisibleUnderOrgB,
      afterSwitchBackToAState,
      afterSwitchBackToATokenHash,
      apiEvents,
      consoleErrors,
      confirmedCriticalDefect:
        orgARowsStillVisibleUnderOrgB &&
        afterSwitchToBState.sidebarOrgText.includes(selectedTargetOrgName),
    };

    fs.writeFileSync(
      path.join(EVIDENCE_DIR, 'p5-a-10-evidence.json'),
      JSON.stringify(evidence, null, 2)
    );
    console.log('[P5-A-10 EVIDENCE]', JSON.stringify(evidence, null, 2));

    expect(beforeState.renderedRows.length).toBeGreaterThan(0);
  });
});
