import { useRef } from "react";
import { createPortal } from "react-dom";
import { Download, Printer } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { Brand, Modal } from "@/components/ui";
import { qrPayload } from "@/services/queueService";
import type { Counter } from "@/types";
import { counterLabel } from "@/utils/format";
import { useApp } from "@/context/AppContext";

export function CounterQR({
  counter,
  onClose,
}: {
  counter: Counter;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null),
    { notify } = useApp();
  function download() {
    const svg = ref.current?.querySelector("svg");
    if (!svg) return;
    const content = new XMLSerializer().serializeToString(svg),
      href = URL.createObjectURL(
        new Blob([content], { type: "image/svg+xml" }),
      );
    const a = document.createElement("a");
    a.href = href;
    a.download = `intelliq-counter-${counter.number}-qr.svg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
    notify("Counter QR code downloaded.");
  }
  const placard = (forPrint = false) => (
    <div className="print-qr">
      <Brand small />
      <span className="micro-label">Scan to join the queue</span>
      <div ref={forPrint ? undefined : ref} className="qr-paper">
        <QRCodeSVG
          value={qrPayload(counter.id)}
          level="M"
          size={224}
          marginSize={4}
          title={`${counterLabel(counter.number)} checkout QR`}
          fgColor="#24213d"
        />
      </div>
      <h3>{counter.name}</h3>
      <p>
        {counterLabel(counter.number)} / {counter.id.toUpperCase()}
      </p>
    </div>
  );
  return (
    <>
      <Modal title="Counter QR code" onClose={onClose} className="qr-dialog">
        {placard()}
        <div className="qr-explanation">
          Scan with the IntelliQ customer scanner. This code identifies the
          counter; it does not create a token.
        </div>
        <div className="dialog-actions">
          <button className="btn secondary" onClick={() => window.print()}>
            <Printer size={15} />
            Print QR
          </button>
          <button className="btn primary" onClick={download}>
            <Download size={15} />
            Download QR
          </button>
        </div>
      </Modal>
      {createPortal(
        <div className="qr-print-sheet">{placard(true)}</div>,
        document.body,
      )}
    </>
  );
}
