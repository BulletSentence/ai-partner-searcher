// First, because it may end this process in favour of another one.
import { isMainInstance, onSecondLaunch } from './linuxStart'
import {
  app,
  shell,
  clipboard,
  BrowserWindow,
  ipcMain,
  globalShortcut,
  dialog,
  desktopCapturer,
  screen,
  session
} from 'electron'
import { join, resolve } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
// The rounded app icon generated from resources/icon.png; shown in the Dock while developing.
import dockIcon from '../../build/icon.png?asset'
import { listAudioOutputs, startAudioCapture } from './audioCapture'
import {
  CHANNEL_OTHERS,
  CHANNEL_ME,
  buildWhisperPrompt,
  configureTranscriber,
  getTranscriberPrompt,
  getTranscriberStatus,
  getVadModelPath,
  getWhisperBinary,
  resolveTranscriptionModel,
  listTranscriptionModels,
  processAudioStream,
  setTranscriptionHandlers,
  stopTranscriber
} from './transcriber'
import { COMPLEMENT_RULES, complementAnswer } from './meetingComplement'
import {
  addComplementToHistory,
  answerFromScreen,
  askMeetingComplement,
  configureAI,
  generateMeetingHelp,
  getConversationHistory,
  getDefaultMeetingProfile,
  onServiceHealthChange,
  serviceHealth
} from './aiService'
import { captureScreenAndExtractText, captureScreenForPartner } from './screenCapture'
import { attachWindowViews, initialHubBounds, isHubView } from './windowViews'
import { createShortcuts } from './shortcuts'
import { createFocusKeeper } from './windowFocus'
import { createClickThrough } from './clickThrough'
import { isWaylandSession } from './linuxSession'
import { createLinuxWindow } from './linuxWindow'
import { createScreenStream } from './screenStream'
import { bindPortalShortcuts, openSessionBus } from './shortcutsPortal'
import { createMenuBarIcon } from './menuBar'
import { WINDOW_DISPLAY, describeDisplays } from './displays'
import { createPartnerSession, partnerInstructions } from './partnerSession'
import {
  createMeetingRecorder,
  listSavedMeetings,
  resolveSavedMeetingPath,
  speakerLabel
} from './meetingRecorder'
import { isEchoOfOthers, isUsableTranscript } from './transcriptFilter'
import { transcribeRecording } from './finalTranscription'
import { readFile } from 'fs/promises'
import { copyFileSync, existsSync, mkdirSync } from 'fs'
import { setTimeout as sleep } from 'timers/promises'
import { exportFinalTranscript } from './harnessExport'
import {
  checkHarness,
  harnessProblem,
  loadHarnessSearchConfig,
  searchHarness
} from './harnessSearch'
import { checkProviders } from './serviceHealth'
import {
  buildKnowledgeIndex,
  findRelevantContext,
  getIndexedChunks,
  indexKnowledgeSources,
  searchKnowledgeIndex
} from './contextService'
import { createPartnerKnowledge } from './partnerKnowledge'
import { isLikelyQuestion } from './questionDetector'
import { logRuntimeEvent, setLogsDirectory } from './runtimeLogger'
import { resolveAppPaths } from './appPaths'
import { getMeetingSettings, saveMeetingSettings } from './meetingSettings'
import {
  configureTerminology,
  correctTerminology,
  formatTerminology,
  getCanonicalTerminology,
  parseTerminologyText
} from './terminologyService'
import { buildVocabulary, selectPromptTerms } from './vocabularyService'
import {
  addProviderKey,
  configureClaudeCode,
  configureOllama,
  getAgentPlan,
  getProviderState,
  refreshProviderModels,
  removeProvider,
  selectAgentModel
} from './providerSettings'
import defaultGrammar from '../../meeting-grammar.json'

let mainWindow = null

const isLinux = process.platform === 'linux'
const isWayland = isWaylandSession(process)
// The same id as the installed .desktop file, which is how the desktop recognises the app.
const LINUX_APP_ID = 'com.datawatch.app'
let linuxWindow = null
// Prints on Wayland; the other systems let the app take one at any time.
const screenStream = isWayland ? createScreenStream(() => mainWindow) : null

/**
 * The app was called "ai-assistant" before DataWatch, and its data folder follows the name. Saved
 * settings are copied once from the old folder. The API keys are not: they were encrypted under the
 * old name and must be added again in Configurações.
 */
function migrateLegacySettings() {
  const legacyFile = join(app.getPath('appData'), 'ai-assistant', 'meeting-settings.json')
  const currentFile = join(app.getPath('userData'), 'meeting-settings.json')
  if (!existsSync(legacyFile) || existsSync(currentFile)) return
  try {
    mkdirSync(app.getPath('userData'), { recursive: true })
    copyFileSync(legacyFile, currentFile)
    console.log('[Settings] Copied the settings saved before the rename to DataWatch.')
  } catch (error) {
    console.warn(`[Settings] Could not copy the previous settings: ${error.message}`)
  }
}

// The glossary shipped with the app; once edited in the setup screen, the saved text replaces it.
const DEFAULT_TERMINOLOGY = formatTerminology(defaultGrammar.terms || [])

function applyTerminology(text) {
  const entries = parseTerminologyText(typeof text === 'string' ? text : DEFAULT_TERMINOLOGY)
  configureTerminology(entries)
  return entries.length
}

/**
 * Whisper's vocabulary: the typed glossary first, then names learned from the notes, preferring
 * those in the notes that match the meeting context.
 */
function buildVocabularyPrompt(meetingContext, language) {
  const glossary = getCanonicalTerminology()
  const relatedText = meetingContext
    ? findRelevantContext(meetingContext, { limit: 12 })
        .map((chunk) => chunk.content)
        .join('\n')
    : ''
  return buildWhisperPrompt({
    meetingContext,
    terms: [...glossary, ...selectPromptTerms({ relatedText, exclude: glossary })],
    language
  })
}

const appPaths = resolveAppPaths({
  isPackaged: app.isPackaged,
  cwd: process.cwd(),
  documentsDir: app.getPath('documents'),
  logsDir: app.getPath('logs'),
  env: process.env
})
const meetingsDirectory = appPaths.meetings
setLogsDirectory(appPaths.logs)
// A microphone utterance waits this long so a matching utterance from the call can expose it as speaker echo.
const MIC_ECHO_HOLD_MS = 2_500
const RECENT_UTTERANCES = 30
const CONTEXT_UTTERANCES = 6
// Nobody waits for Obsidian: the first answer comes from the local index and this only adds to it.
const OBSIDIAN_TIMEOUT_MS = 5_000
const CONTEXT_MAX_CHARS = 900

// Rolling context variables
let recentUtterances = []
let pendingMicUtterances = []
let meetingRecorder = null
let stopPromise = null
let isQuitting = false
let finalTranscriptionJob = null
// Suggested answers cost tokens; the owner can switch the automatic ones off.
let autoAnswerEnabled = true

// Session state variables
let currentMeetingData = null
let harnessSearchConfig = null
let audioCaptures = []
let answerRequestId = 0
let activeAnswerController = null
let lastMeetingQuestion = ''
let activeSourceFilter = 'all'
let meetingDiagnostics = []
// Partner mode, while its window is open.
let partnerSession = null
let partnerKnowledge = null
let partnerDisplayId = WINDOW_DISPLAY

function isMeetingFolder(folder) {
  return typeof folder === 'string' && folder.startsWith(meetingsDirectory)
}

/**
 * Transcribes a saved meeting again from its recording, in the background and without the
 * constraints of the live view, to produce the transcript kept as documentation.
 */
async function startFinalTranscription(folder) {
  finalTranscriptionJob?.controller.abort()
  const controller = new AbortController()
  finalTranscriptionJob = { folder, controller }
  const report = (state, extra = {}) =>
    sendToWindow('final-transcript-status', { folder, state, ...extra })

  try {
    let summary = null
    try {
      summary = JSON.parse(await readFile(join(folder, 'reuniao.json'), 'utf8'))
    } catch {
      // A meeting interrupted before its summary was written still has audio to transcribe.
    }
    const language = summary?.meeting?.language === 'en-US' ? 'en-US' : 'pt-BR'
    // With no hurry, the most accurate model available is worth its extra time.
    const modelFile = [
      process.env.WHISPER_FINAL_MODEL,
      'ggml-large-v3.bin',
      summary?.meeting?.transcriberModel,
      listTranscriptionModels()[0]?.id
    ].find((file) => resolveTranscriptionModel(file))
    const binary = getWhisperBinary()
    if (!binary || !modelFile) throw new Error('O Whisper não está configurado.')

    applyTerminology((await getMeetingSettings()).terminology)
    const context = summary?.meeting?.context
    report('running', { progress: 0 })
    await transcribeRecording({
      folder,
      binary,
      modelPath: resolveTranscriptionModel(modelFile),
      vadModelPath: getVadModelPath(),
      modelLabel: modelFile.replace(/^ggml-/, '').replace(/\.(bin|gguf)$/i, ''),
      language,
      prompt: buildVocabularyPrompt(context && context !== 'N/A' ? context : '', language),
      correctText: correctTerminology,
      signal: controller.signal,
      onProgress: (progress) => report('running', { progress })
    })
    console.log(`[Meeting] Final transcript written to: ${folder}`)
    report('done')
  } catch (error) {
    if (controller.signal.aborted) {
      report('cancelled')
    } else {
      console.error(`[Meeting] Final transcription failed: ${error.message}`)
      logRuntimeEvent('final_transcription_failed', { message: error.message })
      report('failed', { message: error.message })
    }
  } finally {
    if (finalTranscriptionJob?.controller === controller) finalTranscriptionJob = null
  }
}

/** The lines spoken just before a question, labelled by speaker, newest last. */
function describeRecentConversation(questionText) {
  const lines = recentUtterances
    .filter((entry) => entry.text !== questionText)
    .slice(-CONTEXT_UTTERANCES)
    .map((entry) => `${speakerLabel(entry.speaker)}: ${entry.text}`)
  let text = lines.join('\n')
  while (text.length > CONTEXT_MAX_CHARS && lines.length > 1) {
    lines.shift()
    text = lines.join('\n')
  }
  return text.slice(-CONTEXT_MAX_CHARS)
}

async function generateMeetingAnswer(questionText) {
  activeAnswerController?.abort()
  const controller = new AbortController()
  activeAnswerController = controller
  const requestId = ++answerRequestId
  lastMeetingQuestion = questionText
  const startedAt = Date.now()
  const recentConversation = describeRecentConversation(questionText)
  const localExcerpts = findRelevantContext(questionText, {
    source: activeSourceFilter,
    context: recentConversation
  })
  sendToWindow('on-ai-answer-start', {
    status: 'Buscando na base local…',
    question: questionText
  })
  const excerpts = localExcerpts
  // Obsidian is searched meanwhile; what it finds becomes a complement below the answer.
  const config = harnessSearchConfig
  const usesObsidian =
    (config?.mcp || config?.omni || (config?.restUrl && config?.apiKey)) &&
    ['all', config.vault, config.selected].includes(activeSourceFilter)
  const found = usesObsidian
    ? searchHarness(questionText, {
        config,
        signal: controller.signal,
        timeoutMs: OBSIDIAN_TIMEOUT_MS
      }).then((results) => {
        // Obsidian closed (or back) in the middle of the meeting shows on the window.
        if (!controller.signal.aborted) serviceHealth.setObsidian(harnessProblem(config))
        return results
      })
    : null
  let diagnostic = null
  logRuntimeEvent('answer_requested', {
    localExcerptCount: excerpts.length,
    sourceFilter: activeSourceFilter
  })
  const searchMs = Date.now() - startedAt
  let firstTokenMs = null
  const sources = excerpts.map((excerpt) => excerpt.path)

  const answering = generateMeetingHelp(
    questionText,
    excerpts,
    (answer, provider) => {
      if (requestId !== answerRequestId || controller.signal.aborted) return
      const totalMs = Date.now() - startedAt
      const latency = { searchMs, firstTokenMs: firstTokenMs ?? totalMs, totalMs }
      diagnostic = {
        timestamp: new Date().toISOString(),
        question: questionText,
        answer,
        provider,
        sources,
        latency
      }
      meetingDiagnostics.push(diagnostic)
      logRuntimeEvent('answer_completed', {
        provider,
        totalMs,
        firstTokenMs: latency.firstTokenMs,
        sourceCount: sources.length
      })
      console.log(`[AI Answer] [${provider}] using ${excerpts.length} local excerpt(s): ${answer}`)
      if (mainWindow) {
        mainWindow.webContents.send('on-ai-answer', {
          question: questionText,
          answer,
          provider,
          sources,
          latency
        })
      }
    },
    (delta, provider) => {
      if (requestId !== answerRequestId || controller.signal.aborted) return
      if (firstTokenMs === null) firstTokenMs = Date.now() - startedAt
      if (mainWindow) {
        mainWindow.webContents.send('on-ai-answer-delta', {
          delta,
          provider,
          sources,
          latency: { searchMs, firstTokenMs },
          status: 'Respondendo…'
        })
      }
    },
    controller.signal,
    (status) => {
      if (requestId !== answerRequestId || controller.signal.aborted || !mainWindow) return
      mainWindow.webContents.send('on-ai-answer-status', status)
      logRuntimeEvent('provider_status', { status })
    },
    recentConversation,
    (message) => {
      if (requestId !== answerRequestId || controller.signal.aborted) return
      sendToWindow('on-ai-answer-error', message)
    }
  )
  answering.catch((error) => {
    logRuntimeEvent('answer_failed', { message: error.message })
    if (requestId === answerRequestId && !controller.signal.aborted) {
      sendToWindow('on-ai-answer-error', `Não foi possível responder: ${error.message}`)
    }
  })
  if (!found) return

  const complement = await complementAnswer({
    question: questionText,
    recentConversation,
    answered: answering.then(() => diagnostic?.answer || ''),
    found,
    localSources: sources,
    ask: (request) => askMeetingComplement(request, COMPLEMENT_RULES),
    emit: (event) => sendToWindow('on-ai-complement', event),
    signal: controller.signal
  })
  logRuntimeEvent('complement_finished', { added: Boolean(complement) })
  if (!complement) return
  diagnostic.complement = complement
  addComplementToHistory(diagnostic.answer, complement.text)
}

// The window starts hidden from screen sharing and screenshots; the setup screen can turn it off.
// The choice is not saved, so every launch starts protected again.
const CONTENT_PROTECTION = true

/** The print shortcut: the partner looks at the screen; in a meeting, its text becomes a question. */
async function captureFromShortcut() {
  if (partnerSession) {
    partnerSession.lookNow()
    return
  }
  // Outside the two modes nobody would see the answer.
  if (!currentMeetingData) return
  console.log('[OCR] Screen Capture and OCR starting...')
  const startTime = Date.now()

  const extractedText = await captureScreenAndExtractText(
    isLinux &&
      (async () => {
        const options = { stream: screenStream, forced: true }
        return (await captureScreenForPartner(mainWindow, WINDOW_DISPLAY, options)).image
      })
  )
  // One print is all a meeting needs: the screen does not stay shared.
  screenStream?.stop()

  const latency = Date.now() - startTime
  console.log(`[OCR] Screen Capture and OCR completed in ${latency}ms`)

  if (extractedText) {
    console.log(`[OCR Context] Detected text (length: ${extractedText.length})`)

    generateMeetingAnswer(correctTerminology(extractedText))
  } else {
    console.log('[OCR] No text extracted from primary screen.')
  }
}

/** A window hidden with the keyboard would keep it from the program in use. */
function hideWindow() {
  if (windowFocus.isFocused()) windowFocus.release()
  mainWindow.hide()
}

/** Hides the window, whatever it is showing, or brings it back without taking the focus. */
function toggleWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  else if (mainWindow.isVisible()) hideWindow()
  else mainWindow.showInactive()
}

const windowFocus = createFocusKeeper(
  () => mainWindow,
  () => linuxWindow
)
const clickThrough = createClickThrough({
  getWindow: () => mainWindow,
  getPointer: () => screen.getCursorScreenPoint(),
  isFocused: () => windowFocus.isFocused(),
  setClickHeight: isLinux
    ? (height) => {
        const { scaleFactor } = screen.getDisplayMatching(mainWindow.getBounds())
        linuxWindow?.setClickHeight(height === null ? null : Math.round(height * scaleFactor))
      }
    : null
})

// The meeting's top bar (.hud-topbar) keeps taking clicks while the rest lets them through.
const MEETING_BAR_HEIGHT = 32

/** In a meeting, whether clicks stay in the window or go to the program behind it. */
function setMeetingInteractive(interactive) {
  if (!mainWindow) return
  clickThrough.setStrip(interactive ? null : MEETING_BAR_HEIGHT)
  mainWindow.webContents.send('window-unlocked', interactive)
}

// The shortcut opened the meeting window to clicks; it closes again when the keyboard leaves.
let isMeetingOpenedByShortcut = false

function onWindowFocusChange(focused) {
  if (!focused) {
    windowFocus.onBlur()
    if (isMeetingOpenedByShortcut) {
      isMeetingOpenedByShortcut = false
      if (currentMeetingData && !isHubView()) setMeetingInteractive(false)
    }
  }
  clickThrough.update()
  sendToWindow('window-focus', focused)
}

ipcMain.on('set-click-strip', (_event, height) => {
  clickThrough.setStrip(height)
  sendToWindow('window-focus', windowFocus.isFocused())
})

ipcMain.on('focus:hold', () => windowFocus.hold())
ipcMain.on('focus:release', () => windowFocus.release())
// The page may only use the clipboard while it has the focus, which it normally does not.
ipcMain.handle('copy-text', (_event, text) => clipboard.writeText(String(text ?? '')))

const shortcutActions = {
  capture: () => captureFromShortcut(),
  collect: () => partnerSession?.collect(),
  toggle: () => toggleWindow(),
  focus: () => {
    if (!windowFocus.toggle()) return
    if (currentMeetingData && !isHubView()) {
      isMeetingOpenedByShortcut = true
      setMeetingInteractive(true)
    }
    mainWindow.webContents.send('focus-taken')
  }
}
const shortcuts = createShortcuts({
  registry: globalShortcut,
  actions: shortcutActions,
  isMac: process.platform === 'darwin'
})
// On Wayland, the shortcuts the desktop keeps for the app; null where it does not offer that.
let portalShortcuts = null

async function loadShortcuts(settings) {
  const saved = {
    capture: settings.shortcutCapture,
    collect: settings.shortcutCollect,
    toggle: settings.shortcutToggle,
    focus: settings.shortcutFocus
  }
  if (isWayland) {
    let bus = null
    try {
      bus = await openSessionBus()
      portalShortcuts = await bindPortalShortcuts({
        bus,
        appId: LINUX_APP_ID,
        saved,
        actions: shortcutActions
      })
      return
    } catch (error) {
      bus?.close()
      console.warn(`[Shortcuts] The desktop did not take them: ${error.message}`)
      logRuntimeEvent('shortcuts_portal_unavailable', { message: error.message })
    }
  }
  shortcuts.load(saved)
}

onSecondLaunch((command) => {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (command) shortcutActions[command]?.()
  else if (!mainWindow.isVisible()) mainWindow.showInactive()
})

ipcMain.handle('shortcuts:get', () => (portalShortcuts || shortcuts).get())
/** Who keeps the keys: the app, the desktop, or nobody ('limited', Wayland without the portal). */
ipcMain.handle('shortcuts:keeper', () => {
  if (portalShortcuts) return 'system'
  return isWayland ? 'limited' : 'app'
})
ipcMain.handle('shortcuts:set', (_event, { id, accelerator } = {}) => {
  const error = shortcuts.set(id, accelerator)
  return { error, shortcuts: shortcuts.get() }
})
ipcMain.on('shortcuts:suspend', (_event, suspended) => shortcuts.suspend(suspended === true))

function createWindow() {
  // The app opens as the floating hub; windowViews.js gives the window its shape in each mode.
  mainWindow = new BrowserWindow({
    ...initialHubBounds(),
    hasShadow: false,
    // The first click on a bubble or button counts even when another app has the focus.
    acceptFirstMouse: true,
    show: false,
    autoHideMenuBar: true,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    // Clicks work without taking the focus from the program in use; see windowFocus.js. On the Mac
    // only a panel can also take the keyboard without bringing the whole app to the front. On
    // Linux the choice made here would be final; linuxWindow.js refuses the keyboard instead.
    focusable: isLinux,
    ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
    resizable: false,
    icon,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false
    }
  })

  mainWindow.setContentProtection(CONTENT_PROTECTION)
  if (!isLinux) {
    mainWindow.on('focus', () => onWindowFocusChange(true))
    mainWindow.on('blur', () => onWindowFocusChange(false))
  }
  let isReady = Promise.resolve()
  if (isLinux) {
    linuxWindow = createLinuxWindow(mainWindow, { onActiveChange: onWindowFocusChange })
    // Hiding a window makes Linux forget this.
    mainWindow.on('show', () => mainWindow.setVisibleOnAllWorkspaces(true))
    isReady = linuxWindow.setAcceptsFocus(false)
    screenStream?.attach(session.defaultSession)
  }
  attachWindowViews(mainWindow, (view) => {
    if (view !== 'partner') stopPartner()
    // The floating button takes clicks, and so does a meeting brought back from it.
    if (view === 'hub') setMeetingInteractive(true)
  })

  if (process.platform === 'darwin') {
    session.defaultSession.setDisplayMediaRequestHandler(
      async (_request, callback) => {
        try {
          const sources = await desktopCapturer.getSources({
            types: ['screen'],
            thumbnailSize: { width: 0, height: 0 },
            fetchWindowIcons: false
          })
          callback(sources[0] ? { video: sources[0], audio: 'loopback' } : null)
        } catch (error) {
          logRuntimeEvent('native_audio_capture_setup_failed', {
            platform: process.platform,
            message: error.message
          })
          callback(null)
        }
      },
      { useSystemPicker: false }
    )
  }

  mainWindow.on('ready-to-show', async () => {
    // Shown before it refuses the keyboard, it would take it from the program in use.
    await isReady
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.showInactive()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

let currentAudioSource = 'system'
let currentAudioOutputDevice = ''
let lastAudioLevelSentTime = 0

function calculateAndSendAudioLevel(chunk) {
  const now = Date.now()
  if (now - lastAudioLevelSentTime < 100) {
    return
  }

  if (!chunk || chunk.length < 2) {
    return
  }

  let sum = 0
  let sampleCount = 0
  for (let i = 0; i < chunk.length - 1; i += 2) {
    const sample = chunk.readInt16LE(i)
    sum += sample * sample
    sampleCount++
  }

  if (sampleCount === 0) return

  const rms = Math.sqrt(sum / sampleCount)
  const referenceMaxRms = 8000
  const rawLevel = (rms / referenceMaxRms) * 100
  const level = Math.min(100, Math.max(0, Math.floor(rawLevel)))

  lastAudioLevelSentTime = now
  if (mainWindow) {
    mainWindow.webContents.send('audio-level', level)
  }
}

function sendToWindow(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload)
}

function meetingElapsedMs() {
  return meetingRecorder ? Date.now() - meetingRecorder.startedAt.getTime() : 0
}

/** Saves an utterance, shows it, and asks the AI when another participant asked something. */
function commitUtterance(entry) {
  meetingRecorder?.addUtterance(entry)
  recentUtterances.push(entry)
  if (recentUtterances.length > RECENT_UTTERANCES) recentUtterances.shift()
  console.log(`[Transcription] [${entry.speaker}]: ${entry.text}`)
  sendToWindow('on-transcription', {
    speaker: entry.speaker,
    label: speakerLabel(entry.speaker),
    text: entry.text
  })

  // Only questions from the other participants are answered automatically, and only while
  // suggested answers are switched on. The owner's own speech is answered
  // only while "Perguntar" is active, when everything said to the microphone is a request.
  const isOwnerRequest =
    entry.speaker === 'me' && currentAudioSource === 'mic' && entry.text.length >= 8
  if (
    !stopPromise &&
    (isOwnerRequest ||
      (autoAnswerEnabled && entry.speaker === 'others' && isLikelyQuestion(entry.text)))
  ) {
    generateMeetingAnswer(entry.text)
  }
}

function commitMicUtterance(entry) {
  const otherUtterances = recentUtterances.filter((item) => item.speaker === 'others')
  if (isEchoOfOthers(entry, otherUtterances)) {
    console.log(`[Transcription] Dropped microphone echo of the call: ${entry.text}`)
    return
  }
  commitUtterance(entry)
}

function flushPendingMicUtterances() {
  const pending = pendingMicUtterances
  pendingMicUtterances = []
  for (const { entry, timer } of pending) {
    clearTimeout(timer)
    commitMicUtterance(entry)
  }
}

function handleFinalUtterance(utterance) {
  const speaker = utterance.channel === CHANNEL_ME ? 'me' : 'others'
  sendToWindow('on-transcription-partial', { speaker, label: speakerLabel(speaker), text: '' })
  const text = correctTerminology(utterance.text)
  const usable = isUsableTranscript(text, {
    noSpeechProbability: utterance.noSpeechProbability,
    confidence: utterance.confidence,
    durationMs: utterance.endMs - utterance.startMs,
    prompt: getTranscriberPrompt()
  })
  if (!usable || !meetingRecorder) return

  const offset = meetingRecorder.trackOffsetMs(speaker)
  const entry = {
    speaker,
    text,
    startMs: offset + utterance.startMs,
    endMs: offset + utterance.endMs
  }
  if (speaker === 'me' && currentAudioSource !== 'mic') {
    const pending = { entry, timer: null }
    pending.timer = setTimeout(() => {
      pendingMicUtterances = pendingMicUtterances.filter((item) => item !== pending)
      commitMicUtterance(entry)
    }, MIC_ECHO_HOLD_MS)
    pendingMicUtterances.push(pending)
  } else {
    commitUtterance(entry)
  }
}

function handlePartialUtterance(utterance) {
  const speaker = utterance.channel === CHANNEL_ME ? 'me' : 'others'
  sendToWindow('on-transcription-partial', {
    speaker,
    label: speakerLabel(speaker),
    text: correctTerminology(utterance.text)
  })
}

/**
 * Receives 16 kHz mono PCM from one side of the meeting: records it and sends it to Whisper.
 * Without an explicit channel the audio belongs to whichever single source is being captured.
 */
function handleCapturedAudio(chunk, channel) {
  if (!currentMeetingData || stopPromise) return
  const legacyChannel = currentAudioSource === 'mic' ? CHANNEL_ME : CHANNEL_OTHERS
  const audioChannel =
    channel === CHANNEL_ME || channel === CHANNEL_OTHERS ? channel : legacyChannel
  if (audioChannel === legacyChannel) calculateAndSendAudioLevel(chunk)
  meetingRecorder?.writeAudio(audioChannel === CHANNEL_ME ? 'me' : 'others', chunk)
  processAudioStream(chunk, audioChannel)
}

function switchAudioSource(source) {
  currentAudioSource = source === 'mic' ? 'mic' : 'system'
  console.log(`[Main] Switched active audio source variable to: ${currentAudioSource}`)

  // macOS captures system audio and microphone together in the renderer for the whole meeting;
  // switching only changes whether the owner's speech is treated as a request to the copilot.
  if (process.platform === 'darwin') {
    sendToWindow('start-native-audio-capture')
    return
  }

  // Linux also records both sides for the whole meeting, each with its own process.
  if (isLinux) {
    if (!currentMeetingData || audioCaptures.length) return
    audioCaptures = [
      startAudioCapture(
        (chunk) => handleCapturedAudio(chunk, CHANNEL_OTHERS),
        'system',
        currentAudioOutputDevice
      ),
      startAudioCapture((chunk) => handleCapturedAudio(chunk, CHANNEL_ME), 'mic')
    ]
    return
  }

  stopAudioCaptures()
  if (currentMeetingData) {
    audioCaptures = [
      startAudioCapture(
        (chunk) => handleCapturedAudio(chunk),
        currentAudioSource,
        currentAudioOutputDevice
      )
    ]
  }
}

function stopAudioCaptures() {
  for (const capture of audioCaptures) {
    try {
      capture.kill()
    } catch (error) {
      console.error('[Main] Error stopping audio capture:', error.message)
    }
  }
  audioCaptures = []
}

async function finishMeetingSession() {
  activeAnswerController?.abort()
  activeAnswerController = null
  stopAudioCaptures()
  if (process.platform === 'darwin') sendToWindow('stop-native-audio-capture')

  // Whisper finishes the sentence that was being spoken before the transcript is written.
  await stopTranscriber()
  flushPendingMicUtterances()

  const recorder = meetingRecorder
  try {
    if (recorder) {
      const folder = await recorder.finalize({
        conversationHistory: getConversationHistory(),
        diagnostics: meetingDiagnostics
      })
      console.log(`[Meeting] Saved audio and transcript to: ${folder}`)
      sendToWindow('meeting-saved', folder)
      // The careful second pass runs on its own; the meeting is already safely on disk.
      if (!isQuitting) startFinalTranscription(folder)
    }
  } catch (error) {
    console.error(`[Meeting] Could not finish saving the meeting: ${error.message}`)
    logRuntimeEvent('meeting_save_failed', { message: error.message })
  } finally {
    meetingRecorder = null
    currentMeetingData = null
    recentUtterances = []
  }
}

/**
 * Halts active capture sessions and saves the recording and transcript.
 * Safe to call repeatedly: concurrent calls share the same shutdown.
 */
function handleStopSession() {
  if (stopPromise) return stopPromise
  if (!currentMeetingData) return Promise.resolve()
  stopPromise = finishMeetingSession().finally(() => {
    stopPromise = null
  })
  return stopPromise
}

function stopPartner() {
  if (partnerSession) screenStream?.stop()
  partnerSession?.stop()
  partnerSession = null
  partnerKnowledge?.dispose()
  partnerKnowledge = null
}

// IPC: Partner mode. It lives only while its window is open and saves nothing to disk.
ipcMain.on('partner-start', (_event, { intervalSeconds, displayId, language, context } = {}) => {
  stopPartner()
  partnerDisplayId = displayId
  const knowledge = createPartnerKnowledge({
    buildIndex: buildKnowledgeIndex,
    searchIndex: searchKnowledgeIndex,
    loadObsidian: loadHarnessSearchConfig,
    searchObsidian: searchHarness,
    onState: (state) => {
      if (partnerKnowledge === knowledge)
        sendToWindow('partner-event', { type: 'context', ...state })
    }
  })
  partnerKnowledge = knowledge
  knowledge.configure(context)
  const session = createPartnerSession({
    intervalSeconds,
    capture: ({ forced }) =>
      captureScreenForPartner(mainWindow, partnerDisplayId, { stream: screenStream, forced }),
    answer: (request) =>
      knowledge.answer(request, { ask: answerFromScreen, system: partnerInstructions(language) }),
    emit: (event) => {
      if (partnerSession === session) sendToWindow('partner-event', event)
    }
  })
  partnerSession = session
  session.start()
})
ipcMain.on('partner-stop', () => stopPartner())
ipcMain.on('partner-context', (_event, context) => partnerKnowledge?.configure(context))
ipcMain.on('partner-look', (_event, question) =>
  partnerSession?.lookNow(typeof question === 'string' ? question.trim().slice(0, 2_000) : '')
)
ipcMain.on('partner-collect', () => partnerSession?.collect())
ipcMain.on('partner-clear-collected', () => partnerSession?.clearCollected())
ipcMain.on('partner-pause', (_event, paused) => partnerSession?.setPaused(paused === true))
ipcMain.on('partner-display', (_event, displayId) => {
  partnerDisplayId = displayId
})
ipcMain.on('partner-choose-screen', () => {
  screenStream?.forget()
  partnerSession?.lookNow()
})
ipcMain.handle('displays:list', () => describeDisplays(screen.getAllDisplays()))
ipcMain.on('partner-interval', (_event, seconds) => partnerSession?.setInterval(seconds))

onServiceHealthChange((state) => sendToWindow('service-health', state))

/** Tests the AI keys and, when the meeting uses it, Obsidian, before anything depends on them. */
let healthCheck = 0
ipcMain.handle('check-services', async (_event, { usesObsidian, ...folders } = {}) => {
  const check = ++healthCheck
  const checkObsidian = async () => {
    if (!usesObsidian) return null
    const problem = await checkHarness(await loadHarnessSearchConfig(folders))
    // In a meeting Obsidian is an extra: never having connected it is not a failure.
    return problem?.kind === 'missing' ? null : problem
  }
  const [providers, obsidian] = await Promise.all([
    getAgentPlan().then((plan) => checkProviders(plan)),
    checkObsidian().catch((error) => ({ kind: 'error', text: `Obsidian: ${error.message}` }))
  ])
  // A newer check (another key, another folder) has the last word.
  return check === healthCheck ? serviceHealth.set(providers, obsidian) : serviceHealth.snapshot()
})

// IPC: Minimize Window
ipcMain.on('minimize-window', () => {
  // With no Dock or taskbar button to come back from, the menu bar icon and the shortcut do it.
  if (mainWindow) hideWindow()
})

// IPC: Close Window
ipcMain.on('close-window', () => {
  app.quit()
})

let expandedWindowWidth = 900
let transcriptWindowCollapsed = false

// During a meeting the window can follow the length of the answers: the renderer reports the
// height its content needs and the window grows or shrinks downwards, never past the screen.
const AUTO_HEIGHT_MIN = 360
ipcMain.on('fit-window-height', (_event, height) => {
  if (!mainWindow || mainWindow.isDestroyed() || !currentMeetingData) return
  // A late report must not stretch the floating button of a collapsed meeting.
  if (isHubView()) return
  if (mainWindow.isMaximized() || mainWindow.isFullScreen() || !Number.isFinite(height)) return
  const bounds = mainWindow.getBounds()
  const workArea = screen.getDisplayMatching(bounds).workArea
  const available = workArea.y + workArea.height - bounds.y
  const [, minimumHeight] = mainWindow.getMinimumSize()
  const target = Math.round(Math.min(Math.max(height, minimumHeight, AUTO_HEIGHT_MIN), available))
  if (Math.abs(target - bounds.height) < 4) return
  mainWindow.setBounds({ ...bounds, height: target })
})

ipcMain.on('set-transcript-collapsed', (_event, collapsed) => {
  if (
    !mainWindow ||
    mainWindow.isDestroyed() ||
    typeof collapsed !== 'boolean' ||
    collapsed === transcriptWindowCollapsed
  )
    return
  if (mainWindow.isMaximized()) mainWindow.unmaximize()
  const [width, height] = mainWindow.getSize()
  if (collapsed) {
    expandedWindowWidth = width
    mainWindow.setSize(Math.min(width, 560), height)
  } else {
    mainWindow.setSize(Math.max(expandedWindowWidth, width), height)
  }
  transcriptWindowCollapsed = collapsed
})

// IPC: Stop meeting manually.
ipcMain.on('stop-meeting', () => {
  console.log('[Main] Stopping meeting session manually.')
  handleStopSession()
  if (mainWindow && transcriptWindowCollapsed) {
    const [, height] = mainWindow.getSize()
    mainWindow.setSize(expandedWindowWidth, height)
    transcriptWindowCollapsed = false
  }

  // Unlock mouse events and notify renderer
  setMeetingInteractive(true)
})

// IPC: Start meeting.
ipcMain.on('start-meeting', async (_event, data) => {
  // A previous meeting may still be writing its files.
  await handleStopSession()
  // The live transcription needs the machine; an unfinished final pass can be redone from the history.
  finalTranscriptionJob?.controller.abort()

  // Load the matching local speech recognition model before audio capture begins.
  const meetingProfile = configureAI(data)
  harnessSearchConfig = await loadHarnessSearchConfig(data)
  console.log(`[Terminology] Loaded ${applyTerminology(data?.terminology)} glossary term(s).`)
  currentAudioOutputDevice =
    typeof data?.audioOutputDevice === 'string' ? data.audioOutputDevice : ''
  recentUtterances = []
  pendingMicUtterances = []
  meetingDiagnostics = []
  autoAnswerEnabled = data?.autoAnswer !== false

  try {
    meetingRecorder = createMeetingRecorder({
      baseDir: meetingsDirectory,
      meeting: { ...meetingProfile, transcriberModel: data?.transcriberModel || '' }
    })
    console.log(`[Meeting] Recording to: ${meetingRecorder.dir}`)
  } catch (error) {
    meetingRecorder = null
    console.error(`[Meeting] Recording is disabled: ${error.message}`)
    logRuntimeEvent('meeting_recorder_failed', { message: error.message })
  }
  currentMeetingData = meetingProfile

  // The vocabulary prompt makes Whisper expect the meeting's own names and acronyms.
  setTranscriptionHandlers({ onFinal: handleFinalUtterance, onPartial: handlePartialUtterance })
  configureTranscriber(meetingProfile.language, data?.transcriberModel, {
    prompt: buildVocabularyPrompt(meetingProfile.meetingContext, meetingProfile.language)
  })

  // Start audio capture in system monitor mode initially
  switchAudioSource('system')

  // Lock click-through on start, unless the meeting was already collapsed into the hub
  if (mainWindow && !isHubView()) {
    setMeetingInteractive(false)
  }
})

// The renderer explicitly prepares local sources before capture begins, so startup
// can report an actionable status without delaying audio capture unexpectedly.
// Preparing the sources runs in short slices (see cooperative.js) so the window stays usable;
// its progress goes to the loading screen and the user can cancel it.
let knowledgeJob = null

ipcMain.handle('prepare-knowledge-sources', async (_event, data) => {
  activeSourceFilter = 'all'
  knowledgeJob?.abort()
  const controller = new AbortController()
  knowledgeJob = controller
  let lastSent = 0
  const report = (progress, force = false) => {
    const now = Date.now()
    if (!force && now - lastSent < 100) return
    lastSent = now
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('knowledge-progress', progress)
    }
  }
  try {
    const status = await indexKnowledgeSources(data, {
      signal: controller.signal,
      onProgress: (progress) => report(progress)
    })
    // Names in the notes become vocabulary for the transcription; this runs once, before the meeting.
    report({ phase: 'vocabulary', done: 0, total: 1 }, true)
    const vocabulary = await buildVocabulary(getIndexedChunks(), {
      signal: controller.signal,
      onProgress: (done, total) => report({ phase: 'vocabulary', done, total })
    })
    console.log(
      `[Vocabulary] Learned ${vocabulary.terms} name(s) from the notes in ${vocabulary.ms} ms.`
    )
    return { ...status, vocabularyTerms: vocabulary.terms }
  } catch (error) {
    if (error.name === 'AbortError') return { cancelled: true }
    throw error
  } finally {
    if (knowledgeJob === controller) knowledgeJob = null
  }
})

ipcMain.on('cancel-knowledge-sources', () => knowledgeJob?.abort())

ipcMain.handle('get-audio-outputs', () => listAudioOutputs())
ipcMain.handle('get-transcription-models', () => listTranscriptionModels())
ipcMain.handle('get-transcriber-status', () => getTranscriberStatus())

ipcMain.on('native-audio-chunk', (_event, chunk, channel) => {
  if (process.platform === 'darwin' && currentMeetingData) {
    handleCapturedAudio(Buffer.from(chunk), channel === CHANNEL_ME ? CHANNEL_ME : CHANNEL_OTHERS)
  }
})

ipcMain.on('native-audio-capture-error', (_event, message) => {
  logRuntimeEvent('native_audio_capture_error', { platform: process.platform, message })
  console.error(`[Native Audio] ${message}`)
})

// Native folder pickers used by the initial setup form.
ipcMain.handle('select-folders', async (_event, { multiple = false, limit = 2, title } = {}) => {
  // The system's window needs the keyboard and the app in front; afterwards both are given back.
  windowFocus.hold()
  if (process.platform === 'darwin') app.focus({ steal: true })
  const options = {
    title:
      title ||
      (multiple ? `Selecione até ${limit} pastas de projeto` : 'Selecione a pasta do Obsidian'),
    properties: ['openDirectory', ...(multiple ? ['multiSelections'] : [])]
  }
  // GNOME centres the picker on the window it belongs to, and from the corner of the screen its
  // buttons end up outside.
  const result = await (isLinux
    ? dialog.showOpenDialog(options)
    : dialog.showOpenDialog(mainWindow, options))
  windowFocus.release()
  if (process.platform === 'darwin') {
    app.hide()
    mainWindow?.showInactive()
  }

  return {
    canceled: result.canceled,
    // The meeting setup supports at most two project folders; the partner asks for its own limit.
    filePaths: multiple ? result.filePaths.slice(0, limit) : result.filePaths.slice(0, 1)
  }
})

// IPC: Toggle Audio Source
ipcMain.on('toggle-audio-source', (_event, source) => {
  switchAudioSource(source)
})

ipcMain.on('ask-meeting-question', (_event, question) => {
  const text = typeof question === 'string' ? question.trim() : ''
  if (!text || !currentMeetingData) return
  const elapsedMs = meetingElapsedMs()
  meetingRecorder?.addUtterance({ speaker: 'manual', text, startMs: elapsedMs, endMs: elapsedMs })
  sendToWindow('on-transcription', { speaker: 'manual', label: speakerLabel('manual'), text })
  generateMeetingAnswer(text)
})

ipcMain.on('set-auto-answer', (_event, enabled) => {
  autoAnswerEnabled = enabled !== false
  // Switching off also stops an answer that is being generated.
  if (!autoAnswerEnabled) activeAnswerController?.abort()
})

ipcMain.on('retry-last-meeting-question', () => {
  if (lastMeetingQuestion && currentMeetingData) generateMeetingAnswer(lastMeetingQuestion)
})

ipcMain.on('set-knowledge-source-filter', (_event, source) => {
  activeSourceFilter = typeof source === 'string' && source ? source : 'all'
})

// IPC: Interactive and Clickthrough Window Hover controls
ipcMain.on('set-window-interactive', () => {
  setMeetingInteractive(true)
})

ipcMain.on('set-window-clickthrough', () => {
  setMeetingInteractive(false)
})

// IPC: Standard Window Maximize
ipcMain.on('maximize-window', () => {
  if (mainWindow) {
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize()
    } else {
      mainWindow.maximize()
    }
  }
})

// IPC Handler: read and return saved meeting sessions.
ipcMain.handle('get-saved-meetings', async () => {
  try {
    return await listSavedMeetings(meetingsDirectory)
  } catch (err) {
    console.error('[Main] get-saved-meetings failed:', err.message)
    return []
  }
})

// AI providers. Every handler answers with the public state (never a key) or an error message.
async function providerAction(action) {
  try {
    const result = await action()
    return { ...(result || {}), state: await getProviderState() }
  } catch (error) {
    return { error: error.message, state: await getProviderState() }
  }
}
ipcMain.handle('ai-providers:get', () => getProviderState())
ipcMain.handle('ai-providers:add-key', (_event, key) => providerAction(() => addProviderKey(key)))
ipcMain.handle('ai-providers:remove', (_event, id) => providerAction(() => removeProvider(id)))
ipcMain.handle('ai-providers:select', (_event, { provider, model } = {}) =>
  providerAction(() => selectAgentModel(provider, model))
)
ipcMain.handle('ai-providers:refresh', (_event, id) =>
  providerAction(() => refreshProviderModels(id))
)
ipcMain.handle('ai-providers:claude-code', (_event, options) =>
  providerAction(() => configureClaudeCode(options))
)
ipcMain.handle('ai-providers:ollama', (_event, options) =>
  providerAction(() => configureOllama(options))
)

// The renderer asks for confirmation first; deleting goes through the system Trash so a mistake can be undone.
ipcMain.handle('delete-meeting', async (_event, filename) => {
  const path = await resolveSavedMeetingPath(meetingsDirectory, filename)
  if (!path) return { error: 'Reunião não encontrada.' }
  if (meetingRecorder && resolve(meetingRecorder.dir) === resolve(path)) {
    return { error: 'Esta reunião ainda está sendo gravada.' }
  }
  if (finalTranscriptionJob && resolve(finalTranscriptionJob.folder) === resolve(path)) {
    finalTranscriptionJob.controller.abort()
  }
  try {
    await shell.trashItem(path)
    // The Trash move can finish a moment after the promise; the history is read again right after.
    for (let attempt = 0; attempt < 20 && existsSync(path); attempt += 1) await sleep(50)
    return { deleted: true }
  } catch (error) {
    console.error(`[Meeting] Could not move ${path} to the Trash: ${error.message}`)
    return { error: 'Não foi possível mover a reunião para a Lixeira.' }
  }
})

ipcMain.on('open-meeting-folder', (_event, folder) => {
  // Only folders inside the meetings directory may be opened from the renderer.
  if (isMeetingFolder(folder)) shell.openPath(folder)
})

ipcMain.handle('export-final-transcript', async (_event, { folder, destination }) => {
  try {
    const path = await exportFinalTranscript({ meetingsDirectory, folder, destination })
    return { path }
  } catch (error) {
    return { error: error.message }
  }
})

ipcMain.on('generate-final-transcript', (_event, folder) => {
  if (isMeetingFolder(folder) && !currentMeetingData) startFinalTranscription(folder)
})

// Persistent profile values are intentionally exposed without API keys.
ipcMain.handle('set-content-protection', (_event, enabled) => {
  if (!mainWindow || mainWindow.isDestroyed()) return CONTENT_PROTECTION
  mainWindow.setContentProtection(enabled === true)
  return mainWindow.isContentProtected()
})
ipcMain.handle('get-content-protection', () =>
  mainWindow && !mainWindow.isDestroyed() ? mainWindow.isContentProtected() : CONTENT_PROTECTION
)
ipcMain.handle('get-default-meeting-profile', () => ({
  ...getDefaultMeetingProfile(),
  terminology: DEFAULT_TERMINOLOGY
}))
ipcMain.handle('get-meeting-settings', () => getMeetingSettings())
ipcMain.handle('save-meeting-settings', async (_event, settings) => {
  await saveMeetingSettings(settings)
  windowFocus.setEnabled(settings?.keepOtherAppFocused !== false)
  return true
})

// App Lifecycle
app.whenReady().then(() => {
  if (!isMainInstance) return
  electronApp.setAppUserModelId('com.datawatch.app')
  if (process.platform === 'darwin' && !app.isPackaged) app.dock?.setIcon(dockIcon)
  migrateLegacySettings()
  // Created up front, so a folder that cannot be written shows up at startup and not mid-meeting.
  try {
    mkdirSync(meetingsDirectory, { recursive: true })
    console.log(`[Paths] Meetings: ${meetingsDirectory} | Logs: ${appPaths.logs}`)
  } catch (error) {
    console.error(`[Paths] Cannot write meetings to ${meetingsDirectory}: ${error.message}`)
    logRuntimeEvent('meetings_directory_unwritable', { message: error.message })
  }

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  // The installed app is born without a Dock icon (LSUIElement); this does the same in development.
  if (process.platform === 'darwin') app.setActivationPolicy('accessory')
  createWindow()
  for (const change of ['display-added', 'display-removed', 'display-metrics-changed']) {
    screen.on(change, () =>
      sendToWindow('displays-changed', describeDisplays(screen.getAllDisplays()))
    )
  }
  createMenuBarIcon({
    isWindowVisible: () => Boolean(mainWindow?.isVisible()),
    onToggle: toggleWindow,
    onQuit: () => app.quit()
  })
  getMeetingSettings().then((settings) => {
    windowFocus.setEnabled(settings.keepOtherAppFocused !== false)
    return loadShortcuts(settings)
  })

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
    // Opening the app again also brings back a hidden window.
    else if (mainWindow && !mainWindow.isVisible()) mainWindow.showInactive()
  })
})

app.on('window-all-closed', () => {
  handleStopSession()
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

// Quitting waits for the recording and transcript of the current meeting to be written.
app.on('before-quit', (event) => {
  if (isQuitting || (!currentMeetingData && !stopPromise)) return
  event.preventDefault()
  isQuitting = true
  handleStopSession().finally(() => app.quit())
})

app.on('will-quit', () => {
  stopPartner()
  finalTranscriptionJob?.controller.abort()
  globalShortcut.unregisterAll()
})
