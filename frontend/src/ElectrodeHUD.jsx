import { useEffect, useState } from "react";

function describeAnatomicalRegion(channelName) {
  if (!channelName) return { hemisphere: "—", lobe: "—" };
  const upper = channelName.toUpperCase();
  const tokens = upper.split("-");
  const hasOdd = tokens.some((t) => /[13579]$/.test(t));
  const hasEven = tokens.some((t) => /[24680]$/.test(t));

  let hemisphere = "Midline (Sagittal)";
  if (hasOdd && !hasEven) hemisphere = "Left Hemisphere";
  else if (hasEven && !hasOdd) hemisphere = "Right Hemisphere";

  let lobe = "Central / Sensorimotor";
  if (upper.includes("FP") || upper.includes("F3") || upper.includes("F4") || upper.includes("FZ")) {
    lobe = "Frontal Lobe";
  }
  if (upper.includes("F7") || upper.includes("F8") || upper.includes("T7") || upper.includes("T8") || upper.includes("T3") || upper.includes("T4")) {
    lobe = "Temporal Lobe";
  }
  if (upper.includes("P7") || upper.includes("P8") || upper.includes("P3") || upper.includes("P4") || upper.includes("PZ")) {
    lobe = "Parietal Lobe";
  }
  if (upper.includes("O1") || upper.includes("O2")) {
    lobe = "Occipital Lobe";
  }
  return { hemisphere, lobe };
}

// Lightweight 256-point DFT for 1–40 Hz clinical spectrum
function computeSpectrum(samples, sfreq) {
  const N = samples.length;
  if (N < 32) return { bins: [], peakHz: 0 };

  const maxBin = Math.min(40, Math.floor(N / 2));
  const bins = [];
  let maxPower = -1;
  let peakHz = 0;

  for (let k = 1; k <= maxBin; k++) {
    const freq = (k * sfreq) / N;
    if (freq < 1.0 || freq > 40.0) continue;
    let re = 0;
    let im = 0;
    const step = (2 * Math.PI * k) / N;
    for (let n = 0; n < N; n++) {
      // Hann window
      const w = 0.5 * (1 - Math.cos((2 * Math.PI * n) / (N - 1)));
      const x = samples[n] * w;
      re += x * Math.cos(step * n);
      im -= x * Math.sin(step * n);
    }
    const mag = Math.sqrt(re * re + im * im) / N;
    bins.push({ freq, mag });
    if (mag > maxPower) {
      maxPower = mag;
      peakHz = freq;
    }
  }
  return { bins, peakHz };
}

export default function ElectrodeHUD({
  channelName,
  channelIndex,
  ringBufferRef,
  sfreq = 256,
  isAlert,
}) {
  const [metrics, setMetrics] = useState({
    rms: 0,
    ptp: 0,
    peakHz: 0,
    bins: [],
  });

  useEffect(() => {
    const id = setInterval(() => {
      const buf = ringBufferRef.current;
      if (!buf || buf.length < 32) return;

      const winLen = Math.min(sfreq, buf.length);
      const slice = new Float32Array(winLen);
      let sumSq = 0;
      let minVal = Infinity;
      let maxVal = -Infinity;

      for (let i = 0; i < winLen; i++) {
        const val = buf[buf.length - winLen + i][channelIndex] || 0;
        slice[i] = val;
        sumSq += val * val;
        if (val < minVal) minVal = val;
        if (val > maxVal) maxVal = val;
      }

      const rms = Math.sqrt(sumSq / winLen);
      const ptp = maxVal - minVal;
      const { bins, peakHz } = computeSpectrum(slice, sfreq);
      setMetrics({ rms, ptp, peakHz, bins });
    }, 180);

    return () => clearInterval(id);
  }, [channelIndex, ringBufferRef, sfreq]);

  const { hemisphere, lobe } = describeAnatomicalRegion(channelName);
  const maxBinMag = Math.max(1, ...metrics.bins.map((b) => b.mag));

  // Build SVG polyline points for 1-40 Hz PSD sparkline
  const sparkPoints = metrics.bins
    .map((b, idx) => {
      const x = (idx / Math.max(1, metrics.bins.length - 1)) * 186;
      const y = 34 - Math.min(32, (b.mag / maxBinMag) * 30);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <div
      style={{
        position: "absolute",
        bottom: 16,
        right: 16,
        zIndex: 10,
        width: 215,
        background: "rgba(15, 23, 42, 0.90)",
        border: isAlert ? "1px solid #ef4444" : "1px solid #1e293b",
        borderRadius: "10px",
        padding: "10px 12px",
        fontSize: "11px",
        boxShadow: "0 8px 24px rgba(0, 0, 0, 0.45)",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
        <span style={{ fontFamily: "monospace", fontWeight: 800, fontSize: "13px", color: "#facc15" }}>
          {channelName || "—"}
        </span>
        <span
          style={{
            fontSize: "9px",
            padding: "2px 6px",
            borderRadius: "999px",
            background: isAlert ? "rgba(239,68,68,0.22)" : "rgba(56,189,248,0.16)",
            color: isAlert ? "#fca5a5" : "#38bdf8",
            fontWeight: 700,
          }}
        >
          {isAlert ? "HIGH ENERGY" : "ACTIVE NODE"}
        </span>
      </div>

      <div style={{ color: "#e2e8f0", fontWeight: 600 }}>{hemisphere}</div>
      <div style={{ color: "#94a3b8", fontSize: "10px", marginBottom: 8 }}>{lobe}</div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 1fr 1fr",
          gap: "4px",
          background: "#090d16",
          padding: "6px",
          borderRadius: "6px",
          marginBottom: 8,
          textAlign: "center",
        }}
      >
        <div>
          <div style={{ color: "#64748b", fontSize: "9px" }}>RMS</div>
          <div style={{ color: "#f8fafc", fontFamily: "monospace", fontWeight: 700 }}>
            {metrics.rms.toFixed(1)}µV
          </div>
        </div>
        <div>
          <div style={{ color: "#64748b", fontSize: "9px" }}>Pk-Pk</div>
          <div style={{ color: "#f8fafc", fontFamily: "monospace", fontWeight: 700 }}>
            {metrics.ptp.toFixed(0)}µV
          </div>
        </div>
        <div>
          <div style={{ color: "#64748b", fontSize: "9px" }}>Peak Hz</div>
          <div style={{ color: "#38bdf8", fontFamily: "monospace", fontWeight: 700 }}>
            {metrics.peakHz.toFixed(1)}Hz
          </div>
        </div>
      </div>

      <div style={{ color: "#94a3b8", fontSize: "9px", marginBottom: 3, display: "flex", justifyContent: "space-between" }}>
        <span>Live PSD (1–40 Hz)</span>
        <span>δ θ α β γ</span>
      </div>
      <svg width="186" height="36" style={{ display: "block", background: "#090d16", borderRadius: "4px" }}>
        {sparkPoints && (
          <polyline
            fill="none"
            stroke={isAlert ? "#f87171" : "#38bdf8"}
            strokeWidth="1.6"
            points={sparkPoints}
          />
        )}
      </svg>
    </div>
  );
}
