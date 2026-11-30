/**
 * Тестові акаунти демо-середовища (`npm run dev:demo`). Працюють лише в локальній тимчасовій базі.
 * Роль (користувач / адміністратор групи) і тариф (Базовий / Pro / Команда) — незалежні поняття.
 * Без пароля можна увійти через Dev mode на екрані входу.
 */
export const DEMO_PASSWORD = 'Demo12345';

export interface DemoAccount {
  email: string;
  name: string;
  position: string;
  description: string;
}

export const DEMO_ACCOUNTS = {
  soloBasic: { email: 'basic@demo.norma', name: 'Олена Базова', position: 'Юрист', description: 'Користувач, тариф «Базовий»: ліміт 5 порівнянь, без реєстру, моніторингу й експорту' },
  soloPro: { email: 'pro@demo.norma', name: 'Петро Професійний', position: 'Комплаєнс-офіцер', description: 'Користувач, тариф Pro: історія, експорт, моніторинг, особистий реєстр' },
  groupAdmin: { email: 'admin@demo.norma', name: 'Ірина Адміністраторка', position: 'Начальник юридичного відділу', description: 'Адміністратор групи (тариф «Команда»): учасники, спільний реєстр і моніторинг' },
  groupMember: { email: 'member@demo.norma', name: 'Максим Учасник', position: 'Державний службовець', description: 'Користувач у групі (тариф «Команда»): бачить спільний реєстр, не змінює його' },
  operator: { email: 'operator@demo.norma', name: 'Оператор Платформи', position: 'Розробник', description: 'Оператор платформи: панель перемикання ролі й тарифу, параметри методу' },
} satisfies Record<string, DemoAccount>;
