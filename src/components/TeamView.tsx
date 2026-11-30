import { useEffect, useMemo, useState } from 'react';
import type { DocumentRecord, GroupRecord, InternalDocumentRecord, UserRecord } from '../core/types.ts';
import { API_BASE, apiFetch } from '../utils/apiBase.ts';
import { formatUaDate } from '../utils/dateFormat.ts';
import { PageHeader } from './PageHeader.tsx';

interface TeamViewProps {
  user: UserRecord;
  internalDocuments: InternalDocumentRecord[];
  documents: DocumentRecord[];
  onOpenRegister: () => void;
  onOpenMonitoring: () => void;
}

const NO_DEPARTMENT = 'Без відділу';

function Card({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="macpaw-card px-5 py-5 sm:px-7 sm:py-6">
      <h2 className="text-[15px] font-semibold text-[var(--text)]">{title}</h2>
      {hint && <p className="mt-1 text-[13px] text-[var(--muted)] leading-relaxed">{hint}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

/** Спільний простір групи: учасники, документи за відділами та акти під спільним моніторингом. */
export function TeamView({ user, internalDocuments, documents, onOpenRegister, onOpenMonitoring }: TeamViewProps) {
  const [group, setGroup] = useState<GroupRecord | null>(null);
  const isAdmin = user.group?.memberRole === 'admin';

  useEffect(() => {
    apiFetch(API_BASE + '/api/group')
      .then((r) => r.json())
      .then((data: { group: GroupRecord | null }) => setGroup(data.group))
      .catch(() => setGroup(null));
  }, [user.group?.id]);

  const departments = useMemo(() => {
    const byDepartment = new Map<string, InternalDocumentRecord[]>();
    for (const doc of internalDocuments.filter((d) => d.scope === 'group')) {
      const name = doc.owner.trim() || NO_DEPARTMENT;
      byDepartment.set(name, [...(byDepartment.get(name) ?? []), doc]);
    }
    return [...byDepartment.entries()].sort(([a], [b]) => a.localeCompare(b, 'uk'));
  }, [internalDocuments]);

  const monitored = documents.filter((d) => d.groupSubscription);

  return (
    <div className="space-y-4 max-w-4xl">
      <PageHeader
        title="Команда"
        inset={33}
        description={`${group?.name ?? user.group?.name} · ${isAdmin ? 'ви адміністратор групи' : 'ви учасник групи'}`}
      />

      <Card
        title="Документи за відділами"
        hint="Спільний реєстр групи. Відділ — це поле «власник документа», яке задається під час збереження."
      >
        {departments.length === 0 ? (
          <p className="text-[13px] text-[var(--muted)]">
            У спільному реєстрі ще немає документів.{' '}
            {isAdmin ? (
              <button type="button" onClick={onOpenRegister} className="text-[var(--accent)] font-medium hover:underline cursor-pointer">
                Додати документ
              </button>
            ) : (
              'Їх додає адміністратор групи.'
            )}
          </p>
        ) : (
          <div className="space-y-5">
            {departments.map(([department, docs]) => (
              <div key={department}>
                <h3 className="flex items-baseline gap-2 text-[13px] font-semibold text-[var(--text)]">
                  {department}
                  <span className="font-normal text-[var(--muted)]">
                    {docs.length} док. · {docs.reduce((sum, d) => sum + d.provisions.length, 0)} п.
                  </span>
                </h3>
                <ul className="mt-2 divide-y divide-[var(--line)] rounded-2xl border border-[var(--card-border)]">
                  {docs.map((doc) => (
                    <li key={doc.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 text-[13px]">
                      <div className="min-w-0">
                        <div className="font-medium text-[var(--text)] truncate">{doc.title}</div>
                        <div className="text-[12px] text-[var(--muted)]">
                          {doc.version} · {doc.provisions.length} п.
                        </div>
                      </div>
                      <div className="text-[12px] text-[var(--muted)] text-right">
                        {doc.createdByName ? `додав(ла) ${doc.createdByName}` : 'автор невідомий'}
                        <br />
                        {formatUaDate(doc.createdAt.slice(0, 10))}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card
        title="Акти під спільним моніторингом"
        hint={isAdmin ? 'Нові редакції цих актів надходять усій команді.' : 'Моніторинг налаштовує адміністратор групи.'}
      >
        {monitored.length === 0 ? (
          <p className="text-[13px] text-[var(--muted)]">
            Поки що жодного акта.{' '}
            {isAdmin && (
              <button type="button" onClick={onOpenMonitoring} className="text-[var(--accent)] font-medium hover:underline cursor-pointer">
                Налаштувати моніторинг
              </button>
            )}
          </p>
        ) : (
          <ul className="divide-y divide-[var(--line)]">
            {monitored.map((doc) => (
              <li key={doc.id} className="flex items-center justify-between gap-3 py-2.5 text-[13px]">
                <span className="font-medium text-[var(--text)]">{doc.title}</span>
                <span className="text-[12px] text-[var(--muted)]">
                  {doc.groupSubscription?.byName ? `налаштував(ла) ${doc.groupSubscription.byName}` : doc.radaId}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title={`Учасники (${group?.members.length ?? '…'} з ${group?.maxMembers ?? '…'})`}>
        <ul className="divide-y divide-[var(--line)]">
          {group?.members.map((member) => (
            <li key={member.userId} className="flex items-center justify-between gap-3 py-2.5 text-[13px]">
              <div>
                <div className="font-medium text-[var(--text)]">
                  {member.name} {member.userId === user.id && <span className="text-[var(--muted)]">(ви)</span>}
                </div>
                <div className="text-[12px] text-[var(--muted)]">{member.position}</div>
              </div>
              <span className="text-[12px] text-[var(--muted)]">{member.memberRole === 'admin' ? 'адміністратор' : 'учасник'}</span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-[12px] text-[var(--muted)]">Керування учасниками й ролями — у «Кабінеті».</p>
      </Card>
    </div>
  );
}
