import { LoginForm } from "@/components/forms";

export default function LoginPage() {
  return (
    <main className="login-shell">
      <h1>SOP Hub</h1>
      <p className="muted subtitle">Sign in to read, manage, and acknowledge company SOPs.</p>
      <LoginForm />
    </main>
  );
}
