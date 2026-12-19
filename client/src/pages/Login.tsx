import { useState, type FormEvent } from "react";
import { Link, Redirect } from "wouter";
import { trpc } from "@/_core/trpc";
import { useAuth } from "@/_core/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export default function Login() {
  const { login, user } = useAuth();
  const [mode, setMode] = useState<"login" | "request" | "reset">("login");
  const [loginIdentifier, setLoginIdentifier] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const requestPasswordReset = trpc.auth.requestPasswordReset.useMutation({
    onSuccess: ({ message: resultMessage }) => {
      setError(null);
      setMessage(resultMessage);
      setMode("reset");
    },
    onError: (err) => setError(err.message),
  });
  const resetPassword = trpc.auth.resetPassword.useMutation({
    onSuccess: () => {
      setError(null);
      setMessage("Password reset. You can now sign in with your new password.");
      setPassword("");
      setCode("");
      setNewPassword("");
      setConfirmPassword("");
      setMode("login");
    },
    onError: (err) => setError(err.message),
  });

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setBusy(true);
    try {
      await login(loginIdentifier, password);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setBusy(false);
    }
  }

  function onRequestCode(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    requestPasswordReset.mutate({ email });
  }

  function onResetPassword(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    if (newPassword.length < 6) {
      setError("Use at least 6 characters for the new password.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("The new passwords do not match.");
      return;
    }
    resetPassword.mutate({ email, code, newPassword });
  }

  function backToLogin() {
    setMode("login");
    setError(null);
    setMessage(null);
  }

  // Declarative, not `navigate()` straight after the await. The auth query's
  // cache update and this component's re-render are not the same tick, so an
  // imperative jump reaches the guarded route while `user` is still null, and
  // <Protected> bounces it right back here — the user has signed up or logged
  // in successfully and is looking at a login form. Rendering a Redirect once
  // `user` actually exists waits for the state to arrive.
  if (user) return <Redirect to="/" />;

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center p-6">
      <Card>
        <CardHeader>
          <CardTitle>
            {mode === "login"
              ? "Welcome back"
              : mode === "request"
                ? "Forgot password?"
                : "Reset your password"}
          </CardTitle>
          <CardDescription>
            {mode === "login"
              ? "Log in to your account."
              : mode === "request"
                ? "Enter the Owner account’s registered email to receive a recovery code."
                : "Enter the 6-digit code sent to your registered email and choose a new password."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {mode === "login" ? (
            <form onSubmit={onSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="login-identifier">Username or email</Label>
                <Input
                  id="login-identifier"
                  type="text"
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  value={loginIdentifier}
                  onChange={(e) => setLoginIdentifier(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="password">Password</Label>
                <Input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
              </div>
              {error && <p className="text-sm text-destructive">{error}</p>}
              {message && <p className="text-sm text-muted-foreground">{message}</p>}
              <Button type="submit" className="w-full" disabled={busy}>
                {busy ? "Logging in…" : "Log in"}
              </Button>
              <div className="text-center text-sm">
                <button
                  type="button"
                  className="underline"
                  onClick={() => {
                    setMode("request");
                    setError(null);
                    setMessage(null);
                  }}
                >
                  Forgot password?
                </button>
              </div>
            </form>
          ) : mode === "request" ? (
            <form onSubmit={onRequestCode} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="reset-email">Registered email</Label>
                <Input
                  id="reset-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>
              {error && <p className="text-sm text-destructive">{error}</p>}
              <p className="text-sm text-muted-foreground">
                We’ll show the same confirmation whether or not an Owner account matches this address.
              </p>
              <Button type="submit" className="w-full" disabled={requestPasswordReset.isPending}>
                {requestPasswordReset.isPending ? "Sending code…" : "Send recovery code"}
              </Button>
              <Button type="button" variant="ghost" className="w-full" onClick={backToLogin}>
                Back to log in
              </Button>
            </form>
          ) : (
            <form onSubmit={onResetPassword} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="reset-email-confirm">Registered email</Label>
                <Input
                  id="reset-email-confirm"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="recovery-code">6-digit recovery code</Label>
                <Input
                  id="recovery-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="new-password">New password</Label>
                <Input
                  id="new-password"
                  type="password"
                  autoComplete="new-password"
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="confirm-new-password">Confirm new password</Label>
                <Input
                  id="confirm-new-password"
                  type="password"
                  autoComplete="new-password"
                  minLength={6}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                />
              </div>
              {message && <p className="text-sm text-muted-foreground">{message}</p>}
              {error && <p className="text-sm text-destructive">{error}</p>}
              <Button type="submit" className="w-full" disabled={resetPassword.isPending}>
                {resetPassword.isPending ? "Resetting password…" : "Reset password"}
              </Button>
              <Button
                type="button"
                variant="outline"
                className="w-full"
                onClick={() => {
                  setMode("request");
                  setError(null);
                  setMessage(null);
                }}
              >
                Request another code
              </Button>
              <Button type="button" variant="ghost" className="w-full" onClick={backToLogin}>
                Back to log in
              </Button>
            </form>
          )}
          {mode === "login" && (
            <p className="mt-4 text-center text-sm text-muted-foreground">
              No account?{" "}
              <Link to="/signup" className="underline">
                Sign up
              </Link>
            </p>
          )}
        </CardContent>
      </Card>
    </main>
  );
}
