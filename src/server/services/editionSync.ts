import { fetchFromRadaOpenData, type RadaFetchResult } from '../../core/radaFetcher.ts';
import type { DocumentRecord, EditionRecord } from '../../core/types.ts';
import {
  createNotification,
  listEditions,
  listMonitoredDocuments,
  listSubscribers,
  runAndSaveComparison,
  upsertDocument,
  upsertEdition,
} from '../db/index.ts';

export interface StoredEdition {
  document: DocumentRecord;
  edition: EditionRecord;
  isNew: boolean;
  autoComparisonId: number | null;
}

/**
 * Зберігає завантажену чинну редакцію. Якщо вона нова й у документа вже є попередня —
 * автоматично порівнює їх, а для підписаного документа створює сповіщення.
 */
export async function storeCurrentEdition(input: {
  fetched: RadaFetchResult;
  existingDoc: DocumentRecord | null;
  autoCompare: boolean;
}): Promise<StoredEdition> {
  const { fetched, existingDoc } = input;
  const document = await upsertDocument({
    radaId: fetched.radaId,
    title: fetched.title,
    kind: fetched.kind,
    lastModified: fetched.lastModified ?? existingDoc?.lastModified ?? null,
  });

  const previousEditions = await listEditions(document.id);
  const { edition, isNew } = await upsertEdition({
    documentId: document.id,
    edDate: fetched.edDate,
    sourceType: 'open_data',
    rawText: fetched.rawText,
  });

  let autoComparisonId: number | null = null;
  const previous = previousEditions[previousEditions.length - 1];
  if (input.autoCompare && isNew && previous && previous.id !== edition.id && previous.contentHash !== edition.contentHash) {
    const comparison = await runAndSaveComparison(previous.id, edition.id);
    autoComparisonId = comparison.summary.id;
    await notifySubscribers({
      documentId: document.id,
      oldEdDate: previous.edDate,
      newEdDate: edition.edDate,
      comparisonId: comparison.summary.id,
      summary: `Отримано нову редакцію з data.rada.gov.ua: ${comparison.summary.stats.highCount} змін високої значущості`,
      highCount: comparison.summary.stats.highCount,
      totalCount: comparison.summary.stats.totalChanges,
    });
  }
  return { document, edition, isNew, autoComparisonId };
}

/** Створює сповіщення для кожного власника підписки на акт (користувача або групи). */
export async function notifySubscribers(input: {
  documentId: number;
  oldEdDate: string;
  newEdDate: string;
  comparisonId: number | null;
  summary: string;
  highCount: number;
  totalCount: number;
}): Promise<void> {
  for (const scope of await listSubscribers(input.documentId)) {
    await createNotification({ ...input, scope });
  }
}

export type SubscriptionCheckStatus = 'unchanged' | 'new_edition' | 'no_new_edition' | 'failed';

export interface SubscriptionCheckResult {
  radaId: string;
  status: SubscriptionCheckStatus;
  comparisonId?: number | null;
  error?: string;
}

/** Опитує портал по кожному підписаному акту; помилка одного акта не зупиняє решту. */
export async function checkSubscribedDocuments(): Promise<SubscriptionCheckResult[]> {
  const results: SubscriptionCheckResult[] = [];
  for (const doc of await listMonitoredDocuments()) {
    try {
      const fetched = await fetchFromRadaOpenData(doc.radaId, { ifModifiedSince: doc.lastModified });
      if (fetched.notModified) {
        results.push({ radaId: doc.radaId, status: 'unchanged' });
        continue;
      }
      const stored = await storeCurrentEdition({ fetched, existingDoc: doc, autoCompare: true });
      results.push({
        radaId: doc.radaId,
        status: stored.isNew ? 'new_edition' : 'no_new_edition',
        comparisonId: stored.autoComparisonId,
      });
    } catch (err) {
      results.push({ radaId: doc.radaId, status: 'failed', error: (err as Error).message });
    }
  }
  return results;
}
