# Putting Yardbook online

This guide takes you from "it works on my computer" to a live app that companies can sign up to and pay for.
Do the steps in order. Each one ends with a check, so you know it worked before moving on.

**How it fits together**

| Part | Host | What it does |
| --- | --- | --- |
| Database and logins | **Supabase** | Stores every company's records, and handles passwords, emails and Google sign-in |
| Backend (`apps/api`) | **Render** | Checks who may do what, and talks to the database and Paystack |
| Website (`apps/web`) | **Vercel** | The pages people see |
| Plan payments | **Paystack** | Takes card, bank transfer and USSD payments for plans |

**Keep these private.** Database passwords, the Supabase secret key, the Paystack secret key and the SSL
certificate settings go only into Render (or your own `.env` file). Never paste them into a chat, a GitHub file
or a screenshot. Save each one in a password manager as you create it.

**Names used below.** Replace them with your own:

- `YOUR-REF`: your Supabase project's short ID (the part before `.supabase.co`)
- `app.yourdomain.com`: where the website will live
- `api.yourdomain.com`: where the backend will live

---

## What it costs to run

Check each host's pricing page for today's prices. Roughly:

- **Render Starter**: about $7 a month for the backend. It must be a paid plan: free servers fall asleep, and Render only runs database updates before each deploy on paid plans.
- **Vercel**: the free Hobby plan is for personal, non-commercial projects. A paid app like this one needs **Vercel Pro**.
- **Supabase**: you can start on Free. Move to **Pro** before real companies rely on it, for daily backups and support.
- **Email sending** (step 3): most providers have a free tier that covers a new app.
- **Paystack**: no monthly fee. It takes a small fee from each payment.
- **Domain**: a yearly fee from any registrar.

---

## Step 1. Put the code on GitHub (private)

1. Go to github.com and create a **new private repository** called `yardbook`. Leave it empty: no README, no `.gitignore`.
2. Open PowerShell and go to the project:
   ```powershell
   cd "$HOME\sitebalance"
   ```
3. Run these one at a time. Replace `tiahaleem` if you use another GitHub account:
   ```powershell
   git init
   git add .
   git commit -m "Yardbook first live version"
   git branch -M main
   git remote add origin https://github.com/tiahaleem/yardbook.git
   git push -u origin main
   ```

**Check:** on GitHub you can see the folders `apps`, `db`, `docs` and `scripts`. There must be **no** `.env` file and **no** `.demo` folder. The `.gitignore` file keeps them out; if you see either one, stop and delete it from GitHub before going on.

---

## Step 2. Supabase: database

1. Go to supabase.com and create a **new project**.
   - Name: `yardbook`
   - Database password: let the page **Generate a password**, then save it in your password manager.
   - Region: **Central EU (Frankfurt)** or **West EU (Ireland)**. Supabase has no Africa region; either is close to the backend in Frankfurt (step 5).
2. Wait for the project to finish setting up (a few minutes).

### 2a. Turn on checked, encrypted connections

1. Open **Database → Settings** (it may be under **Project Settings → Database**).
2. Under **SSL configuration**, turn on **Enforce SSL on incoming connections**.
3. Click **Download certificate**. Open the downloaded file in Notepad. Everything from `-----BEGIN CERTIFICATE-----` to `-----END CERTIFICATE-----` is your **certificate text**. You will paste it as `DATABASE_CA`.

### 2b. Get the two connection addresses

1. Click **Connect** at the top of the dashboard.
2. Choose the **Direct** tile, set **Method** to **Session pooler**, and copy the address. (Not the plain direct connection: it needs IPv6, which many networks in Nigeria do not have. Do not buy the IPv4 add-on.) It looks like
   `postgresql://postgres.YOUR-REF:[YOUR-PASSWORD]@aws-1-eu-central-1.pooler.supabase.com:5432/postgres`
3. Replace `[YOUR-PASSWORD]` with the database password from step 2.1. This full address is your **`MIGRATION_DATABASE_URL`**. It is the main login, used only to update the tables.

### 2c. Create the tables (from your computer)

1. In the project folder, make a file called `.env` (copy `.env.example` and rename it).
2. Fill in only these two lines for now:
   ```
   MIGRATION_DATABASE_URL=the address from 2b
   DATABASE_CA="paste the whole certificate text here, on several lines, inside the quotes"
   ```
3. In PowerShell:
   ```powershell
   cd "$HOME\sitebalance"
   npm.cmd run migrate
   ```

**Check:** it lists `Applied 001_…` through `Applied 016_prices_statements.sql`, then `Database is up to date.`
In Supabase's **Table Editor**, choose the schema `app` and you will see `companies`, `orders` and the other tables.

### 2d. Give the backend its own limited login

The backend should not use the main login. It gets one that can only act as the limited role
`sitebalance_app`. That role obeys the privacy rules that keep each company's records apart.

1. In your password manager, generate a new long password (letters and numbers only, at least 24 characters).
2. In Supabase, open **SQL Editor → New query**, paste this, put your new password between the quotes, and click **Run**:
   ```sql
   create role sitebalance_api login noinherit password 'PUT-THE-NEW-PASSWORD-HERE';
   grant sitebalance_app to sitebalance_api;
   ```
3. Delete the query from the SQL Editor's saved list, so the password does not stay there.
4. Make your **`DATABASE_URL`**: take the address from 2b and change two things.
   - The user `postgres.YOUR-REF` becomes `sitebalance_api.YOUR-REF`.
   - The password becomes the new password from this step.

**Check:** you now have three saved values: `MIGRATION_DATABASE_URL`, `DATABASE_URL` and the certificate text.

---

## Step 3. Supabase: logins and emails

### 3a. Email sign-up rules

1. Open **Authentication → Sign In / Providers → Email**.
2. Keep **Email** turned on, and turn on **Confirm email**.
3. Set **Minimum password length** to **10**, to match the app.

### 3b. Send emails from your own address

Supabase's built-in email only reaches people on your Supabase team, and only a few an hour. Real companies would never get their confirmation or reset emails. So connect an email service:

1. Create an account with an email-sending service that offers SMTP (Brevo, Resend, Postmark and Mailgun all do).
2. In that service, add and verify your domain (it gives you DNS records to add at your domain registrar).
3. In Supabase, open **Authentication → Emails → SMTP Settings**, turn on **custom SMTP**, and enter the host, port, user and password the service gives you.
   - Sender email: for example `no-reply@yourdomain.com`
   - Sender name: `Yardbook`
4. Optional: in **Authentication → Emails → Templates**, change the wording of the **Confirm signup** and **Reset password** emails. Keep the `{{ .ConfirmationURL }}` link in each.

**Check:** open the **Templates** page and send yourself a test, or wait for step 7.

### 3c. Where login links may send people

1. Open **Authentication → URL Configuration**.
2. **Site URL**: `https://app.yourdomain.com` (until you have a domain, use the Vercel address from step 6).
3. **Redirect URLs**: add these two:
   ```
   https://app.yourdomain.com/auth/done
   https://app.yourdomain.com/auth/reset
   ```

### 3d. Google sign-in

1. In Google Cloud Console, create a project, then **APIs & Services → OAuth consent screen**:
   - App name `Yardbook`, your support email
   - Home page `https://app.yourdomain.com`
   - Privacy policy `https://app.yourdomain.com/privacy`
   - Terms of service `https://app.yourdomain.com/terms`
   - Publish the app when you are ready for anyone to use it.
2. **Credentials → Create credentials → OAuth client ID → Web application**.
   - Authorised redirect URI: `https://YOUR-REF.supabase.co/auth/v1/callback`
3. Copy the **Client ID** and **Client secret** into Supabase: **Authentication → Sign In / Providers → Google**, then turn it on.

### 3e. Copy the public values

From **Project Settings → API keys** (or **Connect**), copy:

- **Project URL**: `https://YOUR-REF.supabase.co`, for Vercel
- **Publishable key**: starts with `sb_publishable_`, for Vercel. Never use the **secret** key anywhere in this app.
- Your **`AUTH_ISSUER`** is the project URL plus `/auth/v1`, for example `https://YOUR-REF.supabase.co/auth/v1`

---

## Step 4. Paystack (test mode first)

1. Create a Paystack business account, and start the **business verification** (it needs your company documents). You can build and test while it is checked; live payments need it approved.
2. Make sure the dashboard switch shows **Test Mode**.
3. Open **Settings → API Keys & Webhooks** and copy the **Test Secret Key** (`sk_test_…`). It is your **`PAYSTACK_SECRET_KEY`** for now.
4. Leave the **Test Webhook URL** for step 5, once you know the backend's address.

The app never sees card numbers. It sends people to Paystack's own page and then checks with Paystack that the money arrived.

---

## Step 5. Render: the backend

1. Go to render.com, sign in with GitHub, and allow it to see the `yardbook` repository.
2. Click **New → Blueprint** and choose the repository. Render reads `render.yaml` and shows one service, `yardbook-api`, on the **Starter** plan in **Frankfurt**.
3. It asks you to fill in the settings. Paste these:

   | Setting | Value |
   | --- | --- |
   | `WEB_ORIGIN` | `https://app.yourdomain.com` (or the Vercel address from step 6; you can change it later). No `/` at the end. |
   | `DATABASE_URL` | from step 2d (the `sitebalance_api` login) |
   | `MIGRATION_DATABASE_URL` | from step 2b (the `postgres` login) |
   | `DATABASE_CA` | the whole certificate text from step 2a. Render allows several lines. |
   | `AUTH_ISSUER` | from step 3e |
   | `PAYSTACK_SECRET_KEY` | `sk_test_…` from step 4 |
   | `PAYSTACK_WEBHOOK_SECRET` | leave empty, unless Paystack shows you a signing secret starting with `whsec_` |

4. Click **Apply** and wait for the first deploy. Render installs, builds, updates the database (**pre-deploy**), then starts the backend.
5. Copy the service address, for example `https://yardbook-api.onrender.com`.

**Check:** open `https://yardbook-api.onrender.com/health` in your browser. It shows `{"ok":true}`.
If the deploy fails at pre-deploy, open the log: it names any missing setting, but never prints the values.

Now finish Paystack: in **Settings → API Keys & Webhooks**, set the **Test Webhook URL** to
```
https://yardbook-api.onrender.com/v1/paystack/webhook
```
The webhook is a backup. If someone pays and closes the page before coming back, Paystack still tells the backend.

---

## Step 6. Vercel: the website

1. Go to vercel.com, sign in with GitHub, click **Add New → Project** and import `yardbook`.
2. **Root Directory**: click **Edit** and choose `apps/web`. The framework shows **Next.js**.
3. Open **Environment Variables** and add:

   | Name | Value |
   | --- | --- |
   | `NEXT_PUBLIC_API_URL` | the Render address, for example `https://yardbook-api.onrender.com`. No `/` at the end. |
   | `NEXT_PUBLIC_SUPABASE_URL` | `https://YOUR-REF.supabase.co` |
   | `NEXT_PUBLIC_SUPABASE_KEY` | the publishable key (`sb_publishable_…`) |
   | `NEXT_PUBLIC_SUPPORT_EMAIL` | your support email. It appears on Help, Terms and Privacy. |
   | `NEXT_PUBLIC_SUPPORT_WHATSAPP` | optional: your WhatsApp number in international form, e.g. `2348000000000` |

4. Click **Deploy**.

**Check:** the Vercel address (for example `https://yardbook.vercel.app`) shows the Yardbook log-in page.
If you used this address in step 3c or 5 instead of your domain, it already works. Otherwise, set it there now, until step 8.

Every `NEXT_PUBLIC_` value is built into the pages. **After changing one, redeploy** (Deployments → ⋯ → Redeploy).

---

## Step 7. Test it like a real customer (still test mode)

Use your phone and your laptop. Go through each line:

1. **Sign up** with a real email you can open. You get the confirmation email from your own address. Tap the link, and your company opens.
2. **Log out**, click **Forgot your password?**, and follow the email to choose a new password.
3. **Continue with Google** on the sign-up page with a different Google account.
4. Add a product and a customer, take an order, record a payment, make a delivery.
5. **Add staff**: send the link to another email and join from a private browser window.
6. **Plan and billing**: choose **Starter**. On Paystack's test page, pay with one of the test cards from Paystack's **Test Payments** page in their docs. You come back and the plan shows **Paid until…**
7. Choose **Move up now** to Business and check you pay only the difference.

**Check:** all seven work. Test-mode payments do not use up any of the 20 founding places.

---

## Step 8. Your domain

1. Buy your domain (do the name check first: domain, CAC business name search, and a web search).
2. **Website**: in Vercel, **Project → Settings → Domains**, add `app.yourdomain.com` and add the DNS record Vercel shows at your registrar.
3. **Backend**: in Render, **yardbook-api → Settings → Custom Domains**, add `api.yourdomain.com` and add the DNS record Render shows.
4. Wait until both show as verified (minutes to a few hours). Both get HTTPS automatically.
5. Update the addresses everywhere:
   - Render: `WEB_ORIGIN` = `https://app.yourdomain.com`
   - Vercel: `NEXT_PUBLIC_API_URL` = `https://api.yourdomain.com`, then **Redeploy**
   - Supabase **URL Configuration**: Site URL and both Redirect URLs (step 3c)
   - Google consent screen: home, privacy and terms links (step 3d)
   - Paystack webhook URL: `https://api.yourdomain.com/v1/paystack/webhook`

**Check:** repeat step 7, lines 1 and 6, on the new address.

---

## Step 9. Switch on real payments

Only when Paystack has approved your business verification:

1. In Paystack, switch the dashboard to **Live Mode**.
2. **Settings → API Keys & Webhooks**: copy the **Live Secret Key** (`sk_live_…`) and set the **Live Webhook URL** to `https://api.yourdomain.com/v1/paystack/webhook`.
3. In Render, change `PAYSTACK_SECRET_KEY` to the live key and save. Render restarts the backend by itself.

**Check:** the Plan and billing page still loads and shows the prices. From now on, payments are real money, and the first 20 companies that pay get the founding price.

---

## Step 10. Before you invite real companies

- **Terms of Service and Privacy Policy** are at `/terms` and `/privacy`, in Spider Tech's name, under Nigerian law and the Nigeria Data Protection Act 2023. They are a careful starting point, **not legal advice**. Have a Nigerian lawyer review them, and ask whether you need to register with the Nigeria Data Protection Commission (NDPC) and how to handle data stored outside Nigeria. If anything changes, edit `apps/web/app/terms/page.tsx` and `apps/web/app/privacy/page.tsx`, and the date in `apps/web/lib/legal.ts`.
- **Support contact**: make sure `NEXT_PUBLIC_SUPPORT_EMAIL` is set (step 6), so the Terms and Privacy pages show it.
- **Backups**: move Supabase to **Pro** for daily backups.
- **Name**: the app name is in one place, `APP_NAME` in `apps/web/components/ui.tsx`.

---

## Updating the live app later

1. Get the update onto your computer and check it with `npm.cmd test` and `npm.cmd run demo`.
2. Then:
   ```powershell
   cd "$HOME\sitebalance"
   git add .
   git commit -m "Describe the change"
   git push
   ```
3. Render and Vercel deploy the new version by themselves. Render updates the database first. If that fails, the old version keeps running and nothing is half-changed.

Never edit a file in `db/migrations` that is already live. New database changes always go in a new numbered file.

## If something goes wrong

| What you see | What to check |
| --- | --- |
| The website says it cannot connect | `NEXT_PUBLIC_API_URL` in Vercel (then redeploy), and that `/health` on the backend works |
| Every request fails right after logging in | `AUTH_ISSUER` in Render matches the Supabase project URL plus `/auth/v1` |
| The browser blocks requests (CORS) | `WEB_ORIGIN` in Render is exactly the website address, with `https://` and no `/` at the end |
| Confirmation or reset emails never arrive | Custom SMTP (step 3b), and the sender domain is verified with your email service |
| The email link opens an error page | Both Redirect URLs in Supabase (step 3c) |
| Render deploy fails at "pre-deploy" | `MIGRATION_DATABASE_URL` and `DATABASE_CA` in Render |
| Backend will not start: "Missing setting" | The log names the setting. Add it in Render. |
| Plan payments say they are switched off | `PAYSTACK_SECRET_KEY` in Render |
| A payment went through but the plan did not change | The webhook URL in Paystack (step 5), for the mode you are in (test or live) |
