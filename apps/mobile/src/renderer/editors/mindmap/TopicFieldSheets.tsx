import { useEffect, useState } from 'react'
import {
  linkFromInput,
  linkInputKind,
} from '../../../../../mindmap/src/renderer/document/link-input'
import type { MapController } from '../../../../../mindmap/src/renderer/map/controller'
import { pictureType } from '../../../../../mindmap/src/renderer/map/images'
import { Sheet } from '../../components/Sheet'
import { Button, StickyActions } from '../../ds'
import { useMobileLocale } from '../../i18n'
import { pickImageFile } from '../pickPicture'
import type { MindmapDocumentController, TopicSheetRequest } from './document'

/** Same 10 MiB limit as desktop mind map picture attachments (`ai/image-tools.ts`). */
const MAX_PICTURE_BYTES = 10 * 1024 * 1024

export interface TopicFieldSheetsProps {
  readonly doc: MindmapDocumentController
  readonly controller: MapController | null
  readonly request: TopicSheetRequest | null
  readonly onClose: () => void
  readonly onChanged: () => void
}

async function redrawFileAsPng(file: File): Promise<Uint8Array | null> {
  if (typeof createImageBitmap !== 'function') return null
  const bitmap = await createImageBitmap(file)
  try {
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(bitmap, 0, 0)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (!blob) return null
    return new Uint8Array(await blob.arrayBuffer())
  } finally {
    bitmap.close()
  }
}

/**
 * Picks a photo from the system picker, enforces the 10MB xmind limit, converts non-PNG/JPG/GIF
 * images to PNG, stores into `resources/`, and attaches it to `topicId` in one undoable step.
 */
export async function attachPictureToTopic(
  doc: MindmapDocumentController,
  controller: MapController,
  topicId: string,
): Promise<boolean> {
  const file = await pickImageFile()
  if (!file) return false
  if (file.size > MAX_PICTURE_BYTES) {
    doc.host.showToast({ message: doc.host.translate('mindmapPictureTooLarge'), tone: 'error' })
    return false
  }
  const raw = new Uint8Array(await file.arrayBuffer())
  let ext: 'png' | 'jpg' | 'gif'
  let bytes: Uint8Array = raw
  const detected = pictureType(raw)
  if (detected === 'image/png') ext = 'png'
  else if (detected === 'image/jpeg') ext = 'jpg'
  else if (detected === 'image/gif') ext = 'gif'
  else {
    const converted = await redrawFileAsPng(file).catch(() => null)
    if (!converted || converted.byteLength === 0) {
      doc.host.showToast({
        message: doc.host.translate('mindmapPictureUnsupported'),
        tone: 'error',
      })
      return false
    }
    if (converted.byteLength > MAX_PICTURE_BYTES) {
      doc.host.showToast({ message: doc.host.translate('mindmapPictureTooLarge'), tone: 'error' })
      return false
    }
    bytes = converted
    ext = 'png'
  }

  const entryName = doc.session.addPicture(bytes, ext)
  try {
    controller.commitEdit()
    controller.edit((root) => {
      const target = controller.mind.getObjById(topicId, root) as {
        metadata?: Record<string, unknown>
      } | null
      if (!target) return
      target.metadata = {
        ...(target.metadata ?? {}),
        image: {
          src: `xap:${entryName}`,
          entryName,
          width: null,
          height: null,
        },
      }
    })
    return true
  } catch {
    doc.session.removePicture(entryName)
    doc.host.showToast({ message: doc.host.translate('mindmapPictureFailed'), tone: 'error' })
    return false
  }
}

/** Modal sheets for topic note (read-only or edit), labels (comma-separated), and web link. */
export function TopicFieldSheets({
  doc,
  controller,
  request,
  onClose,
  onChanged,
}: TopicFieldSheetsProps) {
  const { t } = useMobileLocale()
  const [noteDraft, setNoteDraft] = useState('')
  const [labelDraft, setLabelDraft] = useState('')
  const [linkDraft, setLinkDraft] = useState('')

  const topic = request && controller ? controller.topic(request.topicId) : null

  useEffect(() => {
    if (!request || !controller) return
    const info = controller.topic(request.topicId)
    if (!info) return
    if (request.kind === 'note') setNoteDraft(info.note ?? '')
    else if (request.kind === 'label') setLabelDraft(info.labels.join(', '))
    else if (request.kind === 'link') setLinkDraft(info.link ?? '')
    else if (request.kind === 'picture' && !request.readOnly) {
      onClose()
      void attachPictureToTopic(doc, controller, request.topicId).then((ok) => {
        if (ok) onChanged()
      })
    }
  }, [request, controller, doc, onClose, onChanged])

  if (!request || !controller || !topic || request.kind === 'picture') return null

  const title =
    request.kind === 'note'
      ? t('mindmapNote')
      : request.kind === 'label'
        ? t('mindmapLabel')
        : t('mindmapLink')

  const linkKind = request.kind === 'link' ? linkInputKind(linkDraft) : 'empty'

  return (
    <Sheet
      open
      title={title}
      closeLabel={t('cancel')}
      onClose={onClose}
      initialDetent="auto"
      testId={`mindmap-topic-${request.kind}-sheet`}
    >
      {request.kind === 'note' && request.readOnly && (
        <div className="mindmap-field-sheet">
          <p className="mindmap-note-readonly" data-testid="mindmap-note-readonly">
            {topic.note ?? ''}
          </p>
        </div>
      )}

      {request.kind === 'note' && !request.readOnly && (
        <div className="mindmap-field-sheet">
          <textarea
            className="mindmap-textarea"
            value={noteDraft}
            placeholder={t('mindmapNotePlaceholder')}
            onChange={(e) => setNoteDraft(e.target.value)}
            data-testid="mindmap-note-input"
          />
          <StickyActions>
            <Button
              variant="ghost"
              disabled={!topic.note}
              onClick={() => {
                controller.setNote(topic.id, null)
                onChanged()
                onClose()
              }}
            >
              {t('mindmapRemove')}
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                controller.setNote(topic.id, noteDraft)
                onChanged()
                onClose()
              }}
              data-testid="mindmap-note-save"
            >
              {t('mindmapOk')}
            </Button>
          </StickyActions>
        </div>
      )}

      {request.kind === 'label' && !request.readOnly && (
        <div className="mindmap-field-sheet">
          <input
            type="text"
            className="mindmap-text-input"
            value={labelDraft}
            onChange={(e) => setLabelDraft(e.target.value)}
            data-testid="mindmap-label-input"
          />
          <p className="mindmap-field-hint">{t('mindmapLabelHint')}</p>
          <StickyActions>
            <Button
              variant="ghost"
              disabled={topic.labels.length === 0}
              onClick={() => {
                controller.setLabels(topic.id, [])
                onChanged()
                onClose()
              }}
            >
              {t('mindmapRemove')}
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                const parsed = labelDraft
                  .split(',')
                  .map((part) => part.trim())
                  .filter(Boolean)
                controller.setLabels(topic.id, parsed)
                onChanged()
                onClose()
              }}
              data-testid="mindmap-label-save"
            >
              {t('mindmapOk')}
            </Button>
          </StickyActions>
        </div>
      )}

      {request.kind === 'link' && !request.readOnly && (
        <div className="mindmap-field-sheet">
          <input
            type="url"
            className="mindmap-text-input"
            value={linkDraft}
            placeholder="https://"
            onChange={(e) => setLinkDraft(e.target.value)}
            data-testid="mindmap-link-input"
          />
          <p className="mindmap-field-hint">{t('mindmapLinkHint')}</p>
          {linkKind === 'internal' && (
            <p className="mindmap-field-warn" data-testid="mindmap-link-internal-warn">
              {t('mindmapLinkInternal')}
            </p>
          )}
          {linkKind === 'kept' && (
            <p className="mindmap-field-hint" data-testid="mindmap-link-kept-warn">
              {t('mindmapLinkWontOpen')}
            </p>
          )}
          <StickyActions>
            <Button
              variant="ghost"
              disabled={!topic.link}
              onClick={() => {
                controller.setLink(topic.id, null)
                onChanged()
                onClose()
              }}
            >
              {t('mindmapRemove')}
            </Button>
            <Button
              variant="primary"
              disabled={linkKind === 'internal'}
              onClick={() => {
                controller.setLink(topic.id, linkFromInput(linkDraft))
                onChanged()
                onClose()
              }}
              data-testid="mindmap-link-save"
            >
              {t('mindmapOk')}
            </Button>
          </StickyActions>
        </div>
      )}
    </Sheet>
  )
}
