/**
 * Shared form validators for the login and register pages.
 * Pure functions: no imports, no side effects. They mirror the backend rules,
 * so the browser can show errors before any network call is made.
 */

/** Maps a field name to its error message. A field with no error is absent. */
export type FieldErrors = Partial<Record<string, string>>;

export const PASSWORD_RULE_TEXT =
  "Password must be 8 to 128 characters and include at least one letter and one digit.";

const NAME_MAX = 100;
const EMAIL_MAX = 254;
const PASSWORD_MIN = 8;
const PASSWORD_MAX = 128;

// Something@something.something with no spaces. Deliberately simple;
// the backend does the authoritative check.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LETTER = /\p{L}/u;
const DIGIT = /\p{Nd}/u;

/** Counts characters (code points), so emoji count as one like they do in Python. */
function charCount(value: string): number {
  return Array.from(value).length;
}

function validateEmail(email: string): string | undefined {
  const trimmed = email.trim();
  if (trimmed.length === 0) return "Email is required.";
  if (charCount(trimmed) > EMAIL_MAX) {
    return `Email must be at most ${EMAIL_MAX} characters.`;
  }
  if (!EMAIL_PATTERN.test(trimmed)) return "Enter a valid email address.";
  return undefined;
}

export function validateRegistration(input: {
  name: string;
  email: string;
  password: string;
  confirmPassword: string;
}): FieldErrors {
  const errors: FieldErrors = {};

  const name = input.name.trim();
  if (name.length === 0) {
    errors.name = "Full name is required.";
  } else if (charCount(name) > NAME_MAX) {
    errors.name = `Full name must be at most ${NAME_MAX} characters.`;
  }

  const emailError = validateEmail(input.email);
  if (emailError) errors.email = emailError;

  const length = charCount(input.password);
  if (
    length < PASSWORD_MIN ||
    length > PASSWORD_MAX ||
    !LETTER.test(input.password) ||
    !DIGIT.test(input.password)
  ) {
    errors.password = PASSWORD_RULE_TEXT;
  }

  if (input.confirmPassword !== input.password) {
    errors.confirmPassword = "Passwords do not match.";
  }

  return errors;
}

export function validateLogin(input: {
  email: string;
  password: string;
}): FieldErrors {
  const errors: FieldErrors = {};
  if (input.email.trim().length === 0) errors.email = "Email is required.";
  if (input.password.trim().length === 0) {
    errors.password = "Password is required.";
  }
  return errors;
}
