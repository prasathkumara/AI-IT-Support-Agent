"use client";

// /register - create an employee account.
//
// Flow: validate in the browser -> POST /auth/register -> on success show a
// message, then send the user to /login after 1.5 seconds.
import { AlertCircle, CheckCircle2, UserPlus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { AuthShell } from "@/components/auth/AuthShell";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";
import { ApiError, registerApi } from "@/lib/api";
import { validateRegistration, type FieldErrors } from "@/lib/validation";

const GENERIC_ERROR = "Registration could not be completed. Please try again.";
const DUPLICATE_EMAIL = "An account with this email already exists";
const REDIRECT_DELAY_MS = 1500;

interface FieldProps {
  id: string;
  label: string;
  type: "text" | "email" | "password";
  autoComplete: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  placeholder?: string;
  disabled?: boolean;
}

// One labelled input with its error message (same classes as the login page).
function Field({ id, label, type, autoComplete, value, onChange, error, placeholder, disabled }: FieldProps) {
  return (
    <div className="mt-4 first:mt-0">
      <label htmlFor={id} className="text-sm font-medium text-ink">
        {label}
      </label>
      <input
        id={id}
        name={id}
        type={type}
        autoComplete={autoComplete}
        placeholder={placeholder}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        className={`mt-1.5 h-12 w-full rounded-xl border bg-white px-4 text-sm text-ink placeholder:text-ink-subtle transition-colors focus:outline-none focus:ring-4 ${
          error
            ? "border-rose-400 focus:border-rose-500 focus:ring-rose-100"
            : "border-slate-200 focus:border-brand-500 focus:ring-brand-100"
        }`}
      />
      {error && (
        <p id={`${id}-error`} role="alert" className="mt-2 flex items-start gap-1.5 text-sm text-rose-600">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          {error}
        </p>
      )}
    </div>
  );
}

export default function RegisterPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [success, setSuccess] = useState(false);
  const redirectTimer = useRef<number | null>(null);

  // Cancel the pending redirect if the user leaves the page first.
  useEffect(() => {
    return () => {
      if (redirectTimer.current !== null) window.clearTimeout(redirectTimer.current);
    };
  }, []);

  // After a failed attempt keep name and email, but always clear both passwords.
  function failWith(nextErrors: FieldErrors, general: string | null) {
    setErrors(nextErrors);
    setFormError(general);
    setPassword("");
    setConfirmPassword("");
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || success) return;

    const clientErrors = validateRegistration({ name, email, password, confirmPassword });
    if (Object.keys(clientErrors).length > 0) {
      setErrors(clientErrors);
      setFormError(null);
      return; // no API call
    }

    setErrors({});
    setFormError(null);
    setPending(true);
    try {
      await registerApi({ name: name.trim(), email: email.trim(), password });
      setSuccess(true);
      redirectTimer.current = window.setTimeout(() => router.replace("/login"), REDIRECT_DELAY_MS);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        failWith({ email: DUPLICATE_EMAIL }, null);
      } else if (err instanceof ApiError && err.status === 422 && err.fieldErrors) {
        const mapped: FieldErrors = {};
        for (const field of ["name", "email", "password"]) {
          const message = err.fieldErrors[field];
          if (message) mapped[field] = message;
        }
        failWith(mapped, Object.keys(mapped).length > 0 ? null : GENERIC_ERROR);
      } else {
        failWith({}, GENERIC_ERROR);
      }
    } finally {
      setPending(false);
    }
  }

  const locked = pending || success;

  return (
    <AuthShell title="Create your account" subtitle="Register to get IT help from your AI assistant.">
      <form onSubmit={handleSubmit} noValidate className="mt-6">
        <Field
          id="name"
          label="Full name"
          type="text"
          autoComplete="name"
          placeholder="Jane Doe"
          value={name}
          onChange={setName}
          error={errors.name}
          disabled={locked}
        />
        <Field
          id="email"
          label="Work email"
          type="email"
          autoComplete="email"
          placeholder="name@company.com"
          value={email}
          onChange={setEmail}
          error={errors.email}
          disabled={locked}
        />
        <Field
          id="password"
          label="Password"
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={setPassword}
          error={errors.password}
          disabled={locked}
        />
        <Field
          id="confirmPassword"
          label="Confirm password"
          type="password"
          autoComplete="new-password"
          value={confirmPassword}
          onChange={setConfirmPassword}
          error={errors.confirmPassword}
          disabled={locked}
        />

        {formError && (
          <p role="alert" className="mt-4 flex items-start gap-2 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            {formError}
          </p>
        )}

        {success && (
          <p
            role="status"
            className="mt-4 flex items-start gap-2 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-700"
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            Account created. Redirecting you to sign in…
          </p>
        )}

        <Button type="submit" size="lg" className="mt-6 w-full" disabled={locked}>
          {pending ? (
            <>
              <Spinner label="Creating account" className="[&_svg]:text-white" />
              Creating account…
            </>
          ) : (
            <>
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              Create account
            </>
          )}
        </Button>
      </form>

      <p className="mt-6 text-center text-sm text-ink-muted">
        Already have an account?{" "}
        <Link href="/login" className="font-medium text-brand-600 hover:underline">
          Sign in
        </Link>
      </p>
    </AuthShell>
  );
}
