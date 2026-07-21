"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { FaceLandmarker } from "@mediapipe/tasks-vision";
import {
  CANVAS_WIDTH,
  CANVAS_HEIGHT,
  HAIRLINE_OFFSET_RATIO,
  CONFIDENCE_THRESHOLD,
  CONFIDENCE_ALPHA,
  HYSTERESIS_PX,
  SMOOTHING_ALPHA,
  STATE_UPDATE_INTERVAL_MS,
  SERIAL_BYTES,
  SEED,
  type SerialStatus,
  emaSmooth,
  classifyWithHysteresis,
  clamp,
  demoDriftOffsetPx,
} from "@/lib/fadeguard";

type Mode = "initializing" | "live" | "demo";

interface SerialLogEntry {
  id: number;
  time: string;
  byte: string;
  label: SerialStatus;
}

interface LandmarkSample {
  detected: boolean;
  foreheadY: number;
  faceHeight: number;
}

const DEFAULT_LINE_Y = SEED.foreheadY * CANVAS_HEIGHT - (SEED.chinY - SEED.foreheadY) * CANVAS_HEIGHT * HAIRLINE_OFFSET_RATIO;
const DEFAULT_CLIPPER_Y = 40;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export default function FadeGuardDemo() {
  const [mode, setMode] = useState<Mode>("initializing");
  const [liveAttempt, setLiveAttempt] = useState(0);
  const [lineY, setLineY] = useState(DEFAULT_LINE_Y);
  const [confidence, setConfidence] = useState(0);
  const [status, setStatus] = useState<SerialStatus>("OFF");
  const [faceDetected, setFaceDetected] = useState(false);
  const [clipperY, setClipperY] = useState(DEFAULT_CLIPPER_Y);
  const [serialLog, setSerialLog] = useState<SerialLogEntry[]>([]);
  const [lookingAway, setLookingAway] = useState(false);

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const landmarkerRef = useRef<FaceLandmarker | null>(null);
  const activeGenerationRef = useRef(0);

  const smoothedLineYRef = useRef(DEFAULT_LINE_Y);
  const confidenceRef = useRef(0);
  const subStateRef = useRef<SerialStatus>("OFF");
  const clipperYRef = useRef(DEFAULT_CLIPPER_Y);
  const draggingRef = useRef(false);
  const lookingAwayRef = useRef(false);
  const lastLoggedStatusRef = useRef<SerialStatus | null>(null);
  const logIdRef = useRef(0);
  const modeStartRef = useRef(0);

  useEffect(() => {
    lookingAwayRef.current = lookingAway;
  }, [lookingAway]);

  function stopStreamAndLandmarker() {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    landmarkerRef.current?.close();
    landmarkerRef.current = null;
  }

  // Acquire the camera + MediaPipe model, or fall back to the seeded demo (FR10).
  useEffect(() => {
    const myGeneration = ++activeGenerationRef.current;

    async function attemptLive() {
      setMode("initializing");
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error("getUserMedia unsupported");
        }
        const stream = await withTimeout(
          navigator.mediaDevices.getUserMedia({
            video: { width: CANVAS_WIDTH, height: CANVAS_HEIGHT },
            audio: false,
          }),
          4000
        );
        if (activeGenerationRef.current !== myGeneration) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }

        const { FilesetResolver, FaceLandmarker } = await import("@mediapipe/tasks-vision");
        const vision = await withTimeout(
          FilesetResolver.forVisionTasks("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm"),
          8000
        );
        const landmarker = await withTimeout(
          FaceLandmarker.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath:
                "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
              delegate: "GPU",
            },
            runningMode: "VIDEO",
            numFaces: 1,
          }),
          8000
        );

        if (activeGenerationRef.current !== myGeneration) {
          landmarker.close();
          return;
        }
        landmarkerRef.current = landmarker;
        modeStartRef.current = performance.now();
        setMode("live");
      } catch {
        if (activeGenerationRef.current === myGeneration) {
          modeStartRef.current = performance.now();
          setMode("demo");
        }
      }
    }

    attemptLive();
  }, [liveAttempt]);

  // Unmount cleanup only.
  useEffect(() => {
    return () => stopStreamAndLandmarker();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The tracking / smoothing / hysteresis / serial-log loop. Runs identically for
  // live and demo modes, fed by whichever landmark sample source is active.
  useEffect(() => {
    if (mode !== "live" && mode !== "demo") return;

    let rafId = 0;
    let lastStateUpdate = 0;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d") ?? null;

    function sampleDemo(elapsedMs: number): LandmarkSample {
      const detected = !lookingAwayRef.current;
      const foreheadY = SEED.foreheadY * CANVAS_HEIGHT + demoDriftOffsetPx(elapsedMs);
      const faceHeight = (SEED.chinY - SEED.foreheadY) * CANVAS_HEIGHT;
      return { detected, foreheadY, faceHeight };
    }

    function sampleLive(timestampMs: number): LandmarkSample {
      const landmarker = landmarkerRef.current;
      const video = videoRef.current;
      if (!landmarker || !video || video.readyState < 2) {
        return { detected: false, foreheadY: 0, faceHeight: 0 };
      }
      const result = landmarker.detectForVideo(video, timestampMs);
      const face = result.faceLandmarks[0];
      if (!face) {
        return { detected: false, foreheadY: 0, faceHeight: 0 };
      }
      const forehead = face[10];
      const chin = face[152];
      return {
        detected: true,
        foreheadY: forehead.y * CANVAS_HEIGHT,
        faceHeight: Math.max((chin.y - forehead.y) * CANVAS_HEIGHT, 1),
      };
    }

    function drawDemoFrame(context: CanvasRenderingContext2D, sample: LandmarkSample) {
      context.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
      context.fillStyle = "#111827";
      context.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

      const cx = SEED.faceCenterX * CANVAS_WIDTH;
      const halfW = SEED.faceHalfWidth * CANVAS_WIDTH;
      const faceTop = sample.foreheadY - sample.faceHeight * 0.28;
      const faceBottom = sample.foreheadY + sample.faceHeight * 1.05;

      context.globalAlpha = sample.detected ? 1 : 0.35;

      context.fillStyle = "#3b2a20";
      context.beginPath();
      context.ellipse(cx, faceTop + 8, halfW * 1.05, sample.faceHeight * 0.35, 0, Math.PI, 0);
      context.fill();

      context.fillStyle = "#e7b68b";
      context.beginPath();
      context.ellipse(cx, (faceTop + faceBottom) / 2, halfW, (faceBottom - faceTop) / 2, 0, 0, Math.PI * 2);
      context.fill();

      context.fillStyle = "#2b2b2b";
      context.beginPath();
      context.ellipse(cx - halfW * 0.4, sample.foreheadY + sample.faceHeight * 0.42, 6, 4, 0, 0, Math.PI * 2);
      context.ellipse(cx + halfW * 0.4, sample.foreheadY + sample.faceHeight * 0.42, 6, 4, 0, 0, Math.PI * 2);
      context.fill();

      context.strokeStyle = "#7a3b3b";
      context.lineWidth = 3;
      context.beginPath();
      context.arc(cx, sample.foreheadY + sample.faceHeight * 0.78, halfW * 0.35, 0.15 * Math.PI, 0.85 * Math.PI);
      context.stroke();

      context.globalAlpha = 1;
      context.fillStyle = sample.detected ? "#22d3ee" : "#6b7280";
      context.beginPath();
      context.arc(cx, sample.foreheadY, 4, 0, Math.PI * 2);
      context.fill();
      context.beginPath();
      context.arc(cx, sample.foreheadY + sample.faceHeight, 4, 0, Math.PI * 2);
      context.fill();

      if (!sample.detected) {
        context.fillStyle = "#f87171";
        context.font = "16px sans-serif";
        context.fillText("NO FACE DETECTED", 20, 30);
      }
    }

    function drawLiveFrame(context: CanvasRenderingContext2D) {
      const video = videoRef.current;
      if (!video) return;
      context.save();
      context.clearRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
      context.translate(CANVAS_WIDTH, 0);
      context.scale(-1, 1);
      context.drawImage(video, 0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
      context.restore();
    }

    function tick(t: number) {
      rafId = requestAnimationFrame(tick);
      if (!ctx) return;

      const elapsed = t - modeStartRef.current;
      let sample: LandmarkSample;
      if (mode === "live") {
        sample = sampleLive(t);
        drawLiveFrame(ctx);
      } else {
        sample = sampleDemo(elapsed);
        drawDemoFrame(ctx, sample);
      }

      if (sample.detected) {
        const rawLineY = sample.foreheadY - sample.faceHeight * HAIRLINE_OFFSET_RATIO;
        smoothedLineYRef.current = emaSmooth(smoothedLineYRef.current, rawLineY, SMOOTHING_ALPHA);
      }

      const targetConfidence = sample.detected ? SEED.confidence : 0;
      confidenceRef.current = emaSmooth(confidenceRef.current, targetConfidence, CONFIDENCE_ALPHA);

      const gateOk = sample.detected && confidenceRef.current >= CONFIDENCE_THRESHOLD;
      const subState = classifyWithHysteresis(
        clipperYRef.current,
        smoothedLineYRef.current,
        subStateRef.current,
        HYSTERESIS_PX
      );
      subStateRef.current = subState;
      const finalStatus: SerialStatus = gateOk ? subState : "OFF";

      if (finalStatus !== lastLoggedStatusRef.current) {
        lastLoggedStatusRef.current = finalStatus;
        logIdRef.current += 1;
        const entry: SerialLogEntry = {
          id: logIdRef.current,
          time: new Date().toLocaleTimeString(),
          byte: SERIAL_BYTES[finalStatus],
          label: finalStatus,
        };
        setSerialLog((prev) => [entry, ...prev].slice(0, 20));
      }

      if (t - lastStateUpdate > STATE_UPDATE_INTERVAL_MS) {
        lastStateUpdate = t;
        setLineY(smoothedLineYRef.current);
        setConfidence(confidenceRef.current);
        setStatus(finalStatus);
        setFaceDetected(sample.detected);
      }
    }

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [mode]);

  function enterDemoManually() {
    activeGenerationRef.current += 1;
    stopStreamAndLandmarker();
    modeStartRef.current = performance.now();
    setMode("demo");
  }

  function retryLiveCamera() {
    stopStreamAndLandmarker();
    setLiveAttempt((n) => n + 1);
  }

  function handlePointerDown(e: PointerEvent<HTMLDivElement>) {
    e.currentTarget.setPointerCapture(e.pointerId);
    draggingRef.current = true;
  }

  function handlePointerMove(e: PointerEvent<HTMLDivElement>) {
    if (!draggingRef.current) return;
    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    const y = clamp(e.clientY - rect.top, 0, CANVAS_HEIGHT);
    clipperYRef.current = y;
    setClipperY(y);
  }

  function handlePointerUp(e: PointerEvent<HTMLDivElement>) {
    draggingRef.current = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // pointer already released
    }
  }

  const modeLabel = mode === "live" ? "Live Camera" : mode === "demo" ? "Seeded Demo" : "Initializing…";

  return (
    <div className="mx-auto grid max-w-6xl gap-8 p-6 lg:grid-cols-[640px_1fr] lg:p-10">
      <div className="space-y-3">
        <div
          ref={stageRef}
          data-testid="stage"
          className="relative overflow-hidden rounded-xl border border-slate-700 bg-black"
          style={{ width: CANVAS_WIDTH, height: CANVAS_HEIGHT, maxWidth: "100%" }}
        >
          <video ref={videoRef} muted playsInline style={{ display: "none" }} />
          <canvas
            ref={canvasRef}
            data-testid="video-canvas"
            width={CANVAS_WIDTH}
            height={CANVAS_HEIGHT}
            className="h-full w-full"
          />

          <div
            data-testid="hairline"
            data-line-y={lineY.toFixed(2)}
            className="pointer-events-none absolute left-0 right-0 border-t-2 border-cyan-400"
            style={{ top: lineY, boxShadow: "0 0 8px rgba(34,211,238,0.85)" }}
          />
          <span
            className="pointer-events-none absolute left-2 -translate-y-full text-xs font-medium text-cyan-300"
            style={{ top: lineY - 2 }}
          >
            approved hairline
          </span>

          <div
            data-testid="clipper"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            title="Drag to simulate the clipper position"
            className="absolute flex h-7 w-7 cursor-grab items-center justify-center rounded-full border-2 border-white bg-amber-400 shadow-lg active:cursor-grabbing"
            style={{ left: CANVAS_WIDTH / 2 - 14, top: clipperY - 14, touchAction: "none" }}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span
            data-testid="mode-badge"
            className="rounded-full border border-slate-600 px-3 py-1 font-medium text-slate-200"
          >
            {modeLabel}
          </span>
          <button
            data-testid="enter-demo-btn"
            onClick={enterDemoManually}
            className="rounded-full bg-slate-700 px-3 py-1 font-medium text-slate-100 hover:bg-slate-600"
          >
            View Seeded Demo (No Camera)
          </button>
          <button
            data-testid="retry-live-btn"
            onClick={retryLiveCamera}
            className="rounded-full bg-slate-700 px-3 py-1 font-medium text-slate-100 hover:bg-slate-600"
          >
            Try Live Camera
          </button>
          {mode === "demo" && (
            <button
              data-testid="lookaway-toggle"
              onClick={() => setLookingAway((v) => !v)}
              className="rounded-full bg-slate-700 px-3 py-1 font-medium text-slate-100 hover:bg-slate-600"
            >
              {lookingAway ? "Look Back at Camera" : "Simulate Turning Away"}
            </button>
          )}
        </div>
      </div>

      <div className="space-y-6">
        <div>
          <div
            data-testid="status"
            className={`text-6xl font-black tracking-tight ${status === "ON" ? "text-emerald-400" : "text-red-400"}`}
          >
            {status}
          </div>
          <p className="mt-1 text-sm text-slate-400">
            {status === "ON" ? "Clipper is inside the approved region." : "Clipper is outside the approved region."}
          </p>
        </div>

        <div data-testid="confidence" className="text-slate-200">
          Tracking confidence:{" "}
          <span data-testid="confidence-value" className="font-mono text-lg">
            {Math.round(confidence * 100)}
          </span>
          %{" "}
          <span className="text-sm text-slate-400">{faceDetected ? "(face detected)" : "(no face detected)"}</span>
        </div>

        <div>
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-400">
            Simulated Arduino Serial Output
          </h2>
          <ul
            data-testid="serial-log"
            className="h-40 space-y-1 overflow-y-auto rounded-lg border border-slate-700 bg-slate-900/60 p-3 font-mono text-sm"
          >
            {serialLog.length === 0 && <li className="text-slate-500">No state changes logged yet.</li>}
            {serialLog.map((entry) => (
              <li key={entry.id} data-testid="serial-log-entry" className="text-slate-200">
                <span
                  data-testid="serial-log-byte"
                  className={entry.label === "ON" ? "text-emerald-400" : "text-red-400"}
                >
                  {entry.byte}
                </span>{" "}
                — {entry.label} @ {entry.time}
              </li>
            ))}
          </ul>
        </div>

        <div className="rounded-lg border border-slate-700 bg-slate-900/40 p-4 text-sm text-slate-300">
          <h2 className="mb-1 font-semibold text-slate-100">How this maps to Milestone 2</h2>
          <p>
            This page runs the exact decision logic that will feed the Arduino serial link: MediaPipe FaceLandmarker
            locates the forehead/chin landmarks, the hairline boundary is derived from them and exponentially
            smoothed, and the clipper-vs-boundary comparison passes through an edge-hysteresis band before it is
            allowed to flip the ON/OFF byte. Tracking confidence gates the output so a lost face never leaves the
            clipper live. Milestone 1&apos;s camera calibration feeds real landmark coordinates into the same
            pipeline; only the physical serial write is out of scope here.
          </p>
        </div>
      </div>
    </div>
  );
}
