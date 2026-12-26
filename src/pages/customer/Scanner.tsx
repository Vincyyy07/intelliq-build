import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  CameraOff,
  CheckCircle2,
  Clock3,
  Info,
  ListOrdered,
  QrCode,
  ScanLine,
  Store,
} from "lucide-react";
import { Link } from "react-router-dom";
import { QRCodeCanvas } from "qrcode.react";
import QrScanner from "qr-scanner";
import { useApp } from "@/context/AppContext";
import {
  Field,
  InlineError,
  PageTitle,
  PanelHeading,
  Spinner,
  Status,
} from "@/components/ui";
import { qrPayload, queuePreview, scanService } from "@/services/queueService";
import { counterLabel, errorText, time } from "@/utils/format";
import type { ScanReceipt } from "@/types";

export function ScannerPage() {
  const { state } = useApp(),
    video = useRef<HTMLVideoElement>(null),
    demoCode = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<"camera" | "demo">("camera"),
    [cameraState, setCameraState] = useState<"loading" | "ready" | "denied">(
      "loading",
    );
  const [attempt, setAttempt] = useState(0),
    [receipt, setReceipt] = useState<ScanReceipt | null>(null),
    [error, setError] = useState(""),
    [decoding, setDecoding] = useState(false);
  const [manual, setManual] = useState(state.counters[0]?.id ?? ""),
    [demo, setDemo] = useState(state.counters[0]?.id ?? "");
  const detect = async (payload: string) => {
    try {
      const validated = await scanService.validateRemote(payload);
      setReceipt(validated);
      setError("");
    } catch (e) {
      setError(errorText(e));
    }
  };
  useEffect(() => {
    if (mode !== "camera" || receipt || !video.current) return;
    let disposed = false;
    setCameraState("loading");
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraState("denied");
      return;
    }
    const scanner = new QrScanner(
      video.current,
      (result) => {
        if (!disposed) void detect(result.data);
      },
      {
        preferredCamera: "environment",
        returnDetailedScanResult: true,
        maxScansPerSecond: 5,
      },
    );
    scanner
      .start()
      .then(() => {
        if (!disposed) setCameraState("ready");
      })
      .catch(() => {
        if (!disposed) setCameraState("denied");
        scanner.stop();
      });
    return () => {
      disposed = true;
      scanner.destroy();
    };
  }, [mode, receipt, attempt]);
  const scanDemo = async () => {
    const canvas = demoCode.current?.querySelector("canvas");
    if (!canvas || decoding) return;
    setDecoding(true);
    setError("");
    try {
      const found = await QrScanner.scanImage(canvas, {
        returnDetailedScanResult: true,
      });
      await detect(found.data);
    } catch {
      setError(
        "The sample QR could not be decoded in this browser. Use manual counter selection instead.",
      );
    } finally {
      setDecoding(false);
    }
  };
  const preview =
    receipt && state.counters.some((c) => c.id === receipt.counterId)
      ? queuePreview(state, receipt.counterId)
      : null;
  return (
    <>
      <Link className="back-link" to="/customer/dashboard">
        <ArrowLeft size={15} />
        Back to dashboard
      </Link>
      <PageTitle
        eyebrow="Smart checkout / Step 01"
        title="Scan a checkout QR"
        description="Point your camera at an IntelliQ counter code, or select a counter below."
      />
      <div className="scan-layout">
        <section className="panel scanner-panel">
          <div className="scanner-tabs">
            <button
              className={mode === "camera" ? "selected" : ""}
              onClick={() => {
                setMode("camera");
                setReceipt(null);
              }}
            >
              <Camera size={16} />
              Camera scanner
            </button>
            <button
              className={mode === "demo" ? "selected" : ""}
              onClick={() => {
                setMode("demo");
                setReceipt(null);
                setError("");
              }}
            >
              <QrCode size={16} />
              Counter QR
            </button>
          </div>
          {mode === "camera" ? (
            <div
              className={`camera-surface ${cameraState === "ready" && !receipt ? "camera-live" : ""}`}
            >
              <video muted playsInline ref={video} />
              <div className="scan-frame">
                <i />
                <i />
                <i />
                <i />
              </div>
              {receipt ? (
                <div className="camera-message">
                  <CheckCircle2 size={34} />
                  <strong>Counter detected</strong>
                  <span>Review the counter details to continue.</span>
                  <button
                    className="btn glass"
                    onClick={() => setReceipt(null)}
                  >
                    Scan again
                  </button>
                </div>
              ) : cameraState !== "ready" ? (
                <div className="camera-message">
                  {cameraState === "loading" ? (
                    <Spinner />
                  ) : (
                    <CameraOff size={30} />
                  )}
                  <strong>
                    {cameraState === "loading"
                      ? "Connecting to camera"
                      : "Camera unavailable"}
                  </strong>
                  <span>
                    {cameraState === "loading"
                      ? "Allow camera access in your browser."
                      : "Allow camera access, scan a counter QR, or choose a counter manually."}
                  </span>
                  {cameraState === "denied" && (
                    <button
                      className="btn glass"
                      onClick={() => setAttempt((a) => a + 1)}
                    >
                      <Camera size={15} />
                      Enable camera
                    </button>
                  )}
                </div>
              ) : (
                <span className="camera-caption">
                  Align the QR code inside the frame
                </span>
              )}
            </div>
          ) : (
            <div className="demo-qr-area">
              <span className="micro-label">Counter QR code</span>
              <div ref={demoCode} className="qr-paper">
                <QRCodeCanvas
                  value={qrPayload(demo)}
                  size={180}
                  marginSize={4}
                  level="M"
                  fgColor="#23203f"
                />
              </div>
              <select
                aria-label="Counter QR selector"
                value={demo}
                onChange={(e) => {
                  setDemo(e.target.value);
                  setReceipt(null);
                }}
              >
                {state.counters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {counterLabel(c.number)}: {c.name}
                  </option>
                ))}
              </select>
              <button
                className="btn primary"
                disabled={decoding || !demo}
                onClick={scanDemo}
              >
                {decoding ? <Spinner /> : <ScanLine size={16} />}Scan counter QR
              </button>
            </div>
          )}
          <div className="scanner-footnote">
            <Info size={15} />
            Scanning identifies a counter. It does not create a token.
          </div>
        </section>
        <div className="dashboard-stack">
          <section className="panel">
            <PanelHeading icon={Store} title="Manual counter selection" />
            <div className="panel-body">
              <p className="muted small">
                No camera? Select the counter you are standing at.
              </p>
              <Field label="Checkout counter">
                <select
                  value={manual}
                  onChange={(e) => setManual(e.target.value)}
                >
                  {state.counters.map((c) => (
                    <option key={c.id} value={c.id}>
                      {counterLabel(c.number)}: {c.name}
                      {c.status === "PAUSED" ? " (paused)" : ""}
                    </option>
                  ))}
                </select>
              </Field>
              <button
                className="btn secondary full"
                disabled={!manual}
                onClick={() => void detect(qrPayload(manual))}
              >
                Use this counter
                <ArrowRight size={15} />
              </button>
            </div>
          </section>
          {preview && receipt && (
            <section className="panel detected-panel" aria-live="polite">
              <PanelHeading
                icon={CheckCircle2}
                title="Counter detected"
                action={<Status value={preview.counter.status} />}
              />
              <div className="panel-body">
                <span className="micro-label">
                  {counterLabel(preview.counter.number)}
                </span>
                <h3>{preview.counter.name}</h3>
                <div className="info-pair">
                  <span>
                    <ListOrdered size={15} />
                    Current queue
                  </span>
                  <strong>{preview.length} customers</strong>
                </div>
                <div className="info-pair">
                  <span>
                    <Clock3 size={15} />
                    Arrival recorded
                  </span>
                  <strong>{time(receipt.arrivalAt)}</strong>
                </div>
                {preview.counter.status === "ACTIVE" ? (
                  <Link className="btn primary full" to="/customer/join-queue">
                    Continue to details
                    <ArrowRight size={15} />
                  </Link>
                ) : (
                  <div className="warning-note">
                    This counter is paused. Please choose an active counter to
                    join a queue.
                  </div>
                )}
              </div>
            </section>
          )}
          <InlineError>{error}</InlineError>
        </div>
      </div>
    </>
  );
}
