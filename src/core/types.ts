export type NodeType =
  | 'root'
  | 'розділ'
  | 'глава'
  | 'стаття'
  | 'частина'
  | 'пункт'
  | 'підпункт'
  | 'абзац';

export type StructType =
  | 'без структурних змін'
  | 'перенумерація'
  | 'переміщення'
  | 'вилучення'
  | 'додавання';

export type ContentType =
  | 'Редакційна правка'
  | 'Число або строк'
  | 'Модальність'
  | 'Умова або виняток'
  | 'Суб’єкт'
  | 'Посилання'
  | 'Зміна посилання внаслідок перенумерації'
  | 'Інше переформулювання';

export type SignificanceLevel = 'висока' | 'середня' | 'низька';

export interface ActNode {
  id: string;
  nodeType: NodeType;
  label: string | null;
  text: string;
  normalizedText: string;
  serviceNotes: string[];
  parentId: string | null;
  position: number;
  path: string;
  childrenIds: string[];
  subtreeHash: string;
  textHash?: string;
  subtreeContentHash?: string;
  isExcluded?: boolean;
}

export interface ActTree {
  rootId: string;
  nodes: Record<string, ActNode>;
  orderedIds: string[];
  headerNotes: string[];
  nodeCount: number;
  parseTimeMs: number;
}

export interface MethodParams {
  wt: number;
  wl: number;
  wp: number;
  theta: number;
  theta_m: number;
  delta: number;
  dict_version: string;
}

export interface DictionaryConfig {
  modality: {
    obligation: string[];
    right: string[];
    prohibition: string[];
  };
  conditions: string[];
  units: string[];
  weights: Record<string, number>;
}

export interface MatchPair {
  oldNodeId: string;
  newNodeId: string;
  similarity: number;
  passNo: 1 | 2 | 3;
}

export interface DiffFragment {
  oldText: string;
  newText: string;
  oldContext: string;
  newContext: string;
}

export interface ChangeRecord {
  id: number;
  oldNodeId: string | null;
  newNodeId: string | null;
  oldPath: string;
  newPath: string;
  contextPath?: string;
  oldLabel: string | null;
  newLabel: string | null;
  nodeType: NodeType;
  structType: StructType;
  contentTypes: string[];
  significance: number;
  level: SignificanceLevel;
  headline?: string;
  legalEffect?: string;
  affectedActors?: string[];
  explanation: string;
  triggeredRuleDetails: string[];
  fragments: DiffFragment[];
  oldFullText: string;
  newFullText: string;
  oldServiceNotes: string[];
  newServiceNotes: string[];
  passNo: 1 | 2 | 3 | null;
  similarity: number | null;
}

export interface ComparisonStats {
  totalNodesOld: number;
  totalNodesNew: number;
  pass1Anchored: number;
  pass2Matched: number;
  pass3Moved: number;
  alphaAnchorShare: number;
  totalChanges: number;
  highCount: number;
  mediumCount: number;
  lowCount: number;
  structuralCount: number;
  reviewReductionE: number;
  analysisTimeMs: number;
}

export interface DigestAffectedChange {
  changeId: number;
  oldPath: string;
  newPath: string;
  contextPath?: string;
  structType: StructType;
  contentTypes: string[];
  significance: number;
  level: SignificanceLevel;
  headline?: string;
  legalEffect?: string;
  explanation: string;
  fragments: DiffFragment[];
  matchedByRef: string;
}

export interface DigestProvisionItem {
  provisionId: number;
  documentId: number;
  documentTitle: string;
  documentVersion: string;
  clauseNo: string;
  summary: string;
  owner: string;
  refs: Array<{ actCode: string; nodePath: string }>;
  priorityScore: number;
  priorityLevel: SignificanceLevel;
  kind: 'review' | 'renumber_only';
  changes: DigestAffectedChange[];
}

export interface DigestResult {
  reviewGroups: Array<{
    documentId: number;
    documentTitle: string;
    documentVersion: string;
    owner: string;
    maxPriority: number;
    items: DigestProvisionItem[];
  }>;
  renumberOnlyItems: DigestProvisionItem[];
  totalProvisions: number;
  flaggedCount: number;
  renumberOnlyCount: number;
  unaffectedCount: number;
  usefulnessEp: number;
}

export interface DocumentRecord {
  id: number;
  radaId: string;
  title: string;
  kind: string;
  /** Хоч одна підписка глядача: особиста або групи. */
  subscribed: boolean;
  personalSubscribed: boolean;
  lastModified: string | null;
  createdAt: string;
  editionCount?: number;
  /** Підписка від імені групи (моніторинг для команди) і хто її налаштував. */
  groupSubscription: { byName: string | null } | null;
}

export interface EditionRecord {
  id: number;
  documentId: number;
  edDate: string;
  sourceType: 'seed' | 'open_data' | 'html_upload' | 'text_paste';
  rawText: string;
  contentHash: string;
  createdAt: string;
}

export interface InternalProvisionInput {
  id?: number;
  clauseNo: string;
  summary: string;
  refs: Array<{ actCode: string; nodePath: string }>;
}

export interface InternalDocumentRecord {
  id: number;
  /** personal — належить користувачеві, group — спільний реєстр групи. */
  scope: 'personal' | 'group';
  /** Хто додав документ; null, якщо акаунт видалено. */
  createdByName: string | null;
  title: string;
  version: string;
  owner: string;
  createdAt: string;
  provisions: Array<{
    id: number;
    documentId: number;
    clauseNo: string;
    summary: string;
    refs: Array<{ id: number; actCode: string; nodePath: string }>;
  }>;
}

export interface NotificationRecord {
  id: number;
  documentId: number;
  radaId: string;
  documentTitle: string;
  oldEdDate: string;
  newEdDate: string;
  comparisonId: number | null;
  summary: string;
  highCount: number;
  totalCount: number;
  seen: boolean;
  createdAt: string;
}

export interface ComparisonSummaryRecord {
  id: number;
  documentId: number;
  radaId: string;
  documentTitle: string;
  oldEditionId: number;
  newEditionId: number;
  oldEdDate: string;
  newEdDate: string;
  params: MethodParams;
  stats: ComparisonStats;
  createdAt: string;
}

export type PlanId = 'free' | 'pro' | 'team';

/** Рівень доступу: гість — це відсутність сесії, тому в БД лише user та admin. */
export type AccessRole = 'user' | 'admin';

export interface SubscriptionInfo {
  /** Plan in effect right now (an expired trial falls back to 'free'). */
  plan: PlanId;
  status: 'free' | 'trial' | 'active';
  trialEndsAt: string | null;
  trialUsed: boolean;
}

export type GroupRole = 'member' | 'admin';

export interface GroupMembership {
  id: number;
  name: string;
  memberRole: GroupRole;
}

/** Хто дивиться на дані: власні (userId) та спільні з групою (groupId, якщо користувач у групі). */
export interface Viewer {
  userId: number;
  groupId: number | null;
}

export interface GroupMemberRecord {
  userId: number;
  name: string;
  email: string;
  position: string;
  memberRole: GroupRole;
  joinedAt: string;
}

export interface GroupRecord {
  id: number;
  name: string;
  maxMembers: number;
  members: GroupMemberRecord[];
}

export interface UserRecord {
  id: number;
  name: string;
  email: string;
  /** Посада (вільний текст), не впливає на права. */
  role: string;
  accessRole: AccessRole;
  createdAt: string;
  group: GroupMembership | null;
  /** Діючий тариф: найвищий із власного та тарифу групи. */
  subscription: SubscriptionInfo;
}
