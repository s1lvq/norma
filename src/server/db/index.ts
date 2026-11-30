import { closePool, getPool } from './pool.ts';
import { runMigrations } from './migrate.ts';
import { purgeExpiredAuthTokens } from './users.ts';

/** Застосовує міграції та прибирає прострочені токени. Без доступної БД сервер не стартує. */
export async function initDb(): Promise<void> {
  getPool();
  const applied = await runMigrations();
  if (applied.length > 0) console.log(`[db] applied migrations: ${applied.join(', ')}`);
  await purgeExpiredAuthTokens();
}

export const closeDb = closePool;

export { sha256Text } from './time.ts';
export { getMethodConfig, saveMethodConfig } from './settings.ts';
export {
  deleteDocument,
  getDocumentByRadaId,
  listDocuments,
  listEditions,
  listMonitoredDocuments,
  listSubscribers,
  setDocumentSubscription,
  upsertDocument,
  upsertEdition,
} from './documents.ts';
export {
  addInternalDocumentWithProvisions,
  addProvisionToDocument,
  deleteInternalDocument,
  deleteProvision,
  findInternalDocumentScope,
  findProvisionScope,
  listInternalDocuments,
} from './internalDocuments.ts';
export {
  getComparisonById,
  listComparisons,
  refreshStaleComparisons,
  runAndSaveComparison,
  type FullComparisonPayload,
  type PayloadOptions,
} from './comparisons.ts';
export { GroupError, addGroupMember, getGroup, removeGroupMember, renameGroup, setMemberRole } from './groups.ts';
export { countMonthlyComparisons, hasUsedEditionPairThisMonth, recordComparisonUse } from './usage.ts';
export { viewerOf, type DataScope } from './scope.ts';
export { createNotification, listNotifications, markNotificationSeen } from './notifications.ts';
export {
  PASSWORD_RESET_TTL_MINUTES,
  PlanChangeError,
  applyDeveloperPlan,
  authenticateUserAccount,
  cancelSubscription,
  changeUserPassword,
  countUsers,
  createPasswordResetToken,
  createUserAccount,
  createUserSession,
  deleteUserSession,
  getUserById,
  getUserIdByEmail,
  getUserBySessionToken,
  promoteToAdmin,
  resetPasswordWithToken,
  startTrial,
  updateUserProfile,
} from './users.ts';
