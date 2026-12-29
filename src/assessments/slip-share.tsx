import React from 'react';
import { useLang } from '../lib/i18n.jsx';

/**
 * The frame around every student report: a toolbar that copies the report as an image or sends it to
 * the family on Zalo, and the "stage" that image is taken of.
 *
 * Shared by the classic monthly slip, the report by unit and the mock exam report, so the three can
 * not disagree about who a report is sent to.
 */

const SHARE_CSS = `
.rslip-page {
  min-height: 100vh;
  background: #F4F1EA;
  padding: 24px 16px 48px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16px;
  font-family: 'Segoe UI', system-ui, -apple-system, sans-serif;
}
.rslip-bar {
  display: flex;
  gap: 10px;
  align-items: center;
  flex-wrap: wrap;
  justify-content: center;
  background: #fff;
  border: 1px solid #D9D2C4;
  border-radius: 10px;
  padding: 10px 12px;
  font-size: 14px;
  color: #3B3226;
}
.rslip-bar button {
  font: inherit;
  padding: 6px 12px;
  border: 1px solid #B9AE99;
  border-radius: 7px;
  background: #fff;
  color: #3B3226;
  cursor: pointer;
}
.rslip-bar button.is-primary {
  background: #F2762E;
  border-color: #D9631F;
  color: #fff;
  font-weight: 700;
}
.rslip-bar button:disabled { opacity: 0.6; cursor: default; }
.rslip-bar__msg { font-size: 13px; color: #5C6F4A; font-weight: 600; }
.rslip-bar__msg--err { color: #B3261E; }
/* The exported image is exactly this node, so it carries the shadow-free white background. */
.rslip-stage { background: #fff; box-shadow: 0 2px 10px rgba(0, 0, 0, 0.12); }
/* A report can be wider than the window; it scrolls here, outside the captured node. */
.rslip-scroll { max-width: 100%; overflow-x: auto; }
`;

/**
 * `error` is the rasterizer — no image exists. `send_failed` is its opposite: the image was fine
 * and the upload or the Zalo call was not. Kept apart because collapsing them once made a 401
 * read as a broken renderer; see app/routes/zalo-send-card.tsx.
 */
type CopyState = {
  kind: 'idle' | 'busy' | 'copied' | 'downloaded' | 'error' | 'sent' | 'not_linked' | 'send_failed';
};

/** "Bảo An" -> "bảo-an", for a file name a teacher can recognise. */
export const fileSlug = (name: string) => name.replace(/\s+/g, '-').toLowerCase();

export function SlipShare({
  fileName,
  studentId,
  caption,
  remarkId,
  controls,
  children,
}: {
  fileName: string;
  studentId: string;
  /** The text sent with the image. */
  caption: string;
  /** monthly_remarks row to stamp as sent, when there is one. */
  remarkId?: string;
  /** Extra toolbar buttons, e.g. the shape switch. */
  controls?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { t } = useLang();
  const stageRef = React.useRef<HTMLDivElement>(null);
  const [copy, setCopy] = React.useState<CopyState>({ kind: 'idle' });

  const copyImage = async () => {
    const node = stageRef.current;
    if (!node) return;
    setCopy({ kind: 'busy' });
    try {
      // Imported on click rather than at module scope: the route is server-rendered first.
      const { toBlob } = await import('html-to-image');
      const blob = await toBlob(node, { pixelRatio: 2, backgroundColor: '#ffffff' });
      if (!blob) throw new Error('rasterize failed');

      if (typeof ClipboardItem === 'function' && navigator.clipboard?.write) {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        setCopy({ kind: 'copied' });
      } else {
        download(blob, fileName);
        setCopy({ kind: 'downloaded' });
      }
    } catch {
      // A refused clipboard write still deserves to produce the image.
      try {
        const { toBlob } = await import('html-to-image');
        const blob = await toBlob(stageRef.current!, { pixelRatio: 2, backgroundColor: '#ffffff' });
        if (!blob) throw new Error('rasterize failed');
        download(blob, fileName);
        setCopy({ kind: 'downloaded' });
      } catch {
        setCopy({ kind: 'error' });
      }
    }
  };

  /**
   * Send the report to the family, replacing copy-open-paste.
   *
   * `student:` here, not the fee slip's `parent-of:`. The two carry different things: a bill must
   * reach an adult, whereas this is the student's own report and a student reading it is fine —
   * so it goes to every chat linked to them, by parent record or directly, deduped. Nothing else
   * sends this, unlike the evening preview; a monthly report is posted by hand or not at all.
   */
  const sendToZalo = async () => {
    const node = stageRef.current;
    if (!node) return;
    setCopy({ kind: 'busy' });

    let blob: Blob | null;
    try {
      const { toBlob } = await import('html-to-image');
      blob = await toBlob(node, { pixelRatio: 2, backgroundColor: '#ffffff' });
      if (!blob) throw new Error('rasterize failed');
    } catch {
      setCopy({ kind: 'error' });
      return;
    }

    try {
      const body = new FormData();
      body.set('file', blob, fileName);
      body.set('target', `student:${studentId}`);
      body.set('caption', caption);
      // Lets the server stamp monthly_remarks.sent_at — only when there is a saved remark to stamp.
      if (remarkId) body.set('remarkId', remarkId);
      // NOT /api/zalo/… — that prefix is bearer-only and this page carries a cookie.
      const res = await fetch('/zalo-send-card', { method: 'POST', body });
      if (res.ok) setCopy({ kind: 'sent' });
      else if (res.status === 409) setCopy({ kind: 'not_linked' });
      else {
        console.error('[zalo] send-card failed', { status: res.status });
        setCopy({ kind: 'send_failed' });
      }
    } catch {
      setCopy({ kind: 'send_failed' });
    }
  };

  return (
    <div className="rslip-page">
      <style dangerouslySetInnerHTML={{ __html: SHARE_CSS }} />

      <div className="rslip-bar">
        {controls}
        <button
          type="button"
          className="is-primary"
          onClick={() => void copyImage()}
          disabled={copy.kind === 'busy'}
        >
          {t('slip_copy_image')}
        </button>
        <button type="button" onClick={() => void sendToZalo()} disabled={copy.kind === 'busy'}>
          {t('zalo_send')}
        </button>
        {copy.kind === 'copied' && <span className="rslip-bar__msg">{t('copied')}</span>}
        {copy.kind === 'downloaded' && (
          <span className="rslip-bar__msg">{t('slip_downloaded')}</span>
        )}
        {copy.kind === 'sent' && <span className="rslip-bar__msg">{t('zalo_sent_student')}</span>}
        {/* Not an error: this family has simply not paired yet, and /config is where that is fixed. */}
        {copy.kind === 'not_linked' && (
          <span className="rslip-bar__msg">{t('zalo_not_linked_student')}</span>
        )}
        {copy.kind === 'send_failed' && (
          <span className="rslip-bar__msg rslip-bar__msg--err">{t('zalo_send_failed')}</span>
        )}
        {copy.kind === 'error' && (
          <span className="rslip-bar__msg rslip-bar__msg--err">{t('slip_copy_failed')}</span>
        )}
      </div>

      <div className="rslip-scroll">
        <div className="rslip-stage" ref={stageRef}>
          {children}
        </div>
      </div>
    </div>
  );
}

function download(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}
