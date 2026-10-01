import { describe, expect, it } from 'vitest'
import { normalizeRegistration, validateRegistration } from './registration'

const valid = {
  email: 'Ada+team@Example.com',
  password: 'correct horse 1',
  display_name: 'Ada',
}

describe('normalizeRegistration', () => {
  it('trims the email and name without changing password or email case', () => {
    const input = {
      email: '  Ada+team@Example.com  ',
      password: '  secret1 ',
      display_name: '  Ada Lovelace  ',
    }

    expect(normalizeRegistration(input)).toEqual({
      email: 'Ada+team@Example.com',
      password: '  secret1 ',
      display_name: 'Ada Lovelace',
    })
    expect(input.display_name).toBe('  Ada Lovelace  ')
  })
})

describe('validateRegistration', () => {
  it('accepts valid input after trimming the email and name', () => {
    expect(
      validateRegistration({
        ...valid,
        email: ` ${valid.email} `,
        display_name: ' Ada ',
      }),
    ).toEqual({})
  })

  it.each([
    '',
    '  ',
    'ada',
    '@example.com',
    'ada@',
    'a b@example.com',
    'a@@example.com',
    'user@domain',
    'ada@localhost',
    'ada@example.',
  ])('rejects malformed email %j', (email) => {
    expect(validateRegistration({ ...valid, email })).toEqual({
      email: 'Enter a valid email address.',
    })
  })

  it.each(['Ada+team@Example.com', 'nguyễn@vídụ.vn', 'user@例え.テスト'])(
    'leaves detailed email validation to the API for %s',
    (email) => {
      expect(validateRegistration({ ...valid, email })).toEqual({})
    },
  )

  it.each(['', 'abc1234', 'a1😀😀😀😀😀'])(
    'rejects a password shorter than eight code points: %j',
    (password) => {
      expect(validateRegistration({ ...valid, password }).password).toBe(
        'Use at least 8 characters.',
      )
    },
  )

  it.each(['abcdefgh', '12345678', 'abcde²xx', '       1'])(
    'requires a Unicode letter and decimal digit: %j',
    (password) => {
      expect(validateRegistration({ ...valid, password }).password).toBe(
        'Include at least one letter and one digit.',
      )
    },
  )

  it.each([
    'a1      ',
    'ậbcdefg١',
    '密码密码密码密码１',
    'a1😀😀😀😀😀😀',
    `${'a'.repeat(71)}1`,
    `${'é'.repeat(35)}a1`,
    `${'ậ'.repeat(23)}ab1`,
    `${'😀'.repeat(17)}abc1`,
  ])(
    'accepts valid passwords including the 72-byte boundary: %j',
    (password) => {
      expect(validateRegistration({ ...valid, password })).toEqual({})
    },
  )

  it.each([
    `${'a'.repeat(72)}1`,
    `${'é'.repeat(36)}1`,
    `${'ậ'.repeat(24)}1`,
    `${'😀'.repeat(18)}a1`,
  ])('rejects passwords over 72 UTF-8 bytes: %j', (password) => {
    expect(validateRegistration({ ...valid, password }).password).toBe(
      'Use at most 72 bytes in UTF-8. Some characters use more than one byte.',
    )
  })

  it.each(['', '   ', 'a'.repeat(101), '😀'.repeat(101)])(
    'rejects display names outside 1–100 code points after trimming',
    (display_name) => {
      expect(
        validateRegistration({ ...valid, display_name }).display_name,
      ).toBe('Use between 1 and 100 characters for your display name.')
    },
  )

  it.each([' A ', 'ậ'.repeat(100), ` ${'😀'.repeat(100)} `])(
    'accepts display names up to 100 code points',
    (display_name) => {
      expect(validateRegistration({ ...valid, display_name })).toEqual({})
    },
  )
})
