import { useEffect, useRef, useState } from "react";

type Detector = { detect: (video: HTMLVideoElement) => Promise<Array<{ rawValue: string }>> };
const BarcodeDetector = (globalThis as typeof globalThis & {
  BarcodeDetector?: new (options: { formats: string[] }) => Detector;
}).BarcodeDetector;

export const canScanCollectionQr = Boolean(BarcodeDetector && navigator.mediaDevices?.getUserMedia);

export default function CollectionScanner({ onScan }: { onScan: (value: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const preview = video.current;
    if (!preview) return;
    let active = true;
    let stream: MediaStream | undefined;
    let timer: ReturnType<typeof setTimeout>;
    function stop() {
      active = false;
      clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
    }
    async function start(node: HTMLVideoElement) {
      try {
        if (!BarcodeDetector) return;
        const detector = new BarcodeDetector({ formats: ["qr_code"] });
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
        if (!active) {
          stop();
          return;
        }
        node.srcObject = stream;
        await node.play();
        async function scan() {
          if (!active) return;
          try {
            const codes = await detector.detect(node);
            if (!active) return;
            const match = codes.find(({ rawValue }) => /^[A-Za-z0-9_-]{43}$/.test(rawValue));
            if (match) {
              stop();
              onScan(match.rawValue);
              return;
            }
            timer = setTimeout(() => void scan(), 180);
          } catch {
            if (active) setError("The QR code could not be scanned. Close the camera and enter the PIN.");
            stop();
          }
        }
        void scan();
      } catch {
        if (active) setError("Camera access is unavailable. Close the camera and enter the PIN.");
        stop();
      }
    }
    void start(preview);
    return stop;
  }, [onScan]);

  return error ? <p role="status">{error}</p> : <video ref={video} muted playsInline aria-label="Collection QR camera" />;
}
