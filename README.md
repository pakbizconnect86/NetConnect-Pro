# NetConnect Pro

A small, lightweight customer and payment manager for an Internet Service Provider.
HTML, CSS and vanilla JavaScript on the front end, Supabase for the database and sign-in, Vercel for hosting. No build step, no frameworks.

It covers customers, internet packages, monthly payments, invoices (print or save as PDF), income reports (CSV export) and business settings.
It does not include network features (MikroTik, OLT, RADIUS, bandwidth control), a customer portal or software subscription billing.

> **Testing status:** the JavaScript was syntax-checked and reviewed, and the payment/invoice trigger logic was checked with a SQLite model of the same rules. The SQL files have **not been run on PostgreSQL**, and the project has **not been tested against a live Supabase project**. Follow the checklist in step 6 after setup before you rely on it.

## 1. Create the Supabase project

1. Create a free project at https://supabase.com.
2. Open **SQL Editor**, paste the contents of `supabase/schema.sql`, and run it.
3. Paste and run `supabase/policies.sql`. This turns on Row Level Security, so only admins can read or write data, and creates the `logos` storage bucket.

## 2. Create the admin account

1. Keep **Authentication > Sign In / Providers > Allow new users to sign up** turned **off** while the site is a single-ISP app.
2. Go to **Authentication > Users > Add user > Create new user**. Enter an email and password and tick **Auto Confirm User**.
3. The first user created automatically gets the `admin` role. Any later user gets `staff` and cannot see any data.
4. For the multi-ISP upgrade, only turn public signups **on after** all four SaaS migrations have been applied successfully in staging and the two-tenant security tests have passed. The signup page cannot create accounts while Supabase public signups are disabled.

If you created the user **before** running `schema.sql`, make them admin in the SQL Editor:

```sql
insert into public.profiles (id, role) select id, 'admin' from auth.users where email = 'you@example.com'
on conflict (id) do update set role = 'admin';
```

## 3. Connect the website to Supabase

In **Project Settings > API**, copy the **Project URL** and the **anon public** key, then paste them into `js/supabase.js`:

```js
const SUPABASE_URL = 'https://your-project-ref.supabase.co';
const SUPABASE_ANON_KEY = 'your-anon-public-key';
```

The anon key is meant to be public; Row Level Security protects the data. **Never** put the `service_role` key in this project.

## 4. Run locally

```bash
python3 -m http.server 8080      # or: npx serve .
```

Open http://localhost:8080/login.html and sign in. Then add packages (the Packages page can add four editable sample packages), add customers, and record payments.

## 4b. Upgrading an existing database

If you already ran an earlier `schema.sql`, run these in the SQL Editor, in order (both are safe to run again):

1. `supabase/migration_001_payment_sync.sql` makes deleting or moving a payment recalculate the customer's payment status and return the linked invoice to Pending. It also repairs invoices and customer statuses that the old trigger left wrong.
2. `supabase/migration_002_security_hardening.sql` stops the internal functions being callable through the API and keeps signed-out visitors out of tables created later.

New installs get both from `schema.sql` and `policies.sql`.


## 4c. Multi-ISP SaaS upgrade (staging only)

The repository now includes an in-progress multi-ISP onboarding workflow. It is **not production-ready** until the database migrations below have been reviewed and tested in a separate Supabase staging project.

Before starting:
- Take a fresh Supabase backup and confirm you can restore it.
- Use a separate staging Supabase project first. Do not test tenant isolation on the live Wancome database.
- Keep the existing Wancome admin account and records; do not delete or recreate them.

Do not run `supabase/saas_phase3_tenant_constraints.sql`; it is a superseded draft and is not part of the migration sequence.

Apply these migrations in this exact order in the staging SQL Editor:
1. `supabase/saas_phase1_tenant_isolation.sql` — creates the Wancome organization and assigns existing rows to it.
2. `supabase/saas_phase2_tenant_rls.sql` — replaces global business-table policies with organization-scoped policies.
3. `supabase/saas_phase3_isp_onboarding.sql` — adds owner applications and platform-admin approval.
4. `supabase/saas_phase4_tenant_runtime.sql` — adds tenant defaults for new records, tenant-specific business settings, related-record checks, and tenant-scoped logo writes.

Keep public owner signup disabled or do not share `/signup.html` until all four migrations have completed successfully. Apply the four migrations in one controlled maintenance window before inviting any ISP owner.

After all four migrations succeed, verify the Wancome counts and settings, then create a separate test owner and test organization. Confirm the test owner cannot read or modify any Wancome customer, package, payment, invoice, settings row, or logo object. Also confirm Wancome cannot read or modify the test ISP's records. Test customer creation, payment recording, invoice generation, logo upload, and settings edits for both organizations.

Run `supabase/saas_verify_tenant_setup.sql` for read-only structural checks after Phase 4. The first Wancome owner is seeded as a platform administrator by Phase 3. After migrations are applied, that account can open `/platform-admin.html` to review ISP applications. New ISP owners use `/signup.html`; they receive dashboard access only after approval.

**Do not onboard paying ISPs or run these migrations on production based only on a successful SQL execution.** Complete the two-tenant isolation tests and a restore test first. Subscription billing and automated payment collection are not implemented yet.

## 5. Deploy on Vercel

1. Push the folder to a GitHub repository.
2. In Vercel choose **Add New > Project**, import the repository, set **Framework Preset** to **Other**, and leave the build settings as they are (they come from `vercel.json`).
3. Under **Environment Variables** add `SUPABASE_URL` and `SUPABASE_ANON_KEY`. During the build, `vercel.json` writes them into `js/supabase.js`. If you prefer, skip this and paste the values into `js/supabase.js` before pushing.
4. Deploy. In Supabase, open **Authentication > URL Configuration** and set the Site URL to your Vercel domain.

## 6. Check it works (after setup)

- Sign in with the admin account; signing out and opening `index.html` should return you to the login page.
- Add a package, add a customer (the package price fills in automatically), edit it, delete a test customer.
- Record a payment, then try to record a second payment for the same customer and month. It must be refused.
- Open the invoice from the Payments page and use Download / Print PDF.
- Open Reports, change the month range, and export both CSV files.
- Signed out, the Supabase REST API should return no rows for `customers` when called with only the anon key.

## Notes

- Customer, payment and invoice numbers (`CUS-00001`, `PAY-00001`, `INV-000001`) are created by the database and are unique.
- One payment record is allowed per customer per billing month (database constraint plus a check in the form). Use status Pending or Overdue for unpaid months, and edit the record when it is paid.
- A customer's payment status follows their most recent billing month, and returns to Pending when all their payments are deleted. Editing the status on the customer form is overwritten the next time one of their payments changes.
- An invoice follows the amount and status of the payment for its month. If that payment is deleted or moved to another month, the invoice goes back to Pending and keeps its amount.
- Deleting a customer also deletes their payments and invoices. A package that customers use cannot be deleted; set it to Inactive.
- Logos must be PNG, JPG or WebP, up to 1 MB. Replacing a logo leaves the old file in the `logos` bucket; delete it in Supabase Storage if you want to tidy up.

## Files

```
index.html  login.html  users.html  add-user.html  plans.html
payments.html  invoice.html  reports.html  settings.html
css/        style.css  responsive.css
js/         supabase.js  auth.js  app.js  users.js  plans.js
            payments.js  invoice.js  reports.js  settings.js
supabase/   schema.sql  policies.sql  migration_001_payment_sync.sql
            migration_002_security_hardening.sql  saas_phase1..phase4*.sql
assets/     logo.png  icons/
.env.example  vercel.json  .gitignore  README.md
```
