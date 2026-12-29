/**
 * Silent first-turn project handoff brief (0.3.0 PR-M1-B).
 *
 * Runs strictly synchronously inside `src/remind/deliver.js`'s single pre-step
 * hook, respects `source.form === 'notice'` turn-taking, caps output at 800 chars,
 * performs zero LLM calls, and never interrupts the user with a modal when docs lag
 * (automatically backfills from recent same-project captures instead).
 */

import { createHash } from 'node:crypto';
import { sanitizeExportText, sanitizeHandoffText } from '../slate-context.js';
import { DEFAULT_SETTINGS } from '../settings.js';
import { readRelay } from '../interop.js';
import { stripInlineMarkdown } from '../plain-text.js';
import { UNASSIGNED_ID } from '../identity.js';
import { classifyCheckKind } from '../observer.js';
import { NOTICE_FORM, NOTICE_SOURCE_KIND } from '../notice.js';
import { ledgerMemoryId } from '../ledger/auto-ledger.js';

export const HANDOFF_MAX_CHARS = 800;
export const RELAY_MAX_CHARS = 2400;
export const BACKFILL_STALE_MS = 24 * 3600 * 1000;
const ATTEMPTED_SESSION_CAP = 500;

function collectRepoRoots({ cwd = '', projectId = '', identity = null, snap = null, projects = null } = {}) {
  const roots = [];
  const push = (r) => {
    if (typeof r !== 'string') return;
    const trimmed = r.trim();
    if (trimmed && !roots.includes(trimmed)) roots.push(trimmed);
  };
  push(cwd);
  if (cwd && typeof identity?.rootsOf === 'function') {
    const r = identity.rootsOf(cwd);
    push(r?.main);
    push(r?.worktree);
  }
  push(snap?.meta?.repoRoot);
  push(projects?.get?.(projectId)?.repoRoot);
  return roots;
}

export const HANDOFF_DECLARATION = Object.freeze({
  zh: '【Slate 自动交接，不是用户发的】',
  en: '[Slate auto-handoff, not from the user]',
});

function hasCjk(text) {
  return /[\u3400-\u9fff]/.test(String(text || ''));
}

function clampChars(text, maxChars) {
  const chars = Array.from(String(text ?? ''));
  if (chars.length <= maxChars) return chars.join('');
  if (maxChars <= 1) return chars.slice(0, maxChars).join('');
  return `${chars.slice(0, maxChars - 1).join('').trimEnd()}…`;
}

/** Detect whether `session` is still on its opening user turn (no assistant reply yet). */
export function isFirstTurnSession(session, rec = null) {
  if (rec && Number(rec.turn) > 1) return false;
  try {
    const msgs = typeof session?.deriveMessages === 'function'
      ? session.deriveMessages()
      : (Array.isArray(session?.messages) ? session.messages : null);
    if (Array.isArray(msgs)) {
      if (msgs.some((m) => m && m.role === 'assistant')) return false;
    }
  } catch {
    // Fall back to rec.turn check when deriveMessages is unavailable.
  }
  return true;
}

/** Detect files touched by multiple live/recent non-hidden sessions in the same project. */
export function detectParallelFileConflicts(projectId, index, nowMs = Date.now()) {
  if (!projectId || projectId === UNASSIGNED_ID || !index) return [];
  const fileOwners = new Map();
  const windowMs = 6 * 3600 * 1000;
  for (const rec of index.values()) {
    if (!rec || rec.hidden || rec.projectId !== projectId) continue;
    const recent = rec.live || (rec.lastEventAt && nowMs - rec.lastEventAt <= windowMs);
    if (!recent) continue;
    const paths = Array.isArray(rec.changes?.top) ? rec.changes.top : [];
    for (const rawPath of paths) {
      const fullPath = String(rawPath ?? '').trim().replace(/\\/g, '/');
      if (!fullPath) continue;
      let list = fileOwners.get(fullPath);
      if (!list) fileOwners.set(fullPath, (list = []));
      list.push({
        sessionId: rec.id,
        title: sanitizeExportText(rec.eventTitle || rec.listTitle || rec.projcacheTitle || rec.id, 48),
        at: rec.lastEventAt || rec.updatedAt || 0,
      });
    }
  }
  const conflicts = [];
  for (const [fullPath, sessions] of fileOwners.entries()) {
    if (sessions.length < 2) continue;
    sessions.sort((a, b) => b.at - a.at);
    const conflictId = `cf_${createHash('sha256').update(fullPath).digest('hex').slice(0, 12)}`;
    const displayFile = sanitizeExportText(fullPath, 160);
    conflicts.push({ conflictId, rawPath: fullPath, file: displayFile, sessions });
  }
  return conflicts;
}

export function isConflictDismissed(conflict, dismissals) {
  if (!conflict || !Array.isArray(dismissals) || dismissals.length === 0) return false;
  const d = dismissals.find((item) => {
    if (!item) return false;
    if (item.conflictId && conflict.conflictId) return item.conflictId === conflict.conflictId;
    return item.file === (conflict.rawPath || conflict.file);
  });
  if (!d) return false;
  const conflictSessions = (conflict.sessions || []).map((s) => s.sessionId).filter(Boolean);
  const dismissedSessions = new Set(Array.isArray(d.sessionIds) ? d.sessionIds : []);
  const latestAt = (conflict.sessions || []).reduce((m, s) => Math.max(m, s.at || 0), 0);
  if (dismissedSessions.size === 0 || conflictSessions.some((id) => !dismissedSessions.has(id))) {
    return false;
  }
  if (d.action === 'ignore') return true;
  const cutoff = Math.max(d.at || 0, d.latestConflictAt || 0);
  return latestAt <= cutoff;
}

function formatEvidenceOutcome(ev) {
  if (typeof ev?.exitCode === 'number' && Number.isFinite(ev.exitCode)) {
    return `exit ${ev.exitCode}`;
  }
  if (ev?.status === 'failed') return 'failed';
  if (ev?.status === 'passed') return 'passed';
  return 'status unknown';
}

function isTestEvidence(ev) {
  if (!ev || typeof ev !== 'object') return false;
  if (ev.counts && (Number.isInteger(ev.counts.passed) || Number.isInteger(ev.counts.failed))) return true;
  if (ev.checkKind === 'test') return true;
  if (ev.checkKind === 'check') return false;
  if (classifyCheckKind(String(ev.command || '')) === 'test') return true;
  return false;
}

function isFailedEvidence(ev) {
  if (!ev || typeof ev !== 'object') return false;
  if (ev.status === 'failed') return true;
  if (typeof ev.exitCode === 'number' && Number.isFinite(ev.exitCode) && ev.exitCode !== 0) return true;
  if (Number.isInteger(ev.counts?.failed) && ev.counts.failed > 0) return true;
  return false;
}

function collectBackfill({ projectId, sessionId, index, projects, repoRoots = [] }) {
  if (!projectId || projectId === UNASSIGNED_ID || !index) return [];
  const currentRec = sessionId ? index.get(sessionId) : null;
  const peers = [...index.values()]
    .filter((r) => r && !r.hidden && r.id !== sessionId && r.projectId === projectId)
    .sort((a, b) => (b.lastEventAt || b.updatedAt || 0) - (a.lastEventAt || a.updatedAt || 0));

  const out = [];
  let bestTest = null;
  let bestCheck = null;
  for (const peer of peers) {
    const peerAt = peer.lastEventAt || peer.updatedAt || 0;
    const title = sanitizeHandoffText(peer.eventTitle || peer.listTitle || peer.firstUserText || peer.id, { maxChars: 40, repoRoots });
    const evList = Array.isArray(peer.evidence) ? peer.evidence : [];
    for (const ev of evList) {
      if (!ev || typeof ev !== 'object' || ev.interesting === false) continue;
      const evAt = (typeof ev.at === 'number' && Number.isFinite(ev.at) && ev.at > 0) ? ev.at : peerAt;
      const evSummary = sanitizeHandoffText(ev.summary || ev.command || '', { maxChars: 110, repoRoots });
      if (!evSummary) continue;
      const entry = {
        kind: 'evidence',
        at: evAt,
        failed: isFailedEvidence(ev),
        text: `${title}: ${evSummary} (${formatEvidenceOutcome(ev)})`,
        sourceTag: 'recent-capture',
      };
      if (isTestEvidence(ev)) {
        if (!bestTest || evAt > bestTest.at) bestTest = entry;
      } else if (!bestCheck || evAt > bestCheck.at) {
        bestCheck = entry;
      }
    }
  }
  const bestEvidence = bestTest || bestCheck;
  if (bestEvidence) {
    out.push(bestEvidence);
    if (bestTest && bestCheck?.failed && bestCheck.at > bestTest.at) {
      out.push({
        kind: 'issue',
        at: bestCheck.at,
        text: bestCheck.text,
        sourceTag: bestCheck.sourceTag,
      });
    }
  }

  for (const peer of peers.slice(0, 3)) {
    const peerAt = peer.lastEventAt || peer.updatedAt || 0;
    const title = sanitizeHandoffText(peer.eventTitle || peer.listTitle || peer.firstUserText || peer.id, { maxChars: 40, repoRoots });
    if (!bestEvidence && peer.progress) {
      const prog = sanitizeHandoffText(peer.progress, { maxChars: 120, repoRoots });
      if (prog) {
        out.push({
          kind: 'progress',
          at: peerAt,
          text: `${title}: ${prog}`,
          sourceTag: 'recent-capture',
        });
      }
    }
    if (peer.state === 'error' || peer.state === 'failing' || peer.state === 'interrupted') {
      out.push({
        kind: 'issue',
        at: peerAt,
        text: `${title} ended with ${peer.state}`,
        sourceTag: 'session-state',
      });
    }
  }

  let bestCommit = projects?.get?.(projectId)?.lastCommit || currentRec?.lastCommit || null;
  for (const peer of peers) {
    if (peer.lastCommit && peer.lastCommit.at > (bestCommit?.at || 0)) {
      bestCommit = peer.lastCommit;
    }
  }
  if (bestCommit && Number.isFinite(bestCommit.at) && bestCommit.at > 0) {
    const subj = sanitizeHandoffText(bestCommit.subject || '', { maxChars: 90, repoRoots });
    out.push({
      kind: 'commit',
      at: bestCommit.at,
      text: subj ? `Recent commit: ${subj}` : 'Recent git commit',
      sourceTag: 'git-commit',
    });
  }
  return out;
}

function buildRelayBriefText({ relay, relayTitle, zh, effectiveMax, repoRoots }) {
  const clean = (val, max) => sanitizeHandoffText(stripInlineMarkdown(String(val ?? '')), { maxChars: max, repoRoots });
  const pushUnique = (target, seen, text, section, sourceTag) => {
    const s = clean(text, 300);
    if (!s) return;
    const key = s.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    target.push({ section, text: s, sourceTag, isBackfill: false });
  };

  const stageItems = [];
  const stageSeen = new Set();
  const stageSourceTag = relay.stageKind === 'model' ? 'relay-model' : (relay.stageKind === 'fold' ? 'strata-fold' : 'slate-recap');
  const todoSet = new Set(
    (Array.isArray(relay.todos) ? relay.todos : [])
      .map((td) => clean(td, 140).toLowerCase())
      .filter(Boolean),
  );
  if (relay.goal) {
    pushUnique(stageItems, stageSeen, relay.goal, 'stage', stageSourceTag);
  } else if (relay.stageText) {
    const cleanStage = clean(relay.stageText, 300);
    if (cleanStage && !todoSet.has(cleanStage.toLowerCase())) {
      pushUnique(stageItems, stageSeen, cleanStage, 'stage', stageSourceTag);
    }
  }
  for (const d of (Array.isArray(relay.done) ? relay.done : [])) {
    pushUnique(stageItems, stageSeen, d, 'stage', stageSourceTag);
  }
  for (const r of (Array.isArray(relay.recent) ? relay.recent : [])) {
    pushUnique(stageItems, stageSeen, r, 'stage', 'recent-turns');
  }

  const changeItems = [];
  const changeSeen = new Set();
  for (const f of (Array.isArray(relay.files) ? relay.files : [])) {
    pushUnique(changeItems, changeSeen, f, 'change', 'files');
  }
  for (const c of (Array.isArray(relay.checks) ? relay.checks : [])) {
    pushUnique(changeItems, changeSeen, c, 'change', 'checks');
  }

  const nextItems = [];
  const nextSeen = new Set();
  for (const td of (Array.isArray(relay.todos) ? relay.todos : [])) {
    pushUnique(nextItems, nextSeen, td, 'todo', 'todos');
  }
  for (const n of (Array.isArray(relay.next) ? relay.next : [])) {
    pushUnique(nextItems, nextSeen, n, 'todo', 'next');
  }

  const ruleItems = [];
  const ruleSeen = new Set();
  for (const m of (Array.isArray(relay.memories) ? relay.memories : [])) {
    pushUnique(ruleItems, ruleSeen, m, 'redline', 'rules');
  }

  if (stageItems.length === 0 && changeItems.length === 0 && nextItems.length === 0 && ruleItems.length === 0) {
    return null;
  }

  const titleDisplay = relayTitle || (zh ? '上一个对话' : 'previous chat');
  const header = zh
    ? `【接力自上一个对话：「${titleDisplay}」（背景交接，非当前用户输入）】\n请直接基于以下进度配合用户的新指示，无需复述这段交接内容。`
    : `[Handoff from previous chat: "${titleDisplay}" (background context, not from the user)]\nContinue from this progress based on the user's new request; no need to repeat this handoff.`;

  const headings = zh
    ? {
        stage: '## 上个对话做到哪了',
        change: '## 刚改过的文件与检查结果',
        next: '## 未完成待办与下一步',
        rule: '## 本项目约定',
      }
    : {
        stage: '## Where the previous chat left off',
        change: '## Files changed & recent checks',
        next: '## Open todos & next steps',
        rule: '## Project agreements',
      };

  const renderSections = (chosen) => {
    const blocks = [header];
    for (const [key, list] of [
      ['stage', chosen.stage],
      ['change', chosen.change],
      ['next', chosen.next],
      ['rule', chosen.rule],
    ]) {
      if (list.length === 0) continue;
      blocks.push(`${headings[key]}\n${list.map((it) => `- ${it.text}`).join('\n')}`);
    }
    return blocks.join('\n\n');
  };

  const chosen = { stage: [], change: [], next: [], rule: [] };
  const sectionChars = (key, list) => (list.length === 0 ? 0 : Array.from(`${headings[key]}\n${list.map((it) => `- ${it.text}`).join('\n')}`).length + 2);
  const reserveNext = nextItems.length > 0 && effectiveMax > 600
    ? Math.min(500, sectionChars('next', nextItems.slice(0, 3)))
    : 0;
  const reserveRule = ruleItems.length > 0 && effectiveMax > 600
    ? Math.min(600, sectionChars('rule', ruleItems.slice(0, 4)))
    : 0;

  const tryAdd = (key, it, limit) => {
    chosen[key].push(it);
    const len = Array.from(renderSections(chosen)).length;
    if (len <= limit) return true;
    chosen[key].pop();
    return false;
  };

  const preReserveCap = Math.max(Array.from(header).length + 40, effectiveMax - reserveNext - reserveRule);
  const overflowStage = [];
  const overflowChange = [];
  for (const it of stageItems) if (!tryAdd('stage', it, preReserveCap)) overflowStage.push(it);
  for (const it of changeItems) if (!tryAdd('change', it, preReserveCap)) overflowChange.push(it);
  for (const it of nextItems) tryAdd('next', it, effectiveMax);
  for (const it of ruleItems) tryAdd('rule', it, effectiveMax);
  for (const it of overflowStage) tryAdd('stage', it, effectiveMax);
  for (const it of overflowChange) tryAdd('change', it, effectiveMax);

  const includedItems = [...chosen.stage, ...chosen.change, ...chosen.next, ...chosen.rule];
  if (includedItems.length === 0) {
    const fallback = stageItems[0] || nextItems[0] || ruleItems[0] || changeItems[0];
    const secKey = stageItems[0] ? 'stage' : (nextItems[0] ? 'next' : (ruleItems[0] ? 'rule' : 'change'));
    const overhead = Array.from(`${header}\n\n${headings[secKey]}\n- `).length;
    const avail = effectiveMax - overhead;
    if (avail < 8) return null;
    const clipped = clampChars(fallback.text, avail);
    chosen[secKey].push({ ...fallback, text: clipped });
    includedItems.push({ ...fallback, text: clipped });
  }

  return {
    text: clampChars(renderSections(chosen), effectiveMax),
    includedItems,
  };
}

/**
 * Build a bounded silent first-turn handoff brief (`<= maxChars`, default `800` for ordinary
 * handoffs, `2400` for relay packs). Returns `null` when the project has nothing managed and no
 * prior captures to pass over.
 */
export function buildHandoffBrief({
  sessionId,
  session = null,
  projectId: explicitPid = null,
  cwd: explicitCwd = '',
  managedStore,
  identity,
  index,
  projects = null,
  nowMs = Date.now(),
  maxChars = undefined,
  relay = null,
}) {
  const cap = relay ? RELAY_MAX_CHARS : HANDOFF_MAX_CHARS;
  const requestedMax = maxChars === undefined ? cap : maxChars;
  const effectiveMax = Math.max(0, Math.min(cap, Math.floor(requestedMax)));
  if (effectiveMax < 60) return null;

  const rec = sessionId && index ? index.get(sessionId) : null;
  const cwd = explicitCwd || rec?.cwd || session?.cwd || '';
  let projectId = explicitPid || rec?.projectId || '';
  if ((!projectId || projectId === UNASSIGNED_ID) && identity?.peekIdentity) {
    const peeked = identity.peekIdentity({ session, sessionId, cwd });
    if (peeked?.projectId && peeked.projectId !== UNASSIGNED_ID) projectId = peeked.projectId;
  }
  if (!projectId || projectId === UNASSIGNED_ID) return null;

  const snap = managedStore?.getSnapshot?.({ projectId, cwd }) || null;
  const managed = Boolean(managedStore?.isManaged?.({ projectId, cwd }));
  // A relay pack is what the user asked to carry over, so it goes even when the project has no
  // Slate docs, memories or todos yet (for example only Strata folds).
  if (!managed && !relay) {
    return null;
  }
  const repoRoots = collectRepoRoots({ cwd, projectId, identity, snap, projects });
  const doc = snap?.doc || { spec: [], context: [], decision: [], progress: [] };
  const rules = uniqueActiveMemories(snap?.rules);

  const id = `ho_${createHash('sha256').update(`${projectId}:${sessionId}:${nowMs}`).digest('hex').slice(0, 12)}`;
  const sessionTitle = sanitizeHandoffText(rec?.eventTitle || rec?.listTitle || rec?.firstUserText || sessionId, { maxChars: 60, repoRoots });

  if (relay) {
    const relayTitle = sanitizeHandoffText(relay.fromTitle || '', { maxChars: 48, repoRoots });
    const sampleText = [
      rec?.firstUserText || '',
      relayTitle,
      relay.stageText || '',
      relay.goal || '',
      ...(Array.isArray(relay.done) ? relay.done : []),
      ...(Array.isArray(relay.recent) ? relay.recent : []),
      ...(Array.isArray(relay.memories) ? relay.memories : []),
      ...(Array.isArray(relay.todos) ? relay.todos : []),
      ...(Array.isArray(relay.next) ? relay.next : []),
    ].join(' ');
    const zh = hasCjk(sampleText) || (!/[A-Za-z]{2,}/.test(sampleText) && String(relay.locale || '').toLowerCase().startsWith('zh'));
    const built = buildRelayBriefText({ relay, relayTitle, zh, effectiveMax, repoRoots });
    if (!built) return null;
    const summaryTitle = relayTitle || (zh ? '上一个对话' : 'previous chat');
    return {
      id,
      projectId,
      sessionId,
      sessionTitle,
      relayFrom: relay.fromSessionId || '',
      at: nowMs,
      backfilled: false,
      backfillNote: '',
      synced: false,
      items: built.includedItems,
      text: built.text,
      notice: {
        role: 'user',
        id,
        content: [{ type: 'text', text: built.text }],
        source: {
          kind: NOTICE_SOURCE_KIND,
          form: NOTICE_FORM,
          purpose: 'relay',
          handoffId: id,
          summary: zh ? `已带上「${summaryTitle}」的进度` : `Carried over progress from "${summaryTitle}"`,
        },
      },
    };
  }

  const backfill = collectBackfill({ projectId, sessionId, index, projects, repoRoots });
  const dismissals = snap?.meta?.conflictDismissals || [];
  const conflicts = detectParallelFileConflicts(projectId, index, nowMs)
    .filter((c) => !isConflictDismissed(c, dismissals));

  const activeProgress = (doc.progress || []).filter((p) => p && p.status !== 'superseded');
  const activeDecisions = (doc.decision || []).filter((d) => d && d.status !== 'superseded');
  const activeSpecs = (doc.spec || []).filter((s) => s && s.status !== 'superseded');

  const latestProg = activeProgress[activeProgress.length - 1];
  const progressUpdatedAt = snap?.meta?.progressUpdatedAt || latestProg?.updatedAt || latestProg?.createdAt || 0;

  const newerCapture = backfill.some((b) => b.at > progressUpdatedAt);
  const docStale = activeProgress.length === 0 || !progressUpdatedAt || (nowMs - progressUpdatedAt > BACKFILL_STALE_MS);
  const hasStageBackfill = backfill.some((b) => b.kind === 'evidence' || b.kind === 'progress' || b.kind === 'commit');
  const needsBackfill = (docStale || newerCapture) && hasStageBackfill;

  const items = [];
  let specUsedAsStage = false;
  const folds = Array.isArray(snap?.folds) ? snap.folds : [];
  const latestFold = [...folds].reverse().find((f) => f && (f.summary || f.topic));
  const latestFoldAt = latestFold ? (latestFold.at || Date.parse(latestFold.createdAt || '') || 0) : 0;
  const newestBackfillAt = backfill.reduce((mx, b) => Math.max(mx, Number(b?.at) || 0), 0);

  // 1. Stage (prefer newer Strata fold summary for cross-session relay, else doc.progress / backfill)
  if (
    latestFold
    && (latestFold.summary || latestFold.topic)
    && latestFoldAt >= Math.max(latestProg ? progressUpdatedAt : 0, newestBackfillAt)
  ) {
    const foldText = sanitizeHandoffText(latestFold.summary || latestFold.topic, { maxChars: 180, repoRoots });
    if (foldText) {
      items.push({
        section: 'stage',
        text: foldText,
        sourceTag: 'strata-fold',
        isBackfill: false,
      });
    }
  } else if (latestProg && !needsBackfill) {
    items.push({
      section: 'stage',
      text: sanitizeHandoffText(latestProg.text, { maxChars: 180, repoRoots }),
      sourceTag: 'doc.progress',
      isBackfill: false,
    });
  } else if (needsBackfill) {
    const primary = backfill.find((b) => (b.kind === 'evidence' || b.kind === 'progress') && (docStale || b.at > progressUpdatedAt))
      || backfill.find((b) => b.kind === 'commit' && (docStale || b.at > progressUpdatedAt))
      || backfill.find((b) => b.kind === 'evidence' || b.kind === 'progress' || b.kind === 'commit');
    if (primary) {
      items.push({
        section: 'stage',
        text: sanitizeHandoffText(primary.text, { maxChars: 180, repoRoots }),
        sourceTag: primary.sourceTag,
        isBackfill: true,
      });
    }
    const commitBf = backfill.find((b) => b.kind === 'commit' && (docStale || b.at > progressUpdatedAt));
    if (commitBf && commitBf !== primary) {
      items.push({
        section: 'stage',
        text: sanitizeHandoffText(commitBf.text, { maxChars: 140, repoRoots }),
        sourceTag: commitBf.sourceTag,
        isBackfill: true,
      });
    }
    if (!primary && latestProg) {
      items.push({
        section: 'stage',
        text: sanitizeHandoffText(latestProg.text, { maxChars: 180, repoRoots }),
        sourceTag: 'doc.progress',
        isBackfill: false,
      });
    }
  } else if (activeSpecs.length > 0) {
    specUsedAsStage = true;
    items.push({
      section: 'stage',
      text: sanitizeHandoffText(activeSpecs[activeSpecs.length - 1].text, { maxChars: 160, repoRoots }),
      sourceTag: 'doc.spec',
      isBackfill: false,
    });
  }

  // 2. Project specs, agreed decisions & active rules
  if (!specUsedAsStage && activeSpecs.length > 0) {
    for (const sp of activeSpecs.slice(-2)) {
      items.push({
        section: 'redline',
        text: sanitizeHandoffText(sp.text, { maxChars: 150, repoRoots }),
        sourceTag: 'doc.spec',
        isBackfill: false,
      });
    }
  }
  for (const dec of activeDecisions.slice(-2)) {
    items.push({
      section: 'redline',
      text: sanitizeHandoffText(dec.text, { maxChars: 150, repoRoots }),
      sourceTag: 'doc.decision',
      isBackfill: false,
    });
  }
  for (const rule of rules.slice(-2)) {
    items.push({
      section: 'redline',
      text: sanitizeHandoffText(rule.text, { maxChars: 140, repoRoots }),
      sourceTag: 'rules',
      isBackfill: false,
    });
  }

  // 3. Open issues & parallel conflicts
  for (const conflict of conflicts.slice(0, 2)) {
    items.push({
      section: 'issue',
      text: `Parallel edits on ${conflict.file} (${conflict.sessions.map((s) => s.title).join(' vs ')})`,
      sourceTag: 'parallel-diff',
      isBackfill: true,
    });
  }
  const issueItem = backfill.find((b) => b.kind === 'issue');
  if (issueItem) {
    items.push({
      section: 'issue',
      text: sanitizeHandoffText(issueItem.text, { maxChars: 150, repoRoots }),
      sourceTag: issueItem.sourceTag,
      isBackfill: true,
    });
  }

  // 4. Incomplete todos (!done, up to 5 most recent; reserved budget so prior rules never crowd them out)
  const todosRaw = Array.isArray(snap?.todos) ? snap.todos : [];
  const openTodos = todosRaw
    .filter((td) => td && !td.done && typeof td.text === 'string' && td.text.trim())
    .slice(-5);
  const todoItems = [];
  for (const td of openTodos) {
    const cleanTodo = sanitizeHandoffText(td.text, { maxChars: 120, repoRoots });
    if (cleanTodo) {
      todoItems.push({
        section: 'todo',
        text: cleanTodo,
        sourceTag: 'todos',
        isBackfill: false,
      });
    }
  }

  if (items.length === 0 && todoItems.length === 0) return null;

  const sampleText = `${rec?.firstUserText || ''} ${items.map((i) => i.text).join(' ')} ${todoItems.map((i) => i.text).join(' ')}`;
  const zh = hasCjk(sampleText);
  const lang = zh ? 'zh' : 'en';
  const labels = zh
    ? { stage: '当前阶段', redline: '定死约定', issue: '未决与冲突', todo: '待办事项' }
    : { stage: 'Current stage', redline: 'Agreed rules', issue: 'Open & conflicts', todo: 'Todos' };

  const header = HANDOFF_DECLARATION[lang];
  const lines = [header];
  const includedItems = [];
  const formatLine = (it) => {
    const cleanItemText = it.text;
    return {
      cleanItemText,
      line: `- [${labels[it.section]}] ${cleanItemText}`,
    };
  };

  // Reserve space for open todos so earlier sections cannot crowd them out of the 800-char brief.
  const todoReservedBudget = todoItems.length > 0 && effectiveMax > 260
    ? Math.min(260, Math.max(96, todoItems.slice(0, 2).reduce((acc, it) => acc + Array.from(formatLine(it).line).length + 1, 0)))
    : 0;
  const preTodoCap = Math.max(Array.from(header).length + 24, effectiveMax - todoReservedBudget);

  const overflowPrior = [];
  for (const it of items) {
    const { cleanItemText, line } = formatLine(it);
    const candidate = `${lines.join('\n')}\n${line}`;
    if (Array.from(candidate).length > preTodoCap) {
      overflowPrior.push(it);
      continue;
    }
    lines.push(line);
    includedItems.push({ ...it, text: cleanItemText });
  }
  for (const it of todoItems) {
    const { cleanItemText, line } = formatLine(it);
    const candidate = `${lines.join('\n')}\n${line}`;
    if (Array.from(candidate).length > effectiveMax) {
      // If a single todo plus header/existing items barely exceeds effectiveMax, clamp its text if >= 16 chars fit.
      const usedLen = Array.from(lines.join('\n')).length + 1;
      const prefix = `- [${labels.todo}] `;
      const avail = effectiveMax - usedLen - Array.from(prefix).length;
      if (avail >= 16) {
        const clamped = clampChars(cleanItemText, avail);
        lines.push(`${prefix}${clamped}`);
        includedItems.push({ ...it, text: clamped });
      }
      continue;
    }
    lines.push(line);
    includedItems.push({ ...it, text: cleanItemText });
  }
  for (const it of overflowPrior) {
    const { cleanItemText, line } = formatLine(it);
    const candidate = `${lines.join('\n')}\n${line}`;
    if (Array.from(candidate).length > effectiveMax) continue;
    lines.push(line);
    includedItems.push({ ...it, text: cleanItemText });
  }
  if (includedItems.length === 0) {
    const firstPool = items.length > 0 ? items : todoItems;
    const first = { ...firstPool[0] };
    const avail = effectiveMax - Array.from(header).length - 1;
    if (avail < 12) return null;
    const prefix = `- [${labels[first.section]}] `;
    const textAvail = avail - Array.from(prefix).length;
    if (textAvail >= 4) {
      const sentText = clampChars(first.text, textAvail);
      lines.push(`${prefix}${sentText}`);
      includedItems.push({ ...first, text: sentText });
    } else {
      const sentLine = clampChars(`${prefix}${first.text}`, avail);
      lines.push(sentLine);
      const sentText = sentLine.slice(prefix.length);
      includedItems.push({ ...first, text: sentText });
    }
  }
  const text = clampChars(lines.join('\n'), effectiveMax);
  const backfilled = includedItems.some((i) => i.isBackfill);

  return {
    id,
    projectId,
    sessionId,
    sessionTitle,
    at: nowMs,
    backfilled,
    backfillNote: backfilled ? (zh ? '文档落后，已自动附带最近捕捉进度与测试证据' : 'Backfilled from recent captures') : '',
    synced: false,
    items: includedItems,
    text,
    notice: {
      role: 'user',
      id,
      content: [{ type: 'text', text }],
      source: {
        kind: NOTICE_SOURCE_KIND,
        form: NOTICE_FORM,
        purpose: 'handoff',
        handoffId: id,
        summary: zh
          ? (backfilled ? '新对话首轮交接（含自动补齐）' : '新对话首轮交接')
          : (backfilled ? 'First-turn project handoff (backfilled)' : 'First-turn project handoff'),
      },
    },
  };
}

function countRealUserTurns(session, messages, rec) {
  const fromArgs = Array.isArray(messages) ? messages : null;
  const fromSession = !fromArgs && typeof session?.deriveMessages === 'function'
    ? (() => { try { return session.deriveMessages(); } catch { return null; } })()
    : (!fromArgs && Array.isArray(session?.messages) ? session.messages : null);
  const msgs = fromArgs || fromSession;
  if (Array.isArray(msgs)) {
    const count = msgs.filter((m) => m && m.role === 'user' && !(m.source && typeof m.source === 'object' && m.source.form === 'notice')).length;
    if (count > 0) return count;
  }
  return Math.max(1, Number(rec?.turn) || 1);
}

const isRelayNotice = (m) => m?.source?.kind === NOTICE_SOURCE_KIND && m.source.purpose === 'relay';

/** The whole conversation, or null when it is not at hand. DSH builds it anew each time: not for every step. */
function historyOf(session) {
  try {
    const all = typeof session?.deriveMessages === 'function' ? session.deriveMessages() : session?.messages;
    return Array.isArray(all) ? all : null;
  } catch {
    return null;
  }
}

/** Whether a loaded chat already holds the progress it was to carry; null when its history is not at hand. */
export function relayInHistory(session) {
  return historyOf(session)?.some(isRelayNotice) ?? null;
}

/**
 * Stateful first-turn handoff planner called inside `deliver.js` pre-step.
 * Injects at most once per session and retries within the same user turn when yielding for another plugin notice.
 */
export function createHandoffPlanner(deps) {
  const { managedStore, identity, index, projects = null, getSettings } = deps;
  const now = typeof deps.now === 'function' ? deps.now : Date.now;
  const onHandoff = typeof deps.onHandoff === 'function' ? deps.onHandoff : null;
  const isReady = typeof deps.isReady === 'function' ? deps.isReady : () => true;
  const getRelay = typeof deps.getRelay === 'function' ? deps.getRelay : () => null;
  /** The chat was started with a pack that expired or cannot be read: the overlay says so. */
  const isRelayGone = typeof deps.isRelayGone === 'function' ? deps.isRelayGone : () => false;
  /** The chat's pack went out, from this process or another one. */
  const isRelayDelivered = typeof deps.isRelayDelivered === 'function' ? deps.isRelayDelivered : () => false;
  /** Takes the pack for this process; false when another one is sending it. */
  const claimRelay = typeof deps.claimRelay === 'function' ? deps.claimRelay : () => true;
  /**
   * Settled session ids: 'relay' once their pack went out, else 'ordinary'. An ordinary one is still
   * asked for a pack: another process may have written it after this one took the first turn.
   */
  const settled = new Map();
  /** Chats whose pack is gone and whose history does not hold it: read once, as nothing will add it. */
  const goneChecked = new Set();
  /** Session ids that began turn 1 and yielded for another plugin notice; retried on same user turn. */
  const pendingYielded = new Map();

  function markSettled(sid, as = 'ordinary') {
    pendingYielded.delete(sid);
    settled.set(sid, as);
    while (settled.size > ATTEMPTED_SESSION_CAP) {
      settled.delete(settled.keys().next().value);
    }
  }

  function tell(hook, ...args) {
    try {
      hook?.(...args);
    } catch {
      // Never break pre-step delivery.
    }
  }

  return function planStepHandoff(sid, session, messages, stepOpts = {}) {
    if (!sid || settled.get(sid) === 'relay') return null;
    if (!isReady()) return null;
    const relay = getRelay(sid) || null;
    if (!relay && settled.has(sid)) return null;
    const list = Array.isArray(messages) ? messages : [];
    const gone = !relay && isRelayGone(sid);
    // Already in the conversation, whatever was or was not written down about it: DSH may have
    // quit before the delivery was saved, and the pack may have expired since. The whole history
    // is read only for a chat that has a pack or a marker.
    let carried = list.some(isRelayNotice);
    if (!carried && (relay || (gone && !goneChecked.has(sid)))) {
      const inHistory = relayInHistory(session);
      carried = inHistory === true;
      if (gone && inHistory === false) {
        goneChecked.add(sid);
        while (goneChecked.size > ATTEMPTED_SESSION_CAP) goneChecked.delete(goneChecked.values().next().value);
      }
    }
    if (carried) {
      markSettled(sid, 'relay');
      tell(deps.onRelayAlreadyCarried, sid);
      return null;
    }
    // The automatic handoff never quietly stands in for progress the user asked to carry.
    if (gone) {
      tell(deps.onGoneRelayTurn, sid);
      return null;
    }
    // Nor does it come on top of progress another process carried.
    if (!relay && isRelayDelivered(sid)) {
      markSettled(sid, 'relay');
      return null;
    }
    // The user's own "New chat with progress" click outranks the automatic-handoff switch.
    const rawSettings = getSettings?.();
    const handoffEnabled = typeof rawSettings?.handoffEnabled === 'boolean'
      ? rawSettings.handoffEnabled
      : DEFAULT_SETTINGS.handoffEnabled;
    if (!handoffEnabled && !relay) return null;
    const rec = index ? index.get(sid) : null;
    const userTurns = countRealUserTurns(session, list, rec);
    const prevPending = pendingYielded.get(sid);

    // A pack waits until it has gone out: no first-turn limit, any later step may carry it.
    if (!relay && !prevPending) {
      // One read for both questions. No automatic handoff on top of progress already carried, even
      // when its record is gone.
      const history = Number(rec?.turn) > 1 ? null : historyOf(session);
      if (history?.some(isRelayNotice) || !isFirstTurnSession({ messages: history }, rec)) {
        markSettled(sid);
        return null;
      }
      pendingYielded.set(sid, { userTurns });
      while (pendingYielded.size > ATTEMPTED_SESSION_CAP) {
        pendingYielded.delete(pendingYielded.keys().next().value);
      }
    } else if (!relay && userTurns > prevPending.userTurns) {
      markSettled(sid);
      return null;
    }

    let hasExistingSlateNotice;
    if (typeof stepOpts?.hasSlateNotice === 'boolean') {
      hasExistingSlateNotice = stepOpts.hasSlateNotice;
    } else {
      let lastStepBoundary = -1;
      for (let i = list.length - 1; i >= 0; i -= 1) {
        const m = list[i];
        const isNotice = m?.source && typeof m.source === 'object' && m.source.form === 'notice';
        if (m && !isNotice && (m.role === 'assistant' || m.role === 'user')) {
          lastStepBoundary = i;
          break;
        }
      }
      hasExistingSlateNotice = list.slice(lastStepBoundary + 1)
        .some((m) => m?.source?.kind === NOTICE_SOURCE_KIND && m?.source?.form === NOTICE_FORM);
    }
    if (stepOpts?.hasOtherNotice || hasExistingSlateNotice) {
      return null;
    }

    const cap = relay ? RELAY_MAX_CHARS : HANDOFF_MAX_CHARS;
    const requestedMax = relay && Number.isFinite(stepOpts?.relayMaxChars)
      ? stepOpts.relayMaxChars
      : stepOpts?.maxChars;
    const maxChars = Number.isFinite(requestedMax)
      ? Math.min(cap, requestedMax)
      : cap;
    if (maxChars < 60) {
      return null;
    }

    let resolvedPid = rec?.projectId || '';
    if ((!resolvedPid || resolvedPid === UNASSIGNED_ID) && identity?.peekIdentity) {
      const peeked = identity.peekIdentity({ session, sessionId: sid, cwd: rec?.cwd || session?.cwd || '' });
      if (peeked?.projectId && peeked.projectId !== UNASSIGNED_ID) resolvedPid = peeked.projectId;
    }
    if (resolvedPid && managedStore?.hasLoadFailure?.(resolvedPid)) {
      return null;
    }

    const brief = buildHandoffBrief({
      sessionId: sid,
      session,
      ...(relay?.projectId ? { projectId: relay.projectId } : {}),
      managedStore,
      identity,
      index,
      projects,
      nowMs: now(),
      maxChars,
      relay,
    });
    // A pack that could not be built this time is tried again at the next step.
    if (!brief) {
      if (!relay) markSettled(sid);
      return null;
    }
    // Another process is sending it this moment: the next step sees whether it did.
    if (relay && !claimRelay(sid)) return null;
    markSettled(sid, relay ? 'relay' : 'ordinary');

    if (onHandoff) {
      try {
        onHandoff(brief, relay);
      } catch {
        // Never break pre-step delivery.
      }
    }
    return brief.notice;
  };
}

/**
 * Mild pre-step notice when repository docs were edited outside Slate (M2).
 * Fires at most once per `(sessionId, edit-hash-signature)`, respects TURN_NOTICE_MAX_CHARS,
 * performs zero LLM calls, and yields when another notice already occupies the turn.
 */
export function createExternalEditNoticePlanner(deps) {
  const { managedStore, identity, index } = deps;
  /** @type {Map<string, Set<string>>} */
  const announcedBySession = new Map();

  return function planExternalEditNotice(sid, session, messages, stepOpts = {}) {
    if (!sid) return null;
    if (stepOpts?.hasOtherNotice || stepOpts?.hasSlateNotice) return null;
    const maxChars = Number.isFinite(stepOpts?.maxChars)
      ? Math.min(HANDOFF_MAX_CHARS, stepOpts.maxChars)
      : HANDOFF_MAX_CHARS;
    if (maxChars < 80) return null;

    const list = Array.isArray(messages) ? messages : [];
    let lastStepBoundary = -1;
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const m = list[i];
      const isNotice = m?.source && typeof m.source === 'object' && m.source.form === 'notice';
      if (m && !isNotice && (m.role === 'assistant' || m.role === 'user')) {
        lastStepBoundary = i;
        break;
      }
    }
    const currentStepNotices = list.slice(lastStepBoundary + 1);
    if (currentStepNotices.some((m) => m?.source?.form === 'notice')) return null;

    const rec = index ? index.get(sid) : null;
    let projectId = rec?.projectId && rec.projectId !== UNASSIGNED_ID ? rec.projectId : '';
    const cwd = rec?.cwd || session?.cwd || '';
    if ((!projectId || projectId === UNASSIGNED_ID) && identity?.peekIdentity) {
      const peeked = identity.peekIdentity({ session, sessionId: sid, cwd });
      if (peeked?.projectId && peeked.projectId !== UNASSIGNED_ID) projectId = peeked.projectId;
    }
    const snap = managedStore?.getSnapshot?.({ projectId: projectId || undefined, cwd: cwd || undefined });
    const resolvedPid = snap?.projectId || projectId || '';
    if (resolvedPid && managedStore?.isNoticeSuppressed?.(resolvedPid, { reason: 'external-edit', kind: 'reminder' })) {
      return null;
    }
    const extList = Array.isArray(snap?.externalEdits) ? snap.externalEdits : [];
    if (extList.length === 0) return null;

    const sig = extList
      .map((e) => `${e.relPath}:${e.currentHashPrefix || e.kind || 'mod'}`)
      .sort()
      .join('|');
    let seen = announcedBySession.get(sid);
    if (seen && seen.has(sig)) return null;
    if (!seen) {
      seen = new Set();
      announcedBySession.set(sid, seen);
      while (announcedBySession.size > ATTEMPTED_SESSION_CAP) {
        announcedBySession.delete(announcedBySession.keys().next().value);
      }
    }
    seen.add(sig);

    const filesPreview = extList
      .slice(0, 4)
      .map((e) => sanitizeExportText(e.relPath, 60))
      .filter(Boolean)
      .join(', ');
    const extraCount = extList.length > 4 ? ` (+${extList.length - 4})` : '';
    const lang = /[\u4e00-\u9fff]/.test(String(list.findLast?.((m) => m?.role === 'user')?.content?.[0]?.text || ''))
      ? 'zh'
      : 'en';
    const rawText = lang === 'zh'
      ? `提示：以下项目文档在外部有直接修改，尚未重新核对：${filesPreview}${extraCount}。如需编辑，请先重读对应文件。`
      : `Note: repo docs changed outside Slate (${filesPreview}${extraCount}). Re-read affected files before editing.`;
    const text = sanitizeExportText(rawText, maxChars);
    const id = `ext_${createHash('sha256').update(`${sid}:${sig}`).digest('hex').slice(0, 10)}`;

    return {
      role: 'user',
      id,
      content: [{ type: 'text', text }],
      source: {
        kind: NOTICE_SOURCE_KIND,
        form: NOTICE_FORM,
        purpose: 'external-edit',
        reason: 'external-edit',
        files: extList.slice(0, 4).map((e) => e.relPath),
      },
    };
  };
}

const RULE_STOPWORDS = new Set([
  'that', 'this', 'with', 'from', 'have', 'will', 'your', 'about', 'into', 'when', 'then',
  'before', 'after', 'please', 'should', 'could', 'would', 'make', 'sure', 'code', 'file',
]);

function extractRuleMatchTokens(text) {
  const tokens = new Set();
  const raw = String(text ?? '').toLowerCase();
  for (const m of raw.matchAll(/[a-z0-9_-]{4,}/g)) {
    if (!RULE_STOPWORDS.has(m[0])) tokens.add(m[0]);
  }
  for (const m of raw.matchAll(/[\u4e00-\u9fff]{2,}/g)) {
    const seq = m[0];
    if (seq.length <= 4) {
      tokens.add(seq);
    } else {
      for (let i = 0; i <= seq.length - 2; i += 1) {
        tokens.add(seq.slice(i, i + 2));
      }
    }
  }
  return tokens;
}

/**
 * Active project memories, one per normalized text (`ledgerMemoryId`): a memory written by the
 * former correction learner and the same line from 边聊边记 reach the AI once.
 */
export function uniqueActiveMemories(rules) {
  const seen = new Set();
  const out = [];
  for (const r of Array.isArray(rules) ? rules : []) {
    if (!r || r.active === false || typeof r.text !== 'string' || !r.text.trim()) continue;
    const key = ledgerMemoryId(r.text);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}

function noticeTextKey(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
}

// How notices write one entry: `- [label] text` (or legacy `(source)`) in a handoff,
// `- text` in a relay section, `- label：text（原：…）` in a cross-chat sync, `label：text` in a rule reminder.
const HANDOFF_ENTRY_RE = /^- \[[^\]]*\] (.*?)(?: \([\w.-]+\))?$/;
const LABELLED_ENTRY_RE = /^(?:- )?(?:新约定|改为|项目规则提示|New agreement|Changed to|Project rule note)(?:：|: ?)(.*)$/i;
const REPLACED_TAIL_RE = /(?:（原：.*）| \(was: .*\))$/;

/** The entries of every Slate / plugin notice already in the conversation (handoff, relay, cross-sync, …). */
function deliveredNoticeEntries(messages = []) {
  const parts = [];
  for (const m of messages) {
    if (!m || !(m.source && typeof m.source === 'object' && m.source.form === 'notice')) continue;
    const c = m.content;
    if (typeof c === 'string') parts.push(c);
    else if (Array.isArray(c)) {
      for (const p of c) if (p && p.type === 'text' && typeof p.text === 'string') parts.push(p.text);
    }
  }
  const out = new Set();
  for (const raw of parts.join('\n').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const labelled = LABELLED_ENTRY_RE.exec(line);
    const handoffMatch = HANDOFF_ENTRY_RE.exec(line);
    const entry = handoffMatch?.[1] ?? (labelled ? labelled[1].replace(REPLACED_TAIL_RE, '') : line.replace(/^- (?:\[[ xX]\] )?/, ''));
    if (entry) out.add(noticeTextKey(stripInlineMarkdown(entry)));
  }
  return out;
}

/** True when a notice in this conversation already carried the memory's whole text, not only how it begins. */
function memoryAlreadyDelivered(rule, delivered, repoRoots = []) {
  const candidates = [
    sanitizeExportText(rule.text),
    sanitizeHandoffText(rule.text, { repoRoots }),
    stripInlineMarkdown(rule.text),
  ];
  return candidates.some((text) => text && delivered.has(noticeTextKey(stripInlineMarkdown(text))));
}

function lastRealUserText(messages = []) {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (!m || m.role !== 'user') continue;
    if (m.source && typeof m.source === 'object' && m.source.form === 'notice') continue;
    const c = m.content;
    if (typeof c === 'string') return c;
    if (Array.isArray(c)) {
      return c.filter((p) => p && p.type === 'text' && typeof p.text === 'string').map((p) => p.text).join('\n');
    }
  }
  return '';
}

function realUserTurnCount(messages = []) {
  let count = 0;
  for (const m of messages) {
    if (m && m.role === 'user' && !(m.source && typeof m.source === 'object' && m.source.form === 'notice')) {
      count += 1;
    }
  }
  return count;
}

/**
 * M3 gentle silent project-memory reminder planner (边聊边记 memories, including those the former
 * correction learner wrote). Runs only in pre-step when no other notice is present, never repeats a
 * memory an earlier notice in the same chat already carried, skips muted rules via
 * `managedStore.isNoticeSuppressed`, caps output at 800 chars, and performs zero LLM calls.
 */
export function createRuleNoticePlanner(deps) {
  const { managedStore, identity, index, now = Date.now, onRuleNotice } = deps || {};
  /** @type {Set<string>} `${sessionId}::${ruleId}::<text>`: a reworded rule is sent again */
  const sentBySessionRule = new Set();
  const sentKey = (sid, rule) => `${sid}::${rule.id}::${createHash('sha256').update(noticeTextKey(rule.text)).digest('hex').slice(0, 12)}`;

  return function planRuleNotice(sid, session, messages, stepOpts = {}) {
    if (!sid) return null;
    if (stepOpts?.hasOtherNotice || stepOpts?.hasSlateNotice) return null;
    const maxChars = Number.isFinite(stepOpts?.maxChars)
      ? Math.min(HANDOFF_MAX_CHARS, stepOpts.maxChars)
      : HANDOFF_MAX_CHARS;
    if (maxChars < 80) return null;

    const list = Array.isArray(messages) ? messages : [];
    // Wait until turn 2+ so turn 1 stays dedicated to first-turn handoff.
    if (realUserTurnCount(list) < 2) return null;

    let lastStepBoundary = -1;
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const m = list[i];
      const isNotice = m?.source && typeof m.source === 'object' && m.source.form === 'notice';
      if (m && !isNotice && (m.role === 'assistant' || m.role === 'user')) {
        lastStepBoundary = i;
        break;
      }
    }
    if (list.slice(lastStepBoundary + 1).some((m) => m?.source?.form === 'notice')) return null;

    const rec = index ? index.get(sid) : null;
    let projectId = rec?.projectId && rec.projectId !== UNASSIGNED_ID ? rec.projectId : '';
    const cwd = rec?.cwd || session?.cwd || '';
    if ((!projectId || projectId === UNASSIGNED_ID) && identity?.peekIdentity) {
      const peeked = identity.peekIdentity({ session, sessionId: sid, cwd });
      if (peeked?.projectId && peeked.projectId !== UNASSIGNED_ID) projectId = peeked.projectId;
    }
    const snap = managedStore?.getSnapshot?.({ projectId: projectId || undefined, cwd: cwd || undefined });
    const resolvedPid = snap?.projectId || projectId || '';
    if (!resolvedPid || !managedStore?.isManaged?.(resolvedPid)) return null;

    const repoRoots = collectRepoRoots({ cwd, projectId: resolvedPid, identity, snap });
    const activeRules = uniqueActiveMemories(snap?.rules);
    if (activeRules.length === 0) return null;
    // A memory the first-turn handoff, a relay pack or a cross-chat sync already carried in this
    // conversation is not sent again.
    const delivered = deliveredNoticeEntries(list);

    const userText = lastRealUserText(list);
    if (!userText) return null;
    const userLower = userText.toLowerCase();

    let matchedRule = null;
    for (const r of activeRules) {
      if (sentBySessionRule.has(sentKey(sid, r))) continue;
      if (memoryAlreadyDelivered(r, delivered, repoRoots)) {
        sentBySessionRule.add(sentKey(sid, r));
        continue;
      }
      if (managedStore.isNoticeSuppressed?.(resolvedPid, {
        ruleId: r.id,
        reason: 'project-rule-reminder',
        summary: r.text,
        kind: 'reminder',
      })) {
        continue;
      }
      const ruleTokens = extractRuleMatchTokens(r.text);
      let hits = 0;
      for (const tok of ruleTokens) {
        if (userLower.includes(tok)) hits += 1;
      }
      if (hits > 0) {
        matchedRule = r;
        break;
      }
    }
    if (!matchedRule) return null;

    sentBySessionRule.add(sentKey(sid, matchedRule));
    while (sentBySessionRule.size > ATTEMPTED_SESSION_CAP * 2) {
      sentBySessionRule.delete(sentBySessionRule.keys().next().value);
    }

    const lang = /[\u4e00-\u9fff]/.test(userText) ? 'zh' : 'en';
    const cleanRule = sanitizeExportText(matchedRule.text, Math.max(40, maxChars - 60));
    const rawText = lang === 'zh'
      ? `项目规则提示：${cleanRule}`
      : `Project rule note: ${cleanRule}`;
    const text = sanitizeExportText(rawText, maxChars);
    const id = `rule_rem_${createHash('sha256').update(`${sid}:${matchedRule.id}`).digest('hex').slice(0, 10)}`;
    const summary = sanitizeExportText(matchedRule.text, 120);
    const notice = {
      role: 'user',
      id,
      content: [{ type: 'text', text }],
      source: {
        kind: NOTICE_SOURCE_KIND,
        form: NOTICE_FORM,
        purpose: 'rule-reminder',
        reason: 'project-rule-reminder',
        ruleId: matchedRule.id,
        summary,
      },
    };
    if (typeof onRuleNotice === 'function') {
      try {
        onRuleNotice({
          id,
          projectId: resolvedPid,
          sessionId: sid,
          ruleId: matchedRule.id,
          summary,
          text,
          at: now(),
        });
      } catch {
        // Never block pre-step notice delivery.
      }
    }
    return notice;
  };
}

/**
 * M3 background relay handoff preparer driven by `strataBudget` v2 `lines()` (`readRelay`).
 * Stages a compact handoff summary before Strata compaction hits, performing zero LLM calls.
 */
export function createRelayHandoffStager({ ctx, managedStore, identity, index, projects, now = Date.now, onPrepared } = {}) {
  /** @type {Map<string, number>} */
  const stagedAtBySession = new Map();

  return async function maybeStageRelayHandoff(session) {
    const sid = session?.id;
    if (!sid || !managedStore) return { staged: false, reason: 'missing-session' };
    const relay = readRelay(ctx, session);
    if (!relay || relay.ratio < relay.line) {
      return { staged: false, reason: 'below-line', relay };
    }
    const t = now();
    const prevAt = stagedAtBySession.get(sid) || 0;
    if (t - prevAt < 5 * 60 * 1000) {
      return { staged: false, reason: 'recently-staged', relay };
    }

    const rec = index ? index.get(sid) : null;
    let projectId = rec?.projectId && rec.projectId !== UNASSIGNED_ID ? rec.projectId : '';
    const cwd = rec?.cwd || session?.cwd || '';
    if ((!projectId || projectId === UNASSIGNED_ID) && identity?.peekIdentity) {
      const peeked = identity.peekIdentity({ session, sessionId: sid, cwd });
      if (peeked?.projectId && peeked.projectId !== UNASSIGNED_ID) projectId = peeked.projectId;
    }
    if (!projectId || !managedStore.isManaged?.(projectId)) {
      return { staged: false, reason: 'unmanaged', relay };
    }
    stagedAtBySession.set(sid, t);
    while (stagedAtBySession.size > ATTEMPTED_SESSION_CAP) {
      stagedAtBySession.delete(stagedAtBySession.keys().next().value);
    }

    const brief = buildHandoffBrief({
      sessionId: sid,
      session,
      managedStore,
      identity,
      index,
      projects,
      nowMs: t,
      maxChars: HANDOFF_MAX_CHARS,
    });
    if (!brief) {
      return { staged: false, reason: 'empty-brief', relay };
    }
    await managedStore.appendHandoff(brief.projectId, {
      id: `relay_${brief.id}`,
      sessionId: sid,
      sessionTitle: brief.sessionTitle,
      at: t,
      backfilled: Boolean(brief.backfilled),
      backfillNote: brief.backfillNote,
      relayPrepared: true,
      relayRatio: relay.ratio,
      relayLine: relay.line,
      synced: false,
      items: brief.items,
    });
    if (typeof onPrepared === 'function') {
      try {
        onPrepared({ projectId: brief.projectId, sessionId: sid, relay, handoffId: `relay_${brief.id}` });
      } catch {
        // Ignore callback failure.
      }
    }
    return { staged: true, projectId: brief.projectId, handoffId: `relay_${brief.id}`, relay };
  };
}
