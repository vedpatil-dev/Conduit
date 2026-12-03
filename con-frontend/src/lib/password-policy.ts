export interface PasswordRuleCheck {
  label: string;
  met: boolean;
  errorMessage: string;
}

/**
 * Evaluate password policy rules in one shared module so UI checklists, client validation, and unit tests stay aligned.
 * Keeping this module dependency-free also allows Node's native test runner to execute it directly without path-alias loaders.
 */
export function checkPasswordRules(password: string): PasswordRuleCheck[] {
  const value = password || "";
  return [
    {
      label: "8+ characters",
      met: value.length >= 8,
      errorMessage: "Password must be at least 8 characters long",
    },
    {
      label: "One uppercase letter",
      met: /[A-Z]/.test(value),
      errorMessage: "Password must contain at least one uppercase letter",
    },
    {
      label: "One number",
      met: /\d/.test(value),
      errorMessage: "Password must contain at least one number",
    },
    {
      label: "One special character",
      met: /[!@#$%^&*()\-=_+[\]{}|;:,.<>?]/.test(value),
      errorMessage: "Password must contain at least one special character (!@#$%^&* etc.)",
    },
  ];
}

/**
 * Validate password complexity against Conduit's backend policy and throw on the first unmet rule.
 * Used by user creation and password-change helpers before sending requests to the API.
 */
export function validatePassword(password: string): void {
  const failed = checkPasswordRules(password).find((rule) => !rule.met);
  if (failed) {
    throw new Error(failed.errorMessage);
  }
}
