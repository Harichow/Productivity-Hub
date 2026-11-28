import { useEffect, useRef, type ReactNode } from 'react';
import { ClerkProvider, SignIn, SignUp, Show, useClerk } from '@clerk/react';
import { publishableKeyFromHost } from '@clerk/react/internal';
import { shadcn } from '@clerk/themes';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { Link, Redirect, Route, Switch, useLocation, Router as WouterRouter } from 'wouter';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';
import Planner from '@/pages/planner';

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } });

const clerkPubKey = publishableKeyFromHost(
  window.location.hostname,
  import.meta.env.VITE_CLERK_PUBLISHABLE_KEY,
);

const clerkProxyUrl = import.meta.env.VITE_CLERK_PROXY_URL;

const basePath = import.meta.env.BASE_URL.replace(/\/$/, '');

function stripBase(path: string): string {
  return basePath && path.startsWith(basePath) ? path.slice(basePath.length) || '/' : path;
}

if (!clerkPubKey) {
  throw new Error('Missing VITE_CLERK_PUBLISHABLE_KEY in .env file');
}

const clerkAppearance = {
  theme: shadcn,
  cssLayerName: 'clerk',
  options: {
    logoPlacement: 'inside' as const,
    logoLinkUrl: basePath || '/',
    logoImageUrl: `${window.location.origin}${basePath}/logo.svg`,
  },
  variables: {
    colorPrimary: 'hsl(228 62% 34%)',
    colorForeground: 'hsl(224 38% 15%)',
    colorMutedForeground: 'hsl(224 12% 38%)',
    colorDanger: 'hsl(356 66% 46%)',
    colorBackground: 'hsl(44 50% 98.5%)',
    colorInput: 'hsl(44 60% 99%)',
    colorInputForeground: 'hsl(224 38% 15%)',
    colorNeutral: 'hsl(224 38% 15%)',
    fontFamily: "'Bricolage Grotesque', ui-sans-serif, system-ui, sans-serif",
    borderRadius: '0.75rem',
  },
  elements: {
    rootBox: 'w-full flex justify-center',
    cardBox: 'bg-[hsl(44_50%_98.5%)] rounded-2xl w-[440px] max-w-full overflow-hidden border border-[hsl(36_24%_85%)] shadow-xl',
    card: '!shadow-none !border-0 !bg-transparent !rounded-none',
    footer: '!shadow-none !border-0 !bg-transparent !rounded-none',
    headerTitle: "text-[hsl(224_38%_15%)] text-2xl font-semibold [font-family:'Fraunces',serif]",
    headerSubtitle: 'text-[hsl(224_12%_38%)]',
    socialButtonsBlockButtonText: 'text-[hsl(224_38%_15%)] font-medium',
    formFieldLabel: 'text-[hsl(224_38%_15%)] font-medium',
    footerActionLink: 'text-[hsl(14_86%_46%)] font-semibold',
    footerActionText: 'text-[hsl(224_12%_38%)]',
    dividerText: 'text-[hsl(224_12%_38%)]',
    identityPreviewEditButton: 'text-[hsl(228_62%_34%)]',
    formFieldSuccessText: 'text-[hsl(158_52%_30%)]',
    alertText: 'text-[hsl(224_38%_15%)]',
    logoBox: 'justify-center',
    logoImage: 'h-10 w-10',
    socialButtonsBlockButton: 'border border-[hsl(36_22%_80%)] bg-[hsl(44_60%_99%)]',
    formButtonPrimary: 'bg-[hsl(228_62%_34%)] text-[hsl(44_60%_97%)] font-semibold',
    formFieldInput: 'border border-[hsl(36_20%_78%)] bg-[hsl(44_60%_99%)] text-[hsl(224_38%_15%)]',
    footerAction: 'justify-center',
    dividerLine: 'bg-[hsl(36_22%_84%)]',
    alert: 'border border-[hsl(356_66%_46%/0.3)] bg-[hsl(356_66%_46%/0.06)]',
    otpCodeFieldInput: 'border border-[hsl(36_20%_78%)] text-[hsl(224_38%_15%)]',
    formFieldRow: 'gap-1',
    main: 'gap-5',
  },
};

function AuthShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-background px-4 py-10">
      <Link href="/" className="mb-6 text-sm text-muted-foreground hover:text-foreground" data-testid="link-back-planner">
        Back to the planner — your draft notes are kept
      </Link>
      {children}
      <p className="mt-6 max-w-sm text-center text-xs text-muted-foreground">Signing in gives you a private workspace. The public planner stays available without an account.</p>
    </div>
  );
}

function SignInPage() {
  return (
    <AuthShell>
      <SignIn routing="path" path={`${basePath}/sign-in`} signUpUrl={`${basePath}/sign-up`} />
    </AuthShell>
  );
}

function SignUpPage() {
  return (
    <AuthShell>
      <SignUp routing="path" path={`${basePath}/sign-up`} signInUrl={`${basePath}/sign-in`} />
    </AuthShell>
  );
}

function UserPortal() {
  return (
    <>
      <Show when="signed-in"><Planner /></Show>
      <Show when="signed-out"><Redirect to="/" /></Show>
    </>
  );
}

function ClerkQueryClientCacheInvalidator() {
  const { addListener } = useClerk();
  const qc = useQueryClient();
  const prevUserIdRef = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    const unsubscribe = addListener(({ user }) => {
      const userId = user?.id ?? null;
      if (prevUserIdRef.current !== undefined && prevUserIdRef.current !== userId) {
        qc.clear();
      }
      prevUserIdRef.current = userId;
    });
    return unsubscribe;
  }, [addListener, qc]);

  return null;
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function Routes() {
  // Planner remounts on account change via key so local run/replay state is cleared.
  return (
    <RoutedErrorBoundary>
      <Switch>
        <Route path="/" component={Planner} />
        <Route path="/user-portal" component={UserPortal} />
        <Route path="/sign-in/*?" component={SignInPage} />
        <Route path="/sign-up/*?" component={SignUpPage} />
        <Route component={NotFound} />
      </Switch>
    </RoutedErrorBoundary>
  );
}

function AccountKeyed({ children }: { children: ReactNode }) {
  const { user } = useClerk();
  return <div key={user?.id ?? 'anon'}>{children}</div>;
}

function ClerkProviderWithRoutes() {
  const [, setLocation] = useLocation();

  return (
    <ClerkProvider
      publishableKey={clerkPubKey}
      proxyUrl={clerkProxyUrl}
      appearance={clerkAppearance}
      signInUrl={`${basePath}/sign-in`}
      signUpUrl={`${basePath}/sign-up`}
      localization={{
        signIn: { start: { title: 'Welcome back to StudyFlow', subtitle: 'Sign in to open your private study workspace' } },
        signUp: { start: { title: 'Make StudyFlow yours', subtitle: 'A private workspace for your notes, tasks and runs' } },
      }}
      routerPush={(to) => setLocation(stripBase(to))}
      routerReplace={(to) => setLocation(stripBase(to), { replace: true })}
    >
      <QueryClientProvider client={queryClient}>
        <ClerkQueryClientCacheInvalidator />
        <TooltipProvider>
          <AccountKeyed>
            <Routes />
          </AccountKeyed>
          <Toaster />
        </TooltipProvider>
      </QueryClientProvider>
    </ClerkProvider>
  );
}

function App() {
  return (
    <WouterRouter base={basePath}>
      <ClerkProviderWithRoutes />
    </WouterRouter>
  );
}

export default App;
