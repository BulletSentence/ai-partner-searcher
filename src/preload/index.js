import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'
import { isWaylandSession } from '../main/linuxSession'

// Custom APIs for renderer
const api = {
  exportFinalTranscript: (data) => ipcRenderer.invoke('export-final-transcript', data),
  isMac: process.platform === 'darwin',
  isLinux: process.platform === 'linux',
  isWayland: isWaylandSession(process),
  onTranscription: (callback) =>
    ipcRenderer.on('on-transcription', (_event, value) => callback(value)),
  onTranscriptionPartial: (callback) =>
    ipcRenderer.on('on-transcription-partial', (_event, value) => callback(value)),
  onMeetingSaved: (callback) =>
    ipcRenderer.on('meeting-saved', (_event, folder) => callback(folder)),
  openMeetingFolder: (folder) => ipcRenderer.send('open-meeting-folder', folder),
  deleteMeeting: (filename) => ipcRenderer.invoke('delete-meeting', filename),
  generateFinalTranscript: (folder) => ipcRenderer.send('generate-final-transcript', folder),
  onFinalTranscriptStatus: (callback) =>
    ipcRenderer.on('final-transcript-status', (_event, status) => callback(status)),
  onAiAnswer: (callback) => ipcRenderer.on('on-ai-answer', (_event, value) => callback(value)),
  onAiAnswerStart: (callback) =>
    ipcRenderer.on('on-ai-answer-start', (_event, value) => callback(value)),
  onAiAnswerDelta: (callback) =>
    ipcRenderer.on('on-ai-answer-delta', (_event, value) => callback(value)),
  onAiAnswerError: (callback) =>
    ipcRenderer.on('on-ai-answer-error', (_event, message) => callback(message)),
  setClickStrip: (height) => ipcRenderer.send('set-click-strip', height),
  onWindowFocus: (callback) => {
    const listener = (_event, focused) => callback(focused)
    ipcRenderer.on('window-focus', listener)
    return () => ipcRenderer.removeListener('window-focus', listener)
  },
  holdFocus: () => ipcRenderer.send('focus:hold'),
  releaseFocus: () => ipcRenderer.send('focus:release'),
  onFocusTaken: (callback) => ipcRenderer.on('focus-taken', () => callback()),
  copyText: (text) => ipcRenderer.invoke('copy-text', text),
  getShortcuts: () => ipcRenderer.invoke('shortcuts:get'),
  setShortcut: (id, accelerator) => ipcRenderer.invoke('shortcuts:set', { id, accelerator }),
  getShortcutsKeeper: () => ipcRenderer.invoke('shortcuts:keeper'),
  suspendShortcuts: (suspended) => ipcRenderer.send('shortcuts:suspend', suspended),
  checkServices: (options) => ipcRenderer.invoke('check-services', options),
  onServiceHealth: (callback) => {
    const listener = (_event, state) => callback(state)
    ipcRenderer.on('service-health', listener)
    return () => ipcRenderer.removeListener('service-health', listener)
  },
  onAiComplement: (callback) =>
    ipcRenderer.on('on-ai-complement', (_event, value) => callback(value)),
  onAiAnswerStatus: (callback) =>
    ipcRenderer.on('on-ai-answer-status', (_event, value) => callback(value)),
  startMeeting: (data) => ipcRenderer.send('start-meeting', data),
  stopMeeting: () => ipcRenderer.send('stop-meeting'),
  askMeetingQuestion: (question) => ipcRenderer.send('ask-meeting-question', question),
  setAutoAnswer: (enabled) => ipcRenderer.send('set-auto-answer', enabled),
  fitWindowHeight: (height) => ipcRenderer.send('fit-window-height', height),
  setTranscriptCollapsed: (collapsed) => ipcRenderer.send('set-transcript-collapsed', collapsed),
  retryLastMeetingQuestion: () => ipcRenderer.send('retry-last-meeting-question'),
  setKnowledgeSourceFilter: (source) => ipcRenderer.send('set-knowledge-source-filter', source),
  setView: (view) => ipcRenderer.invoke('set-view', view),
  setHubHover: (hovered) => ipcRenderer.send('hub-hover', hovered),
  pressHub: () => ipcRenderer.send('hub-press'),
  startHubDrag: () => ipcRenderer.send('hub-drag-start'),
  moveHubDrag: () => ipcRenderer.send('hub-drag-move'),
  endHubDrag: () => ipcRenderer.send('hub-drag-end'),
  onHubState: (callback) => {
    const listener = (_event, state) => callback(state)
    ipcRenderer.on('hub-state', listener)
    return () => ipcRenderer.removeListener('hub-state', listener)
  },
  startPartner: (options) => ipcRenderer.send('partner-start', options),
  stopPartner: () => ipcRenderer.send('partner-stop'),
  lookWithPartner: (question = '') => ipcRenderer.send('partner-look', question),
  collectPartnerPrint: () => ipcRenderer.send('partner-collect'),
  clearPartnerPrints: () => ipcRenderer.send('partner-clear-collected'),
  setPartnerPaused: (paused) => ipcRenderer.send('partner-pause', paused),
  setPartnerContext: (context) => ipcRenderer.send('partner-context', context),
  setPartnerDisplay: (displayId) => ipcRenderer.send('partner-display', displayId),
  chooseSharedScreen: () => ipcRenderer.send('partner-choose-screen'),
  getDisplays: () => ipcRenderer.invoke('displays:list'),
  onDisplaysChanged: (callback) => {
    const listener = (_event, displays) => callback(displays)
    ipcRenderer.on('displays-changed', listener)
    return () => ipcRenderer.removeListener('displays-changed', listener)
  },
  setPartnerInterval: (seconds) => ipcRenderer.send('partner-interval', seconds),
  onPartnerEvent: (callback) => {
    const listener = (_event, value) => callback(value)
    ipcRenderer.on('partner-event', listener)
    return () => ipcRenderer.removeListener('partner-event', listener)
  },
  minimize: () => ipcRenderer.send('minimize-window'),
  close: () => ipcRenderer.send('close-window'),
  onWindowLockChange: (cb) => ipcRenderer.on('window-unlocked', (_e, val) => cb(val)),
  getContentProtection: () => ipcRenderer.invoke('get-content-protection'),
  setContentProtection: (enabled) => ipcRenderer.invoke('set-content-protection', enabled),
  getAiProviders: () => ipcRenderer.invoke('ai-providers:get'),
  addAiProviderKey: (key) => ipcRenderer.invoke('ai-providers:add-key', key),
  removeAiProvider: (id) => ipcRenderer.invoke('ai-providers:remove', id),
  selectAgentModel: (provider, model) =>
    ipcRenderer.invoke('ai-providers:select', { provider, model }),
  refreshAiModels: (id) => ipcRenderer.invoke('ai-providers:refresh', id),
  configureClaudeCode: (options) => ipcRenderer.invoke('ai-providers:claude-code', options),
  configureOllama: (options) => ipcRenderer.invoke('ai-providers:ollama', options),
  getDefaultMeetingProfile: () => ipcRenderer.invoke('get-default-meeting-profile'),
  getMeetingSettings: () => ipcRenderer.invoke('get-meeting-settings'),
  saveMeetingSettings: (settings) => ipcRenderer.invoke('save-meeting-settings', settings),
  getAudioOutputs: () => ipcRenderer.invoke('get-audio-outputs'),
  getTranscriptionModels: () => ipcRenderer.invoke('get-transcription-models'),
  getTranscriberStatus: () => ipcRenderer.invoke('get-transcriber-status'),
  selectFolders: (multiple = false, limit) =>
    ipcRenderer.invoke('select-folders', { multiple, limit }),
  prepareKnowledgeSources: (data) => ipcRenderer.invoke('prepare-knowledge-sources', data),
  cancelKnowledgeSources: () => ipcRenderer.send('cancel-knowledge-sources'),
  onKnowledgeProgress: (callback) => {
    const listener = (_event, progress) => callback(progress)
    ipcRenderer.on('knowledge-progress', listener)
    return () => ipcRenderer.removeListener('knowledge-progress', listener)
  },
  getSavedMeetings: () => ipcRenderer.invoke('get-saved-meetings'),
  toggleAudioSource: (source) => ipcRenderer.send('toggle-audio-source', source),
  onAudioLevel: (cb) => ipcRenderer.on('audio-level', (_e, val) => cb(val)),
  onNativeAudioCaptureStart: (cb) => ipcRenderer.on('start-native-audio-capture', () => cb()),
  onNativeAudioCaptureStop: (cb) => ipcRenderer.on('stop-native-audio-capture', () => cb()),
  sendNativeAudioChunk: (chunk, channel = 0) =>
    ipcRenderer.send('native-audio-chunk', chunk, channel),
  reportNativeAudioError: (message) => ipcRenderer.send('native-audio-capture-error', message),
  setWindowInteractive: () => ipcRenderer.send('set-window-interactive'),
  setWindowClickthrough: () => ipcRenderer.send('set-window-clickthrough'),
  maximize: () => ipcRenderer.send('maximize-window')
}

// Use `contextBridge` APIs to expose Electron APIs to
// renderer only if context isolation is enabled, otherwise
// just add to the DOM global.
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  window.electron = electronAPI
  window.api = api
}
