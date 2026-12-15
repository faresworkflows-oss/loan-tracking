# 4us Lending Desk

A loan tracking app for a single lender. Staff record borrowers and loans, repayments come in through M-Pesa (STK Push and till/C2B) or are entered by hand, and borrowers get SMS updates and a read-only portal showing their balance and statement.

Live: https://loan-tracking-a2ni.netlify.app

## Features

**Staff side**

- **Overview**: portfolio totals and live balances, kept up to date with Supabase Realtime.
- **Dues**: installments due today, in the grace period, and past due.
- **Borrowers**: add borrowers, search by name, phone or ID number, and view each borrower's loans and history.
- **Loans**: create loans with weekly, every-2-weeks or monthly (every 4 weeks) repayments, and view each loan's repayment schedule and penalties.
- **Payments**: every M-Pesa and manually recorded payment, with matching for unmatched till payments and voiding of wrong entries.
- **Notifications**: a log of every SMS sent and whether it was delivered.
- **Staff and Activity** (super admin only): add employees, assign borrowers to them one at a time or as a chosen list, reset passwords, and see who did what. Clicking a staff member's name opens their dashboard exactly as they see it, read only.
- **Branches** (super admin only): add branches, put each employee in one, transfer them, and see how every branch is doing for any period (lending, outstanding, collections, collection rate, arrears, PAR 30, penalties, loans repaid). Loans, Dues, Payments and Borrowers can be filtered by branch.

**Borrower portal**

- Current balance, next due date and repayment schedule.
- A statement with repayment history, running balance and interest breakdown.

## Roles

| Role | Can do |
| --- | --- |
| Super admin | Everything: creates loans, sends STK pushes, records, matches and voids payments, manages staff and branches |
| Officer (employee) | Views their own clients, loans, payments and SMS log; adds borrowers, who are assigned to them |
| Borrower | Read-only access to their own loans and statement |

The app hides buttons based on role, but the real enforcement is in the edge functions and the Row Level Security policies in Supabase.

## Loan rules

- New loans earn a flat 5% of the principal for each week of the loan term.
- Loan terms must be a whole number of repayment periods. A month counts as 4 weeks.
- Installments are whole shillings, and the last one absorbs any rounding difference.
- Paying a loan off early still owes the full interest.
- An installment becomes overdue once it is more than 3 days past its due date, and a penalty is then applied.
- Loans created under the old terms (10% a year, monthly repayments) keep their stored figures.

The interest calculation lives in the `create_loan` Postgres function. `src/lib/loan-math.ts` only shows a preview in the app, so a rate change has to be made in both places.

## Branch rules

- Each staff member belongs to one branch and can be transferred. Their clients stay in the old branch and go to someone there (or to no one).
- A borrower takes their employee's branch the first time they get one and never changes branch after that. Borrowers with no branch show as Unassigned.
- A loan takes its borrower's branch when it is created, and payments count for their loan's branch.
- The super admin can correct mistakes, with a reason that is kept in the edit history: a loan's branch, a borrower's branch (with or without all their loans), or an employee put in the wrong branch.

## Tech stack

- **Frontend**: Vite, React 19, TypeScript, React Router, TanStack Query, Tailwind CSS and shadcn/ui
- **Backend**: Supabase (Postgres with RLS, Auth, Realtime and Edge Functions)
- **Payments**: Safaricom M-Pesa Daraja API (STK Push and C2B)
- **SMS**: Africa's Talking
- **Scheduling**: n8n calls the daily notifications function once a day
- **Hosting**: Netlify (build settings in `netlify.toml`)

## Project structure

```
src/
  pages/            One component per route (routes are defined in App.tsx)
  components/       Layouts, route guards, dialogs, and shadcn/ui components in ui/
  lib/
    data.ts         All Supabase queries and mutations, as React Query hooks
    dues.ts         Overdue logic: the single source of truth for what is overdue
    loan-math.ts    Loan preview calculation (the real one is in the database)
    auth.tsx        Session and role lookup
supabase/
  functions/        Edge functions (see below)
  migrations/       SQL changes to run in the Supabase SQL Editor
```

## Edge functions

| Function | Called by | Purpose |
| --- | --- | --- |
| `create-borrower` | Staff | Creates a borrower and their login |
| `create-loan` | Super admin | Creates a loan and its repayment schedule |
| `record-payment` | Super admin | Records a payment made outside M-Pesa, or an M-Pesa payment entered by hand |
| `match-payment` | Super admin | Matches an unmatched payment to a borrower and installment |
| `void-payment` | Super admin | Voids a wrongly recorded payment |
| `manage-staff` | Super admin | Adds employees and assigns borrowers |
| `reset-password` | Super admin | Resets a staff or borrower password |
| `mpesa-stk-push` | Super admin | Sends an STK Push prompt to a borrower's phone |
| `mpesa-stk-callback` | Safaricom | Receives the result of an STK Push |
| `mpesa-c2b-validation` | Safaricom | Accepts incoming till payments |
| `mpesa-c2b-confirmation` | Safaricom | Records completed till payments and matches them to a loan |
| `daily-notifications` | n8n (daily) | Sends due-date reminders and applies overdue penalties |

`create-loan`, `record-payment`, `void-payment`, `manage-staff` and `reset-password` are deployed in Supabase but not yet saved in this repo.

Till payments are matched by the account number the payer types: either the loan reference (`LN-XXXXXXXX`) or the borrower's registered phone number. Anything that can't be matched waits on the Payments page for the super admin.

## Running locally

You need Node.js 20 or later.

```sh
git clone https://github.com/faresworkflows-oss/loan-tracking.git
cd loan-tracking
npm install
cp .env.example .env   # then fill in your Supabase URL and anon key
npm run dev
```

Use the `loans-test` Supabase project for local development, so testing never touches live data.

## Environment variables

**Frontend** (`.env` locally, and Netlify → Project configuration → Environment variables for deployments. They are built into the app, so redeploy after changing them)

| Variable | Value |
| --- | --- |
| `VITE_SUPABASE_URL` | Your Supabase project URL |
| `VITE_SUPABASE_ANON_KEY` | Your Supabase anon (public) key |

**Edge function secrets** (Supabase → Settings → Edge Functions → Secrets)

| Secret | Used for |
| --- | --- |
| `MPESA_CONSUMER_KEY`, `MPESA_CONSUMER_SECRET` | Daraja app credentials |
| `MPESA_SHORTCODE`, `MPESA_PASSKEY` | Paybill or till shortcode and its passkey |
| `MPESA_ENV` | `sandbox` or `production` |
| `MPESA_CALLBACK_URL` | Full URL of the deployed `mpesa-stk-callback` function |
| `AT_USERNAME`, `AT_API_KEY` | Africa's Talking credentials |
| `AT_SENDER_ID` | Optional registered sender ID |
| `AT_ENV` | `sandbox` or `production` |
| `CRON_SECRET` | Shared secret n8n sends in the `x-cron-secret` header |

Never commit `.env` or any of these secrets.

## Deployment

- **Frontend**: Netlify builds and deploys from `main` automatically (`netlify.toml` holds the build command and the rule that sends every page to the app).
- **Edge functions**: deploy from the Supabase dashboard, or with `supabase functions deploy <name>`.
- **Database changes**: run the files in `supabase/migrations/` in the Supabase SQL Editor, on `loans-test` first and then on the live project.
- **Daily job**: an n8n workflow calls `daily-notifications` once a day with the `x-cron-secret` header.

## Working on this repo

This project is also connected to Lovable, so commits pushed to `main` sync back into the Lovable editor. Don't force-push or rewrite history that has already been pushed. Coding rules for contributors and AI assistants are in [AGENTS.md](AGENTS.md).
