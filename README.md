# NetConnect Pro

NetConnect Pro is a mobile-first ISP customer and payment manager being extended into a multi-ISP SaaS platform. The frontend uses HTML, CSS and vanilla JavaScript; Supabase provides authentication and data storage; Vercel hosts the static site.

## Current project status (2026-12-23)

- The `staging` branch contains the multi-ISP onboarding, platform-admin, subscription-plan and manual subscription-payment UI.
- Staging has been tested with Wancome, Test Fiber and Demo Fiber organizations. Basic tenant UI separation and the manual subscription-payment submit/approve/reject flow have been exercised.
- The SaaS payment receiving-details screen supports JazzCash, Easypaisa and bank transfer; the platform admin must configure real receiving details before users send money.
- The staging subscription approval test used a clearly identified test transaction reference. It did not represent a real money transfer.
- Phase 6 subscription-expiry enforcement code and SQL migration have been added to `staging`. They are not active until the Phase 6 SQL is applied to the staging Supabase project and the expiry/grandfathered/renewal tests below pass.
- The `main` branch is the existing production app. Do not merge or deploy staging to `main` until every production launch gate below is complete.

**This repository is not yet certified production-ready for public multi-ISP onboarding.** Passing a staging UI test does not replace PostgreSQL security tests, a verified backup/restore, expiry testing or a production migration rehearsal.

## 1. Architecture and existing ISP features

- ISP customers, internet packages, monthly payments, invoices, income reports and business settings.
- Invoice printing / PDF, CSV report export and speed-test page.
- Supabase Auth and Row Level Security.
- Multi-ISP organization onboarding and platform-admin approval on staging.
- SaaS plans: Starter, Professional and Enterprise, with monthly/yearly billing.
- Seven-day trial for newly approved ISP organizations.
- Manual subscription payment requests and platform-admin approval. No automatic payment gateway is integrated.
- This product does not provide MikroTik, OLT, RADIUS, bandwidth shaping or network provisioning.

## 2. Supabase setup for a new standalone install

1. Create a separate Supabase project.
2. Run `supabase/schema.sql` and `supabase/policies.sql` in the SQL Editor.
3. Create the initial admin account in Supabase Authentication.
4. Use only the Project URL and public anon/publishable key in the frontend. Never use a service-role or secret key in browser code.

For an existing single-ISP database, review the numbered legacy migrations before applying them. Do not run the SaaS migrations on a live database as a first test.

## 3. Vercel configuration

The build command in `vercel.json` injects the environment-specific values into `js/supabase.js`:

- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`

Configure the correct pair separately for Preview and Production. Preview must point to the staging Supabase project; Production must point only to the production Supabase project. Never paste secret values into GitHub or chat. Redeploy after changing environment variables.

## 4. Multi-ISP SaaS staging migrations

The tenant migration sequence in `supabase/` is:

1. `saas_phase1_tenant_isolation.sql` — creates the initial Wancome organization and assigns existing business rows to it.
2. `saas_phase2_tenant_rls.sql` — applies organization-scoped RLS.
3. `saas_phase3_isp_onboarding.sql` — adds ISP applications and platform-admin approval.
4. `saas_phase4_tenant_runtime.sql` — adds tenant defaults, per-ISP business settings, tenant-safe relationships and tenant-aware logo writes.
5. `saas_phase5_platform_payment_settings.sql` — stores platform-wide SaaS payment receiving details.
6. `saas_phase5b_subscription_billing_schema.sql` — records the `subscription_plans`, `isp_subscriptions` and `isp_subscription_payments` table definitions, their update triggers and RLS enablement. It uses `CREATE TABLE IF NOT EXISTS`; it does not reconcile existing tables, seed plans, create subscription RLS policies or define the payment-review RPC. Existing staging tables were separately audited against these definitions.
7. `saas_phase5c_subscription_billing_policies.sql` — adds owner-scoped read/submit policies and platform-admin management policies for plans, subscriptions and payment requests. The policy logic is reconstructed from audited staging metadata and includes a same-organization check for payment submissions. Compare the live `pg_policies` output after staging review before production use.
8. `saas_phase5d_subscription_plan_seed.sql` — inserts Starter, Professional and Enterprise plans only when their plan codes are missing; existing plan prices and statuses are never overwritten.
9. `saas_phase5e_subscription_payment_approval_hardening.sql` — hardens the payment-review RPC so approval requires an active plan and an exact amount/currency match for the selected billing interval. It preserves the RPC signature and does not modify existing rows when applied.
10. `saas_phase6_subscription_expiry_enforcement.sql` — adds a server-side access check, requires valid trial/paid/grandfathered access for tenant business-data RLS, and adds a composite foreign key ensuring each subscription payment belongs to the same organization as its subscription. The migration validates existing payment relationships and rolls back if mismatches exist. Apply only after Phase 5B, reviewed Phase 5C policies, and the payment-review RPC exist; test on staging with disposable tenants.

`saas_phase3_tenant_constraints.sql` is a superseded draft. **Do not run it.**

The subscription table schema is represented by Phase 5B. Phase 5C now records the subscription-table RLS policy logic reconstructed from the staging policy metadata; compare the resulting policy definitions with the live staging output before relying on it. The Starter, Professional and Enterprise plan seed is now version-controlled as Phase 5D and uses `ON CONFLICT DO NOTHING` to preserve existing rows. The live `review_isp_subscription_payment(uuid,text,text)` RPC body, return type, SECURITY DEFINER setting, search_path and ACL were recovered from staging on 2026-12-23. Phase 5E now records a hardened replacement that validates the active plan, exact amount and currency before approval. Compare the live function definition after applying Phase 5E in staging; do not apply it to production without the complete backup/restore and launch-gate process.

## 5. Required pre-production launch gates

All items below must pass before enabling public ISP registrations or accepting real subscription payments:

- [ ] Export a complete production backup (schema, data, functions, triggers, policies and storage metadata/objects as applicable) and demonstrate that it can be restored into a separate project. A table CSV export alone is not a complete backup.
- [ ] Consolidate every staging SQL change, including subscription tables, RLS policies, seed plans and RPC functions, into ordered, version-controlled migration files.
- [ ] Rehearse the complete migration against a fresh copy of the production schema and data. Confirm existing Wancome users, business settings, customers, plans, payments, invoices and logo access remain intact.
- [ ] Verify all tenant-owned tables and storage objects have correct RLS/policies. Test using two separate authenticated ISP owners, including attempts to read, insert, update and delete foreign-tenant records by known UUID.
- [ ] Review SECURITY DEFINER functions, grants, search paths and platform-admin authorization. Confirm normal ISP admins cannot promote themselves, change their organization, review applications or approve subscription payments.
- [ ] Apply Phase 6 on staging and test trial expiry, unpaid/expired access behavior, renewal-page access, plan limits, grandfathered accounts, monthly/yearly period calculations and rejected/pending payment behavior.
- [ ] Test signup, approval, login, logout, password recovery, customer CRUD, payment/invoice workflows, settings, logo upload and responsive layouts on mobile.
- [ ] Configure and verify Production Vercel variables against the production Supabase project only. Keep Preview variables connected to staging.
- [ ] Confirm production Auth Site URL and redirect allow-list, storage policies, custom domain and rollback procedure.
- [ ] Obtain explicit approval for the production maintenance window and deployment.

## 6. Known production boundary

The production Supabase project currently contains the original single-ISP tables: `profiles`, `business_settings`, `plans`, `customers`, `payments` and `invoices`. The production Vercel deployment is connected to `main`; the SaaS work is on `staging`.

Do not add Preview credentials to Production, do not point Production at the staging database, and do not merge `staging` into `main` as a shortcut. The existing Wancome data must be preserved.

## 7. Useful checks

After the SaaS tenant migrations have been applied to a disposable staging database, run `supabase/saas_verify_tenant_setup.sql` for read-only structural checks. It does not replace the authenticated two-tenant tests.

For local static hosting:
```bash
python3 -m http.server 8080
```

Open `/login.html` and test with a non-production Supabase project.
