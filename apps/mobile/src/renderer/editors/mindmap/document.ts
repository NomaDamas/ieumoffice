/**
 * Lifecycle, state store, save, recovery, export, and print controller for one opened `.xmind`
 * document in mobile v2 track V1.
 *
 * Reuses PC's `DocumentSession` directly so untouched saves and undone edits write back the exact
 * original archive bytes, and recovery copies never mutate the baseline or dirty state.
 */
import type { ActiveDocState } from '@genoffice/mobile-bridge/session-state'
import { isMobileCommandError, type MobileDocSession } from '@genoffice/mobile-bridge/transport'
import {
  MINDMAP_EXPORT_MIME,
  saveMindmapExport,
  shareMindmapExport,
} from '@genoffice/mobile-bridge/mindmap'
import { sharePdfBytes } from '@genoffice/mobile-bridge/print'
import type {
  MapController,
  TopicRequest,
} from '../../../../../mindmap/src/renderer/map/controller'
import type { DocumentSession } from '../../../../../mindmap/src/renderer/document/session'
import type { OpenNotices } from '../../../../../mindmap/src/renderer/document/open'
import type { EditorDocument, EditorHost, EditorPdfExportResult } from '../editorKind'
import { bytesToBase64 } from './bytes'
import {
  buildMarkdownOutlineBytes,
  buildPdfFromSnapshot,
  buildPngBytes,
  buildSaveThumbnail,
  buildSvgBytes,
  captureSheetSnapshot,
} from './exportMap'
import { exportBaseName } from './strings'

export interface DeleteConfirmRequest {
  readonly count: number
  readonly resolve: (confirmed: boolean) => void
}

export interface TopicSheetRequest {
  readonly kind: TopicRequest
  readonly topicId: string
  readonly readOnly: boolean
}

export interface MindmapUiState {
  readonly activeSheetKey: string
  readonly version: number
  readonly shareSheetOpen: boolean
  readonly deleteConfirm: DeleteConfirmRequest | null
  readonly topicRequest: TopicSheetRequest | null
  readonly exporting: boolean
}

export interface MindmapDocumentOptions {
  readonly session: DocumentSession
  readonly notices: OpenNotices
  readonly mobileSession: MobileDocSession
  readonly recovered: boolean
}

export class MindmapDocumentController {
  readonly session: DocumentSession
  readonly notices: OpenNotices
  readonly host: EditorHost
  readonly recovered: boolean
  #mobileSession: MobileDocSession
  #controllers = new Map<string, MapController>()
  #listeners = new Set<() => void>()
  #state: MindmapUiState
  #revision = 0
  #recoveryDropped = false
  #disposed = false
  #unsubscribeSession: () => void
  #inflightWrites = new Set<Promise<unknown>>()

  constructor(host: EditorHost, options: MindmapDocumentOptions) {
    this.host = host
    this.session = options.session
    this.notices = options.notices
    this.recovered = options.recovered
    this.#mobileSession = options.mobileSession
    const firstKey = this.session.tabs()[0]?.key ?? ''
    this.#state = {
      activeSheetKey: firstKey,
      version: 0,
      shareSheetOpen: false,
      deleteConfirm: null,
      topicRequest: null,
      exporting: false,
    }
    this.#unsubscribeSession = this.session.subscribe(() => {
      if (this.#disposed) return
      this.#revision += 1
      this.host.markDirty(this.session.dirty)
      if (this.session.dirty) this.host.contentChanged()
      this.#bump()
    })
  }

  get mobileSession(): MobileDocSession {
    return this.#mobileSession
  }

  getState = (): MindmapUiState => this.#state

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  #setState(patch: Partial<MindmapUiState>): void {
    this.#state = { ...this.#state, ...patch }
    for (const listener of [...this.#listeners]) listener()
  }

  #bump(): void {
    this.#setState({ version: this.#state.version + 1 })
  }

  notifyMapState(): void {
    if (this.#disposed) return
    this.#bump()
  }

  setActiveSheet(key: string): void {
    if (this.#state.activeSheetKey === key) return
    this.getActiveController()?.commitEdit()
    this.#setState({ activeSheetKey: key, version: this.#state.version + 1 })
  }

  registerController(sheetKey: string, controller: MapController): void {
    this.#controllers.set(sheetKey, controller)
    this.#bump()
  }

  unregisterController(sheetKey: string, controller: MapController): void {
    if (this.#controllers.get(sheetKey) === controller) {
      this.#controllers.delete(sheetKey)
    }
  }

  getController(sheetKey: string): MapController | null {
    return this.#controllers.get(sheetKey) ?? null
  }

  getActiveController(): MapController | null {
    return this.#controllers.get(this.#state.activeSheetKey) ?? null
  }

  getFirstController(): MapController | null {
    const firstKey = this.session.tabs()[0]?.key
    return firstKey ? (this.#controllers.get(firstKey) ?? null) : null
  }

  openShareSheet(): void {
    this.#setState({ shareSheetOpen: true })
  }

  closeShareSheet(): void {
    this.#setState({ shareSheetOpen: false })
  }

  requestTopicSheet(kind: TopicRequest, topicId: string, readOnly: boolean): void {
    this.#setState({ topicRequest: { kind, topicId, readOnly } })
  }

  closeTopicSheet(): void {
    this.#setState({ topicRequest: null })
  }

  confirmHiddenDelete(count: number): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      this.#setState({
        deleteConfirm: {
          count,
          resolve: (confirmed: boolean) => {
            this.#setState({ deleteConfirm: null })
            resolve(confirmed)
          },
        },
      })
    })
  }

  /** Commits any open title edit unless an IME composition is still active. */
  async settleForWrite(): Promise<boolean> {
    const active = this.getActiveController()
    if (active?.composing) {
      await new Promise((r) => setTimeout(r, 80))
      if (active.composing) return false
    }
    active?.commitEdit()
    for (const c of this.#controllers.values()) c.flush()
    return true
  }

  #trackWrite<T>(promise: Promise<T>): Promise<T> {
    this.#inflightWrites.add(promise)
    const cleanup = () => {
      this.#inflightWrites.delete(promise)
    }
    promise.then(cleanup, cleanup)
    return promise
  }

  async save(doc: ActiveDocState, forceSaveAs: boolean): Promise<boolean> {
    if (this.#disposed) return false
    if (!(await this.settleForWrite())) {
      this.host.showToast({
        message: this.host.translate('saveStateFailed'),
        tone: 'error',
      })
      return false
    }

    const task = (async (): Promise<boolean> => {
      try {
        const revAtStart = this.#revision
        const thumbnail = this.session.document.changed
          ? await buildSaveThumbnail(this.session, this.getFirstController())
          : null
        const bytes = await this.session.produceBytes({ thumbnail })
        const bytesBase64 = bytesToBase64(bytes)

        const writeSaveAs = async (): Promise<boolean> => {
          try {
            const suggestedName = doc.session.name.toLowerCase().endsWith('.xmind')
              ? doc.session.name
              : `${exportBaseName(doc.session.name)}.xmind`
            const saved = await this.host.client.saveAsFileBytes({
              sessionId: doc.session.sessionId,
              suggestedName,
              format: 'xmind',
              bytesBase64,
            })
            this.#mobileSession = saved
            const stillClean = this.#revision === revAtStart
            if (stillClean) this.session.markWritten()
            this.host.updateSession({ session: saved, dirty: !stillClean, isUntitled: false })
            this.host.showToast(this.host.translate('savedNotice'))
            await this.host.refreshHome().catch(() => {})
            return true
          } catch (err) {
            if (isMobileCommandError(err) && err.code === 'USER_CANCELLED') return false
            this.host.showToast({
              message: this.host.translate('saveStateFailed'),
              tone: 'error',
            })
            return false
          }
        }

        if (forceSaveAs || doc.isUntitled || !doc.session.writable || doc.session.ephemeral) {
          return await writeSaveAs()
        }

        try {
          await this.host.client.saveFileBytes(doc.session.sessionId, bytesBase64)
          const stillClean = this.#revision === revAtStart
          if (stillClean) {
            this.session.markWritten()
            this.host.markDirty(false)
          }
          this.host.showToast(this.host.translate('savedNotice'))
          await this.host.refreshHome().catch(() => {})
          return true
        } catch (err) {
          if (isMobileCommandError(err) && err.code === 'READ_ONLY_URI') {
            this.host.setNotice(this.host.translate('readonlyShareNotice'))
            return await writeSaveAs()
          }
          this.host.showToast({
            message: this.host.translate('saveStateFailed'),
            tone: 'error',
          })
          return false
        }
      } catch {
        this.host.showToast({
          message: this.host.translate('saveStateFailed'),
          tone: 'error',
        })
        return false
      }
    })()

    return this.#trackWrite(task)
  }

  async writeRecovery(doc: ActiveDocState): Promise<void> {
    if (this.#disposed || this.#recoveryDropped) return
    const active = this.getActiveController()
    if (active?.composing) return
    if (active?.editingText) active.commitEdit()
    for (const c of this.#controllers.values()) c.flush()

    const task = (async () => {
      const bytes = await this.session.recoveryBytes()
      if (this.#disposed || this.#recoveryDropped) return
      await this.host.client.recoveryWrite({
        docKey: doc.session.docKey,
        format: 'xmind',
        title: doc.session.name,
        bytesBase64: bytesToBase64(bytes),
      })
    })()

    await this.#trackWrite(task)
  }

  dropRecovery(): void {
    this.#recoveryDropped = true
  }

  async changesKnown(): Promise<void> {
    await this.settleForWrite()
  }

  async settled(): Promise<void> {
    while (this.#inflightWrites.size > 0) {
      await Promise.allSettled([...this.#inflightWrites])
    }
  }

  async exportPdf(doc: ActiveDocState): Promise<EditorPdfExportResult | null> {
    if (this.#disposed) return null
    await this.settleForWrite()
    const active = this.getActiveController()
    if (!active) return null
    const snapshot = await captureSheetSnapshot(this.session, active)
    if (!snapshot) return null
    const bytes = await buildPdfFromSnapshot(snapshot)
    return {
      kind: 'bytes',
      bytes,
      fileName: `${exportBaseName(doc.session.name)}.pdf`,
    }
  }

  async shareOriginal(): Promise<void> {
    if (this.#disposed) return
    try {
      await this.settleForWrite()
      const bytes = await this.session.recoveryBytes()
      const suggestedName = this.#mobileSession.name.toLowerCase().endsWith('.xmind')
        ? this.#mobileSession.name
        : `${exportBaseName(this.#mobileSession.name)}.xmind`
      await this.host.client.shareFile({
        sessionId: this.#mobileSession.sessionId,
        suggestedName,
        mode: this.session.dirty ? 'edited' : 'original',
        bytesBase64: bytesToBase64(bytes),
      })
    } catch (err) {
      if (isMobileCommandError(err) && err.code === 'USER_CANCELLED') return
      this.host.showToast({
        message: this.host.translate('mindmapExportFailed'),
        tone: 'error',
      })
    }
  }

  async exportArtifact(
    format: 'png' | 'svg' | 'md' | 'pdf',
    action: 'save' | 'share',
  ): Promise<void> {
    if (this.#disposed || this.#state.exporting) return
    await this.settleForWrite()
    this.#setState({ exporting: true })
    try {
      const base = exportBaseName(this.#mobileSession.name)
      if (format === 'md') {
        const bytes = buildMarkdownOutlineBytes(this.session)
        const payload = {
          suggestedName: `${base}.md`,
          mime: MINDMAP_EXPORT_MIME.md,
          bytesBase64: bytesToBase64(bytes),
        }
        if (action === 'save') await saveMindmapExport(this.host.client, payload)
        else await shareMindmapExport(this.host.client, payload)
        if (action === 'save') this.host.showToast(this.host.translate('mindmapExportDone'))
        return
      }

      const active = this.getActiveController()
      if (!active) throw new Error('no active mind map sheet')
      const snapshot = await captureSheetSnapshot(this.session, active)
      if (!snapshot) throw new Error('sheet snapshot unavailable')

      if (format === 'pdf') {
        const bytes = await buildPdfFromSnapshot(snapshot)
        await sharePdfBytes(this.host.client, {
          sessionId: this.#mobileSession.sessionId,
          suggestedName: `${base}.pdf`,
          bytes,
        })
        return
      }

      const bytes = format === 'svg' ? buildSvgBytes(snapshot) : await buildPngBytes(snapshot)
      const payload = {
        suggestedName: `${base}.${format}`,
        mime: format === 'svg' ? MINDMAP_EXPORT_MIME.svg : MINDMAP_EXPORT_MIME.png,
        bytesBase64: bytesToBase64(bytes),
      }
      if (action === 'save') {
        await saveMindmapExport(this.host.client, payload)
        this.host.showToast(this.host.translate('mindmapExportDone'))
      } else {
        await shareMindmapExport(this.host.client, payload)
      }
    } catch (err) {
      if (isMobileCommandError(err) && err.code === 'USER_CANCELLED') return
      this.host.showToast({
        message: this.host.translate('mindmapExportFailed'),
        tone: 'error',
      })
    } finally {
      if (!this.#disposed) this.#setState({ exporting: false })
    }
  }

  dispose(): void {
    if (this.#disposed) return
    this.#disposed = true
    this.#unsubscribeSession()
    if (this.#state.deleteConfirm) {
      this.#state.deleteConfirm.resolve(false)
    }
    for (const c of this.#controllers.values()) c.destroy()
    this.#controllers.clear()
    this.#listeners.clear()
  }

  toEditorDocument(Workspace: EditorDocument['Workspace']): EditorDocument {
    return {
      Workspace,
      editable: true,
      aiAvailable: false,
      exportPdfScope: 'sheet',
      save: (doc, forceSaveAs) => this.save(doc, forceSaveAs),
      share: async () => {
        this.openShareSheet()
      },
      exportPdf: (doc) => this.exportPdf(doc),
      writeRecovery: (doc) => this.writeRecovery(doc),
      changesKnown: () => this.changesKnown(),
      dropRecovery: () => this.dropRecovery(),
      settled: () => this.settled(),
      dispose: () => this.dispose(),
    }
  }
}
