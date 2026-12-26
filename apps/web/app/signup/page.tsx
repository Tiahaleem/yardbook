import { CompanyForm } from '@/components/company-form';
import { AuthPage } from '@/components/ui';

export default function SignUpPage() {
  return (
    <AuthPage side="signup" title="Create your company" lead="You will be the owner. You can add staff after.">
      <CompanyForm needsAccount />
      <p className="center muted small">Joining a company as staff? Open the link your boss sent you instead.</p>
    </AuthPage>
  );
}
