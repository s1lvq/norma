import { createRouter } from '../http/asyncRouter.ts';
import { authenticateUserAccount, createUserAccount, createPasswordResetToken, createUserSession, deleteUserSession, getUserById, getUserBySessionToken, PASSWORD_RESET_TTL_MINUTES, promoteToAdmin, resetPasswordWithToken } from '../db/index.ts';
import { buildPasswordResetEmail, isMailConfigured, sendMail } from '../mailer.ts';
import { validateNewPassword } from '../http/passwords.ts';
import { SESSION_COOKIE, extractSessionToken, isConfiguredAdminEmail } from '../http/session.ts';
import { getAppUrl } from '../http/appUrl.ts';

/** Автентифікація: реєстрація, вхід, скидання пароля */
export const authRouter = createRouter();
const router = authRouter;

// 0. Authentication
router.get('/api/auth/me', async (req, res) => {
  const token = extractSessionToken(req);
  const user = await getUserBySessionToken(token);
  if (!user) {
    return res.json({ user: null });
  }
  return res.json({ user });
});

router.post('/api/auth/register', async (req, res) => {
  try {
    const { name, email, password, role } = req.body as {
      name?: string;
      email?: string;
      password?: string;
      role?: string;
    };
    if (!name?.trim() || !email?.trim() || !password) {
      return res.status(400).json({ error: 'Заповніть ім’я, пошту та пароль' });
    }
    // Temporary: the bare login "test" is accepted alongside real addresses.
    if (!/^(?:test|[^\s@]+@[^\s@]+\.[^\s@]+)$/i.test(email.trim())) {
      return res.status(400).json({ error: 'Некоректна електронна пошта' });
    }
    if (name.trim().length > 120 || email.trim().length > 254 || (role ?? '').length > 120) {
      return res.status(400).json({ error: 'Занадто довге значення в одному з полів' });
    }
    const passwordError = validateNewPassword(password);
    if (passwordError) {
      return res.status(400).json({ error: passwordError });
    }

    // Поле `role` — лише посада. Права admin видаються виключно через ADMIN_EMAIL, а не через запит.
    let user = await createUserAccount({ name, email, password, role });
    if (isConfiguredAdminEmail(email) && (await promoteToAdmin(email))) {
      user = (await getUserById(user.id)) ?? user;
    }
    const token = await createUserSession(user.id);
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 14}`
    );
    return res.json({ user, token });
  } catch (err) {
    const message = (err as Error).message;
    if (message?.includes('вже зареєстрований')) {
      return res.status(409).json({ error: message });
    }
    console.error('Register failed:', err);
    return res.status(500).json({ error: 'Не вдалося створити акаунт. Спробуйте ще раз.' });
  }
});

router.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body as { email?: string; password?: string };
    if (!email?.trim() || !password) {
      return res.status(400).json({ error: 'Введіть електронну пошту та пароль' });
    }
    const user = await authenticateUserAccount(email, password);
    if (!user) {
      return res.status(401).json({ error: 'Невірна пошта або пароль' });
    }
    const token = await createUserSession(user.id);
    res.setHeader(
      'Set-Cookie',
      `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 14}`
    );
    return res.json({ user, token });
  } catch (err) {
    console.error('Login failed:', err);
    return res.status(500).json({ error: 'Не вдалося увійти. Спробуйте ще раз.' });
  }
});

// Always answers the same way so the response does not reveal whether an account exists.
router.post('/api/auth/forgot-password', async (req, res) => {
  const { email } = req.body as { email?: string };
  if (!email?.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || email.length > 254) {
    return res.status(400).json({ error: 'Вкажіть коректну електронну пошту' });
  }

  const result = await createPasswordResetToken(email);
  if (result) {
    const link = `${getAppUrl()}#reset=${result.token}`;
    const mail = buildPasswordResetEmail({
      name: result.user.name,
      link,
      ttlMinutes: PASSWORD_RESET_TTL_MINUTES,
    });
    // Not awaited: response time must not depend on whether the account exists.
    if (isMailConfigured()) {
      sendMail({ to: result.user.email, ...mail }).catch((err) =>
        console.error('Password reset email failed:', (err as Error).message)
      );
    } else if (process.env.NODE_ENV !== 'production') {
      console.log(`[dev] Password reset link for ${result.user.email}: ${link}`);
    } else {
      console.warn('Password reset requested but email is not configured (BREVO_API_KEY / MAIL_FROM).');
    }
  }

  return res.json({
    ok: true,
    message: 'Якщо акаунт із цією поштою існує, ми надіслали на неї лист із посиланням для скидання пароля.',
  });
});

router.post('/api/auth/reset-password', async (req, res) => {
  const { token, password } = req.body as { token?: string; password?: string };
  if (!token || typeof token !== 'string' || token.length > 200) {
    return res.status(400).json({ error: 'Посилання для скидання недійсне' });
  }
  const passwordError = validateNewPassword(password);
  if (passwordError) {
    return res.status(400).json({ error: passwordError });
  }
  const ok = await resetPasswordWithToken(token, password!);
  if (!ok) {
    return res.status(400).json({
      error: 'Посилання недійсне або термін його дії минув. Надішліть запит на скидання ще раз.',
    });
  }
  return res.json({ ok: true });
});

router.post('/api/auth/logout', async (req, res) => {
  const token = extractSessionToken(req);
  await deleteUserSession(token);
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  return res.json({ ok: true });
});
