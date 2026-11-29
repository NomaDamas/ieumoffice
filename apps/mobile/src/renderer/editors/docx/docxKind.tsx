import { lazy, Suspense } from 'react'
import { isMobileCommandError, MobileCommandError } from '@genoffice/mobile-bridge/transport'
import { base64ToBytes } from '@genoffice/mobile-bridge/html'
import { bytesToBase64 } from '@genoffice/mobile-bridge/pdf-tools'
import { EditorShell } from '../../shell/EditorShell'
import type { MobileStringKey } from '../../i18n/strings'
import type { EditorDocument, EditorKind } from '../editorKind'
import { pickImageFile } from '../pickPicture'
import type { ComponentType } from 'react'
import type {
  DocxEditBlock,
  DocxEditorHandle,
  DocxSaveApi,
  DocxToolbarProps,
  MountDocxEditor,
} from './contract'
import { parseDocxOffThread } from './read/parseOffThread'
import { DOCX_READ_MAX_BYTES } from './read/limits'

export interface DocxParts {
  mount: MountDocxEditor | null
  save: DocxSaveApi | null
  Toolbar: ComponentType<DocxToolbarProps> | null
}

async function loadParts(): Promise<DocxParts> {
  const [editor, save, ui] = await Promise.all([
    import('./editor'),
    import('./save'),
    import('./ui'),
  ])
  return { mount: editor.mountDocxEditor, save: save.docxSave, Toolbar: ui.DocxToolbar }
}

const ReadWorkspace = lazy(() => import('./read/Workspace'))
const BLOCK_REASONS: Record<DocxEditBlock, MobileStringKey> = {
  encrypted: 'docxReadEncrypted',
  protected: 'docxReadProtected',
  trackedChanges: 'docxReadTracked',
  tooLarge: 'docxReadTooLarge',
  unsupported: 'docxReadUnsupported',
}

async function pickImage() {
  const file = await pickImageFile()
  return file
    ? { bytes: new Uint8Array(await file.arrayBuffer()), mime: file.type, name: file.name }
    : null
}

export function createDocxEditorKind(
  options: {
    loadParts?: () => Promise<DocxParts>
    parse?: typeof parseDocxOffThread
  } = {},
): EditorKind {
  return {
    id: 'docx',
    formats: ['docx'],
    openExtensions: ['docx'],
    labelKey: 'docxReadKindLabel',
    editable: true,
    hasAi: false,
    recoveryFormat: () => 'docx',
    async open({ session, client, recoveryBytesBase64, isUntitled }) {
      const [parts, data] = await Promise.all([
        (options.loadParts ?? loadParts)(),
        recoveryBytesBase64 ??
          client.readFileBytes(session.sessionId).then((res) => res.bytesBase64),
      ])
      if (data.length > Math.ceil(DOCX_READ_MAX_BYTES / 3) * 4) {
        throw new MobileCommandError({
          code: 'INVALID_ARGUMENT',
          messageKey: 'mobile.docx.tooLarge',
        })
      }
      let bytes: Uint8Array | null = base64ToBytes(data)
      if (bytes.byteLength > DOCX_READ_MAX_BYTES) {
        throw new MobileCommandError({
          code: 'INVALID_ARGUMENT',
          messageKey: 'mobile.docx.tooLarge',
        })
      }
      const saveApi = parts.mount && parts.Toolbar ? parts.save : null
      const check =
        saveApi && (session.writable || isUntitled) ? await saveApi.checkEditable(bytes) : null
      const editable = check?.editable === true
      const readOnlyReason = check?.reason ? BLOCK_REASONS[check.reason] : undefined

      return {
        noticeKey: 'docxReadLayout',
        discard() {
          bytes = null
        },
        start(host): EditorDocument {
          const openedBytes = bytes!
          bytes = null
          let original = editable ? openedBytes : null
          let persisted = original
          const parse = (options.parse ?? parseDocxOffThread)(
            editable ? openedBytes.slice() : openedBytes,
          )
          let handle: DocxEditorHandle | null = null
          let stopChange: (() => void) | undefined
          let mount: Promise<DocxEditorHandle | null> | null = null
          let container: HTMLElement | undefined
          let disposed = false
          let revision = 0
          let saving = false

          const getEditor = (editorOptions: Parameters<MountDocxEditor>[0]) => {
            if (!parts.mount || disposed) return Promise.resolve(null)
            if (mount) return mount
            container = editorOptions.container
            mount = parts
              .mount(editorOptions)
              .then((created) => {
                if (disposed) {
                  created.destroy()
                  return null
                }
                handle = created
                stopChange = created.onChange(() => {
                  revision++
                  host.markDirty(created.isDirty())
                  host.contentChanged()
                })
                return created
              })
              .catch((error: unknown) => {
                mount = null
                throw error
              })
            return mount
          }

          const build = async (): Promise<Uint8Array> => {
            if (!handle?.isDirty()) return persisted!
            const input = handle.getSaveInput()
            const output = await saveApi!.buildBytes(input, original!)
            await saveApi!.verify(output, input)
            return output
          }

          return {
            editable,
            aiAvailable: false,
            Workspace(props) {
              return (
                <Suspense
                  fallback={
                    <EditorShell
                      {...props.frame}
                      mode="view"
                      canEdit={false}
                      quickActions={[]}
                      viewTools={[]}
                      onFitToWidth={() => {}}
                      children={null}
                    />
                  }
                >
                  <ReadWorkspace
                    {...props}
                    result={parse.result}
                    original={original}
                    getEditor={getEditor}
                    editorContainer={container}
                    Toolbar={editable ? parts.Toolbar : null}
                    pickImage={pickImage}
                    readOnlyReason={readOnlyReason}
                  />
                </Suspense>
              )
            },
            async share(doc) {
              try {
                const edited = doc.dirty && original ? bytesToBase64(await build()) : undefined
                await client.shareFile({
                  sessionId: doc.session.sessionId,
                  suggestedName: doc.session.name,
                  ...(edited ? { mode: 'edited', bytesBase64: edited } : { mode: 'original' }),
                })
              } catch (error) {
                if (!(isMobileCommandError(error) && error.code === 'USER_CANCELLED')) throw error
              }
            },
            ...(editable
              ? {
                  async save(doc, forceSaveAs) {
                    if (!original || saving) return false
                    saving = true
                    const started = revision
                    try {
                      const saved = await build()
                      const bytesBase64 = bytesToBase64(saved)
                      let target = doc.session
                      if (forceSaveAs || doc.isUntitled || !doc.session.writable) {
                        target = await client.saveAsFileBytes({
                          sessionId: doc.session.sessionId,
                          suggestedName: doc.session.name,
                          format: 'docx',
                          bytesBase64,
                        })
                      } else {
                        await client.saveFileBytes(doc.session.sessionId, bytesBase64)
                      }
                      persisted = saved
                      const changed = started !== revision
                      if (!changed) handle?.markSaved()
                      host.updateSession({ session: target, dirty: changed, isUntitled: false })
                      return true
                    } catch (error) {
                      if (isMobileCommandError(error) && error.code === 'USER_CANCELLED')
                        return false
                      throw error
                    } finally {
                      saving = false
                    }
                  },
                }
              : {}),
            async writeRecovery(doc) {
              if (!original || saving || disposed || !doc.dirty) return
              const started = revision
              const bytesBase64 = bytesToBase64(await build())
              if (disposed || saving || revision !== started || !handle?.isDirty()) return
              await client.recoveryWrite({
                docKey: doc.session.docKey,
                format: 'docx',
                title: doc.session.name,
                bytesBase64,
              })
            },
            dispose() {
              disposed = true
              parse.dispose()
              stopChange?.()
              handle?.destroy()
              handle = null
              original = null
              persisted = null
            },
          }
        },
      }
    },
  }
}

export const docxEditorKind = createDocxEditorKind()
