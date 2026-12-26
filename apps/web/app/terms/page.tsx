import type { Metadata } from 'next';
import Link from 'next/link';
import { PublicPage } from '@/components/ui';
import { LEGAL } from '@/lib/legal';

export const metadata: Metadata = { title: 'Terms of Service' };
const contact = LEGAL.email ? <a href={`mailto:${LEGAL.email}`}>{LEGAL.email}</a> : 'the contact email shown on this page before launch';

export default function TermsPage() {
  return (
    <PublicPage title="Terms of Service" lead={`The agreement between your company and ${LEGAL.operator} for using ${LEGAL.app}. Last updated ${LEGAL.updated}.`}>
      <article className="legal">
        <h2>1. Who we are</h2>
        <p>{LEGAL.app} is run by {LEGAL.operator}, {LEGAL.place} (“we”, “us”). By creating a company or using the app, you agree to these terms. If you use it for a company, you confirm you can agree on that company’s behalf.</p>

        <h2>2. Your account and your staff</h2>
        <p>The owner who creates a company is responsible for it, including who they invite and what role each person has. Keep your password private. Tell us quickly if you think someone else has used your account. Give us correct details, and keep them up to date.</p>

        <h2>3. Your business records</h2>
        <p>Everything you enter (products, customers, orders, payments, deliveries) belongs to your company. We store and process it only to run the app for you, as explained in our <Link href="/privacy">Privacy Policy</Link>. You can download your figures with “Download for Excel” at any time. You are responsible for having the right to enter your customers’ details, and for the accuracy of what you enter.</p>

        <h2>4. Free trial, plans and payment</h2>
        <ul>
          <li>Each new company gets a 14-day free trial.</li>
          <li>After that, a paid plan is needed to keep taking orders and adding staff. Prices are in Naira, for the whole company, and are shown on the Plan and billing page before you pay.</li>
          <li>Plans are paid in advance, monthly or yearly, through Paystack. We never take money automatically; each period is paid when you choose.</li>
          <li>The founding offer (half price for one year from the first payment) is limited to the first 20 companies that pay, as shown in the app.</li>
          <li>If a plan ends, your records stay safe and readable, but new orders and new staff wait until you pay again.</li>
          <li>Payments cover time that has started, so they are generally not refunded. If you were charged by mistake or charged twice, contact us and we will put it right.</li>
          <li>We may change prices with at least 30 days’ notice. A change never affects time you have already paid for.</li>
        </ul>

        <h2>5. Taxes and your own customers</h2>
        <p>The app works out VAT, totals and balances from the settings and prices you enter. You remain responsible for your tax rates, invoices and dealings with your own customers. Check tax questions with your accountant.</p>

        <h2>6. Fair use</h2>
        <p>Use the app only for lawful business. Do not try to get into another company’s records, overload or break the app, copy it, or use it to send spam. We may suspend a company that does these things, and we will tell the owner why.</p>

        <h2>7. Keeping it running</h2>
        <p>We work to keep the app available and your data safe, and to fix problems quickly. Like any online service, it may sometimes be unavailable, for example during maintenance or if a provider we rely on has an outage.</p>

        <h2>8. Limits of our responsibility</h2>
        <p>As far as the law allows, we are not responsible for indirect losses, such as lost profit, and our total responsibility to your company is limited to what it paid us in the 12 months before the problem. Nothing in these terms limits anything the law does not allow us to limit.</p>

        <h2>9. Stopping</h2>
        <p>You can stop using the app at any time. Records stay available for at least 12 months after your plan ends, so you can come back. The owner can ask us to delete them sooner.</p>

        <h2>10. Changes to these terms</h2>
        <p>If we change these terms, we will show the new date here and tell owners in the app before important changes take effect.</p>

        <h2>11. Law</h2>
        <p>These terms are governed by the laws of the Federal Republic of Nigeria. We will always try to sort out a problem with you first. If we cannot, the courts of Lagos State will decide it.</p>

        <h2>12. Contact</h2>
        <p>Questions about these terms: {contact}.</p>
      </article>
    </PublicPage>
  );
}
