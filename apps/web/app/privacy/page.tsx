import type { Metadata } from 'next';
import Link from 'next/link';
import { PublicPage } from '@/components/ui';
import { LEGAL } from '@/lib/legal';

export const metadata: Metadata = { title: 'Privacy Policy' };
const contact = LEGAL.email ? <a href={`mailto:${LEGAL.email}`}>{LEGAL.email}</a> : 'the contact email shown on this page before launch';

export default function PrivacyPage() {
  return (
    <PublicPage title="Privacy Policy" lead={`How ${LEGAL.operator} looks after personal data in ${LEGAL.app}. Last updated ${LEGAL.updated}.`}>
      <article className="legal">
        <h2>1. Who is responsible</h2>
        <p>{LEGAL.operator}, {LEGAL.place}, runs {LEGAL.app}. We decide how account details are used (the people who log in). Each company decides how its own business records are used, including details of its customers; we process those records only to run the app for that company. We follow the Nigeria Data Protection Act 2023.</p>

        <h2>2. What we collect</h2>
        <ul>
          <li><b>Account details:</b> name, email, phone number, role and company, and your login. Passwords are handled by our login provider; we never see them.</li>
          <li><b>Business records you enter:</b> products, stock, customers (names, phone numbers, addresses, delivery places), orders, payments, deliveries and the history of changes.</li>
          <li><b>Plan payments:</b> handled by Paystack. We receive the payment reference, amount, method and date, never your card or bank details.</li>
          <li><b>Google sign-in, if you use it:</b> your name and email from Google.</li>
          <li><b>Technical details:</b> your internet address and basic logs, used to keep the app secure (for example, to slow down repeated failed attempts).</li>
        </ul>

        <h2>3. Why we use it</h2>
        <p>To run the app you signed up for (our agreement with you), to keep it secure and improve it (our legitimate interests), to handle plan payments, and to meet our legal duties. We do not sell personal data, and we do not use it for advertising.</p>

        <h2>4. Who else handles it</h2>
        <p>We use trusted providers to run the app: Supabase (database and login), Render (the app’s server), Vercel (the website), Paystack (plan payments) and Google (sign-in, only if you choose it). They handle data only to provide their service to us. We share data with authorities only when the law requires it.</p>

        <h2>5. Where it is stored</h2>
        <p>Some of these providers store or process data outside Nigeria. When that happens, we take the steps the Nigeria Data Protection Act 2023 and the Nigeria Data Protection Commission’s rules require for transfers outside Nigeria.</p>

        <h2>6. How we protect it</h2>
        <p>Data travels encrypted. Each company’s records are kept apart by the database itself, so one company can never see another’s. Staff see only what their role allows, and every change is recorded in History.</p>

        <h2>7. How long we keep it</h2>
        <p>We keep business records while your company uses the app, and for at least 12 months after its plan ends so you can come back, unless the owner asks us to delete them sooner. We keep payment records as long as tax and accounting laws require.</p>

        <h2>8. Your rights</h2>
        <p>You can ask to see the personal data we hold about you, correct it, delete it, receive a copy, object to how we use it, or withdraw consent where we rely on it. If you are a customer of a company that uses {LEGAL.app}, contact that company first, since it controls those records. You can also complain to the Nigeria Data Protection Commission.</p>

        <h2>9. On your device</h2>
        <p>The app stores your login and any order you are still typing in your browser, so you stay logged in and do not lose work if the network drops. We do not use advertising or tracking cookies.</p>

        <h2>10. Children</h2>
        <p>{LEGAL.app} is a business tool for adults and is not meant for anyone under 18.</p>

        <h2>11. Changes</h2>
        <p>If we change this policy, we will show the new date here and tell owners in the app before important changes take effect.</p>

        <h2>12. Contact</h2>
        <p>Questions or requests about your data: {contact}. See also our <Link href="/terms">Terms of Service</Link>.</p>
      </article>
    </PublicPage>
  );
}
