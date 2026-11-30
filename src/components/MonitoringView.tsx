import { API_BASE, apiFetch } from '../utils/apiBase.ts';
import { useState } from 'react';
import {
  Bell,
  BellOff,
  RefreshCw,
  Check,
  ExternalLink,
  AlertTriangle,
  CheckCircle2,
  Trash2,
  X,
} from 'lucide-react';
import type { DocumentRecord, NotificationRecord } from '../core/types.ts';
import { formatUaDate } from '../utils/dateFormat.ts';
import { NominalIndicator } from './SeverityBadge.tsx';
import { PageHeader } from './PageHeader.tsx';

interface MonitoringViewProps {
  documents: DocumentRecord[];
  notifications: NotificationRecord[];
  onRefreshAll: () => void;
  onDocumentDeleted?: (deletedDocId: number) => void;
  onOpenComparison: (comparisonId: number) => void;
  /** Роль користувача в групі: адміністратор веде спільний моніторинг, учасник бачить його. */
  groupRole?: 'admin' | 'member' | null;
}

function SubscriptionSwitch({ label, checked, disabled, onToggle }: { label: string; checked: boolean; disabled: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={onToggle}
      className="flex items-center gap-2.5 cursor-pointer disabled:opacity-50"
    >
      <span className={`relative w-9 h-5 rounded-full transition-colors duration-200 ${checked ? 'bg-[var(--accent-indigo)]' : 'bg-[var(--fill-3)]'}`}>
        <span
          className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow-sm transition-transform duration-200 ${checked ? 'translate-x-4' : ''}`}
        />
      </span>
      <span className="text-[12.5px] font-medium text-[var(--text-2)] dark:text-[var(--muted)]">{label}</span>
    </button>
  );
}

export function MonitoringView({
  documents,
  notifications,
  onRefreshAll,
  onDocumentDeleted,
  onOpenComparison,
  groupRole = null,
}: MonitoringViewProps) {
  const [checkingDocId, setCheckingDocId] = useState<number | null>(null);
  const [togglingDocId, setTogglingDocId] = useState<number | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [deletingDocId, setDeletingDocId] = useState<number | null>(null);
  const [statusMessage, setStatusMessage] = useState<{
    type: 'ok' | 'warn';
    text: string;
    hint?: string;
  } | null>(null);

  const handleToggleSubscription = async (doc: DocumentRecord, scope: 'personal' | 'group') => {
    setTogglingDocId(doc.id);
    setStatusMessage(null);
    try {
      const res = await apiFetch(`${API_BASE}/api/documents/${doc.id}/subscribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subscribed: scope === 'group' ? !doc.groupSubscription : !doc.personalSubscribed,
          scope,
        }),
      });
      if (res.ok) {
        onRefreshAll();
      } else {
        const data = await res.json().catch(() => ({}));
        setStatusMessage({ type: 'warn', text: data.error || 'Не вдалося змінити підписку' });
      }
    } finally {
      setTogglingDocId(null);
    }
  };

  const handleCheckNow = async (doc: DocumentRecord) => {
    setCheckingDocId(doc.id);
    setStatusMessage(null);
    try {
      const res = await apiFetch(API_BASE + '/api/documents/fetch-open-data', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: doc.radaId, subscribe: doc.personalSubscribed }),
      });
      const data = await res.json();
      if (!res.ok) {
        setStatusMessage({
          type: 'warn',
          text: data.error || `Не вдалося перевірити [${doc.radaId}]`,
          hint: data.recommendedAction,
        });
      } else if (data.notModified) {
        setStatusMessage({
          type: 'ok',
          text: `Усе без змін — [${doc.radaId}] актуальний на data.rada.gov.ua.`,
        });
      } else if (data.autoComparisonId) {
        setStatusMessage({
          type: 'ok',
          text: `З’явилась нова редакція [${doc.radaId}] (${formatUaDate(data.edition.edDate)}) — огляд уже готовий.`,
        });
        onRefreshAll();
      } else {
        setStatusMessage({
          type: 'ok',
          text: `Оновлено [${doc.radaId}] (${formatUaDate(data.edition.edDate)}).`,
        });
        onRefreshAll();
      }
    } catch {
      setStatusMessage({
        type: 'warn',
        text: 'Мережева помилка при зверненні до data.rada.gov.ua.',
      });
    } finally {
      setCheckingDocId(null);
    }
  };

  const handleDeleteDocument = async (doc: DocumentRecord) => {
    setDeletingDocId(doc.id);
    setStatusMessage(null);
    try {
      const res = await apiFetch(`${API_BASE}/api/documents/${doc.id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) {
        setStatusMessage({
          type: 'warn',
          text: data.error || `Не вдалося видалити [${doc.radaId}]`,
        });
      } else {
        setConfirmDeleteId(null);
        setStatusMessage({
          type: 'ok',
          text: `Акт [${doc.radaId}] видалено з бібліотеки.`,
        });
        if (onDocumentDeleted) {
          onDocumentDeleted(doc.id);
        } else {
          onRefreshAll();
        }
      }
    } catch {
      setStatusMessage({
        type: 'warn',
        text: 'Помилка видалення акта.',
      });
    } finally {
      setDeletingDocId(null);
    }
  };

  const handleMarkSeen = async (id: number) => {
    await apiFetch(`${API_BASE}/api/notifications/${id}/seen`, { method: 'POST' });
    onRefreshAll();
  };

  const unreadCount = notifications.filter((n) => !n.seen).length;
  const subscribedCount = documents.filter((d) => d.subscribed).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Моніторинг"
        inset={17}
        description="Стежте за оновленнями важливих законів і миттєво перевіряйте нові редакції."
        actions={
          <span className="text-xs text-[var(--muted)] tabular-nums whitespace-nowrap">
            Підписок: {subscribedCount} · Нових: {unreadCount}
          </span>
        }
      />

      {statusMessage && (
        <div
          className={`macpaw-card px-5 py-3.5 text-xs flex items-start gap-2.5 ${
            statusMessage.type === 'ok'
              ? 'border-l-2 border-[var(--badge-clean-dot)]'
              : 'border-l-2 border-[var(--badge-medium-dot)]'
          }`}
        >
          {statusMessage.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 text-[var(--badge-clean-text)] mt-0.5 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-[var(--badge-medium-text)] mt-0.5 shrink-0" />
          )}
          <div>
            <div className="font-semibold">{statusMessage.text}</div>
            {statusMessage.hint && (
              <div className="mt-0.5 text-[var(--muted)]">{statusMessage.hint}</div>
            )}
          </div>
        </div>
      )}

      {/* Tracked Acts Table */}
      <section className="macpaw-card overflow-hidden">
        <div className="px-5 pt-5 pb-3 flex items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-[var(--text)]">
            Акти у бібліотеці ({documents.length})
          </h3>
        </div>

        {documents.length === 0 ? (
          <div className="p-10 text-center text-xs text-[var(--muted)]">
            Поки що жодного акта не додано.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[var(--line)] text-[11px] font-semibold text-[var(--muted)]">
                  <th className="py-2.5 px-4 w-32">Код акта</th>
                  <th className="py-2.5 px-4">Назва</th>
                  <th className="py-2.5 px-4 w-24">Редакцій</th>
                  <th className="py-2.5 px-4 w-56">Відстеження</th>
                  <th className="py-2.5 px-4 text-right">Дії</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line)]">
                {documents.map((doc) => {
                  const isConfirming = confirmDeleteId === doc.id;
                  const isDeleting = deletingDocId === doc.id;
                  return (
                    <tr key={doc.id} className="hover:bg-[var(--fill-1)] transition-colors duration-150">
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <span className="macpaw-code-pill">{doc.radaId}</span>
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-[var(--text)]">{doc.title}</div>
                        <div className="text-[11px] text-[var(--muted)] mt-0.5">{doc.kind}</div>
                      </td>
                      <td className="py-3.5 px-4 tabular-nums text-[var(--text-2)]">
                        {doc.editionCount ?? 0}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="space-y-2">
                          <SubscriptionSwitch
                            label="Мій моніторинг"
                            checked={doc.personalSubscribed}
                            disabled={togglingDocId === doc.id}
                            onToggle={() => handleToggleSubscription(doc, 'personal')}
                          />
                          {groupRole === 'admin' && (
                            <SubscriptionSwitch
                              label="Для команди"
                              checked={Boolean(doc.groupSubscription)}
                              disabled={togglingDocId === doc.id}
                              onToggle={() => handleToggleSubscription(doc, 'group')}
                            />
                          )}
                          {groupRole === 'member' && doc.groupSubscription && (
                            <p className="text-[12px] text-[var(--muted)]">
                              Команда стежить
                              {doc.groupSubscription.byName ? ` · налаштував(ла) ${doc.groupSubscription.byName}` : ''}
                            </p>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5 justify-end">
                          <button
                            type="button"
                            disabled={checkingDocId === doc.id}
                            onClick={() => handleCheckNow(doc)}
                            title="Перевірити нові редакції"
                            aria-label={`Перевірити нові редакції ${doc.radaId}`}
                            className="w-8 h-8 rounded-full bg-[var(--fill-1)] hover:bg-[var(--fill-2)] text-[var(--text)] grid place-items-center cursor-pointer transition-colors disabled:opacity-50"
                          >
                            <RefreshCw className={`w-4 h-4 ${checkingDocId === doc.id ? 'animate-spin' : ''}`} />
                          </button>

                          {isConfirming ? (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isDeleting}
                                onClick={() => void handleDeleteDocument(doc)}
                                className="macpaw-btn-danger inline-flex items-center gap-1 px-3 h-8 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>{isDeleting ? '...' : 'Видалити'}</span>
                              </button>
                              <button
                                type="button"
                                disabled={isDeleting}
                                onClick={() => setConfirmDeleteId(null)}
                                aria-label="Скасувати"
                                className="w-8 h-8 rounded-full bg-[var(--fill-1)] hover:bg-[var(--fill-2)] grid place-items-center cursor-pointer"
                              >
                                <X className="w-4 h-4" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(doc.id)}
                              title="Видалити з бібліотеки"
                              aria-label={`Видалити ${doc.radaId}`}
                              className="w-8 h-8 rounded-full bg-[var(--fill-1)] hover:bg-[var(--fill-2)] text-[var(--muted)] hover:text-[var(--badge-high-text)] grid place-items-center cursor-pointer transition-colors"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Notifications Log */}
      <section className="macpaw-card overflow-hidden">
        <div className="px-5 pt-5 pb-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-[var(--text)]">
            Сповіщення ({notifications.length})
          </h3>
        </div>

        {notifications.length === 0 ? (
          <div className="p-10 text-center text-xs text-[var(--muted)]">
            Усе спокійно — нових сповіщень поки немає.
          </div>
        ) : (
          <div className="divide-y divide-[var(--line)]">
            {notifications.map((n) => (
              <div
                key={n.id}
                className={`px-5 py-4 flex flex-wrap items-center justify-between gap-4 ${
                  !n.seen ? 'bg-[var(--accent-soft)]/50' : ''
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="macpaw-code-pill">{n.radaId}</span>
                    <span className="font-semibold text-[var(--text)]">{n.documentTitle}</span>
                    <span className="text-[var(--muted-2)]" aria-hidden="true">·</span>
                    <span className="text-[var(--muted)]">
                      {formatUaDate(n.oldEdDate)} → {formatUaDate(n.newEdDate)}
                    </span>
                    {!n.seen && (
                      <span className="px-2 py-0.5 rounded-full bg-[var(--badge-high-bg)] text-[var(--badge-high-text)] text-[11px] font-semibold">
                        Нове
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[var(--text-2)] mt-1.5">{n.summary}</p>
                  <div className="text-[11px] text-[var(--muted)] mt-1 tabular-nums">
                    Високих: {n.highCount} · Усього: {n.totalCount}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {!n.seen && (
                    <button
                      type="button"
                      onClick={() => handleMarkSeen(n.id)}
                      className="macpaw-btn-secondary inline-flex items-center gap-1 px-3.5 py-1.5 text-xs font-semibold rounded-full whitespace-nowrap cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Прочитано</span>
                    </button>
                  )}
                  {n.comparisonId && (
                    <button
                      type="button"
                      onClick={() => {
                        if (!n.seen) void handleMarkSeen(n.id);
                        onOpenComparison(n.comparisonId!);
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold macpaw-btn-primary rounded-full whitespace-nowrap cursor-pointer"
                    >
                      <span>Відкрити</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
