import { useEffect, useRef } from "react";

export default function WaveformPanel({
  channels,
  ringBufferRef,
  selectedChannel,
  onSelectChannel,
  alertChannels = [],
  scaleUv = 100,
  sfreq = 256,
}) {
  const canvasRef = useRef(null);

  useEffect(() => {
    let animId;

    const render = () => {
      const canvas = canvasRef.current;
      if (canvas) {
        const dpr = window.devicePixelRatio || 1;
        const rect = canvas.getBoundingClientRect();
        if (canvas.width !== rect.width * dpr || canvas.height !== rect.height * dpr) {
          canvas.width = rect.width * dpr;
          canvas.height = rect.height * dpr;
        }

        const ctx = canvas.getContext("2d");
        ctx.save();
        ctx.scale(dpr, dpr);

        const W = rect.width;
        const H = rect.height;
        const labelColW = 74;
        const plotW = W - labelColW;
        const numCh = channels.length;
        const rowH = H / Math.max(numCh, 1);

        ctx.fillStyle = "#090d16";
        ctx.fillRect(0, 0, W, H);

        // Vertical 1-second clinical time-division gridlines (3s window = 3 divisions)
        const totalSamples = sfreq * 3;
        ctx.strokeStyle = "rgba(148, 163, 184, 0.14)";
        ctx.lineWidth = 1;
        for (let sec = 1; sec <= 2; sec++) {
          const gx = labelColW + (sec / 3) * plotW;
          ctx.beginPath();
          ctx.moveTo(gx, 0);
          ctx.lineTo(gx, H);
          ctx.stroke();
        }

        const samples = ringBufferRef.current;
        const scale = (rowH * 0.44) / Math.max(scaleUv, 10);

        for (let c = 0; c < numCh; c++) {
          const yMid = (c + 0.5) * rowH;
          const isSelected = c === selectedChannel;
          const isAlert = alertChannels.includes(channels[c]);

          if (isSelected) {
            ctx.fillStyle = "rgba(56, 189, 248, 0.14)";
            ctx.fillRect(0, c * rowH, W, rowH);
          } else if (isAlert) {
            ctx.fillStyle = "rgba(239, 68, 68, 0.12)";
            ctx.fillRect(0, c * rowH, W, rowH);
          }

          ctx.strokeStyle = "rgba(148, 163, 184, 0.08)";
          ctx.beginPath();
          ctx.moveTo(labelColW, yMid);
          ctx.lineTo(W, yMid);
          ctx.stroke();

          ctx.fillStyle = isSelected ? "#38bdf8" : isAlert ? "#f87171" : "#94a3b8";
          ctx.font = isSelected ? "bold 11px monospace" : "10px monospace";
          ctx.textBaseline = "middle";
          ctx.fillText(channels[c], 8, yMid);

          if (samples.length > 1) {
            ctx.strokeStyle = isSelected ? "#38bdf8" : isAlert ? "#f87171" : "#34d399";
            ctx.lineWidth = isSelected ? 1.6 : 1.05;
            ctx.beginPath();
            const stepX = plotW / Math.max(samples.length - 1, 1);
            for (let i = 0; i < samples.length; i++) {
              const val = samples[i][c] || 0;
              const x = labelColW + i * stepX;
              const y = yMid - Math.max(-rowH * 0.48, Math.min(rowH * 0.48, val * scale));
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.stroke();
          }
        }

        ctx.restore();
      }
      animId = requestAnimationFrame(render);
    };

    animId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(animId);
  }, [channels, selectedChannel, alertChannels, ringBufferRef, scaleUv, sfreq]);

  const handleClick = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const clickY = e.clientY - rect.top;
    const rowIdx = Math.floor((clickY / rect.height) * channels.length);
    if (rowIdx >= 0 && rowIdx < channels.length) {
      onSelectChannel(rowIdx);
    }
  };

  return (
    <canvas
      ref={canvasRef}
      onClick={handleClick}
      style={{ width: "100%", height: "100%", display: "block", cursor: "pointer" }}
    />
  );
}
