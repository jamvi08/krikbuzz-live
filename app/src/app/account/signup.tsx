import { FormPage } from '@/screens/account/parts.tsx';
import { SignInForm } from '@/screens/account/SignInForm.tsx';

export default function SignUp() {
  return (
    <FormPage title="Create an account" lede="It takes a name, an email and a password.">
      <SignInForm joining />
    </FormPage>
  );
}
