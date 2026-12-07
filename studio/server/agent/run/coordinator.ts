import type {
  AgentRun,
  AgentRunSnapshot,
  ChatAttachment,
  AgentRunStatus,
  AgentSessionInfo,
  AgentSubmitResult,
  ChatInfo,
  ChatList,
  ChatStatus,
  ConversationInfo,
  QueuedMessage,
} from '../../../shared/contracts/agent'
import type { Notify } from '../../api/http'
import type { StoredChat } from '../chats'
import type { AgentWorkspace } from '../workspace'

import { closingRefusal } from '../../launch/closing'
import { UnreadableState } from '../../state/state-file'
import {
  deleteAttachment,
  deleteChatAttachments,
  readAttachment,
  resolveAttachments,
  saveAttachment,
} from '../attachments'
import {
  activeChat,
  chatInfo,
  chatQueue,
  clearChatHandoff,
  clearChatSession,
  createChat,
  deleteChat,
  editQueuedMessage,
  enqueueChatMessage,
  ensureChats,
  forkChat,
  markHandoffDelivered,
  MAX_QUEUED_MESSAGES,
  moveQueuedMessage,
  peekActiveChat,
  pendingHandoff,
  renameChat,
  requeueChatMessage,
  resolveChat,
  setActiveChat,
  setChatOrder,
  setChatEffort,
  setChatFastMode,
  setChatModel,
  setChatSession,
  takeQueuedMessage,
  titleChatFromMessage,
  type ChatSeed,
  unreadableChatFiles,
} from '../chats'
import { inspectHarnessHealth, lastKnownPresence } from '../harness/adapter'
import { getHarnessById, hasHarness } from '../harness/registry'
import { getHarness, getHarnessSelection } from '../harness/selection'
import { emitStudioEvent } from '../notify'
import { summarizeChatTranscript } from '../transfer'
import { agentWorkspace, domainOrigin, domainRelativePath, findDomain } from '../workspace'
import { completeRun } from './completion'
import {
  attachCancellation,
  cancelActiveRun,
  currentRun,
  forgetChat,
  hydrateRun,
  isRunActive,
  releasePreparation,
  reserveRun,
  setCurrentRun,
  waitUntilIdle,
} from './live-state'
import { awaitingThreadIds, prepareRun, type PreparedRun, type SubmitOpts } from './preparation'
import { readToolCall } from './tool-calls'
import { deleteChatRuns, persistRun, readChatTranscript, readRunHistory } from './transcript'

export type ChatResult<T> = { ok: true; value: T } | { ok: false; error: string }

/** The agent everything falls back on — the starred model's; see harness/selection. */
function defaultHarness(): string {
  return getHarness().id
}

/** What a chat opened now records about where it was opened. */
function seedOf(workspace: AgentWorkspace): ChatSeed {
  return { workspace: workspace.root, origins: workspace.domains.map(domainOrigin) }
}

/**
 * What a new tab opens with: the tab you are in, unless something outranks it.
 *
 * A new tab continues the work in front of you: same agent, same model, same
 * reasoning level, same speed. Only a `--harness` lock names the agent outright,
 * and an agent this machine is known not to have cannot be continued: both open
 * on the selection instead. The star still decides where the FIRST tab starts,
 * and what every tab left unpinned runs.
 *
 * The model belongs to its agent, so it crosses over only when the agent does;
 * the effort and speed are about the work, not the agent, so they always follow,
 * exactly as they do when a conversation is forked.
 */
function newChatDefaults(
  workspace: AgentWorkspace,
  requested?: string,
): Pick<StoredChat, 'harness' | 'model' | 'effort' | 'fastMode'> {
  const selection = getHarnessSelection()
  const current = peekActiveChat(workspace.stateRoot, workspace.uiRoot)
  const continuable =
    current && !selection.locked && lastKnownPresence(current.harness) !== false
      ? current.harness
      : undefined
  const harness = requested || continuable || selection.id
  return {
    harness,
    ...(current?.model && current.harness === harness ? { model: current.model } : {}),
    ...(current?.effort ? { effort: current.effort } : {}),
    ...(current?.fastMode === undefined ? {} : { fastMode: current.fastMode }),
  }
}

/** A chat's status is its own live run's — tabs never report each other's work. */
function statusOf(stateRoot: string, chat: StoredChat): ChatStatus {
  hydrateRun(stateRoot, chat)
  return currentRun(chat.id)?.status ?? 'idle'
}

function describe(workspace: AgentWorkspace, chat: StoredChat): ChatInfo {
  return chatInfo(chat, statusOf(workspace.stateRoot, chat))
}

function chatOf(workspace: AgentWorkspace, chatId?: string): StoredChat | undefined {
  return resolveChat(
    workspace.stateRoot,
    defaultHarness(),
    chatId,
    seedOf(workspace),
    workspace.uiRoot,
  )
}

/** The harness a chat is bound to — what a route must honour instead of the default. */
export function chatHarness(chatId?: string): string | undefined {
  return chatOf(agentWorkspace(), chatId)?.harness
}

/** The model this chat overrides its harness with, if any. */
export function chatModel(chatId?: string): string | undefined {
  return chatOf(agentWorkspace(), chatId)?.model
}

/** Every open tab of the workspace, plus the one it opens on. */
export function listChats(): ChatList {
  const workspace = agentWorkspace()
  const store = ensureChats(
    workspace.stateRoot,
    defaultHarness(),
    seedOf(workspace),
    workspace.uiRoot,
  )
  const unreadable = unreadableChatFiles(workspace.stateRoot, workspace.uiRoot)
  return {
    chats: store.chats.map((chat) => describe(workspace, chat)),
    activeId: store.activeId,
    ...(unreadable.length > 0 ? { unreadable } : {}),
  }
}

function unknownChat(chatId: string | undefined): { ok: false; error: string } {
  return { ok: false, error: `unknown chat: ${chatId ?? '(active)'}` }
}

/** Resolve a chat and let `action` answer for it; an id no tab holds is refused. */
function inChat<T>(
  chatId: string | undefined,
  action: (workspace: AgentWorkspace, chat: StoredChat) => ChatResult<T>,
): ChatResult<T> {
  const workspace = agentWorkspace()
  const chat = chatOf(workspace, chatId)
  return chat ? action(workspace, chat) : unknownChat(chatId)
}

function withChat<T>(
  chatId: string | undefined,
  run: (workspace: AgentWorkspace, chat: StoredChat) => T,
): ChatResult<T> {
  return inChat(chatId, (workspace, chat) => ({ ok: true, value: run(workspace, chat) }))
}

/** The tab as it stands on disk now, after a change made through its id. */
function describeLatest(workspace: AgentWorkspace, chat: StoredChat): ChatInfo {
  return describe(workspace, chatOf(workspace, chat.id) ?? chat)
}

export function openChat(input: {
  harness?: string
  title?: string
  newDomainId?: string
}): ChatResult<ChatInfo> {
  const workspace = agentWorkspace()
  const defaults = newChatDefaults(workspace, input.harness?.trim().toLowerCase())
  const harness = defaults.harness
  if (!hasHarness(harness)) return { ok: false, error: `unknown harness: ${harness}` }
  const newDomain = input.newDomainId ? findDomain(workspace, input.newDomainId) : undefined
  if (input.newDomainId && !newDomain)
    return { ok: false, error: `unknown domain: ${input.newDomainId}` }
  const chat = createChat(
    workspace.stateRoot,
    {
      ...defaults,
      ...seedOf(workspace),
      ...(input.title === undefined ? {} : { title: input.title }),
      ...(newDomain
        ? {
            newDomain: {
              id: newDomain.id,
              origin: domainOrigin(newDomain),
              path: domainRelativePath(workspace, newDomain),
            },
          }
        : {}),
    },
    workspace.uiRoot,
  )
  return { ok: true, value: describe(workspace, chat) }
}

/**
 * Move to another harness the only way a conversation can: by forking.
 *
 * ALWAYS a new tab, never a jump to an existing one on that harness: the point
 * is to continue THIS work elsewhere, and an older tab of the target harness is
 * a different conversation. The source keeps its transcript, its session and its
 * place in the list — what crosses over is a summary, delivered on the new tab's
 * first turn.
 */
export function switchChatHarness(
  chatId: string | undefined,
  harness: string,
  model?: string,
): ChatResult<ChatInfo> {
  const target = harness.trim().toLowerCase()
  if (!hasHarness(target)) return { ok: false, error: `unknown harness: ${harness}` }
  return inChat(chatId, (workspace, source) => {
    if (source.harness === target) return { ok: false, error: `this chat already runs ${target}` }
    const live = currentRun(source.id)
    const stored = readChatTranscript(workspace.stateRoot, source)
    // The live turn is fresher than its stored copy, and on a first turn it is the
    // only copy there is — a fork mid-conversation must still carry it.
    const runs = live ? [...stored.filter((run) => run.id !== live.id), live] : stored
    const summary = summarizeChatTranscript({
      runs,
      // the label, not the id: this text is read by a person in the chip as much
      // as by the agent receiving it
      fromHarness: getHarnessById(source.harness).label,
      title: source.title,
    })
    const fork = forkChat(workspace.stateRoot, source, target, summary, model, workspace.uiRoot)
    return { ok: true, value: describe(workspace, fork) }
  })
}

export function selectChat(chatId: string): ChatResult<ChatList> {
  const workspace = agentWorkspace()
  if (!setActiveChat(workspace.stateRoot, chatId, workspace.uiRoot)) return unknownChat(chatId)
  return { ok: true, value: listChats() }
}

/** Arrange the tabs; ids no tab holds are ignored, and unnamed tabs keep their place after. */
export function reorderChats(order: string[]): ChatResult<ChatList> {
  setChatOrder(agentWorkspace().stateRoot, order)
  return { ok: true, value: listChats() }
}

export function updateChat(
  chatId: string,
  patch: { title?: string; model?: string; effort?: string; fastMode?: boolean },
): ChatResult<ChatInfo> {
  return withChat(chatId, (workspace, chat) => {
    // The harness is deliberately absent from this patch: see switchChatHarness.
    if (patch.title !== undefined) renameChat(workspace.stateRoot, chat.id, patch.title)
    if (patch.model !== undefined) setChatModel(workspace.stateRoot, chat.id, patch.model)
    if (patch.effort !== undefined) setChatEffort(workspace.stateRoot, chat.id, patch.effort)
    if (patch.fastMode !== undefined) setChatFastMode(workspace.stateRoot, chat.id, patch.fastMode)
    return describeLatest(workspace, chat)
  })
}

/**
 * Forget where this chat came from before its briefing is sent.
 *
 * Only this chat changes — the conversation it was forked from keeps its own
 * tab and its own transcript. Once sent, the briefing is immutable conversation
 * history: hiding it would imply that the agent could somehow unread it.
 */
export function forgetChatOrigin(chatId: string): ChatResult<ChatInfo> {
  return inChat(chatId, (workspace, chat) => {
    const cleared = clearChatHandoff(workspace.stateRoot, chat.id)
    if (cleared === 'delivered')
      return { ok: false, error: 'the transferred context was already sent to the agent' }
    if (cleared === 'missing')
      return { ok: false, error: 'this chat has no unsent transferred context' }
    return { ok: true, value: describeLatest(workspace, chat) }
  })
}

/** Close a tab: its turn is stopped, its transcripts and its row are removed. */
export function closeChat(chatId: string): ChatResult<ChatList> {
  return withChat(chatId, (workspace, chat) => {
    cancelActiveRun(chat.id)
    // Drop the row FIRST: a turn settling a moment later then finds no chat to
    // persist against, instead of racing the transcript cleanup below.
    deleteChat(workspace.stateRoot, chat.id, workspace.uiRoot)
    deleteChatRuns(workspace.stateRoot, chat)
    deleteChatAttachments(workspace.stateRoot, chat.id)
    forgetChat(chat.id)
    return listChats()
  })
}

/** Keep one pasted image with its chat, ready for the message it will go with. */
export function addAttachment(
  chatId: string | undefined,
  file: { name: string; bytes: Uint8Array },
): ChatResult<ChatAttachment> {
  return inChat(chatId, (workspace, chat) => {
    const saved = saveAttachment(workspace.stateRoot, chat.id, file)
    return 'error' in saved
      ? { ok: false, error: saved.error }
      : { ok: true, value: saved.attachment }
  })
}

/** Where one of a chat's images is, to serve it back to the page that shows it. */
export function attachmentOf(chatId: string | undefined, id: string) {
  const workspace = agentWorkspace()
  const chat = chatOf(workspace, chatId)
  return chat ? readAttachment(workspace.stateRoot, chat.id, id) : undefined
}

/** An image taken back out of the composer before it was sent. */
export function removeAttachment(chatId: string | undefined, id: string): boolean {
  const workspace = agentWorkspace()
  const chat = chatOf(workspace, chatId)
  return !!chat && deleteAttachment(workspace.stateRoot, chat.id, id)
}

export async function getSnapshot(chatId?: string): Promise<AgentRunSnapshot> {
  const workspace = agentWorkspace()
  // A client can hold the id of a tab another window just closed; showing the
  // active conversation beats erroring out of a plain read.
  const chat =
    chatOf(workspace, chatId) ??
    activeChat(workspace.stateRoot, defaultHarness(), seedOf(workspace), workspace.uiRoot)
  // The tab's own agent, not the default: a Codex chat is unavailable when Codex
  // is missing, whatever a NEW conversation would open with.
  const harness = getHarnessById(chat.harness)
  const knownAvailability = lastKnownPresence(harness.id)
  // The route already waited for the process-wide boot sweep, so a real ACP
  // harness normally has a trustworthy answer here. Only an unavailable agent
  // is refreshed in the background: its 15 s client retry can discover a new
  // install without making the snapshot wait on another subprocess handshake.
  let available = knownAvailability
  if (available === undefined) available = (await inspectHarnessHealth(harness)).ok
  else if (!available) void inspectHarnessHealth(harness).catch(() => undefined)
  hydrateRun(workspace.stateRoot, chat)
  const conversation: ConversationInfo = {
    active: !!chat.sessionId,
    turns: chat.turns,
    ...(chat.sessionId ? { harness: chat.harness } : {}),
  }
  return {
    chatId: chat.id,
    harness: chat.harness,
    available,
    run: currentRun(chat.id) ?? null,
    conversation,
  }
}

export function getHistory(chatId?: string, limit?: number) {
  return withChat(chatId, (workspace, chat) => readRunHistory(workspace.stateRoot, chat, limit))
}

/** What one tool call of a chat's turn was given and gave back - see `run/tool-calls`. */
export function getToolCall(chatId: string | undefined, runId: string, eventId: string) {
  const workspace = agentWorkspace()
  const chat = chatOf(workspace, chatId)
  return chat ? readToolCall(workspace.stateRoot, chat.id, runId, eventId) : undefined
}

export function cancelRun(chatId?: string): boolean {
  const resolved = withChat(chatId, (_workspace, chat) => cancelActiveRun(chat.id))
  return resolved.ok && resolved.value
}

export function getSessionId(chatId?: string): AgentSessionInfo {
  const resolved = withChat(chatId, (_workspace, chat): AgentSessionInfo => ({
    sessionId: chat.sessionId ?? null,
    turns: chat.turns,
    ...(chat.sessionId ? { harness: chat.harness } : {}),
  }))
  return resolved.ok ? resolved.value : { sessionId: null, turns: 0 }
}

export function setSessionId(
  chatId: string | undefined,
  sessionId: string,
): ChatResult<AgentSessionInfo> {
  return inChat(chatId, (workspace, chat) => {
    if (isRunActive(chat.id))
      return { ok: false, error: 'the session id cannot be changed while a turn is running' }
    const trimmed = sessionId.trim()
    if (trimmed) setChatSession(workspace.stateRoot, chat.id, trimmed)
    else clearChatSession(workspace.stateRoot, chat.id)
    return { ok: true, value: getSessionId(chat.id) }
  })
}

/**
 * Start a turn in one chat — or park the message behind the one already running.
 *
 * Typing while the agent works is not an error to report back: it is the queue,
 * and the turn that settles sends the next message itself (`drainQueue`). Only a
 * caller that has already taken responsibility for ordering passes `queue:
 * false` — the drain and the promote below, which must be told they lost the
 * chat rather than silently re-queued at the wrong end.
 */
export async function submitRun(
  notify: Notify,
  options?: SubmitOpts & {
    chatId?: string
    queue?: boolean
    /** told once the turn this submit started ended, however it ended */
    onEnded?: (run: AgentRun) => void
  },
): Promise<AgentSubmitResult> {
  const workspace = agentWorkspace()
  const chat = chatOf(workspace, options?.chatId)
  if (!chat) return { error: unknownChat(options?.chatId).error }
  // Resolved before anything else: an image the chat does not hold refuses the
  // send, rather than letting the message leave without it.
  const images = resolveAttachments(workspace.stateRoot, chat.id, options?.attachments ?? [])
  if ('error' in images) return images
  // a close the app was granted holds every new turn off, a queued one too: it waits in its queue
  const closing = closingRefusal()
  if (closing !== undefined) return { error: closing }
  const controller = reserveRun(chat.id)
  if (!controller) {
    // Reserving and parking are ONE synchronous decision: nothing can settle the
    // running turn between them, so a message never lands in a queue that was
    // drained a moment ago and will never be drained again.
    const message = options?.message?.trim() ?? ''
    if ((!message && !images.attachments.length) || options?.queue === false)
      return { error: 'a turn is already running in this chat' }
    if (chatQueue(chat).length >= MAX_QUEUED_MESSAGES)
      return { error: `the queue is full — ${MAX_QUEUED_MESSAGES} messages already wait here` }
    // A queued message keeps the threads it was sent with, by id: 'all' is resolved
    // now, so a thread opened while it waits does not ride along unasked.
    const queued = enqueueChatMessage(
      workspace.stateRoot,
      chat.id,
      message,
      options?.comments === 'all' ? awaitingThreadIds(workspace) : options?.comments,
      images.attachments,
    )
    if (!queued) return { error: `unknown chat: ${chat.id}` }
    emitStudioEvent(notify, { type: 'chats' })
    return { queued }
  }
  try {
    const result = await prepareRun(workspace, chat, notify, controller, {
      ...options,
      attachments: images.attachments.map((attachment) => attachment.id),
    })
    if ('error' in result) return result
    const { prepared } = result
    // Pressing Send commits the frozen first-turn prompt. From this point the
    // briefing is conversation history, even while the harness is still working,
    // so the UI must not offer to delete something the agent may already read.
    if (pendingHandoff(chat) && prepared.run.prompt?.firstTurn)
      markHandoffDelivered(workspace.stateRoot, chat.id)
    if (options?.message) titleChatFromMessage(workspace.stateRoot, chat.id, options.message)
    attachCancellation(chat.id, controller, prepared.bridge.dispose)
    setCurrentRun(prepared.run)
    persistRun(workspace.stateRoot, prepared.run)
    emitStudioEvent(notify, { type: 'agent-run', chatId: chat.id, run: prepared.run })
    void runThenDrain(prepared, controller, notify, options?.onEnded)
    return { run: prepared.run }
  } finally {
    releasePreparation(chat.id, controller)
  }
}

/**
 * Start a turn the Studio itself asks of the agent (Resolve with agent), in a chat of its own,
 * opened for it on the agent the next chat opens on and made the one on screen. It runs as any
 * turn does: the same preparation, the same refusals (a close granted, no agent), the same
 * transcript. Refused, the chat opened for it is closed again. `onEnded` is told once it ended.
 */
export async function startTask(
  notify: Notify,
  task: { title: string; message: string; onEnded?: (run: AgentRun) => void },
): Promise<{ chatId: string; run: AgentRun } | { error: string }> {
  const opened = openChat({ title: task.title })
  if (!opened.ok) return { error: opened.error }
  const chatId = opened.value.id
  emitStudioEvent(notify, { type: 'chats' })
  let submitted: AgentSubmitResult
  try {
    submitted = await submitRun(notify, {
      message: task.message,
      chatId,
      queue: false,
      ...(task.onEnded ? { onEnded: task.onEnded } : {}),
    })
  } catch (error) {
    submitted = { error: error instanceof Error ? error.message : String(error) }
  }
  if (submitted.run) return { chatId, run: submitted.run }
  closeChat(chatId)
  emitStudioEvent(notify, { type: 'chats' })
  return { error: submitted.error ?? 'the agent did not start' }
}

/** Run one turn to its end, tell who asked, then let the queue move. */
async function runThenDrain(
  prepared: PreparedRun,
  controller: AbortController,
  notify: Notify,
  onEnded?: (run: AgentRun) => void,
): Promise<void> {
  try {
    await completeRun(prepared, controller, notify)
  } catch {
    /* completeRun records its own failure on the run it settles */
  }
  try {
    onEnded?.(prepared.run)
  } catch (error) {
    console.error('  Domain Studio — a turn’s end was not taken:', error)
  }
  try {
    await drainQueue(prepared.chat.id, notify, prepared.run.status)
  } catch (error) {
    // a chat file not read whole keeps its queue as it is: nothing moves until it is fixed
    if (!(error instanceof UnreadableState)) throw error
  }
}

/**
 * Send the next queued message, now that the chat is free.
 *
 * A turn that RAN hands over to the next message, whether it ended well or
 * badly — a failed turn is still a turn the user watched go by. A CANCELED one
 * does not: stopping is how you take the wheel back, and the queue waits for
 * you. Nor does an INTERRUPTED one, which means the Studio process died
 * mid-turn: restarting must not replay work nobody is watching.
 */
async function drainQueue(chatId: string, notify: Notify, settled: AgentRunStatus): Promise<void> {
  if (settled !== 'succeeded' && settled !== 'failed') return
  const stateRoot = agentWorkspace().stateRoot
  const next = takeQueuedMessage(stateRoot, chatId)
  if (!next) return
  emitStudioEvent(notify, { type: 'chats' })
  let result: AgentSubmitResult
  try {
    result = await submitQueued(notify, chatId, next)
  } catch (error) {
    result = { error: error instanceof Error ? error.message : String(error) }
  }
  if (!result.error) return
  // Nothing started, so the message goes back at the head it left. Another
  // window may simply have claimed the chat first — that turn's own drain picks
  // it up, and the queue keeps its order either way.
  requeueChatMessage(stateRoot, chatId, next)
  emitStudioEvent(notify, { type: 'chats' })
}

/**
 * Submit a message taken off the queue. Its place was already decided, so a busy
 * chat refuses it (`queue: false`) instead of parking it again at the back.
 */
function submitQueued(
  notify: Notify,
  chatId: string,
  message: QueuedMessage,
): Promise<AgentSubmitResult> {
  return submitRun(notify, {
    message: message.text,
    comments: message.comments,
    attachments: message.attachments?.map((attachment) => attachment.id),
    chatId,
    queue: false,
  })
}

/** Resolve a chat, change its queue, and answer with the tab as it now stands. */
function withQueue(
  chatId: string | undefined,
  change: (stateRoot: string, chat: StoredChat) => string | undefined,
): ChatResult<ChatInfo> {
  return inChat(chatId, (workspace, chat) => {
    const error = change(workspace.stateRoot, chat)
    if (error) return { ok: false, error }
    return { ok: true, value: describeLatest(workspace, chat) }
  })
}

/** Rewrite a message that has not been sent yet. */
export function editQueued(
  chatId: string | undefined,
  messageId: string,
  text: string,
): ChatResult<ChatInfo> {
  return withQueue(chatId, (stateRoot, chat) => {
    const images = chatQueue(chat).find((entry) => entry.id === messageId)?.attachments
    if (!text.trim() && !images?.length)
      return 'a queued message cannot be empty — delete it instead'
    return editQueuedMessage(stateRoot, chat.id, messageId, text)
      ? undefined
      : `unknown queued message: ${messageId}`
  })
}

/** Drop a message before it is ever sent. */
export function dropQueued(chatId: string | undefined, messageId: string): ChatResult<ChatInfo> {
  return withQueue(chatId, (stateRoot, chat) =>
    takeQueuedMessage(stateRoot, chat.id, messageId)
      ? undefined
      : `unknown queued message: ${messageId}`,
  )
}

/** Move a queued message one place towards the front ('up') or the back. */
export function moveQueued(
  chatId: string | undefined,
  messageId: string,
  direction: 'up' | 'down',
): ChatResult<ChatInfo> {
  return withQueue(chatId, (stateRoot, chat) =>
    moveQueuedMessage(stateRoot, chat.id, messageId, direction === 'up' ? -1 : 1)
      ? undefined
      : `${messageId} cannot move ${direction}`,
  )
}

/**
 * Jump one queued message to the front of the line, stopping the turn in
 * progress for it.
 *
 * That interruption is the whole point — "send this now" answers a turn going
 * the wrong way — so the running turn is CANCELLED rather than left to finish.
 * Its own drain then holds the rest of the queue (a cancel means take the
 * wheel), which is what keeps this from sending two messages at once.
 */
export async function sendQueuedNow(
  notify: Notify,
  chatId: string | undefined,
  messageId: string,
): Promise<ChatResult<AgentSubmitResult>> {
  const workspace = agentWorkspace()
  const chat = chatOf(workspace, chatId)
  if (!chat) return unknownChat(chatId)
  const message = takeQueuedMessage(workspace.stateRoot, chat.id, messageId)
  if (!message) return { ok: false, error: `unknown queued message: ${messageId}` }
  emitStudioEvent(notify, { type: 'chats' })

  const restore = (error: string): ChatResult<AgentSubmitResult> => {
    requeueChatMessage(workspace.stateRoot, chat.id, message)
    emitStudioEvent(notify, { type: 'chats' })
    return { ok: false, error }
  }
  cancelActiveRun(chat.id)
  if (!(await waitUntilIdle(chat.id)))
    return restore('the running turn did not stop — try again in a moment')
  const result = await submitQueued(notify, chat.id, message)
  return result.error ? restore(result.error) : { ok: true, value: result }
}
