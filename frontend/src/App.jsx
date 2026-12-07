import { useEffect, useRef, useState } from "react";
import { Canvas } from "@react-three/fiber";
import BrainHeatmap from "./BrainHeatmap";
import WaveformPanel from "./WaveformPanel";
import ElectrodeHUD from "./ElectrodeHUD";

const BUFFER_LEN = 768;

const BAND_OPTIONS = [
  { id: "broadband", label: "Broadband (1–40 Hz)", defaultGain: 110 },
  { id: "delta", label: "Delta δ (1–4 Hz)", defaultGain: 85 },
  { id: "theta", label: "Theta θ (4–8 Hz)", defaultGain: 55 },
  { id: "alpha", label: "Alpha α (8–13 Hz)", defaultGain: 45 },
  { id: "beta", label: "Beta β (13–30 Hz)", defaultGain: 35 },
  { id: "gamma", label: "Gamma γ (30–40 Hz)", defaultGain: 25 },
];

const SPEED_OPTIONS = [0.1, 0.25, 0.5, 1.0, 2.0];

function computeHemisphericStats(channels, rmsArr) {
  if (!channels?.length || !rmsArr?.length) return { left: 0, right: 0, dominance: "Balanced" };
  let leftSum = 0, leftN = 0, rightSum = 0, rightN = 0;

  channels.forEach((ch, idx) => {
    const tokens = ch.toUpperCase().split("-");
    const hasOdd = tokens.some((t) => /[13579]$/.test(t));
    const hasEven = tokens.some((t) => /[24680]$/.test(t));
    const val = rmsArr[idx] || 0;
    if (hasOdd && !hasEven) {
      leftSum += val;
      leftN++;
    } else if (hasEven && !hasOdd) {
      rightSum += val;
      rightN++;
    }
  });

  const left = leftN ? leftSum / leftN : 0;
  const right = rightN ? rightSum / rightN : 0;
  const diffPct = (Math.abs(left - right) / Math.max(left, right, 1)) * 100;
  let dominance = "Symmetric";
  if (diffPct >= 18) {
    dominance = left > right ? `Left +${diffPct.toFixed(0)}%` : `Right +${diffPct.toFixed(0)}%`;
  }
  return { left, right, dominance };
}

export default function App() {
  const [availableFiles, setAvailableFiles] = useState(["chb01_03.edf", "chb01_02.edf"]);
  const [filename, setFilename] = useState("chb01_03.edf");
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [meta, setMeta] = useState(null);
  const [selectedChannel, setSelectedChannel] = useState(0);
  const [paused, setPaused] = useState(false);
  const [speed, setSpeed] = useState(1.0);
  const [band, setBand] = useState("broadband");
  const [gain, setGain] = useState(110);
  const [opacity, setOpacity] = useState(1.0);
  const [clipX, setClipX] = useState(1.1);
  const [clipDir, setClipDir] = useState(1);
  const [pulseEnabled, setPulseEnabled] = useState(true);
  const [scaleUv, setScaleUv] = useState(100);
  const [currentTime, setCurrentTime] = useState(2990);
  const [seizureAlert, setSeizureAlert] = useState(false);
  const [alertChannels, setAlertChannels] = useState([]);
  const [hemiStats, setHemiStats] = useState({ left: 0, right: 0, dominance: "Symmetric" });
  const [cameraPreset, setCameraPreset] = useState(null);

  const wsRef = useRef(null);
  const liveRmsRef = useRef([]);
  const ringBufferRef = useRef([]);
  const fileInputRef = useRef(null);
  const glCanvasRef = useRef(null);

  useEffect(() => {
    fetch("http://localhost:8000/api/files")
      .then((res) => res.json())
      .then((data) => {
        if (data.files?.length) setAvailableFiles(data.files);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    ringBufferRef.current = [];
    liveRmsRef.current = [];
    setMeta(null);
    setSelectedChannel(0);
    setPaused(false);
    setBand("broadband");
    setGain(110);
    setSeizureAlert(false);
    setAlertChannels([]);

    fetch(`http://localhost:8000/api/metadata/${encodeURIComponent(filename)}`)
      .then((res) => res.json())
      .then((data) => {
        const exactDuration =
          data.duration_sec ??
          (data.total_samples && data.sfreq ? data.total_samples / data.sfreq : 3600);
        const intervals = data.seizure_intervals || [];

        const defaultStart =
          filename === "chb01_03.edf"
            ? 2990.0
            : intervals.length > 0
            ? Math.max(0, intervals[0][0] - 4.0)
            : 0.0;

        setCurrentTime(defaultStart);
        setMeta({ ...data, duration_sec: exactDuration, seizure_intervals: intervals });

        if (wsRef.current) wsRef.current.close();
        const ws = new WebSocket(
          `ws://localhost:8000/ws/eeg/${encodeURIComponent(filename)}?start_sec=${defaultStart}`
        );
        wsRef.current = ws;

        ws.onmessage = (event) => {
          const pkt = JSON.parse(event.data);
          setCurrentTime(pkt.t);
          liveRmsRef.current = pkt.rms;
          setSeizureAlert(pkt.seizure_alert);
          setAlertChannels(pkt.alert_channels);
          setHemiStats(computeHemisphericStats(data.channels, pkt.rms));

          const numSamples = pkt.samples[0].length;
          const numCh = pkt.samples.length;
          const buf = ringBufferRef.current;

          for (let s = 0; s < numSamples; s++) {
            const frame = new Float32Array(numCh);
            for (let c = 0; c < numCh; c++) frame[c] = pkt.samples[c][s];
            buf.push(frame);
          }
          if (buf.length > BUFFER_LEN) {
            buf.splice(0, buf.length - BUFFER_LEN);
          }
        };
      });

    return () => {
      if (wsRef.current) wsRef.current.close();
    };
  }, [filename]);

  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploading(true);
    setUploadError("");
    const formData = new FormData();
    formData.append("file", file);

    try {
      const res = await fetch("http://localhost:8000/api/upload", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) {
        setUploadError(data.detail || "Upload failed");
      } else {
        setAvailableFiles(data.files);
        setFilename(data.filename);
      }
    } catch {
      setUploadError("Could not reach backend server");
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  };

  const sendCommand = (cmd) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(cmd));
    }
  };

  const togglePause = () => {
    const next = !paused;
    setPaused(next);
    sendCommand({ paused: next });
  };

  const stepFrame = (dir) => {
    if (!paused) {
      setPaused(true);
      sendCommand({ paused: true });
    }
    sendCommand({ step: dir });
  };

  const changeSpeed = (newSpeed) => {
    setSpeed(newSpeed);
    sendCommand({ speed: newSpeed });
  };

  const changeBand = (newBand) => {
    setBand(newBand);
    ringBufferRef.current = [];
    const preset = BAND_OPTIONS.find((b) => b.id === newBand);
    if (preset) setGain(preset.defaultGain);
    sendCommand({ band: newBand });
  };

  const handleSeek = (sec) => {
    ringBufferRef.current = [];
    setCurrentTime(sec);
    sendCommand({ seek_sec: sec });
  };

  const jumpToNextSeizure = () => {
    const intervals = meta?.seizure_intervals || [];
    if (intervals.length === 0) return;
    const next = intervals.find(([start]) => start - 3 > currentTime + 1) || intervals[0];
    handleSeek(Math.max(0, next[0] - 3));
  };

  const captureSnapshot = () => {
    const canvas = glCanvasRef.current;
    if (!canvas) return;
    const link = document.createElement("a");
    const cleanName = filename.replace(/\.edf$/i, "");
    link.download = `eeg_3d_${cleanName}_${currentTime.toFixed(1)}s.png`;
    link.href = canvas.toDataURL("image/png");
    link.click();
  };

  const formatFileLabel = (f) => {
    if (f === "chb01_03.edf") return "chb01_03.edf (Seizure @ 2996s)";
    if (f === "chb01_02.edf") return "chb01_02.edf (Normal Baseline)";
    return f;
  };

  const maxDuration = meta?.duration_sec ?? 0;
  const intervals = meta?.seizure_intervals || [];
  const selectedChannelName = meta?.channels?.[selectedChannel] || "";

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh" }}>
      <header
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "8px 14px",
          background: "#0f172a",
          borderBottom: "1px solid #1e293b",
          gap: "8px",
          flexWrap: "wrap",
        }}
      >
        <div>
          <h1 style={{ fontSize: "14px", fontWeight: 700, color: "#f8fafc" }}>
            3D Real-Time Brain EEG & Seizure Mapping
          </h1>
          <span style={{ fontSize: "10px", color: "#94a3b8" }}>
            {meta?.sfreq || 256} Hz • L: {hemiStats.left.toFixed(1)}µV | R: {hemiStats.right.toFixed(1)}µV ({hemiStats.dominance})
          </span>
        </div>

        {/* File Selector, Upload, Seizure Jump, & PNG Capture */}
        <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
          <select
            value={filename}
            onChange={(e) => setFilename(e.target.value)}
            style={{
              background: "#1e293b",
              color: "#f8fafc",
              border: "1px solid #334155",
              padding: "4px 7px",
              borderRadius: "6px",
              fontSize: "11px",
            }}
          >
            {availableFiles.map((f) => (
              <option key={f} value={f}>
                {formatFileLabel(f)}
              </option>
            ))}
          </select>

          <input
            ref={fileInputRef}
            type="file"
            accept=".edf"
            onChange={handleFileUpload}
            style={{ display: "none" }}
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            style={{
              background: "#10b981",
              color: "#062016",
              border: "none",
              padding: "4px 8px",
              borderRadius: "6px",
              fontSize: "11px",
              fontWeight: 700,
              cursor: uploading ? "wait" : "pointer",
            }}
          >
            {uploading ? "Parsing..." : "+ Upload .EDF"}
          </button>

          {intervals.length > 0 && (
            <button
              onClick={jumpToNextSeizure}
              style={{
                background: "#dc2626",
                color: "#fff",
                border: "none",
                padding: "4px 8px",
                borderRadius: "6px",
                fontSize: "11px",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Next Seizure ({intervals[0][0].toFixed(0)}s)
            </button>
          )}

          <button
            onClick={captureSnapshot}
            title="Export 3D Cortical View as PNG"
            style={{
              background: "#334155",
              color: "#f8fafc",
              border: "1px solid #475569",
              padding: "4px 8px",
              borderRadius: "6px",
              fontSize: "11px",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            📷 Capture
          </button>

          {uploadError && (
            <span style={{ color: "#f87171", fontSize: "11px" }}>{uploadError}</span>
          )}
        </div>

        {/* Clinical Frequency Band Switcher */}
        <div style={{ display: "flex", alignItems: "center", gap: "3px", flexWrap: "wrap" }}>
          {BAND_OPTIONS.map((b) => (
            <button
              key={b.id}
              onClick={() => changeBand(b.id)}
              style={{
                background: band === b.id ? "#8b5cf6" : "#1e293b",
                color: band === b.id ? "#ffffff" : "#cbd5e1",
                border: band === b.id ? "1px solid #c4b5fd" : "1px solid #334155",
                padding: "4px 6px",
                borderRadius: "6px",
                fontSize: "10px",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              {b.label.split(" ")[0]}
            </button>
          ))}
        </div>

        {/* Playback, Frame Stepper, Slow-Motion Speeds, & Shader Sliders */}
        <div style={{ display: "flex", alignItems: "center", gap: "4px", flexWrap: "wrap" }}>
          <button
            onClick={() => stepFrame(-1)}
            title="Step Backward 1 Frame (-62.5 ms)"
            style={{
              background: "#1e293b",
              color: "#e2e8f0",
              border: "1px solid #334155",
              padding: "4px 7px",
              borderRadius: "6px",
              fontSize: "11px",
              cursor: "pointer",
            }}
          >
            ◀
          </button>

          <button
            onClick={togglePause}
            style={{
              background: "#0284c7",
              color: "#fff",
              border: "none",
              padding: "4px 9px",
              borderRadius: "6px",
              fontSize: "11px",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            {paused ? "▶" : "⏸"}
          </button>

          <button
            onClick={() => stepFrame(1)}
            title="Step Forward 1 Frame (+62.5 ms)"
            style={{
              background: "#1e293b",
              color: "#e2e8f0",
              border: "1px solid #334155",
              padding: "4px 7px",
              borderRadius: "6px",
              fontSize: "11px",
              cursor: "pointer",
            }}
          >
            ▶|
          </button>

          {SPEED_OPTIONS.map((s) => (
            <button
              key={s}
              onClick={() => changeSpeed(s)}
              style={{
                background: speed === s ? "#38bdf8" : "#1e293b",
                color: speed === s ? "#0f172a" : "#cbd5e1",
                border: "1px solid #334155",
                padding: "4px 6px",
                borderRadius: "6px",
                fontSize: "10px",
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              {s}×
            </button>
          ))}

          <button
            onClick={() => setPulseEnabled((p) => !p)}
            title="Toggle GLSL Vertex Normal Seizure Pulse"
            style={{
              background: pulseEnabled ? "#f59e0b" : "#1e293b",
              color: pulseEnabled ? "#0f172a" : "#cbd5e1",
              border: "1px solid #334155",
              padding: "4px 6px",
              borderRadius: "6px",
              fontSize: "10px",
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            Pulse
          </button>

          <label style={{ fontSize: "10px", color: "#94a3b8", marginLeft: "2px" }}>
            Gain:
            <input
              type="range"
              min="15"
              max="250"
              value={gain}
              onChange={(e) => setGain(Number(e.target.value))}
              style={{ width: "44px", verticalAlign: "middle", marginLeft: "2px" }}
            />
          </label>

          <label style={{ fontSize: "10px", color: "#94a3b8", display: "inline-flex", alignItems: "center", gap: "3px" }}>
            Slice
            <button
              onClick={() => setClipDir((d) => (d === 1 ? -1 : 1))}
              title="Toggle Slicing Hemisphere (R = Remove Right, L = Remove Left)"
              style={{
                background: "#1e293b",
                color: "#38bdf8",
                border: "1px solid #334155",
                borderRadius: "4px",
                padding: "1px 4px",
                fontSize: "9px",
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              {clipDir === 1 ? "R" : "L"}
            </button>
            :
            <input
              type="range"
              min="-0.9"
              max="1.1"
              step="0.05"
              value={clipX}
              onChange={(e) => setClipX(Number(e.target.value))}
              title="Sagittal Cross-Section Slicer (X-Axis)"
              style={{ width: "44px", verticalAlign: "middle", marginLeft: "2px" }}
            />
          </label>

          <label style={{ fontSize: "10px", color: "#94a3b8" }}>
            Opacity:
            <input
              type="range"
              min="0.35"
              max="1.0"
              step="0.05"
              value={opacity}
              onChange={(e) => setOpacity(Number(e.target.value))}
              style={{ width: "44px", verticalAlign: "middle", marginLeft: "2px" }}
            />
          </label>
        </div>
      </header>

      <div style={{ display: "flex", flex: 1, overflow: "hidden" }}>
        {/* Left 3D Cortical Viewport */}
        <div style={{ flex: 1.1, position: "relative", background: "#060911" }}>
          <div
            style={{
              position: "absolute",
              top: 14,
              right: 14,
              zIndex: 10,
              display: "flex",
              gap: "6px",
              background: "rgba(15, 23, 42, 0.85)",
              padding: "5px 8px",
              borderRadius: "8px",
              border: "1px solid #1e293b",
            }}
          >
            {[
              { id: "superior", label: "Top (10-20)" },
              { id: "anterior", label: "Front" },
              { id: "left", label: "Left (Odd)" },
              { id: "right", label: "Right (Even)" },
            ].map((v) => (
              <button
                key={v.id}
                onClick={() => setCameraPreset({ view: v.id, ts: Date.now() })}
                style={{
                  background: "#1e293b",
                  color: "#e2e8f0",
                  border: "1px solid #334155",
                  borderRadius: "5px",
                  padding: "3px 7px",
                  fontSize: "11px",
                  cursor: "pointer",
                }}
              >
                {v.label}
              </button>
            ))}
          </div>

          {seizureAlert && (
            <div
              style={{
                position: "absolute",
                top: 14,
                left: 14,
                zIndex: 10,
                background: "rgba(220, 38, 38, 0.92)",
                color: "#fff",
                padding: "8px 12px",
                borderRadius: "8px",
                fontSize: "12px",
                fontWeight: 700,
                boxShadow: "0 0 18px rgba(239, 68, 68, 0.6)",
              }}
            >
              ⚠ SEIZURE ACTIVITY ({alertChannels.length} High-Energy Channels)
            </div>
          )}

          <div
            style={{
              position: "absolute",
              bottom: 16,
              left: 16,
              zIndex: 10,
              background: "rgba(15, 23, 42, 0.88)",
              padding: "8px 12px",
              borderRadius: "8px",
              border: "1px solid #1e293b",
              fontSize: "11px",
            }}
          >
            <div style={{ marginBottom: 4, color: "#cbd5e1" }}>
              {BAND_OPTIONS.find((b) => b.id === band)?.label} (0 – {gain} µV)
            </div>
            <div
              style={{
                width: 170,
                height: 10,
                borderRadius: 4,
                background:
                  "linear-gradient(90deg, #e3c2bb 0%, #1ab8d9 35%, #fad124 68%, #eb0f0f 100%)",
              }}
            />
            <div style={{ display: "flex", justifyContent: "space-between", marginTop: 3, color: "#94a3b8" }}>
              <span>Resting Cortex</span>
              <span>Peak Activity</span>
            </div>
          </div>

          {meta && (
            <ElectrodeHUD
              channelName={selectedChannelName}
              channelIndex={selectedChannel}
              ringBufferRef={ringBufferRef}
              sfreq={meta.sfreq}
              isAlert={alertChannels.includes(selectedChannelName)}
            />
          )}

          {meta && (
            <Canvas
              camera={{ position: [2.2, 1.4, 2.3], fov: 42 }}
              gl={{ preserveDrawingBuffer: true }}
              onCreated={({ gl }) => {
                glCanvasRef.current = gl.domElement;
              }}
            >
              <ambientLight intensity={0.6} />
              <directionalLight position={[4, 6, 4]} intensity={1.1} />
              <BrainHeatmap
                positions={meta.positions}
                channels={meta.channels}
                liveRmsRef={liveRmsRef}
                selectedChannel={selectedChannel}
                onSelectChannel={setSelectedChannel}
                gain={gain}
                opacity={opacity}
                clipX={clipX}
                clipDir={clipDir}
                pulseAmp={pulseEnabled ? 0.028 : 0.0}
                paused={paused}
                cameraPreset={cameraPreset}
              />
            </Canvas>
          )}
        </div>

        {/* Right Synchronized 2D EEG Signal Panel */}
        <div
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            borderLeft: "1px solid #1e293b",
            background: "#090d16",
          }}
        >
          <div
            style={{
              padding: "5px 12px",
              background: "#0f172a",
              borderBottom: "1px solid #1e293b",
              fontSize: "11px",
              color: "#94a3b8",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "8px",
            }}
          >
            <span>
              {meta?.channels?.length || 22}-Ch ({band.toUpperCase()})
            </span>

            <div style={{ display: "flex", alignItems: "center", gap: "4px" }}>
              <span style={{ fontSize: "10px" }}>Scale:</span>
              {[50, 100, 200].map((uv) => (
                <button
                  key={uv}
                  onClick={() => setScaleUv(uv)}
                  style={{
                    background: scaleUv === uv ? "#38bdf8" : "#1e293b",
                    color: scaleUv === uv ? "#0f172a" : "#cbd5e1",
                    border: "1px solid #334155",
                    borderRadius: "4px",
                    padding: "1px 5px",
                    fontSize: "10px",
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  ±{uv}µV
                </button>
              ))}
            </div>

            <span style={{ color: "#38bdf8", fontFamily: "monospace" }}>
              t = {currentTime.toFixed(2)}s / {maxDuration.toFixed(1)}s
            </span>
          </div>
          <div style={{ flex: 1 }}>
            {meta && (
              <WaveformPanel
                channels={meta.channels}
                ringBufferRef={ringBufferRef}
                selectedChannel={selectedChannel}
                onSelectChannel={setSelectedChannel}
                alertChannels={alertChannels}
                scaleUv={scaleUv}
                sfreq={meta.sfreq}
              />
            )}
          </div>
        </div>
      </div>

      {/* Bottom Timeline Scrubber with Automated Seizure Interval Markers */}
      <footer
        style={{
          padding: "8px 18px",
          background: "#0f172a",
          borderTop: "1px solid #1e293b",
          display: "flex",
          alignItems: "center",
          gap: "12px",
        }}
      >
        <span style={{ fontSize: "11px", color: "#94a3b8", fontFamily: "monospace" }}>0.0s</span>
        <div style={{ position: "relative", flex: 1, display: "flex", alignItems: "center" }}>
          {maxDuration > 0 &&
            intervals.map(([sStart, sEnd], idx) => {
              const leftPct = (sStart / maxDuration) * 100;
              const widthPct = Math.max(0.6, ((sEnd - sStart) / maxDuration) * 100);
              return (
                <div
                  key={idx}
                  title={`Detected Seizure: ${sStart.toFixed(1)}s – ${sEnd.toFixed(1)}s`}
                  onClick={() => handleSeek(Math.max(0, sStart - 2))}
                  style={{
                    position: "absolute",
                    left: `${leftPct}%`,
                    width: `${widthPct}%`,
                    height: "10px",
                    background: "rgba(239, 68, 68, 0.78)",
                    borderRadius: "3px",
                    pointerEvents: "auto",
                    cursor: "pointer",
                    zIndex: 1,
                  }}
                />
              );
            })}
          <input
            type="range"
            min="0"
            max={maxDuration}
            step={maxDuration < 120 ? "0.1" : "1"}
            value={Math.min(currentTime, maxDuration)}
            onChange={(e) => handleSeek(Number(e.target.value))}
            disabled={!meta}
            style={{ width: "100%", position: "relative", zIndex: 2, background: "transparent" }}
          />
        </div>
        <span style={{ fontSize: "11px", color: "#94a3b8", fontFamily: "monospace" }}>
          {maxDuration.toFixed(1)}s
        </span>
      </footer>
    </div>
  );
}
