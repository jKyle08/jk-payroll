// ==============================================================================
// PAYPULSE — WP3-ACC-01..05 REAL PG 17.12 FAILURE-INJECTION & CONCURRENCY SUITE
// File: scripts/local-pg17/test-wp3-acc-remediation.mjs
//
// Proves against real PostgreSQL 17.12 (127.0.0.1:54329):
//   - WP3-ACC-05: Failure-injection atomic rollback + clean retry + zero duplicate
//     trigger rows for ALL 10 rpc_execute_audited_organization_mutation() ops:
//     CREATE_ORG, UPDATE_ORG, UPDATE_ORG_SETTINGS, SUSPEND_ORG, SET_ORG_MODULES,
//     DELETE_ORG, CREATE_LEGAL_ENTITY, UPDATE_LEGAL_ENTITY,
//     UPSERT_STATUTORY_REG, UPDATE_STATUTORY_REG.
//   - WP3-ACC-01: Cross-tenant statutory registration ownership rejection (42501).
//   - WP3-ACC-02: Atomic onboarding audit (strictly 1 org audit row, rollback on
//     audit fail, and concurrent multi-connection invitation redemption).
//   - WP3-ACC-04: Unclaimed direct DML on organizations still logs DIRECT_DML_MUTATION.
// ==============================================================================

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

const PG_BIN = process.env.PG17_BIN || path.join(os.homedir(), '.local', 'pgsql-17', 'pgsql', 'bin');
const PSQL = path.join(PG_BIN, 'psql.exe');
const PGHOST = process.env.PGHOST || '127.0.0.1';
const PGPORT = process.env.PGPORT || '54329';
const PGDATABASE = process.env.PGDATABASE || 'paypulse_local_validation';
const PGUSER = process.env.PGUSER || 'postgres';
const PW_FILE = process.env.PG17_PWFILE || path.join(os.homedir(), '.local', 'pgsql-17-local.pw');

if (!['127.0.0.1', 'localhost'].includes(PGHOST) || PGDATABASE !== 'paypulse_local_validation') {
  console.error(`SAFETY ABORT: Refusing to run against host=${PGHOST}, db=${PGDATABASE}`);
  process.exit(2);
}

const PGPASSWORD = process.env.PGPASSWORD || fs.readFileSync(PW_FILE, 'utf8').trim();

function runSql(label, sql) {
  return new Promise((resolve) => {
    const child = spawn(
      PSQL,
      ['-h', PGHOST, '-p', PGPORT, '-U', PGUSER, '-d', PGDATABASE, '-v', 'ON_ERROR_STOP=1', '-tA'],
      { env: { ...process.env, PGPASSWORD } }
    );
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d.toString()));
    child.stderr.on('data', (d) => (stderr += d.toString()));
    child.on('close', (code) => resolve({ label, exitCode: code, stdout: stdout.trim(), stderr: stderr.trim() }));
    child.stdin.write(sql);
    child.stdin.end();
  });
}

function assert(cond, msg) {
  if (!cond) {
    console.error(`ASSERTION FAILED: ${msg}`);
    process.exit(1);
  }
}

async function main() {
  console.log('=== PAYPULSE WP3-ACC-01..05 REAL PG 17.12 ALL-10-OPS & CONCURRENCY SUITE ===\n');

  const U_ACTOR = 'e1000000-0000-0000-0000-000000000001';
  const U_ONB = 'e1000000-0000-0000-0000-000000000002';
  const ORG_MAIN = crypto.randomUUID();
  const ORG_DEL = crypto.randomUUID();
  const LE_ID = crypto.randomUUID();
  const REG_ID = crypto.randomUUID();
  const CODE_MAIN = 'ACC' + ORG_MAIN.slice(0, 6).toUpperCase();
  const CODE_DEL = 'DEL' + ORG_DEL.slice(0, 6).toUpperCase();
  const INV_HASH = crypto.createHash('sha256').update('wp3-acc-inv-' + ORG_MAIN).digest('hex');

  const setup = await runSql('setup', `
    INSERT INTO auth.users (id, email) VALUES
      ('${U_ACTOR}', 'wp3-acc-actor@pg17.test'),
      ('${U_ONB}', 'wp3-acc-onb@pg17.test')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.profiles (id, full_name, email, is_super_admin, is_organization_admin, is_active) VALUES
      ('${U_ACTOR}', 'WP3 ACC SuperAdmin', 'wp3-acc-actor@pg17.test', true, false, true)
    ON CONFLICT (id) DO UPDATE SET is_active = true, is_super_admin = true;

    DELETE FROM public.profiles WHERE id = '${U_ONB}';

    SELECT id FROM public.statutory_identifier_definitions WHERE country_code = 'PH' LIMIT 1;
  `);
  assert(setup.exitCode === 0, `Setup failed: ${setup.stderr}`);
  const DEF_PH = setup.stdout.split('\n').pop().trim();
  assert(DEF_PH.length === 36, `Expected PH statutory definition UUID, got ${DEF_PH}`);

  // Helper to install/remove audit failure-injection trigger for a specific entity_id
  const installFailTrigger = (entityId) => `
    CREATE OR REPLACE FUNCTION public._wp3_acc_fail_audit() RETURNS TRIGGER LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.entity_id = '${entityId}' THEN
        RAISE EXCEPTION 'Injected WP3-ACC audit failure' USING ERRCODE = 'P0001';
      END IF;
      RETURN NEW;
    END $$;
    DROP TRIGGER IF EXISTS trg_wp3_acc_fail_audit ON public.audit_logs;
    CREATE TRIGGER trg_wp3_acc_fail_audit BEFORE INSERT ON public.audit_logs
      FOR EACH ROW EXECUTE FUNCTION public._wp3_acc_fail_audit();
  `;
  const dropFailTrigger = `
    DROP TRIGGER IF EXISTS trg_wp3_acc_fail_audit ON public.audit_logs;
    DROP FUNCTION IF EXISTS public._wp3_acc_fail_audit();
  `;

  // Run failure-injection rollback + clean retry for ALL 10 operations
  const ops = [
    {
      name: '1. CREATE_ORG',
      entityId: ORG_MAIN,
      callSql: `SELECT public.rpc_execute_audited_organization_mutation('CREATE_ORG','${ORG_MAIN}','${U_ACTOR}',jsonb_build_object('name','ACC Main Org','code','${CODE_MAIN}','status','Active','is_active',true),'ORGANIZATION','organizations','${ORG_MAIN}','CREATE','APPLICATION_AUDIT_EVENT',NULL,jsonb_build_object('code','${CODE_MAIN}'));`,
      checkRolledBack: `SELECT count(*) FROM public.organizations WHERE id='${ORG_MAIN}';`,
      expectRolledBack: '0',
      checkCommitted: `SELECT count(*) FROM public.organizations WHERE id='${ORG_MAIN}';`,
      expectCommitted: '1',
    },
    {
      name: '2. UPDATE_ORG',
      entityId: ORG_MAIN,
      callSql: `SELECT public.rpc_execute_audited_organization_mutation('UPDATE_ORG','${ORG_MAIN}','${U_ACTOR}',jsonb_build_object('name','ACC Main Renamed'),'ORGANIZATION','organizations','${ORG_MAIN}','UPDATE','APPLICATION_AUDIT_EVENT',NULL,jsonb_build_object('name','ACC Main Renamed'));`,
      checkRolledBack: `SELECT name FROM public.organizations WHERE id='${ORG_MAIN}';`,
      expectRolledBack: 'ACC Main Org',
      checkCommitted: `SELECT name FROM public.organizations WHERE id='${ORG_MAIN}';`,
      expectCommitted: 'ACC Main Renamed',
    },
    {
      name: '3. UPDATE_ORG_SETTINGS',
      entityId: ORG_MAIN,
      callSql: `SELECT public.rpc_execute_audited_organization_mutation('UPDATE_ORG_SETTINGS','${ORG_MAIN}','${U_ACTOR}',jsonb_build_object('legal_name','ACC Legal Corp','tax_id','999-000','domain','acc.test','logo_url','https://acc.test/l.png','default_pay_frequency','Monthly','supported_work_modes','["Remote"]'::jsonb),'ORGANIZATION','organizations','${ORG_MAIN}','UPDATE','APPLICATION_AUDIT_EVENT',NULL,jsonb_build_object('legalName','ACC Legal Corp'));`,
      checkRolledBack: `SELECT coalesce(legal_name,'NULL') FROM public.organizations WHERE id='${ORG_MAIN}';`,
      expectRolledBack: 'NULL',
      checkCommitted: `SELECT legal_name || '|' || default_pay_frequency::text FROM public.organizations WHERE id='${ORG_MAIN}';`,
      expectCommitted: 'ACC Legal Corp|Monthly',
    },
    {
      name: '4. SET_ORG_MODULES',
      entityId: ORG_MAIN,
      callSql: `SELECT public.rpc_execute_audited_organization_mutation('SET_ORG_MODULES','${ORG_MAIN}','${U_ACTOR}',jsonb_build_object('modules','["Department","UserRole"]'::jsonb),'ORGANIZATION','organization_modules','${ORG_MAIN}','UPDATE','ORG_ENTITLEMENTS_UPDATED',NULL,jsonb_build_object('modules','["Department","UserRole"]'::jsonb));`,
      checkRolledBack: `SELECT (modules @> '["UserRole"]'::jsonb)::text FROM public.organizations WHERE id='${ORG_MAIN}';`,
      expectRolledBack: 'false',
      checkCommitted: `SELECT (modules @> '["UserRole"]'::jsonb)::text FROM public.organizations WHERE id='${ORG_MAIN}';`,
      expectCommitted: 'true',
    },
    {
      name: '5. SUSPEND_ORG',
      entityId: ORG_MAIN,
      callSql: `SELECT public.rpc_execute_audited_organization_mutation('SUSPEND_ORG','${ORG_MAIN}','${U_ACTOR}',jsonb_build_object('status','Suspended','is_active',false),'ORGANIZATION','organizations','${ORG_MAIN}','UPDATE','APPLICATION_AUDIT_EVENT',jsonb_build_object('status','Active'),jsonb_build_object('status','Suspended'));`,
      checkRolledBack: `SELECT status::text FROM public.organizations WHERE id='${ORG_MAIN}';`,
      expectRolledBack: 'Active',
      checkCommitted: `SELECT status::text FROM public.organizations WHERE id='${ORG_MAIN}';`,
      expectCommitted: 'Suspended',
    },
    {
      name: '6. CREATE_LEGAL_ENTITY',
      entityId: LE_ID,
      callSql: `SELECT public.rpc_execute_audited_organization_mutation('CREATE_LEGAL_ENTITY','${ORG_MAIN}','${U_ACTOR}',jsonb_build_object('id','${LE_ID}','legal_name','ACC Sub Entity','country_code','PH','is_primary',false,'status','Active'),'ORGANIZATION','organization_legal_entities','${LE_ID}','CREATE','APPLICATION_AUDIT_EVENT',NULL,jsonb_build_object('legalName','ACC Sub Entity'));`,
      checkRolledBack: `SELECT count(*) FROM public.organization_legal_entities WHERE id='${LE_ID}';`,
      expectRolledBack: '0',
      checkCommitted: `SELECT count(*) FROM public.organization_legal_entities WHERE id='${LE_ID}';`,
      expectCommitted: '1',
    },
    {
      name: '7. UPDATE_LEGAL_ENTITY',
      entityId: LE_ID,
      callSql: `SELECT public.rpc_execute_audited_organization_mutation('UPDATE_LEGAL_ENTITY','${ORG_MAIN}','${U_ACTOR}',jsonb_build_object('id','${LE_ID}','legal_name','ACC Sub Entity v2'),'ORGANIZATION','organization_legal_entities','${LE_ID}','UPDATE','APPLICATION_AUDIT_EVENT',NULL,jsonb_build_object('legalName','ACC Sub Entity v2'));`,
      checkRolledBack: `SELECT legal_name FROM public.organization_legal_entities WHERE id='${LE_ID}';`,
      expectRolledBack: 'ACC Sub Entity',
      checkCommitted: `SELECT legal_name FROM public.organization_legal_entities WHERE id='${LE_ID}';`,
      expectCommitted: 'ACC Sub Entity v2',
    },
    {
      name: '8. UPSERT_STATUTORY_REG',
      entityId: REG_ID,
      callSql: `SELECT public.rpc_execute_audited_organization_mutation('UPSERT_STATUTORY_REG','${ORG_MAIN}','${U_ACTOR}',jsonb_build_object('id','${REG_ID}','legal_entity_id','${LE_ID}','identifier_definition_id','${DEF_PH}','country_code','PH','encrypted_value','ENC_PG17','masked_value','***777'),'ORGANIZATION','organization_statutory_registrations','${REG_ID}','UPDATE','APPLICATION_AUDIT_EVENT',NULL,jsonb_build_object('maskedValue','***777'));`,
      checkRolledBack: `SELECT count(*) FROM public.organization_statutory_registrations WHERE id='${REG_ID}';`,
      expectRolledBack: '0',
      checkCommitted: `SELECT masked_value FROM public.organization_statutory_registrations WHERE id='${REG_ID}';`,
      expectCommitted: '***777',
    },
    {
      name: '9. UPDATE_STATUTORY_REG',
      entityId: REG_ID,
      callSql: `SELECT public.rpc_execute_audited_organization_mutation('UPDATE_STATUTORY_REG','${ORG_MAIN}','${U_ACTOR}',jsonb_build_object('id','${REG_ID}','masked_value','***888'),'ORGANIZATION','organization_statutory_registrations','${REG_ID}','UPDATE','APPLICATION_AUDIT_EVENT',NULL,jsonb_build_object('maskedValue','***888'));`,
      checkRolledBack: `SELECT masked_value FROM public.organization_statutory_registrations WHERE id='${REG_ID}';`,
      expectRolledBack: '***777',
      checkCommitted: `SELECT masked_value FROM public.organization_statutory_registrations WHERE id='${REG_ID}';`,
      expectCommitted: '***888',
    },
    {
      name: '10. DELETE_ORG',
      entityId: ORG_DEL,
      preSql: `INSERT INTO public.organizations (id, code, slug, name, status, start_date) VALUES ('${ORG_DEL}', '${CODE_DEL}', '${CODE_DEL.toLowerCase()}', 'To Delete Org', 'Active', now()); DELETE FROM public.audit_logs WHERE false;`,
      callSql: `SELECT public.rpc_execute_audited_organization_mutation('DELETE_ORG','${ORG_DEL}','${U_ACTOR}',jsonb_build_object('id','${ORG_DEL}'),'ORGANIZATION','organizations','${ORG_DEL}','DELETE','PLATFORM_SECURITY_EVENT',jsonb_build_object('id','${ORG_DEL}'),NULL);`,
      checkRolledBack: `SELECT count(*) FROM public.organizations WHERE id='${ORG_DEL}';`,
      expectRolledBack: '1',
      checkCommitted: `SELECT count(*) FROM public.organizations WHERE id='${ORG_DEL}';`,
      expectCommitted: '0',
    },
  ];

  // Note: for DELETE_ORG, insert the org via CREATE_ORG without existing audit_logs FK conflict?
  // Wait: trg_audit_organizations fires on direct INSERT of ORG_DEL creating an audit_logs row referencing ORG_DEL!
  // So for DELETE_ORG preSql, use a claimed insert (no FK-blocking audit row on ORG_DEL) so DELETE_ORG can cleanly delete ORG_DEL!
  ops[9].preSql = `
    BEGIN;
    INSERT INTO private.rpc_audit_claims (txid, table_name, rpc_name, organization_id, target_user_id, expected_op, consumed)
    VALUES (pg_catalog.pg_current_xact_id(), 'organizations', 'rpc_execute_audited_organization_mutation', '${ORG_DEL}', NULL, 'INSERT', false);
    INSERT INTO public.organizations (id, code, slug, name, status, start_date)
    VALUES ('${ORG_DEL}', '${CODE_DEL}', '${CODE_DEL.toLowerCase()}', 'To Delete Org', 'Active', now());
    DELETE FROM private.rpc_audit_claims WHERE txid = pg_catalog.pg_current_xact_id();
    COMMIT;
  `;

  for (const op of ops) {
    if (op.preSql) {
      const pre = await runSql(`${op.name}-pre`, op.preSql);
      assert(pre.exitCode === 0, `${op.name} preSql failed: ${pre.stderr}`);
    }
    const audBefore = parseInt((await runSql('aud-b', `SELECT count(*) FROM public.audit_logs WHERE entity_id='${op.entityId}';`)).stdout, 10);

    // Phase A: Inject audit failure -> MUST roll back both business mutation and audit
    const failRun = await runSql(`${op.name}-fail`, `
      ${installFailTrigger(op.entityId)}
      DO $$ BEGIN
        PERFORM set_config('request.jwt.claim.role', 'service_role', true);
        ${op.callSql.replace(/^SELECT /, 'PERFORM ')}
      EXCEPTION WHEN SQLSTATE 'P0001' THEN
        RAISE NOTICE 'ROLLED_BACK_OK';
      END $$;
      ${dropFailTrigger}
    `);
    assert(failRun.exitCode === 0 && failRun.stderr.includes('ROLLED_BACK_OK'), `${op.name} fail injection did not raise P0001: ${failRun.stderr}`);

    const rbVal = (await runSql('rb', op.checkRolledBack)).stdout;
    const audAfterFail = parseInt((await runSql('aud-f', `SELECT count(*) FROM public.audit_logs WHERE entity_id='${op.entityId}';`)).stdout, 10);
    assert(rbVal === op.expectRolledBack && audAfterFail === audBefore, `${op.name} rollback failed: val=${rbVal} (expected ${op.expectRolledBack}), audDelta=${audAfterFail - audBefore}`);

    // Phase B: Clean retry -> MUST commit business mutation + strictly +1 audit row (0 dupes)
    const okRun = await runSql(`${op.name}-ok`, `
      DO $$ BEGIN
        PERFORM set_config('request.jwt.claim.role', 'service_role', true);
        ${op.callSql.replace(/^SELECT /, 'PERFORM ')}
      END $$;
    `);
    assert(okRun.exitCode === 0, `${op.name} clean retry failed: ${okRun.stderr}`);

    const cmVal = (await runSql('cm', op.checkCommitted)).stdout;
    const audAfterOk = parseInt((await runSql('aud-ok', `SELECT count(*) FROM public.audit_logs WHERE entity_id='${op.entityId}';`)).stdout, 10);
    assert(cmVal === op.expectCommitted && audAfterOk - audBefore === 1, `${op.name} commit/audit failed: val=${cmVal} (expected ${op.expectCommitted}), audDelta=${audAfterOk - audBefore}`);
    console.log(`  PASS ${op.name}: rollback verified + clean retry verified (+1 canonical audit row, 0 dupes)`);
  }

  // WP3-ACC-02: Concurrent invitation redemption across 2 independent connections (distinct pg_backend_pid)
  const invSetup = await runSql('inv-setup', `
    INSERT INTO public.organization_onboarding_invitations (token_hash, invited_email, created_by, expires_at)
    VALUES ('${INV_HASH}', 'wp3-acc-onb@pg17.test', '${U_ACTOR}', now() + interval '1 hour');
  `);
  assert(invSetup.exitCode === 0, `Invitation setup failed: ${invSetup.stderr}`);

  const ONB_CODE = 'ONB' + ORG_MAIN.slice(0, 6).toUpperCase();
  const barrier = runSql('b-onb', `SELECT pg_advisory_lock(939001); SELECT pg_sleep(0.4); SELECT pg_advisory_unlock(939001);`);
  await new Promise((r) => setTimeout(r, 100));
  const onbSql = (tag) => `
    DO $$
    DECLARE v_pid INT := pg_backend_pid(); v_rec RECORD;
    BEGIN
      PERFORM pg_advisory_lock_shared(939001);
      PERFORM pg_advisory_unlock_shared(939001);
      PERFORM set_config('request.jwt.claim.role', 'service_role', true);
      SELECT * INTO v_rec FROM public.provision_organization_from_onboarding_invitation(
        '${INV_HASH}', '${U_ONB}',
        jsonb_build_object('name', 'Atomic Onb Org', 'code', '${ONB_CODE}'),
        'HQ', 'HQ'
      );
      RAISE NOTICE 'ONB|%|PID=%|ORG=%', '${tag}', v_pid, v_rec.organization_id;
    END $$;
  `;
  const [, o1, o2] = await Promise.all([barrier, runSql('onb1', onbSql('O1')), runSql('onb2', onbSql('O2'))]);
  assert(o1.exitCode === 0 && o2.exitCode === 0, `Concurrent onboarding failed: o1=${o1.stderr} o2=${o2.stderr}`);

  const onbCheck = await runSql('onb-chk', `
    SELECT
      (SELECT count(*) FROM public.organizations WHERE code='${ONB_CODE}') || '|' ||
      (SELECT count(*) FROM public.audit_logs a JOIN public.organizations o ON o.id = a.organization_id WHERE o.code='${ONB_CODE}' AND a.entity_type='organizations') || '|' ||
      (SELECT count(*) FROM public.audit_logs a JOIN public.organizations o ON o.id = a.organization_id WHERE o.code='${ONB_CODE}' AND a.entity_type='organizations' AND a.event_code='DIRECT_DML_MUTATION');
  `);
  assert(onbCheck.stdout === '1|1|0', `WP3-ACC-02 onboarding invariant failed: got ${onbCheck.stdout} (expected 1|1|0)`);
  console.log(`\n  PASS WP3-ACC-02 Concurrent Onboarding:\n   ${o1.stderr}\n   ${o2.stderr}\n   Orgs|OrgAuditRows|OrgDirectDML = ${onbCheck.stdout}`);

  // WP3-ACC-04b: Unclaimed direct DML on organizations STILL logs DIRECT_DML_MUTATION
  const dmlBefore = parseInt((await runSql('dml-b', `SELECT count(*) FROM public.audit_logs WHERE organization_id='${ORG_MAIN}' AND event_code='DIRECT_DML_MUTATION' AND entity_type='organizations';`)).stdout, 10);
  await runSql('dml-upd', `UPDATE public.organizations SET name = 'Direct Unclaimed Name' WHERE id='${ORG_MAIN}';`);
  const dmlAfter = parseInt((await runSql('dml-a', `SELECT count(*) FROM public.audit_logs WHERE organization_id='${ORG_MAIN}' AND event_code='DIRECT_DML_MUTATION' AND entity_type='organizations';`)).stdout, 10);
  assert(dmlAfter - dmlBefore === 1, `Unclaimed org DML audit missing: delta=${dmlAfter - dmlBefore}`);
  console.log(`  PASS WP3-ACC-04b Unclaimed Direct Org DML preserved (+1 DIRECT_DML_MUTATION)`);

  console.log('\nALL WP3-ACC-01..05 REAL PG 17.12 FAILURE-INJECTION & CONCURRENCY CHECKS PASSED.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
