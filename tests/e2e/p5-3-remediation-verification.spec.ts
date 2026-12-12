// ==============================================================================
// PAYPULSE — MODULE 3, PHASE P5.3: TARGETED REMEDIATION VERIFICATION
// Verifies resolution of:
//   - P5.2-DEF-01 (HIGH): Organization Members department-options tenant scoping
//     (Org A -> B -> A, delayed stale dept response, backend 403/400 & SuperAdmin
//     platform directory preservation).
//   - P5.2-DEF-02 (MEDIUM): Mobile document-level horizontal overflow elimination
//     across 5 viewports (375, 390, 430, 768, 1440) x Light/Dark + table scroll.
// File: tests/e2e/p5-3-remediation-verification.spec.ts
// ==============================================================================

import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from '@playwright/test';

const EVIDENCE_DIR = path.resolve('test-results/p5-3');
const ORG_A_ID = '55000000-0000-4000-8000-000000000001';
const ORG_B_ID = '55000000-0000-4000-8000-000000000002';

function writeEvidence(filename: string, payload: unknown): void {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  fs.writeFileSync(path.join(EVIDENCE_DIR, filename), JSON.stringify(payload, null, 2));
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
  return payload;
}

test.describe('Phase P5.3 — Targeted Remediation Verification', () => {
  // ============================================================================
  // P5.3-A: P5.2-DEF-01 — DEPARTMENT ISOLATION, STALE RESPONSE & A -> B -> A
  // ============================================================================
  test('P5.3-DEPT-01: SuperAdmin sees strictly active org departments across A -> B -> A and delayed Org-A response is discarded', async ({
    page,
  }) => {
    const deptRequests: string[] = [];
    page.on('request', (req) => {
      const url = new URL(req.url());
      if (url.pathname === '/api/departments') {
        deptRequests.push(`${url.pathname}${url.search}`);
      }
    });

    await seedBrowserSession(page, 'multi_org_super');
    await page.goto('/admin/organization-members');
    await expect(page.getByText('Alice Alpha')).toBeVisible({ timeout: 15_000 });

    const deptTrigger = page.locator('#org-members-department-filter-trigger');
    await expect(deptTrigger).toBeVisible({ timeout: 10_000 });

    // 1. In Org A: ONLY Org A departments appear
    await deptTrigger.click();
    const orgAOptions = await page.getByRole('option').allTextContents();
    expect(orgAOptions.some((o) => o.includes('Alpha Engineering'))).toBe(true);
    expect(orgAOptions.some((o) => o.includes('Alpha Finance'))).toBe(true);
    expect(orgAOptions.some((o) => o.includes('Beta Operations'))).toBe(false);
    await page.screenshot({ path: path.join(EVIDENCE_DIR, 'p5-3-dept-org-a.png') });
    await page.keyboard.press('Escape');

    // 2. Switch A -> B: ONLY Org B departments appear
    const switcherBtn = page.getByTestId('sidebar-org-switcher-button');
    const switcherDialog = page.locator('[role="dialog"][aria-labelledby="switcher-modal-title"]');

    await switcherBtn.click();
    await expect(switcherDialog).toBeVisible();
    await switcherDialog.getByText('Beta Logistics Group').first().click();
    await expect(switcherDialog).toBeHidden({ timeout: 10_000 });
    await expect(page.getByText('Bianca Beta')).toBeVisible({ timeout: 15_000 });

    await expect(deptTrigger).toBeVisible({ timeout: 10_000 });
    await deptTrigger.click();
    const orgBOptions = await page.getByRole('option').allTextContents();
    expect(orgBOptions.some((o) => o.includes('Beta Operations'))).toBe(true);
    expect(orgBOptions.some((o) => o.includes('Alpha Engineering'))).toBe(false);
    expect(orgBOptions.some((o) => o.includes('Alpha Finance'))).toBe(false);
    await page.screenshot({ path: path.join(EVIDENCE_DIR, 'p5-3-dept-org-b.png') });
    await page.keyboard.press('Escape');

    // 3. Switch B -> A with delayed Org-A dept response, then immediately switch A -> B
    //    Verify delayed Org-A dept response NEVER overwrites Org B's dropdown
    let delayedOrgADeptTriggered = false;
    await page.route('**/api/departments*', async (route) => {
      const url = route.request().url();
      if (url.includes(`organizationId=${ORG_A_ID}`) && !delayedOrgADeptTriggered) {
        delayedOrgADeptTriggered = true;
        await new Promise((r) => setTimeout(r, 1_500));
      }
      await route.continue().catch(() => {});
    });

    await switcherBtn.click();
    await expect(switcherDialog).toBeVisible();
    await switcherDialog.getByText('Alpha Diagnostics Corp').first().click();
    await expect(switcherDialog).toBeHidden({ timeout: 10_000 });
    await expect(page.getByText('Alice Alpha')).toBeVisible({ timeout: 15_000 });

    // Switch back to Org B BEFORE delayed Org-A dept response settles
    await switcherBtn.click();
    await expect(switcherDialog).toBeVisible();
    await switcherDialog.getByText('Beta Logistics Group').first().click();
    await expect(switcherDialog).toBeHidden({ timeout: 10_000 });
    await expect(page.getByText('Bianca Beta')).toBeVisible({ timeout: 15_000 });

    // Wait past the 1500ms delayed Org-A response
    await page.waitForTimeout(1_700);
    await deptTrigger.click();
    const orgBAfterStaleOptions = await page.getByRole('option').allTextContents();
    expect(orgBAfterStaleOptions.some((o) => o.includes('Beta Operations'))).toBe(true);
    expect(orgBAfterStaleOptions.some((o) => o.includes('Alpha Engineering'))).toBe(false);
    await page.keyboard.press('Escape');

    // 4. Final B -> A switch restores Org A options cleanly
    await page.unroute('**/api/departments*');
    await switcherBtn.click();
    await expect(switcherDialog).toBeVisible();
    await switcherDialog.getByText('Alpha Diagnostics Corp').first().click();
    await expect(switcherDialog).toBeHidden({ timeout: 10_000 });
    await expect(page.getByText('Alice Alpha')).toBeVisible({ timeout: 15_000 });
    await deptTrigger.click();
    const orgARestoredOptions = await page.getByRole('option').allTextContents();
    expect(orgARestoredOptions.some((o) => o.includes('Alpha Engineering'))).toBe(true);
    expect(orgARestoredOptions.some((o) => o.includes('Beta Operations'))).toBe(false);

    writeEvidence('p5-3-dept-isolation-evidence.json', {
      deptRequests,
      orgAOptions,
      orgBOptions,
      delayedOrgADeptTriggered,
      orgBAfterStaleOptions,
      orgARestoredOptions,
      passed: true,
    });
  });

  test('P5.3-DEPT-02: Local backend enforces tenant scope (403 cross-tenant, 400 empty scope) while preserving SuperAdmin platform directory', async ({
    request,
  }) => {
    const adminSession = await (await request.get('http://127.0.0.1:3417/__e2e/session/orgA_admin')).json();
    const superSession = await (await request.get('http://127.0.0.1:3417/__e2e/session/multi_org_super')).json();

    // 1. Ordinary ORG_ADMIN requesting Org B departments -> 403 CROSS_TENANT_FORBIDDEN
    const crossTenantRes = await request.get(
      `http://127.0.0.1:3417/api/departments?organizationId=${ORG_B_ID}`,
      { headers: { Authorization: `Bearer ${adminSession.token}` } }
    );
    expect(crossTenantRes.status()).toBe(403);
    const crossTenantBody = await crossTenantRes.json();
    expect(crossTenantBody.code).toBe('CROSS_TENANT_FORBIDDEN');

    // 2. Ordinary ORG_ADMIN requesting own Org A departments -> 200 (only Org A)
    const ownOrgRes = await request.get(
      `http://127.0.0.1:3417/api/departments?organizationId=${ORG_A_ID}`,
      { headers: { Authorization: `Bearer ${adminSession.token}` } }
    );
    expect(ownOrgRes.status()).toBe(200);
    const ownOrgJson = await ownOrgRes.json();
    expect((ownOrgJson.data || []).every((d: any) => d.organizationId === ORG_A_ID || d.tenantId === ORG_A_ID)).toBe(true);

    // 3. Empty/whitespace organizationId scope -> 400 VALIDATION_ERROR (fail-closed)
    const emptyScopeRes = await request.get(
      'http://127.0.0.1:3417/api/departments?organizationId=%20',
      { headers: { Authorization: `Bearer ${superSession.token}` } }
    );
    expect(emptyScopeRes.status()).toBe(400);

    // 4. SuperAdmin scoped to Org B -> returns ONLY Org B departments
    const superOrgBRes = await request.get(
      `http://127.0.0.1:3417/api/departments?organizationId=${ORG_B_ID}`,
      { headers: { Authorization: `Bearer ${superSession.token}` } }
    );
    expect(superOrgBRes.status()).toBe(200);
    const superOrgBJson = await superOrgBRes.json();
    expect((superOrgBJson.data || []).length).toBeGreaterThan(0);
    expect((superOrgBJson.data || []).every((d: any) => d.organizationId === ORG_B_ID || d.tenantId === ORG_B_ID)).toBe(true);

    // 5. SuperAdmin platform-level directory (organizationId=All) remains intact
    const superPlatformRes = await request.get(
      'http://127.0.0.1:3417/api/departments?organizationId=All',
      { headers: { Authorization: `Bearer ${superSession.token}` } }
    );
    expect(superPlatformRes.status()).toBe(200);
    const superPlatformJson = await superPlatformRes.json();
    const platformOrgIds = new Set((superPlatformJson.data || []).map((d: any) => d.organizationId || d.tenantId));
    expect(platformOrgIds.has(ORG_A_ID)).toBe(true);
    expect(platformOrgIds.has(ORG_B_ID)).toBe(true);

    writeEvidence('p5-3-dept-backend-authz-evidence.json', {
      crossTenantStatus: crossTenantRes.status(),
      crossTenantCode: crossTenantBody.code,
      ownOrgStatus: ownOrgRes.status(),
      emptyScopeStatus: emptyScopeRes.status(),
      superOrgBCount: (superOrgBJson.data || []).length,
      superPlatformOrgCount: platformOrgIds.size,
      hostedRlsVerified: false,
      passed: true,
    });
  });

  // ============================================================================
  // P5.3-B: P5.2-DEF-02 — 5 VIEWPORTS x LIGHT & DARK + INDEPENDENT TABLE SCROLL
  // ============================================================================
  test('P5.3-RESP-01: Zero document horizontal overflow across 5 viewports (375, 390, 430, 768, 1440) Light & Dark + scrollable table container', async ({
    page,
  }) => {
    await seedBrowserSession(page, 'orgA_admin');
    const viewports = [
      { name: '375x812', width: 375, height: 812, captureShot: true },
      { name: '390x844', width: 390, height: 844, captureShot: false },
      { name: '430x932', width: 430, height: 932, captureShot: false },
      { name: '768x1024', width: 768, height: 1024, captureShot: true },
      { name: '1440x900', width: 1440, height: 900, captureShot: true },
    ];

    const measurements: Array<Record<string, unknown>> = [];

    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto('/admin/organization-members');
      await expect(page.getByText('Alice Alpha')).toBeVisible({ timeout: 15_000 });

      for (const theme of ['light', 'dark'] as const) {
        await page.evaluate((t) => {
          document.documentElement.classList.toggle('dark', t === 'dark');
        }, theme);
        await page.waitForTimeout(80);

        const metrics = await page.evaluate(() => {
          const innerWidth = window.innerWidth;
          const docScrollWidth = document.documentElement.scrollWidth;
          const wrapper = document.querySelector('.overflow-x-auto') as HTMLElement | null;
          let scrollLeftAfter = 0;
          if (wrapper && wrapper.scrollWidth > wrapper.clientWidth) {
            wrapper.scrollLeft = 200;
            scrollLeftAfter = wrapper.scrollLeft;
            wrapper.scrollLeft = 0;
          }
          return {
            innerWidth,
            docScrollWidth,
            horizontalOverflowPx: Math.max(0, docScrollWidth - innerWidth),
            wrapperClientWidth: wrapper?.clientWidth ?? 0,
            wrapperScrollWidth: wrapper?.scrollWidth ?? 0,
            tableIndependentlyScrollable:
              wrapper ? wrapper.scrollWidth <= wrapper.clientWidth || scrollLeftAfter > 0 : false,
          };
        });

        measurements.push({ viewport: vp.name, theme, ...metrics });
        expect(metrics.docScrollWidth).toBeLessThanOrEqual(metrics.innerWidth);
        expect(metrics.tableIndependentlyScrollable).toBe(true);

        if (vp.captureShot) {
          await page.screenshot({
            path: path.join(EVIDENCE_DIR, `p5-3-resp-${vp.name}-${theme}.png`),
            fullPage: false,
          });
        }
      }
    }

    writeEvidence('p5-3-responsive-5-viewports.json', {
      measurements,
      passed: true,
    });
  });
});
