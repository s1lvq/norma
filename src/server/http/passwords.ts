/** Повертає текст помилки або null, якщо пароль припустимий. */
export function validateNewPassword(password: unknown): string | null {
  if (typeof password !== 'string' || password.length < 8) {
    return 'Пароль має містити щонайменше 8 символів';
  }
  if (password.length > 128) {
    return 'Пароль занадто довгий (максимум 128 символів)';
  }
  if (!/[A-Za-zА-Яа-яІіЇїЄєҐґ]/.test(password) || !/\d/.test(password)) {
    return 'Пароль має містити літери та цифри';
  }
  return null;
}
