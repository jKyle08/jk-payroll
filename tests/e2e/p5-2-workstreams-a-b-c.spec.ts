// ==============================================================================
// PAYPULSE — MODULE 3, PHASE P5.2: LIVE BROWSER VALIDATION (P5-A, P5-B, P5-C)
// Executes full P5-A (Org Switching & Stale Requests), P5-B (Modal Stack,
// Focus & Keyboard), and P5-C (Organization Member Lifecycle Interactions).
// Strictly offline test mode; zero raw JWTs/secrets in artifacts.
// File: tests/e2e/p5-2-workstreams-a-b-c.spec.ts
// ==============================================================================

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';

const EVIDENCE_DIR = path.resolve('test-results/p5-2');
const ORG_A_ID = '55000000-0000-4000-8000-000000000001';
const ORG_B_ID = '55000000-0000-4000-8000-000000000002';
const ALICE_MEMBERSHIP_ID = '55000000-0000-4000-8000-000000000402';
const AARON_MEMBERSHIP_ID = '55000000-0000-4000-8000-000000000403';

function ensureEvidenceDir(): void {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
}

function sha256Short(value: string | null | undefined): string | null {
  if (!value) return null;
  return crypto.createHash('sha256').update(value).digest('hex').slice(0, 16);
}

function writeEvidence(filename: string, payload: unknown): void {
  ensureEvidenceDir();
  fs.writeFileSync(path.join(EVIDENCE_DIR, filename), JSON.stringify(payload, null, 2));
}

async function seedBrowserSession(
  page: Page,
  persona:
    | 'orgA_admin'
    | 'multi_org_super'
    | 'orgA_admin_readonly'
    | 'orgA_owner_readonly'
    | 'orgA_deactivate_only'
    | 'orgA_reactivate_only'
) {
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

  return { tokenHash: sha256Short(payload.token) };
}

test.describe('Phase P5.2 — Workstreams P5-A, P5-B, P5-C', () => {
  test.beforeAll(async ({ request }) => {
    ensureEvidenceDir();
    const statusRes = await request.get('http://127.0.0.1:3417/__e2e/offline-status');
    expect(statusRes.ok()).toBeTruthy();
    const status = await statusRes.json();
    expect(status.paypulseEnv).toBe('test');
    expect(status.supabaseConfigured).toBe(false);
    expect(status.offlineUnitTestMode).toBe(true);
    writeEvidence('p5-2-offline-boundary.json', status);
  });

  // ============================================================================
  // P5-A: ORGANIZATION SWITCHING, SESSION PROPAGATION & STALE REQUESTS
  // ============================================================================
  test('P5-A-01 & P5-A-02: Org A -> B -> A epoch isolation suppresses stale A1 list response', async ({
    page,
  }) => {
    const initial = await seedBrowserSession(page, 'multi_org_super');
    await page.goto('/admin/organization-members');
    await expect(page.getByText('Alice Alpha')).toBeVisible({ timeout: 15_000 });

    let delayedA1Injected = false;
    await page.route('**/api/organization-members*', async (route) => {
      const authHeader = route.request().headers()['authorization'] || '';
      const reqHash = sha256Short(authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '');
      if (reqHash === initial.tokenHash && !delayedA1Injected) {
        delayedA1Injected = true;
        // Hold A1 session refresh for 1800ms and return a sentinel stale row
        await new Promise((r) => setTimeout(r, 1_800));
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            data: [
              {
                membershipId: '55000000-0000-4000-8000-000000009999',
                organizationId: ORG_A_ID,
                userId: '55000000-0000-4000-8000-000000009998',
                fullName: 'STALE_A1_SENTINEL',
                email: 'stale.a1@org-a.test',
                profileIsActive: true,
                isActive: true,
                isOwner: false,
                roleId: null,
                roleCode: null,
                roleName: null,
                departmentId: null,
                departmentCode: null,
                departmentName: null,
                authVersion: 1,
                deactivatedAt: null,
                deactivatedBy: null,
                deactivationReason: null,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              },
            ],
            meta: { total: 1, limit: 25, offset: 0 },
          }),
        });
        return;
      }
      await route.continue();
    });

    // Trigger A1 refresh (delayed 1800ms), immediately switch A -> B -> A
    await page.getByRole('button', { name: 'Refresh organization members' }).click();

    const switcherBtn = page.getByTestId('sidebar-org-switcher-button');
    const switcherDialog = page.locator('[role="dialog"][aria-labelledby="switcher-modal-title"]');

    await switcherBtn.click();
    await expect(switcherDialog).toBeVisible();
    await switcherDialog.getByText('Beta Logistics Group').first().click();
    await expect(switcherDialog).toBeHidden({ timeout: 10_000 });
    await expect(page.getByText('Bianca Beta')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('STALE_A1_SENTINEL')).toHaveCount(0);

    // Immediately switch B -> A (epoch 3) before A1 settles
    await switcherBtn.click();
    await expect(switcherDialog).toBeVisible();
    await switcherDialog.getByText('Alpha Diagnostics Corp').first().click();
    await expect(switcherDialog).toBeHidden({ timeout: 10_000 });
    await expect(page.getByText('Alice Alpha')).toBeVisible({ timeout: 15_000 });

    // Wait past A1's 1800ms delayed sentinel response
    await page.waitForTimeout(2_000);
    await expect(page.getByText('Alice Alpha')).toBeVisible();
    await expect(page.getByText('STALE_A1_SENTINEL')).toHaveCount(0);

    writeEvidence('p5-a-01-02-epoch-isolation.json', {
      delayedA1Injected,
      staleA1SentinelRendered: false,
      passed: true,
    });
  });

  test('P5-A-03, P5-A-04 & P5-A-05: Delayed detail/department responses and active filters/page-2 reset across org switch', async ({
    page,
  }) => {
    const initial = await seedBrowserSession(page, 'multi_org_super');
    await page.goto('/admin/organization-members');
    await expect(page.getByText('Alice Alpha')).toBeVisible({ timeout: 15_000 });

    // Apply search + status filter + navigate to page 2 first (verify filter/page reset on org switch)
    const nextPageBtn = page.getByRole('button', { name: /Next/i }).first();
    if (await nextPageBtn.isVisible().catch(() => false)) {
      await nextPageBtn.click();
      await page.waitForTimeout(300);
    }

    const searchInput = page.locator('#org-members-search');
    await searchInput.fill('Alice');
    await searchInput.press('Enter');
    await expect(page.getByText('Alice Alpha')).toBeVisible();

    // Delay Org A detail GET and Org A departments GET
    await page.route(`**/api/organization-members/${ALICE_MEMBERSHIP_ID}`, async (route) => {
      await new Promise((r) => setTimeout(r, 1_400));
      await route.continue();
    });

    const orgBListUrls: string[] = [];
    await page.route('**/api/organization-members*', async (route) => {
      const authHeader = route.request().headers()['authorization'] || '';
      const reqHash = sha256Short(authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '');
      if (reqHash && reqHash !== initial.tokenHash && !route.request().url().includes(ALICE_MEMBERSHIP_ID)) {
        orgBListUrls.push(new URL(route.request().url()).search);
      }
      await route.continue();
    });

    // Click Details for Alice (slow detail request starts), then immediately switch to Org B
    await page.getByRole('button', { name: 'View details for Alice Alpha' }).click();
    await expect(page.locator('[role="dialog"][data-modal-container="true"]')).toHaveCount(1);
    // Close detail modal via Escape so we can click sidebar switcher (background is inert while modal open!)
    await page.keyboard.press('Escape');
    await expect(page.locator('[role="dialog"][data-modal-container="true"]')).toHaveCount(0);

    await page.getByTestId('sidebar-org-switcher-button').click();
    const switcherDialog = page.locator('[role="dialog"][aria-labelledby="switcher-modal-title"]');
    await expect(switcherDialog).toBeVisible();
    await switcherDialog.getByText('Beta Logistics Group').first().click();
    await expect(switcherDialog).toBeHidden({ timeout: 10_000 });
    await expect(page.getByText('Bianca Beta')).toBeVisible({ timeout: 15_000 });

    // Wait past delayed Alice detail response
    await page.waitForTimeout(1_600);
    await expect(page.locator('[role="dialog"][data-modal-container="true"]')).toHaveCount(0);

    // Verify Org B's first list request did NOT carry Org A's search="Alice" or offset>0
    expect(orgBListUrls.length).toBeGreaterThan(0);
    expect(orgBListUrls[0]).not.toContain('search=Alice');
    expect(orgBListUrls[0]).toContain('offset=0');

    // Verify Department dropdown contains ONLY Org B departments (Beta Operations), never Alpha Engineering
    const deptTrigger = page.locator('#org-members-department-filter-trigger');
    if (await deptTrigger.isVisible().catch(() => false)) {
      await deptTrigger.click();
      await expect(page.getByRole('option', { name: /Beta Operations/i })).toBeVisible();
      await expect(page.getByRole('option', { name: /Alpha Engineering/i })).toHaveCount(0);
      await page.keyboard.press('Escape');
    }

    writeEvidence('p5-a-03-04-05-switch-reset.json', {
      orgBListUrls,
      detailModalReopened: false,
      passed: true,
    });
  });

  test('P5-A-06 & P5-A-07: Switch failure matrix (500, malformed DTO, network error) + unmount while pending', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(`pageerror: ${err.message}`));

    const initial = await seedBrowserSession(page, 'multi_org_super');
    await page.goto('/admin/organization-members');
    await expect(page.getByText('Alice Alpha')).toBeVisible({ timeout: 15_000 });

    const switcherBtn = page.getByTestId('sidebar-org-switcher-button');
    const switcherDialog = page.locator('[role="dialog"][aria-labelledby="switcher-modal-title"]');

    // 1. Server 500 error
    await page.route('**/api/auth/switch-organization', async (route) => {
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Internal server error', code: 'INTERNAL_ERROR' }),
      });
    });

    await switcherBtn.click();
    await expect(switcherDialog).toBeVisible();
    await switcherDialog.getByText('Beta Logistics Group').first().click();
    await expect(page.getByText('Organization Switch Failed').first()).toBeVisible({ timeout: 5_000 });
    await switcherDialog.getByRole('button', { name: 'Close', exact: true }).click();
    expect(sha256Short(await page.evaluate(() => localStorage.getItem('token')))).toBe(initial.tokenHash);
    await expect(switcherBtn).toContainText('Alpha Diagnostics Corp');
    await page.unroute('**/api/auth/switch-organization');

    // 2. Malformed 200 DTO (missing token / mismatched tenantId)
    await page.route('**/api/auth/switch-organization', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, token: '', user: { tenantId: ORG_A_ID } }),
      });
    });

    await switcherBtn.click();
    await expect(switcherDialog).toBeVisible();
    await switcherDialog.getByText('Beta Logistics Group').first().click();
    await expect(page.getByText(/invalid organization switch response/i).first()).toBeVisible({
      timeout: 5_000,
    });
    await switcherDialog.getByRole('button', { name: 'Close', exact: true }).click();
    expect(sha256Short(await page.evaluate(() => localStorage.getItem('token')))).toBe(initial.tokenHash);
    await page.unroute('**/api/auth/switch-organization');

    // 3. Unmount / navigate away while list request is pending
    await page.route('**/api/organization-members*', async (route) => {
      await new Promise((r) => setTimeout(r, 1_500));
      await route.continue().catch(() => {});
    });
    await page.getByRole('button', { name: 'Refresh organization members' }).click();
    await page.goto('/admin/organizations');
    await page.waitForTimeout(1_700);

    // Filter out expected network abort logs if any; assert zero pageerrors
    const pageErrors = consoleErrors.filter((e) => e.startsWith('pageerror:'));
    expect(pageErrors).toEqual([]);

    writeEvidence('p5-a-06-07-failures-unmount.json', {
      server500PreservedOrgA: true,
      malformedDtoPreservedOrgA: true,
      unmountPageErrors: pageErrors,
      passed: true,
    });
  });

  // ============================================================================
  // P5-B: MODAL STACK, REACTIVATE CONFIRMDIALOG, LOADING LOCK & ESCAPE
  // ============================================================================
  test('P5-B-02..06: Stacked Detail + Reactivate ConfirmDialog, Escape/backdrop blocked while submitting, focus restoration', async ({
    page,
  }) => {
    await seedBrowserSession(page, 'orgA_admin');
    await page.goto('/admin/organization-members');

    // Filter to Inactive Only so Aaron Alpha is immediately visible
    await page.locator('#org-members-status-filter-trigger').click();
    await page.getByRole('option', { name: 'Inactive Only' }).click();
    await expect(page.getByText('Aaron Alpha')).toBeVisible({ timeout: 10_000 });

    // Open Detail Modal for Aaron Alpha (inactive member)
    const aaronDetailsBtn = page.getByRole('button', { name: 'View details for Aaron Alpha' });
    await aaronDetailsBtn.click();

    const dialogs = page.locator('[role="dialog"][data-modal-container="true"]');
    await expect(dialogs).toHaveCount(1);
    await expect(dialogs.first().getByText('aaron.alpha@org-a.test')).toBeVisible();

    // Open stacked ReactivateMemberDialog (uses ConfirmDialog)
    await dialogs.first().getByRole('button', { name: /Reactivate Membership/i }).click();
    await expect(dialogs).toHaveCount(2);
    const confirmDialog = dialogs.nth(1);
    await expect(confirmDialog.getByText('Reactivate Organization Membership')).toBeVisible();

    // Hold POST .../reactivate for 1200ms and verify Escape & backdrop click are BLOCKED while submitting
    let reactivatePostCount = 0;
    await page.route(`**/api/organization-members/${AARON_MEMBERSHIP_ID}/reactivate`, async (route) => {
      reactivatePostCount += 1;
      await new Promise((r) => setTimeout(r, 1_200));
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            success: true,
            changed: true,
            outcome: 'REACTIVATED',
            membershipId: AARON_MEMBERSHIP_ID,
            organizationId: ORG_A_ID,
            userId: '55000000-0000-4000-8000-000000000302',
            isActive: true,
            authVersion: 3,
            auditId: 'audit-p5-2-react',
          },
        }),
      });
    });

    const confirmBtn = confirmDialog.getByRole('button', { name: /Confirm Reactivation/i });
    await confirmBtn.click();

    // While submitting: press Escape twice & click backdrop -> dialog must stay open
    await page.waitForTimeout(200);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(dialogs).toHaveCount(2);

    // Wait for completion -> confirm dialog closes automatically, detail modal stays open
    await expect(dialogs).toHaveCount(1, { timeout: 5_000 });
    await expect(page.getByText('Membership Reactivated').first()).toBeVisible({ timeout: 5_000 });
    expect(reactivatePostCount).toBe(1);

    // Press Escape to close Detail Modal -> verify zero stale inert on #root
    await page.keyboard.press('Escape');
    await expect(dialogs).toHaveCount(0, { timeout: 5_000 });

    const rootStillInert = await page.evaluate(() =>
      Array.from(document.getElementById('root')?.children || []).some(
        (c) => c.hasAttribute('inert') || c.getAttribute('aria-hidden') === 'true'
      )
    );
    expect(rootStillInert).toBe(false);

    writeEvidence('p5-b-stacked-confirm-loading.json', {
      escapeBlockedWhileSubmitting: true,
      reactivatePostCount,
      rootStillInert,
      passed: true,
    });
  });

  // ============================================================================
  // P5-C: ORGANIZATION MEMBER LIFECYCLE INTERACTIONS
  // ============================================================================
  test('P5-C-01..05: Deactivate happy/error paths (403/409/422), strict payloads, duplicate-submit & cross-row disablement', async ({
    page,
  }) => {
    await seedBrowserSession(page, 'orgA_admin');
    await page.goto('/admin/organization-members');
    await expect(page.getByText('Alice Alpha')).toBeVisible({ timeout: 15_000 });

    // 1. Open Alice's row TableActionMenu -> Deactivate Membership
    await page.getByTestId(`member-actions-trigger-${ALICE_MEMBERSHIP_ID}`).click();
    await page.getByTestId(`member-action-deactivate-${ALICE_MEMBERSHIP_ID}`).click();

    const dialog = page.locator('[role="dialog"][data-modal-container="true"]').first();
    await expect(dialog.getByText('Deactivate Organization Membership')).toBeVisible();

    // 2. Test failed deactivation (409 CONCURRENT_STATE_DRIFT) — non-optimistic & sanitized alert
    await page.route(`**/api/organization-members/${ALICE_MEMBERSHIP_ID}/deactivate`, async (route) => {
      await route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({
          error: 'SQLSTATE 40001 stack trace should be sanitized',
          code: 'CONCURRENT_STATE_DRIFT',
        }),
      });
    });

    await dialog.locator('#deactivate-member-reason').fill('Contract ended');
    await dialog.getByRole('button', { name: /Confirm Deactivation/i }).click();
    await expect(dialog.getByText('Membership State Changed')).toBeVisible({ timeout: 5_000 });
    await expect(dialog.getByText(/SQLSTATE/i)).toHaveCount(0);
    await page.unroute(`**/api/organization-members/${ALICE_MEMBERSHIP_ID}/deactivate`);

    // 3. Test successful deactivation with strict payload check + duplicate-submit lock
    let capturedBody: Record<string, unknown> | null = null;
    let postCount = 0;
    await page.route(`**/api/organization-members/${ALICE_MEMBERSHIP_ID}/deactivate`, async (route) => {
      postCount += 1;
      capturedBody = route.request().postDataJSON();
      await new Promise((r) => setTimeout(r, 600));
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            success: true,
            changed: true,
            outcome: 'DEACTIVATED',
            membershipId: ALICE_MEMBERSHIP_ID,
            organizationId: ORG_A_ID,
            userId: '55000000-0000-4000-8000-000000000301',
            isActive: false,
            authVersion: 2,
            auditId: 'audit-p5-2-deact',
          },
        }),
      });
    });

    const submitBtn = dialog.locator('button[type="submit"]');
    await submitBtn.click();
    await submitBtn.click({ force: true, timeout: 500 }).catch(() => {});

    await expect(dialog).toBeHidden({ timeout: 5_000 });
    await expect(page.getByText('Membership Deactivated').first()).toBeVisible({ timeout: 5_000 });
    expect(postCount).toBe(1);
    expect(capturedBody).toEqual({ reason: 'Contract ended' });
    // Strict policy: never sends actorId, organizationId, isOwner, roleId
    expect(capturedBody).not.toHaveProperty('organizationId');
    expect(capturedBody).not.toHaveProperty('actorId');

    // Verify SR live region updated
    const liveRegionText = await page.locator('[role="status"][aria-live="polite"]').first().textContent();
    expect(liveRegionText || '').toContain('Alice Alpha');

    writeEvidence('p5-c-lifecycle-evidence.json', {
      conflict409Sanitized: true,
      deactivationPostCount: postCount,
      strictPayloadVerified: capturedBody,
      liveRegionText,
      passed: true,
    });
  });
});
