import { DocumentId, DraftId } from "@nucb/contracts";
import { useEffect, useState, type FormEvent } from "react";
import {
  Link,
  Navigate,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import { api, ApiError, protocolUrl } from "../../lib/api.js";
import { useAuth, type AuthUser } from "./AuthContext.js";

function messageFor(error: unknown) {
  return error instanceof ApiError || error instanceof Error
    ? error.message
    : "Something went wrong. Please try again.";
}

function destination(value: string | null) {
  if (!value) return "/";
  if (value.startsWith("/") && !value.startsWith("//")) return value;
  try {
    const target = new URL(value);
    const apiOrigin = new URL(protocolUrl("/")).origin;
    if (target.origin === apiOrigin) return target.toString();
  } catch {
    // Ignore malformed or external return targets.
  }
  return "/";
}

function finishNavigation(
  value: string | null,
  navigate: ReturnType<typeof useNavigate>,
) {
  const target = destination(value);
  if (/^https?:/.test(target)) window.location.assign(target);
  else navigate(target, { replace: true });
}

function SignedInReturn({ value }: { value: string | null }) {
  const navigate = useNavigate();
  useEffect(() => {
    finishNavigation(value, navigate);
  }, [value, navigate]);
  return <p role="status">Opening your destination…</p>;
}

export function LoginPage() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  if (user?.emailVerified)
    return <SignedInReturn value={params.get("returnTo")} />;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    setPending(true);
    try {
      const current = await login(identifier, password);
      if (current.emailVerified)
        finishNavigation(params.get("returnTo"), navigate);
      else navigate("/verify-email", { replace: true });
    } catch (caught) {
      setError(messageFor(caught));
    } finally {
      setPending(false);
    }
  };

  return (
    <AuthCard eyebrow="Welcome back" title="Sign in to NucleusB">
      <form className="auth-form" onSubmit={submit}>
        {error ? (
          <div className="notice error" role="alert">
            {error}
          </div>
        ) : null}
        <label>
          Email address or username
          <input
            autoComplete="username"
            type="text"
            required
            value={identifier}
            onChange={(event) => setIdentifier(event.currentTarget.value)}
          />
        </label>
        <label>
          Password
          <input
            autoComplete="current-password"
            type="password"
            required
            value={password}
            onChange={(event) => setPassword(event.currentTarget.value)}
          />
        </label>
        <button disabled={pending}>
          {pending ? "Signing in…" : "Sign in"}
        </button>
      </form>
      <div className="auth-links">
        <Link to="/forgot-password">Forgot password?</Link>
        <span>
          New here? <Link to="/signup">Create an account</Link>
        </span>
      </div>
    </AuthCard>
  );
}

export function SignupPage() {
  const { user, signup } = useAuth();
  const navigate = useNavigate();
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  if (user)
    return <Navigate replace to={user.emailVerified ? "/" : "/verify-email"} />;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    if (password !== confirmation) {
      setError("Passwords do not match");
      return;
    }
    setPending(true);
    try {
      const current = await signup({ displayName, email, password });
      navigate(current.emailVerified ? "/" : "/verify-email", {
        replace: true,
      });
    } catch (caught) {
      setError(messageFor(caught));
    } finally {
      setPending(false);
    }
  };

  return (
    <AuthCard eyebrow="Create an account" title="Join NucleusB">
      <form className="auth-form" onSubmit={submit}>
        {error ? (
          <div className="notice error" role="alert">
            {error}
          </div>
        ) : null}
        <label>
          Username
          <input
            autoComplete="username"
            required
            maxLength={80}
            value={displayName}
            onChange={(event) => setDisplayName(event.currentTarget.value)}
          />
        </label>
        <label>
          Email address
          <input
            autoComplete="email"
            inputMode="email"
            type="email"
            required
            value={email}
            onChange={(event) => setEmail(event.currentTarget.value)}
          />
        </label>
        <label>
          Password
          <input
            autoComplete="new-password"
            type="password"
            required
            minLength={12}
            maxLength={128}
            value={password}
            onChange={(event) => setPassword(event.currentTarget.value)}
          />
          <small>
            Use at least 12 characters. A password manager is recommended.
          </small>
        </label>
        <label>
          Confirm password
          <input
            autoComplete="new-password"
            type="password"
            required
            minLength={12}
            maxLength={128}
            value={confirmation}
            onChange={(event) => setConfirmation(event.currentTarget.value)}
          />
        </label>
        <p className="legal-consent">
          Everything you publish on NucleusB is public and may be edited by the
          community. By creating an account, you agree to the{" "}
          <Link to="/terms">Terms of Use and Community Rules</Link> and
          acknowledge the <Link to="/privacy">Privacy Policy</Link>.
        </p>
        <button disabled={pending}>
          {pending ? "Creating account…" : "Create account"}
        </button>
      </form>
      <div className="auth-links">
        <span>
          Already have an account? <Link to="/login">Sign in</Link>
        </span>
      </div>
    </AuthCard>
  );
}

export function VerifyEmailPage() {
  const { user, acceptUser, refresh } = useAuth();
  const [params] = useSearchParams();
  const token = params.get("token");
  const [status, setStatus] = useState<
    "idle" | "pending" | "sent" | "verified"
  >("idle");
  const [error, setError] = useState("");

  const verify = async () => {
    if (!token) return;
    setStatus("pending");
    setError("");
    try {
      const result = await api<AuthUser>("/auth/verify-email", {
        method: "POST",
        body: JSON.stringify({ token }),
      });
      acceptUser(result);
      await refresh().catch(() => null);
      setStatus("verified");
    } catch (caught) {
      setError(messageFor(caught));
      setStatus("idle");
    }
  };

  const resend = async () => {
    setStatus("pending");
    setError("");
    try {
      await api<void>("/auth/resend-verification", { method: "POST" });
      setStatus("sent");
    } catch (caught) {
      setError(messageFor(caught));
      setStatus("idle");
    }
  };

  return (
    <AuthCard
      eyebrow="Email verification"
      title={
        status === "verified" || user?.emailVerified
          ? "Email verified"
          : "Check your inbox"
      }
    >
      {error ? (
        <div className="notice error" role="alert">
          {error}
        </div>
      ) : null}
      {status === "verified" || user?.emailVerified ? (
        <>
          <p>Your email address is verified. Your account is ready.</p>
          <Link className="button" to="/">
            Home
          </Link>
        </>
      ) : token ? (
        <>
          <p>Confirm this email address to activate your account.</p>
          <button disabled={status === "pending"} onClick={verify}>
            {status === "pending" ? "Verifying…" : "Verify email"}
          </button>
        </>
      ) : user ? (
        <>
          <p>
            We sent a verification link to <strong>{user.email}</strong>. It
            expires in 24 hours.
          </p>
          {status === "sent" ? (
            <div className="notice success" role="status">
              A new verification email has been sent.
            </div>
          ) : null}
          <button
            className="button secondary"
            disabled={status === "pending"}
            onClick={resend}
          >
            {status === "pending" ? "Sending…" : "Resend email"}
          </button>
        </>
      ) : (
        <>
          <p>
            Open the verification link from your email, or sign in to request a
            new one.
          </p>
          <Link className="button" to="/login">
            Sign in
          </Link>
        </>
      )}
    </AuthCard>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      await api("/auth/forgot-password", {
        method: "POST",
        body: JSON.stringify({ email }),
      });
      setSent(true);
    } catch (caught) {
      setError(messageFor(caught));
    } finally {
      setPending(false);
    }
  };
  return (
    <AuthCard eyebrow="Account recovery" title="Reset your password">
      {sent ? (
        <>
          <div className="notice success" role="status">
            If the account can receive email, a reset link has been sent.
          </div>
          <Link to="/login">Back to sign in</Link>
        </>
      ) : (
        <form className="auth-form" onSubmit={submit}>
          {error ? (
            <div className="notice error" role="alert">
              {error}
            </div>
          ) : null}
          <label>
            Email address
            <input
              autoComplete="email"
              type="email"
              required
              value={email}
              onChange={(event) => setEmail(event.currentTarget.value)}
            />
          </label>
          <button disabled={pending}>
            {pending ? "Sending…" : "Send reset link"}
          </button>
          <Link to="/login">Back to sign in</Link>
        </form>
      )}
    </AuthCard>
  );
}

export function ResetPasswordPage() {
  const { acceptUser } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (password !== confirmation) return setError("Passwords do not match");
    setPending(true);
    setError("");
    try {
      const result = await api<AuthUser>("/auth/reset-password", {
        method: "POST",
        body: JSON.stringify({ token, password }),
      });
      acceptUser(result);
      navigate("/", { replace: true });
    } catch (caught) {
      setError(messageFor(caught));
    } finally {
      setPending(false);
    }
  };
  return (
    <AuthCard eyebrow="Account recovery" title="Choose a new password">
      {!token ? (
        <div className="notice error" role="alert">
          This reset link is incomplete.
        </div>
      ) : (
        <form className="auth-form" onSubmit={submit}>
          {error ? (
            <div className="notice error" role="alert">
              {error}
            </div>
          ) : null}
          <label>
            New password
            <input
              autoComplete="new-password"
              type="password"
              minLength={12}
              maxLength={128}
              required
              value={password}
              onChange={(event) => setPassword(event.currentTarget.value)}
            />
            <small>Use at least 12 characters.</small>
          </label>
          <label>
            Confirm new password
            <input
              autoComplete="new-password"
              type="password"
              minLength={12}
              maxLength={128}
              required
              value={confirmation}
              onChange={(event) => setConfirmation(event.currentTarget.value)}
            />
          </label>
          <button disabled={pending}>
            {pending ? "Saving…" : "Save new password"}
          </button>
        </form>
      )}
    </AuthCard>
  );
}

const invitationDocumentPattern = new RegExp(DocumentId.pattern!);
const invitationDraftPattern = new RegExp(DraftId.pattern!);

export function AcceptInvitationPage() {
  const { acceptUser } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const draftId = params.get("draft");
  const draftPath =
    draftId && invitationDraftPattern.test(draftId)
      ? `/editorial-drafts/${draftId}/preview`
      : null;
  const documentId = params.get("document");
  const documentPath =
    documentId && invitationDocumentPattern.test(documentId)
      ? `/documents/${documentId}`
      : null;
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const fields = new FormData(event.currentTarget);
    const displayName = String(fields.get("displayName")).trim();
    const password = String(fields.get("password"));
    if (password !== fields.get("confirmation"))
      return setError("Passwords do not match");
    setError("");
    setPending(true);
    try {
      const user = await api<AuthUser>("/auth/accept-invitation", {
        method: "POST",
        body: JSON.stringify({ token, displayName, password }),
      });
      acceptUser(user);
      navigate(draftPath ?? documentPath ?? "/settings#groups", { replace: true });
    } catch (caught) {
      setError(messageFor(caught));
    } finally {
      setPending(false);
    }
  }

  return (
    <AuthCard
      eyebrow={documentPath ? "Document invitation" : "Group invitation"}
      title="Set up your account"
    >
      {token ? (
        <form className="auth-form" onSubmit={submit}>
          {error && (
            <p className="notice error" role="alert">
              {error}
            </p>
          )}
          <label>
            Username
            <input
              name="displayName"
              autoComplete="username"
              required
              maxLength={80}
            />
          </label>
          <label>
            Password
            <input
              name="password"
              autoComplete="new-password"
              type="password"
              required
              minLength={12}
              maxLength={128}
            />
            <small>Use at least 12 characters.</small>
          </label>
          <label>
            Confirm password
            <input
              name="confirmation"
              autoComplete="new-password"
              type="password"
              required
              minLength={12}
              maxLength={128}
            />
          </label>
          <button disabled={pending}>
            {pending ? "Creating account…" : "Create account"}
          </button>
        </form>
      ) : (
        <p className="notice error" role="alert">
          This invitation link is incomplete.
        </p>
      )}
    </AuthCard>
  );
}

export function RequireAccount({
  children,
  allowUnverified = false,
}: {
  children: React.ReactNode;
  allowUnverified?: boolean;
}) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading)
    return (
      <main id="main-content" className="narrow auth-loading">
        Loading account…
      </main>
    );
  if (!user)
    return (
      <Navigate
        replace
        to={`/login?returnTo=${encodeURIComponent(location.pathname + location.search + location.hash)}`}
      />
    );
  if (!allowUnverified && !user.emailVerified)
    return <Navigate replace to="/verify-email" />;
  return children;
}

function AuthCard({
  eyebrow,
  title,
  children,
}: {
  eyebrow: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <main id="main-content" className="auth-page">
      <section className="auth-card">
        <p className="eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        {children}
      </section>
    </main>
  );
}
