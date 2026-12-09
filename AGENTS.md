<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

## Project rules

- Plain Vite + React SPA using `react-router-dom` for routing (no TanStack Router/Start, no SSR). Routes are defined in `src/App.tsx` and page components live in `src/pages/`.
- All data access goes through `src/lib/data.ts`, which wraps real Supabase queries/mutations in React Query hooks. Don't query Supabase directly from a page — add or extend a hook in `data.ts` instead, so every page gets consistent shapes, loading states, and cache invalidation.
- `src/lib/supabaseClient.ts` reads `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` from env vars (see `.env.example`). Never hardcode Supabase credentials in source.
- Employees (officers) can view only their own clients, loans, payments and SMS log, and can add borrowers (who are assigned to them automatically). Only the super admin creates loans, requests STK pushes, and records, matches or voids payments. The edge functions enforce this; hiding buttons in the app is only a convenience.
- "Overdue" is worked out from due dates in `src/lib/dues.ts` (the single source for the Dues page, overview, Loans list and loan schedule), never from the installment `status` column, which only the daily job updates. Grace period is 3 days, matching the daily job.
- Access control: `admins` table (keyed by `auth.users.id`) marks admin users; everyone else is treated as a borrower. `RequireAdmin` / `RequireBorrower` in `src/components/route-guards.tsx` gate the two route groups. RLS policies on every table are the real enforcement layer — the guards are just UI routing.
- New loans earn 5% of the principal per week of the loan, flat, with weekly, every-2-weeks or monthly (every 4 weeks) repayments. The real calculation lives in the `create_loan` Postgres function; `src/lib/loan-math.ts` only previews it, so change the rate in BOTH places. Older loans (10% a year, monthly) keep their stored numbers.
- Loans are created through the `create-loan` edge function (never by inserting into `loans` / `repayment_schedule` from the browser), so nobody can alter the rate or schedule. Pages show stored values (`total_payable`, `installment_amount`, `term_weeks`…) and the label helpers in `src/lib/data.ts` rather than recalculating.
- Realtime balance updates come from `useRealtimeSync` in `src/lib/data.ts`, which subscribes to `postgres_changes` on `loans`, `repayment_schedule`, `payments`, and `notifications_log` and invalidates the matching React Query caches.
- Corrections: only the super admin can edit a loan (amount, start date, borrower) or a borrower (name, phone, email, ID number), through the `edit-loan` / `edit-borrower` edge functions (hooks in `src/lib/corrections.ts`), which call the `edit_loan` / `edit_borrower` database functions. Nothing is ever deleted: edits update rows in place and each one is kept in `record_edits` (who, when, why, before, after). A loan with payments or penalties has its amount and borrower locked (void the payments first; voided payments stay on record). The weekly-rate maths for edits lives in the `loan_plan` SQL function, so change the rate there too.
- Statements: the borrower page has one statement per borrower across all their loans, with a date range and a Print / Save as PDF button (admin side only). The maths is in `src/lib/statement.ts` (charges raise what is owed, payments reduce it, reversed payments are listed struck through and never counted). The print page is a separate plain HTML document so it prints black on white.
