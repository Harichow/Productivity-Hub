import { Show, useClerk, useUser } from '@clerk/react';
import { Link } from 'wouter';
import { LogOut } from 'lucide-react';

const basePath = import.meta.env.BASE_URL.replace(/\/$/, '');

export function AuthControls() {
  const { signOut } = useClerk();
  const { user } = useUser();
  return (
    <>
      <Show when="signed-out">
        <div className="flex items-center gap-2">
          <Link href="/sign-in" data-testid="link-sign-in" className="rounded-full px-3 py-1.5 text-sm font-medium hover:bg-secondary transition-colors">Sign in</Link>
          <Link href="/sign-up" data-testid="link-sign-up" className="hidden sm:inline-flex rounded-full bg-primary px-3.5 py-1.5 text-sm font-semibold text-primary-foreground hover:brightness-110 transition">Create account</Link>
        </div>
      </Show>
      <Show when="signed-in">
        <div className="flex items-center gap-2 min-w-0">
          <span className="hidden sm:flex h-8 w-8 items-center justify-center rounded-full bg-accent text-accent-foreground text-xs font-bold">
            {(user?.firstName?.[0] ?? user?.primaryEmailAddress?.emailAddress?.[0] ?? 'U').toUpperCase()}
          </span>
          <span className="hidden md:block truncate max-w-[160px] text-sm" data-testid="text-username">{user?.firstName ?? user?.primaryEmailAddress?.emailAddress}</span>
          <button data-testid="button-sign-out" onClick={() => signOut({ redirectUrl: basePath || '/' })} className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm hover:bg-secondary transition-colors">
            <LogOut className="h-3.5 w-3.5" /> Sign out
          </button>
        </div>
      </Show>
    </>
  );
}
