# Yardbook

Orders, deliveries and payments for companies that sell building materials.

**Built so far:** company accounts and staff logins; products, stock and customers; taking orders with owner approvals;
payments with receipts; deliveries with delivery notes and invoices; the dashboard and settings; in-app help; reports;
forgot password; plans with a 14-day trial and Paystack payments; Terms and Privacy pages; the order board (optional
stages, teams, notes and urgent orders, updating live on every screen); the notification bell;
search across orders, customers, products, payments and deliveries; company letters on order numbers;
WhatsApp sharing with a private customer link to each invoice, receipt and delivery note; low stock alerts in the bell;
a Getting started card for new owners, a welcome for new staff, and a free practice company with sample data;
the plan kept in sight for the owner (badge in the menu, Plan & billing menu item, dashboard trial and renew bar);
dark mode (Light, Dark or Auto, in the account menu and on More);
goals for the year and each month, counted in money received or sales, with milestone messages;
WhatsApp payment reminders for customers who owe, from their page or Who owes you;
a price list to share (always current), customer statements, and real Excel (.xlsx) downloads.

**To put it online, follow [docs/GOING-LIVE.md](docs/GOING-LIVE.md).**

## Try it on your computer

You need [Node.js](https://nodejs.org) 22 or newer. You do not need any online account.

1. Open this folder in VS Code.
2. Open the terminal: **Terminal > New Terminal**. Do not run VS Code as administrator, because the database refuses to start that way.
3. Type `npm install` and press Enter. This is needed only the first time.
4. Type `npm run demo` and press Enter.
5. When it says so, open <http://localhost:3000/signup>.
6. To stop, click the terminal and press **Ctrl+C**.

Demo records stay on your computer in the `.demo` folder. To start fresh, stop the demo and delete that folder.
Use pretend names and emails only. The demo login is for trying things out. It is not the real login.

The demo sends no real emails and takes no real money:

- **Practice mailbox** at <http://localhost:3000/demo-login/mail> shows the emails the app would have sent, such as "Reset your password".
- **Practice Paystack**: choosing a plan opens a practice payment page. Press **Pay** or **Cancel payment**.
- To try "confirm your email" on sign-up, start the demo with `$env:DEMO_CONFIRM_EMAIL=1; npm.cmd run demo` in PowerShell.

## Try it in GitHub Codespaces instead

This runs in your browser, so nothing is installed on your computer.

1. On GitHub, open this repository, then **Code > Codespaces > Create codespace**.
2. In the terminal at the bottom, type `npm install`, then `npm run demo`.
3. Open the address it prints. Keep the port private.
4. Stop the codespace when you finish, so it does not use up your free hours.

## What to test

| Do this | You should see |
| --- | --- |
| Sign up as GreenFoam, then add Ada as sales staff | A link that you can copy |
| Open Ada's link in a private window and choose a password | Ada's home page, with no Staff or History menu |
| Open the same link again | "This link is closed" |
| In another browser, sign up as a second company and paste GreenFoam's address | "You cannot open this company" |
| Remove Ada while her page is open, then click her page | She is locked out |
| Try to remove yourself as the only owner | It refuses |
| As Ada, take an order with a price lower than normal by more than 5% | "Send for approval", and the owner sees it waiting |
| As the owner, open the waiting order and press **Approve order** | It now counts on the dashboard |
| Start an order, add a product, then refresh the page | "We brought back the order you were typing" |
| Take an order for a customer with a ₦0 credit limit | "Pay before delivery" |
| On an order, press **Record payment** and pay part of it | A receipt, and the order shows "Part paid" |
| On the customer's page, record a payment for everything they owe | One receipt that pays their oldest orders first |
| As the owner, open a receipt and reverse it with a reason | "REVERSED" on the receipt, and the money is owed again |
| On an order, press **Load delivery**, load part of it | The goods leave the store count; the order shows "On the way" |
| Open the delivery and press **Confirm arrival**; mark 2 broken and 1 sent back | The 1 sent back returns to the store; all 3 are "left to send" again |
| On an order, press **Invoice** | A printable invoice with your bank details (add them in Settings) |
| As the owner, open **Reports** and press **Download for Excel** | A file Excel opens, with the same figures |
| Log out, press **Forgot your password?**, then open the practice mailbox | A link to choose a new password |
| As the owner, open **Settings → Plan and billing** and choose Starter | The practice Paystack page, then "Paid until…" |
| On Starter, add a third sales staff | "Your Starter plan allows 2 staff…" |
| As the owner, open **Order board**, press **Set up the order board**, add a Factory team and save | Five stages, with the board on |
| Take an order, then open the board in two browsers and press **Move on →** in one | The card moves in the other within a few seconds |
| Open a card, write a note and tick **Mark as urgent** | The card turns red and goes to the top of its stage |
| Then look at the owner's **bell** in another browser | A red number within a few seconds, and the note in the list |
| Press **/** and type part of a customer name, a phone number or an order number | Matching orders, customers, products, payments and deliveries; arrow keys and Enter open one |
| **Settings → Letters at the start of order numbers**, type LMT, save | Orders now show as LMT-1001; searching 1001 or LE-1001 still finds them |
| Open an invoice and press **Send on WhatsApp** | WhatsApp opens with the message and a private link to the invoice |
| Open that link in a private (incognito) window | The invoice, with no login; back on the invoice, it says the link was opened |
| Press **Switch off**, then open the link again | It says the link is not working |
| Give a product a reminder number, then correct its count below it | The owner's bell says it is running low; at 0, a second message says it has run out |
| Sign up as a new company | The dashboard opens with **Welcome to Yardbook** and six steps that tick themselves |
| Press **Try it with sample data** | Sample Yard opens with products, customers, orders and a yellow practice banner |
| In the banner, press **Remove it** | Back in your company; the practice one is gone from your list |
| Log in as newly invited staff | A welcome card explains what their role can do, until they press **Got it** |
| Look under the company name in the side menu (or the top of **More** on a phone) | The owner sees **Free trial · 14 days left**; tapping it opens Plan & billing |
| Look at the owner's dashboard during the trial | A bar with days left, the founding offer while places remain, and **See plans** |
| Tap your initials (top right) → **Appearance** → **Dark** | Every page turns dark at once; invoices and receipts stay white like paper |
| **Goals** → type a goal for the year → **Save goal**, then record a payment | The dashboard ring moves; passing 25% puts a message in the bell |
| Open a customer who owes money → **Remind on WhatsApp** | A ready message listing each unpaid order, editable, with invoice links; their page then shows when it was opened |
| **Products** → **Price list** → **Send on WhatsApp** | The prices in the message and a link that always shows today's prices |
| Open a customer → **Statement** → pick dates | Brought forward, each order and payment with a running balance, and the balance at the end |
| **Orders** → **Download for Excel** → **This year** | An .xlsx file with bold headings, money as money and phone numbers kept as typed |

`npm test` runs the automatic privacy checks on a temporary database.

## Where things are

| Folder | What it holds |
| --- | --- |
| `apps/web` | The pages people see (Next.js) |
| `apps/api` | The backend that checks who may do what (NestJS) |
| `db/migrations` | The database tables and privacy rules, in order |
| `scripts` | Demo, tests and database updates |
| `tests` | The automatic checks |

Never edit a file in `db/migrations` after it has been used. Add a new one, such as `002_products.sql`.

## Not done yet

- Real login, emails and Paystack have only been tested with the practice versions in the demo. Step 7 of the going-live guide tests them for real.
- Sending staff links by email. For now the owner shares the link.
- The Terms and Privacy pages need a lawyer's review before real companies sign up.

## Google sign-in

People can sign up, log in and join as staff with **Continue with Google**.

- **In the demo** (`npm run demo`) a practice "Choose an account" page stands in for Google, so you can try the whole flow with any Gmail address. No real Google account is used.
- **When the app goes live**, turn Google on in Supabase: *Authentication → Providers → Google*. You will need a free Google Cloud "OAuth client" (Google's own steps explain it). Add your live address plus `/auth/done` (for example `https://app.example.com/auth/done`) to Supabase's allowed redirect addresses.

Nothing in the app's code changes between the demo and the live version.

## Help and support contact

The **Help** page and each screen's "How do I…?" link use the guides in `apps/web/lib/help.ts`.
If you rename a button, change its name there too.

To show a "Still stuck?" box with your own support contact, add these to `apps/web/.env.local`
(or to your hosting settings when the app goes live), then restart:

```
NEXT_PUBLIC_SUPPORT_WHATSAPP=2348000000000
NEXT_PUBLIC_SUPPORT_EMAIL=support@example.com
```

Leave them out and the box is hidden.
