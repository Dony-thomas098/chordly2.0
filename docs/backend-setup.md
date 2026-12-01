# Backend setup

Install Node.js 22 or later, npm, the Supabase CLI and Docker. From the project directory run `npm install`, `supabase start` and `supabase db reset`. The reset recreates **local** data.

Copy `.env.example` to `.env.local`. Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` from the local CLI output. Use the public anon key if the local CLI supplies that key. Set `APP_ORIGIN` to the exact web origin. Start Next.js with `npm run dev`.

Enable email confirmation in Auth settings. Configure the signup and recovery email templates to link to a trusted first-party frontend with `{{ .TokenHash }}` and the corresponding type (`email` or `recovery`). The frontend passes the values to `POST /api/auth/confirm` and clears the hash from the URL. For recovery, it then shows a password form that submits to `POST /api/auth/password`. Phase 1 provides the API for these flows. The landing page contains no account forms.

For hosted deployment, use a separate Supabase project per environment, apply migrations with the Supabase CLI and set the same three variables on Vercel. Set the Supabase Site URL to the deployment origin and configure email delivery, password policy, Auth rate limits and backups. Preview deployments need an explicitly configured origin before cookie-based writes are enabled.

## Verification

Run `npm run typecheck`, `npm run lint` and `npm test`. With the local Supabase stack and Next server running, export `TEST_SUPABASE_URL`, `TEST_SUPABASE_PUBLISHABLE_KEY`, `TEST_SUPABASE_SERVICE_KEY` and `TEST_APP_ORIGIN` in your terminal. Run `npm test` again with `REQUIRE_INTEGRATION=1` set to enforce integration configuration. Use a disposable development database. The privileged key is needed only to create verified test accounts, set test fixture expiry and clean up.

References [Next.js installation](https://nextjs.org/docs/app/getting-started/installation) and [Supabase SSR clients](https://supabase.com/docs/guides/auth/server-side/creating-a-client).

