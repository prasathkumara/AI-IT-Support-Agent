"use client";

// /login - real sign-in page (email + password, checked by the backend).
//
// The role that decides where you land comes ONLY from the server's answer,
// never from the email text.
import { AlertCircle, ArrowRight } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";

import { AuthShell } from "@/components/auth/AuthShell";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";
import { homePathFor, useSupport } from "@/context/SupportContext";
import { ApiError } from "@/lib/api";
import { validateLogin, type FieldErrors } from "@/lib/validation";

const INVALID_CREDENTIALS = "Invalid email or password";
const UNAVAILABLE = "Sign-in is currently unavailable. Please try again.";

const inputClass = (hasError: boolean) =>
  `mt-1.5 h-12 w-full rounded-xl border bg-white px-4 text-sm text-ink placeholder:text-ink-subtle transition-colors focus:outline-none focus:ring-4 ${
    hasError
      ? "border-rose-400 focus:border-rose-500 focus:ring-rose-100"
      : "border-slate-200 focus:border-brand-500 focus:ring-brand-100"
  }`;

function FieldError({ id, message }: { id: string; message: string }) {
  return (
    <p id={id} role="alert" className="mt-2 flex items-center gap-1.5 text-sm text-rose-600">
      <AlertCircle className="h-4 w-4" aria-hidden="true" />
      {message}
    </p>
  );
}

export default function LoginPage() {
  const router = useRouter();
  const { authStatus, user, login } = useSupport();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Already signed in (or just signed in)? Go to the home page for the role.
  useEffect(() => {
    if (authStatus === "authenticated" && user) router.replace(homePathFor(user.role));
  }, [authStatus, user, router]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    const errors = validateLogin({ email, password });
    setFieldErrors(errors);
    setFormError(null);
    // Blank field(s): show the errors, make no API call, keep what was typed.
    if (Object.keys(errors).length > 0) return;

    setSubmitting(true);
    try {
      const signedIn = await login(email.trim(), password);
      router.replace(homePathFor(signedIn.role));
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setFormError(INVALID_CREDENTIALS);
        setPassword(""); // clear the password, keep the email
      } else {
        setFormError(UNAVAILABLE); // keep both fields
      }
      setSubmitting(false);
    }
  }

  // Checking a stored token, or about to redirect: show a spinner, not the form.
  if (authStatus === "restoring" || authStatus === "authenticated") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-white">
        <Spinner label="Loading" />
      </main>
    );
  }

  return (
    <AuthShell title="Welcome back" subtitle="Sign in to get IT help from your AI assistant.">
      <form onSubmit={handleSubmit} noValidate className="mt-6">
        {formError && (
          <p
            role="alert"
            className="mb-4 flex items-start gap-2 rounded-xl bg-rose-50 p-3 text-sm text-rose-700"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            {formError}
          </p>
        )}

        <label htmlFor="email" className="text-sm font-medium text-ink">
          Work email
        </label>
        <input
          id="email"
          type="email"
          autoComplete="email"
          inputMode="email"
          placeholder="name@company.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          aria-invalid={fieldErrors.email ? true : undefined}
          aria-describedby={fieldErrors.email ? "email-error" : undefined}
          className={inputClass(Boolean(fieldErrors.email))}
        />
        {fieldErrors.email && <FieldError id="email-error" message={fieldErrors.email} />}

        <label htmlFor="password" className="mt-4 block text-sm font-medium text-ink">
          Password
        </label>
        <input
          id="password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          aria-invalid={fieldErrors.password ? true : undefined}
          aria-describedby={fieldErrors.password ? "password-error" : undefined}
          className={inputClass(Boolean(fieldErrors.password))}
        />
        {fieldErrors.password && <FieldError id="password-error" message={fieldErrors.password} />}

        <Button type="submit" size="lg" className="mt-6 w-full" disabled={submitting}>
          {submitting ? (
            <>
              <Spinner label="Signing in" className="[&_svg]:text-white" />
              Signing in…
            </>
          ) : (
            <>
              Sign in
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </>
          )}
        </Button>

        <p className="mt-6 text-center text-sm text-ink-muted">
          New here?{" "}
          <Link href="/register" className="font-medium text-brand-600 hover:underline">
            Create an account
          </Link>
        </p>
      </form>
    </AuthShell>
  );
}
