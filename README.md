# Interactive Real-Time 3D Brain EEG & Epileptic Seizure Mapping System

**Course:** CMPE 505 — Computer Graphics  
**Author:** Tasmia Firdose  

An interactive web-based clinical visualization platform that streams multi-channel scalp electroencephalography (EEG) signals at **256 Hz** onto an anatomically accurate 3D cortical surface mesh with custom **GLSL spatial-temporal shaders, synchronized 2D multi-channel waveforms, real-time frequency-band filtering, and automated seizure interval detection**.

---
## Key Features

### 1. 3D Cortical Surface & Custom GLSL Graphics Pipeline
* **Anatomical Cortical Geometry:** Uses the FreeSurfer `fsaverage` MRI pial surface template (left and right hemispheres) exported via MNE-Python and decimated to ~20,484 vertices for real-time 60 FPS WebGL rendering.
* **GPU Spatial Interpolation:** Custom GLSL shaders evaluate Euclidean Gaussian spatial weighting ($\exp(-15 d^2)$) across all 10-20 bipolar electrode coordinates directly per fragment.
* **Cortical Folding & Lighting:** Computes discrete Laplacian vertex curvature (`aCurvature`) to shade gyral crowns and sulcal grooves with wrap-diffuse lighting, specular highlights, and Fresnel edge translucency.
* **Interactive 3D Inspection:** Includes camera presets (`Top (10-20)`, `Front`, `Left (Odd)`, `Right (Even)`), a **Sagittal Cross-Section Slicer** (`Slice` X-axis clipping plane), **Vertex Normal Seizure Pulse** displacement (`Pulse`), **Opacity** control, and **1-Click PNG Frame Export** (`📷 Capture`).

### 2. Clinical EEG Signal Processing & Telemetry
* **Real-Time 256 Hz Streaming:** FastAPI asynchronous WebSockets stream 16-sample packets (`62.5 ms` intervals) with zero-phase `60 Hz` notch filtering and `1–40 Hz` bandpass filtering via MNE-Python.
* **Clinical Frequency-Band Isolation:** Instant switching across **Broadband (`1–40 Hz`)**, **Delta (`1–4 Hz`)**, **Theta (`4–8 Hz`)**, **Alpha (`8–13 Hz`)**, **Beta (`13–30 Hz`)**, and **Gamma (`30–40 Hz`)** rhythms.
* **Automated Seizure Timeline & Alerts:** Sliding-window line-length and RMS energy detection highlights seizure events directly on the timeline scrubber with **Next Seizure** jump navigation and live hemispheric asymmetry telemetry (`Left vs. Right µV`).
* **Synchronized 2D Montage & Electrode Clinical HUD:** Clicking any 3D electrode or 2D trace highlights both views in lockstep and displays anatomical hemisphere/lobe metadata, live **RMS (`µV`)**, **Peak-to-Peak (`µV`)**, **Dominant Frequency (`Hz`)**, and a real-time **`1–40 Hz` PSD spectrum sparkline**.
* **Playback & Custom `.edf` Upload:** Supports `0.1×`, `0.25×`, `0.5×`, `1.0×`, and `2.0×` playback speeds, `±62.5 ms` frame-by-frame stepping (`◀` / `▶|`) when paused, adjustable 2D trace sensitivity (`±50µV`, `±100µV`, `±200µV`), and upload of custom European Data Format (`.edf`) recordings of any duration.

---

## Project Directory Structure

```text
3D-simulation-projrct/
├── README.md                  # Project documentation and setup guide
├── data/                      # CHB-MIT Scalp EEG recordings (.edf)
│   ├── chb01_02.edf           # Normal baseline recording (3600s)
│   └── chb01_03.edf           # Focal seizure recording (onset at 2996s)
├── backend/                   # FastAPI + MNE-Python signal processing server
│   ├── venv/                  # Python virtual environment
│   ├── requirements.txt       # Python package dependencies
│   ├── export_brain_mesh.py   # Exports fsaverage cortical mesh to JSON
│   ├── eeg_processor.py       # Filtering, 10-20 3D mapping, seizure detection
│   └── main.py                # REST endpoints (/api/files, /upload, /metadata) & WebSocket stream
└── frontend/                  # React + React Three Fiber + GLSL web client
    ├── public/
    │   └── brain_mesh.json    # Decimated fsaverage cortical vertices & triangle indices
    ├── src/
    │   ├── App.jsx            # Main layout, playback controls, timeline, WebSocket client
    │   ├── BrainHeatmap.jsx   # 3D brain mesh, GLSL shaders, interactive 10-20 electrodes
    │   ├── WaveformPanel.jsx  # High-DPI HTML5 Canvas 22-channel EEG trace renderer
    │   └── ElectrodeHUD.jsx   # Real-time spectral (FFT/PSD) & anatomical telemetry card
    └── package.json
```

# Setup & Running Instructions
Both the Backend (Python/FastAPI) and Frontend (React/Vite) servers must run simultaneously in two separate terminal windows.

**Prerequisites**
`Python 3.10+`
`Node.js 18+ and npm`

CHB-MIT eeg recording .edf files placed inside the data/ directory (data/chb01_02.edf, data/chb01_03.edf)

1. Backend Setup & Execution (FastAPI + MNE-Python)
Open Terminal 1 in the project root directory and run:

# Navigate to the backend folder
cd backend

# Create and activate a Python virtual environment
python3 -m venv venv
source venv/bin/activate        
On Windows: venv\Scripts\activate

# Install all required Python dependencies
pip install -r requirements.txt

# Generate the 3D cortical surface mesh (frontend/public/brain_mesh.json)
# Only required on first setup if brain_mesh.json is not already generated
python export_brain_mesh.py

# Start the FastAPI server and WebSocket stream on port 8000
uvicorn main:app --port 8000


2. Frontend Setup & Execution (React Three Fiber + Vite)
Open Terminal 2 in the project root directory and run:

# Navigate to the frontend folder
cd frontend

# Install Node.js dependencies
npm install

# Start the Vite development server
npm run dev
Once running, open http://localhost:5173/ in your web browser


**Clinical Demonstration Walkthrough**
1. Seizure Onset Propagation: Load chb01_03.edf (starts at 2990.0s) or click Next Seizure (2996s) to observe focal cortical activation and automated seizure alert detection.

2. Slow-Motion & Frame Inspection: Switch playback speed to 0.1× or pause (⏸) and use ◀ / ▶| (±62.5 ms) to trace spike-and-wave propagation across individual gyri.

3. Frequency-Band Localization: Toggle Beta (13–30 Hz) or Gamma (30–40 Hz) in the top toolbar to isolate high-frequency ictal rhythms.

4. Anatomical & Spectral Inspection: Click any black 10-20 electrode node on the 3D cortex (e.g., F7-T7 or FP1-F7) to inspect its live 1–40 Hz PSD sparkline in the bottom-right Clinical HUD, or drag the Slice slider to view the medial cortical cross-section.

5. Custom .edf Upload & Dynamic Timeline Scaling: Click + Upload .EDF in the top toolbar to import any external .edf recording; the backend automatically filters the channels, detects candidate seizure intervals, and scales the bottom timeline scrubber to the exact file duration.

6. Clinical Snapshot Export: Click 📷 Capture at any timestamp to download a high-resolution PNG snapshot of the current 3D cortical heatmap for clinical notes or reports.


**References & Third-Party Attributions**
1. Dataset: Shoeb, A. H. (2009). Application of Machine Learning to Epileptic Seizure Onset Detection and Treatment (CHB-MIT Scalp EEG Database, PhysioNet: https://physionet.org/content/chbmit/1.0.0/).

2. Neuroimaging & Signal Processing: Gramfort, A., et al. (2013). MEG and EEG data analysis with MNE-Python. Frontiers in Neuroscience, 7, 267.

3. Anatomical Surface Template: FreeSurfer fsaverage cortical surface parcellation (https://surfer.nmr.mgh.harvard.edu/).

4. 3D Rendering Stack: Three.js (https://threejs.org/) and React Three Fiber (https://docs.pmnd.rs/react-three-fiber).

5. International 10–20 System: Jasper, H. H. (1958). The ten-twenty electrode system of the International Federation. Electroencephalography and Clinical Neurophysiology, 10, 371–375.

6. Extended 10–10 / 10–20 Nomenclature (T7/T8, P7/P8): Klem, G. H., Lüders, H. O., Jasper, H. H., & Elger, C. (1999). The ten-twenty electrode system of the International Federation. Electroencephalography and Clinical Neurophysiology Supplement, 52, 3–6.

7. Line-Length Seizure Feature: Esteller, R., Echauz, J., Tcheng, T., Litt, B., & Pless, B. (2001). Line length: an efficient feature for seizure onset detection. Proceedings of the 23rd Annual International Conference of the IEEE Engineering in Medicine and Biology Society (EMBC), 2, 1707–1710.

8. AI Assistance: Portions of shader scaffolding, boilerplate integration, and documentation structuring were assisted by Google Gemini.