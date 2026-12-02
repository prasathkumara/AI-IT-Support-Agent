// Split-screen layout shared by the login and register pages.
//
// Left: the brand panel (headline, feature cards, illustration).
// Right: a white card that shows an optional title/subtitle and then `children`
// (the form). Each page supplies only its own form.
import { Bot, Clock3, ShieldCheck } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { LoginIllustration } from "@/components/illustrations/LoginIllustration";
import { Logo } from "@/components/illustrations/Logo";

const features = [
  { icon: Bot, title: "Instant AI answers", text: "Get step-by-step fixes for common issues in seconds." },
  { icon: Clock3, title: "Available 24/7", text: "Help whenever you need it — no waiting in a queue." },
  { icon: ShieldCheck, title: "Seamless escalation", text: "Hand off to the IT team with one click when needed." },
];

interface AuthShellProps {
  children: ReactNode;
  title?: string;
  subtitle?: string;
}

export function AuthShell({ children, title, subtitle }: AuthShellProps) {
  return (
    <main className="flex min-h-screen flex-col bg-white lg:flex-row">
      {/* Brand panel */}
      <section className="relative overflow-hidden bg-gradient-to-br from-brand-50 via-[#eef4ff] to-[#e4edff] px-6 pb-8 pt-6 sm:px-10 lg:flex lg:w-[55%] lg:flex-col lg:px-14 lg:py-10">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-brand-200/40 blur-3xl"
        />
        <Logo />
        <div className="relative mt-8 max-w-xl lg:mt-14">
          <h1 className="text-3xl font-bold leading-tight tracking-tight text-ink sm:text-4xl xl:text-[2.75rem]">
            Smarter support.
            <br />
            <span className="text-brand-600">Happier employees.</span>
          </h1>
          <p className="mt-4 text-base text-ink-muted sm:text-lg">
            Describe your IT issue in plain language and our AI assistant walks you through the fix — or
            hands it to the IT team when you need a human.
          </p>
        </div>

        <ul className="relative mt-8 hidden gap-4 sm:grid sm:grid-cols-3 lg:max-w-2xl">
          {features.map(({ icon: Icon, title: featureTitle, text }) => (
            <li key={featureTitle} className="rounded-2xl border border-white/70 bg-white/60 p-4 backdrop-blur">
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-brand-600 text-white">
                <Icon className="h-5 w-5" aria-hidden="true" />
              </span>
              <p className="mt-3 text-sm font-semibold text-ink">{featureTitle}</p>
              <p className="mt-1 text-xs leading-relaxed text-ink-muted">{text}</p>
            </li>
          ))}
        </ul>

        <div className="relative mt-auto hidden justify-center pt-8 lg:flex">
          <LoginIllustration className="h-auto w-full max-w-[520px]" />
        </div>
      </section>

      {/* Form panel */}
      <section className="flex flex-1 items-center justify-center px-4 py-10 sm:px-8">
        <div className="w-full max-w-md">
          <div className="card p-6 sm:p-8">
            {title && <h2 className="text-2xl font-semibold tracking-tight text-ink">{title}</h2>}
            {subtitle && <p className="mt-1 text-sm text-ink-muted">{subtitle}</p>}
            {children}
          </div>

          <p className="mt-6 text-center text-xs text-ink-subtle">
            By continuing, you agree to the{" "}
            <Link href="/login#terms" className="font-medium text-brand-600 hover:underline">
              Terms of Use
            </Link>{" "}
            and{" "}
            <Link href="/login#privacy" className="font-medium text-brand-600 hover:underline">
              Privacy Policy
            </Link>
            .
          </p>
        </div>
      </section>
    </main>
  );
}
