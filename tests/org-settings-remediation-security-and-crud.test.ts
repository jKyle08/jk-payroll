import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/server/app.js';
import { db } from '../src/server/db/repository.js';
import { generateTestToken } from '../src/server/middleware/auth.middleware.js';
import { updateOrganizationSettingsSchema } from '../src/features/organizations/organization.schema.js';

describe('Organization Settings CRUD Remediation — Authorization, Schema & Lifecycle', () => {
  const app = createApp();
  let orgAId: string;
  let orgBId: string;
  let superAdminToken: string;
  let adminAToken: string;
  let memberAToken: string;

  beforeEach(() => {
    db.resetTestData();
    db.seedCatalog();

    const tenantA = db.createTenant({
      id: '10000000-0000-4000-8000-00000000000a',
      name: 'Alpha Corp',
      code: 'ALPHA',
      slug: 'alpha',
      industry: 'Technology',
      sector: 'Private',
      tier: 'Starter',
      planTier: 'Starter',
      status: 'Active',
      isActive: true,
      currency: 'PHP',
      timezone: 'Asia/Manila',
      countryCode: 'PH',
      legalName: 'Alpha Corporation Inc.',
      logoUrl: null,
    });
    orgAId = tenantA.id;

    const tenantB = db.createTenant({
      id: '10000000-0000-4000-8000-00000000000b',
      name: 'Beta Corp',
      code: 'BETA',
      slug: 'beta',
      sector: 'Private',
      tier: 'Growth',
      planTier: 'Growth',
      status: 'Active',
      isActive: true,
      currency: 'PHP',
      timezone: 'Asia/Manila',
      countryCode: 'PH',
    });
    orgBId = tenantB.id;

    const superAdmin = db.createProfile({
      id: '20000000-0000-4000-8000-000000000001',
      tenantId: orgAId,
      departmentId: null,
      fullName: 'Platform SuperAdmin',
      email: 'super@paypulse.test',
      isSuperAdmin: true,
      isTenantAdmin: false,
      isActive: true,
    });
    superAdminToken = generateTestToken({ userId: superAdmin.id, tenantId: orgAId });

    const adminA = db.createProfile({
      id: '20000000-0000-4000-8000-000000000002',
      tenantId: orgAId,
      departmentId: null,
      fullName: 'Alpha Admin',
      email: 'admin@alpha.test',
      isSuperAdmin: false,
      isTenantAdmin: true,
      isActive: true,
    });
    db.organizationMembers.set(`${orgAId}:${adminA.id}`, {
      id: 'mem-admin-a',
      organizationId: orgAId,
      userId: adminA.id,
      roleId: null,
      departmentId: null,
      isOwner: true,
      isActive: true,
      createdAt: new Date().toISOString(),
    });
    adminAToken = generateTestToken({ userId: adminA.id, tenantId: orgAId });

    const memberA = db.createProfile({
      id: '20000000-0000-4000-8000-000000000003',
      tenantId: orgAId,
      departmentId: null,
      fullName: 'Alpha Employee',
      email: 'emp@alpha.test',
      isSuperAdmin: false,
      isTenantAdmin: false,
      isActive: true,
    });
    db.organizationMembers.set(`${orgAId}:${memberA.id}`, {
      id: 'mem-emp-a',
      organizationId: orgAId,
      userId: memberA.id,
      roleId: null,
      departmentId: null,
      isOwner: false,
      isActive: true,
      createdAt: new Date().toISOString(),
    });
    memberAToken = generateTestToken({ userId: memberA.id, tenantId: orgAId });
  });

  it('ORG-02: blocks Tenant Admin from PUT/PATCH /api/organizations/:id (platform-controlled endpoint)', async () => {
    const putRes = await request(app)
      .put(`/api/organizations/${orgAId}`)
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ tier: 'Enterprise', status: 'Suspended', code: 'HACKED' });
    expect(putRes.status).toBe(403);

    const patchRes = await request(app)
      .patch(`/api/organizations/${orgAId}`)
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ modules: ['Department', 'PayrollProcessing'] });
    expect(patchRes.status).toBe(403);

    // Confirm zero mutation occurred
    const org = db.getTenantById(orgAId)!;
    expect(org.tier).toBe('Starter');
    expect(org.code).toBe('ALPHA');
    expect(org.status).toBe('Active');
  });

  it('ORG-02: atomically rejects mixed platform + settings payload on /settings with HTTP 403', async () => {
    const res = await request(app)
      .put(`/api/organizations/${orgAId}/settings`)
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        name: 'Should Not Persist',
        tier: 'Enterprise',
      });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe('PLATFORM_FIELD_FORBIDDEN');
    expect(db.getTenantById(orgAId)?.name).toBe('Alpha Corp');
  });

  it('ORG-03 & ORG-07 & ORG-09: Tenant Admin updates permitted settings including logoUrl="" -> null and omitted vs explicit null', async () => {
    // Schema accepts empty logoUrl and normalizes to null
    const parsed = updateOrganizationSettingsSchema.parse({ logoUrl: '', countryCode: 'sg' });
    expect(parsed.logoUrl).toBeNull();
    expect(parsed.countryCode).toBe('SG');

    const res = await request(app)
      .put(`/api/organizations/${orgAId}/settings`)
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        name: 'Alpha Updated',
        industry: 'Healthcare',
        sector: 'NonProfit',
        currency: 'USD',
        timezone: 'America/New_York',
        countryCode: 'US',
        logoUrl: '',
        legalName: null,
      });

    expect(res.status).toBe(200);
    const updated = res.body.data;
    expect(updated.name).toBe('Alpha Updated');
    expect(updated.industry).toBe('Healthcare');
    expect(updated.sector).toBe('NonProfit');
    expect(updated.currency).toBe('USD');
    expect(updated.timezone).toBe('America/New_York');
    expect(updated.countryCode).toBe('US');
    expect(updated.logoUrl).toBeNull();
    expect(updated.legalName).toBeNull();
  });

  it('ORG-04: rejects unauthorized ordinary member and cross-tenant IDOR with 403', async () => {
    const memberRes = await request(app)
      .put(`/api/organizations/${orgAId}/settings`)
      .set('Authorization', `Bearer ${memberAToken}`)
      .send({ name: 'Unauthorized' });
    expect(memberRes.status).toBe(403);

    const crossTenantRes = await request(app)
      .put(`/api/organizations/${orgBId}/settings`)
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ name: 'Cross Tenant Attack' });
    expect(crossTenantRes.status).toBe(403);
  });

  it('ORG-15: SuperAdmin can update platform fields, suspend, and reactivate; Tenant Admin is blocked (403)', async () => {
    const tenantSuspend = await request(app)
      .post(`/api/organizations/${orgAId}/suspend`)
      .set('Authorization', `Bearer ${adminAToken}`);
    expect(tenantSuspend.status).toBe(403);

    const tenantReactivate = await request(app)
      .post(`/api/organizations/${orgAId}/reactivate`)
      .set('Authorization', `Bearer ${adminAToken}`);
    expect(tenantReactivate.status).toBe(403);

    const superUpdate = await request(app)
      .put(`/api/organizations/${orgAId}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({ tier: 'Enterprise', planTier: 'Enterprise', code: 'ALPHA2' });
    expect(superUpdate.status).toBe(200);
    expect(superUpdate.body.data.tier).toBe('Enterprise');
    expect(superUpdate.body.data.code).toBe('ALPHA2');

    const superSuspend = await request(app)
      .post(`/api/organizations/${orgAId}/suspend`)
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(superSuspend.status).toBe(200);
    expect(superSuspend.body.data.status).toBe('Suspended');

    const superReactivate = await request(app)
      .post(`/api/organizations/${orgAId}/reactivate`)
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(superReactivate.status).toBe(200);
    expect(superReactivate.body.data.status).toBe('Active');
  });

  it('ORG-12: statutory registration encrypts at rest, strips encryptedValue from API response, and never writes plaintext to tenant.statutoryIds', async () => {
    const entityRes = await request(app)
      .post(`/api/organizations/${orgAId}/legal-entities`)
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        legalName: 'Alpha Legal Entity',
        countryCode: 'PH',
        isPrimary: true,
        status: 'Active',
      });
    expect(entityRes.status).toBe(201);
    const entityId = entityRes.body.data.id;

    const tinDef = db.getStatutoryDefinitions('PH').find((d) => d.identifierKey === 'TIN')!;
    const rawTin = '123-456-789-000';

    const saveRes = await request(app)
      .post(`/api/organizations/${orgAId}/legal-entities/${entityId}/statutory-registrations`)
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        identifierDefinitionId: tinDef.id,
        value: rawTin,
        countryCode: 'PH',
        registrationStatus: 'Active',
      });

    expect(saveRes.status).toBe(200);
    expect(saveRes.body.data.encryptedValue).toBeUndefined();
    expect(saveRes.body.data.maskedValue).toContain('000');
    expect(saveRes.body.data.maskedValue).not.toBe(rawTin);

    // Confirm tenant.statutoryIds does NOT contain plaintext
    const tenant = db.getTenantById(orgAId)!;
    expect(tenant.statutoryIds?.tin).not.toBe(rawTin);
  });
});
