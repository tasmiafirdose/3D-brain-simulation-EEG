import asyncio
import json
from pathlib import Path
from fastapi import FastAPI, File, HTTPException, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
import numpy as np
from eeg_processor import DATA_DIR, FREQ_BANDS, EEGSession

app = FastAPI()
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

sessions: dict[str, EEGSession] = {}


def get_or_load_session(filename: str) -> EEGSession:
    if filename not in sessions:
        edf_path = DATA_DIR / filename
        if not edf_path.exists():
            raise HTTPException(status_code=404, detail=f"File {filename} not found")
        sessions[filename] = EEGSession(filename)
    return sessions[filename]


for p in sorted(DATA_DIR.glob("*.edf")):
    sessions[p.name] = EEGSession(p.name)


@app.get("/api/files")
def list_files():
    return {"files": sorted(p.name for p in DATA_DIR.glob("*.edf"))}


@app.post("/api/upload")
async def upload_edf(file: UploadFile = File(...)):
    if not file.filename or not file.filename.lower().endswith(".edf"):
        raise HTTPException(status_code=400, detail="Only .edf files are supported")

    safe_name = Path(file.filename).name
    dest_path = DATA_DIR / safe_name
    dest_path.write_bytes(await file.read())

    try:
        sessions[safe_name] = EEGSession(safe_name)
    except Exception as exc:
        dest_path.unlink(missing_ok=True)
        raise HTTPException(status_code=422, detail=f"Failed to parse EDF file: {exc}")

    return {
        "filename": safe_name,
        "files": sorted(p.name for p in DATA_DIR.glob("*.edf")),
    }


@app.get("/api/metadata/{filename}")
def get_metadata(filename: str):
    s = get_or_load_session(filename)
    return {
        "filename": filename,
        "sfreq": s.sfreq,
        "total_samples": s.data.shape[1],
        "duration_sec": s.data.shape[1] / s.sfreq,
        "channels": s.channel_names,
        "positions": s.electrode_xyz.tolist(),
        "seizure_intervals": s.seizure_intervals,
    }


def build_packet(s: EEGSession, cursor: int, chunk_size: int, band: str) -> str:
    active_signal = s.band_data[band]
    chunk = active_signal[:, cursor : cursor + chunk_size]
    broadband_chunk = s.data[:, cursor : cursor + chunk_size]

    rms = np.sqrt(np.mean(chunk ** 2, axis=1))
    broadband_rms = np.sqrt(np.mean(broadband_chunk ** 2, axis=1))
    alert_channels = [
        s.channel_names[i] for i, val in enumerate(broadband_rms) if val > 75.0
    ]

    return json.dumps({
        "t": round(cursor / s.sfreq, 4),
        "band": band,
        "samples": chunk.tolist(),
        "rms": rms.tolist(),
        "seizure_alert": len(alert_channels) >= 3,
        "alert_channels": alert_channels,
    })


@app.websocket("/ws/eeg/{filename}")
async def stream_eeg(websocket: WebSocket, filename: str, start_sec: float = 0.0):
    await websocket.accept()
    s = get_or_load_session(filename)
    chunk_size = max(1, s.sfreq // 16)
    max_cursor = max(0, s.data.shape[1] - chunk_size)

    state = {
        "cursor": int(np.clip(start_sec * s.sfreq, 0, max_cursor)),
        "paused": False,
        "speed": 1.0,
        "band": "broadband",
    }

    async def listen_commands():
        try:
            while True:
                msg = json.loads(await websocket.receive_text())
                if "paused" in msg:
                    state["paused"] = bool(msg["paused"])
                if "speed" in msg:
                    state["speed"] = float(msg["speed"])
                if "band" in msg and msg["band"] in FREQ_BANDS:
                    state["band"] = msg["band"]
                    if state["paused"]:
                        await websocket.send_text(
                            build_packet(s, state["cursor"], chunk_size, state["band"])
                        )
                if "seek_sec" in msg:
                    state["cursor"] = int(np.clip(msg["seek_sec"] * s.sfreq, 0, max_cursor))
                    if state["paused"]:
                        await websocket.send_text(
                            build_packet(s, state["cursor"], chunk_size, state["band"])
                        )
                if "step" in msg:
                    delta = int(msg["step"]) * chunk_size
                    state["cursor"] = int(np.clip(state["cursor"] + delta, 0, max_cursor))
                    await websocket.send_text(
                        build_packet(s, state["cursor"], chunk_size, state["band"])
                    )
        except WebSocketDisconnect:
            pass

    listener = asyncio.create_task(listen_commands())

    try:
        while True:
            if state["paused"]:
                await asyncio.sleep(0.05)
                continue

            cursor = state["cursor"]
            if cursor >= max_cursor:
                state["cursor"] = 0
                cursor = 0

            await websocket.send_text(build_packet(s, cursor, chunk_size, state["band"]))
            state["cursor"] += chunk_size
            await asyncio.sleep((chunk_size / s.sfreq) / max(state["speed"], 0.05))
    except WebSocketDisconnect:
        pass
    finally:
        listener.cancel()
