export type RegistrationValues = {
  email: string
  password: string
  display_name: string
}

export type RegistrationErrors = Partial<
  Record<keyof RegistrationValues, string>
>

// Shown when the API rejects a field. The API's own text is not user-facing.
export const fieldErrors = {
  email: 'Enter a valid email address.',
  password: 'Choose a password that meets these rules.',
  display_name: 'Use between 1 and 100 characters for your display name.',
} as const satisfies Required<RegistrationErrors>

export function normalizeRegistration(
  values: RegistrationValues,
): RegistrationValues {
  return {
    email: values.email.trim(),
    password: values.password,
    display_name: values.display_name.trim(),
  }
}

export function validateRegistration(
  values: RegistrationValues,
): RegistrationErrors {
  const { email, password, display_name } = normalizeRegistration(values)
  const errors: RegistrationErrors = {}

  // The API's email-validator also requires a dot in the domain; it owns the
  // detailed rules.
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)) {
    errors.email = fieldErrors.email
  }

  const passwordError = validatePassword(password)
  if (passwordError) errors.password = passwordError

  const nameLength = [...display_name].length
  if (nameLength < 1 || nameLength > 100) {
    errors.display_name = fieldErrors.display_name
  }

  return errors
}

export function validatePassword(password: string): string | undefined {
  if ([...password].length < 8) return 'Use at least 8 characters.'
  if (new TextEncoder().encode(password).length > 72) {
    return 'Use at most 72 bytes in UTF-8. Some characters use more than one byte.'
  }
  if (!/\p{L}/u.test(password) || !/\p{Nd}/u.test(password)) {
    return 'Include at least one letter and one digit.'
  }
}
