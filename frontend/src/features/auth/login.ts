export type LoginValues = {
  email: string
  password: string
}

export type LoginErrors = Partial<Record<keyof LoginValues, string>>

export function normalizeLogin(values: LoginValues): LoginValues {
  return { email: values.email.trim(), password: values.password }
}

export function validateLogin(values: LoginValues): LoginErrors {
  const { email, password } = normalizeLogin(values)
  const errors: LoginErrors = {}

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)) {
    errors.email = 'Enter a valid email address.'
  }
  if (!password) {
    errors.password = 'Enter your password.'
  }

  return errors
}
