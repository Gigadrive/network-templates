import { isAdminConfigured, isSignedIn } from '@/lib/session';

import { LoginForm } from './login-form';

/**
 * Every admin page starts with this. It returns what to show instead of the page when the visitor
 * is not signed in, and null when they are. Each page checks for itself rather than relying on a
 * layout, because a layout is not rendered again on every request.
 */
export async function adminGate(): Promise<React.ReactNode | null> {
  if (!isAdminConfigured()) {
    return (
      <div className="card narrow">
        <h1>Set an admin password</h1>
        <p className="muted">
          The admin area stays locked until the <code>ADMIN_PASSWORD</code> environment variable is set. Set it, then
          deploy again (or restart <code>pnpm dev</code>).
        </p>
      </div>
    );
  }
  if (!(await isSignedIn())) return <LoginForm />;
  return null;
}
