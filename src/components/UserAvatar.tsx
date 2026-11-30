import type { UserRecord } from '../core/types.ts';

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase();
}

export function UserAvatar({ user, size = 36 }: { user: UserRecord | null; size?: number }) {
  return (
    <span
      style={{ width: size, height: size }}
      className="shrink-0 rounded-full bg-[var(--accent-soft)] inline-flex items-center justify-center text-xs font-semibold text-[var(--accent)]"
    >
      {user ? initials(user.name) : null}
    </span>
  );
}
