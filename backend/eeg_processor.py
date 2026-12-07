from pathlib import Path
import mne
import numpy as np

DATA_DIR = Path(__file__).resolve().parent.parent / "data"

FREQ_BANDS = {
    "broadband": (1.0, 40.0),
    "delta": (1.0, 4.0),
    "theta": (4.0, 8.0),
    "alpha": (8.0, 13.0),
    "beta": (13.0, 30.0),
    "gamma": (30.0, 40.0),
}


class EEGSession:
    def __init__(self, filename: str = "chb01_03.edf"):
        edf_path = DATA_DIR / filename
        self.raw = mne.io.read_raw_edf(edf_path, preload=True, verbose=False)

        eeg_picks = [
            ch for ch in self.raw.ch_names
            if "-" in ch and not ch.endswith("-1") and not ch.upper().startswith("ECG")
        ]
        if not eeg_picks:
            eeg_picks = [
                ch for ch in self.raw.ch_names
                if ch.upper() not in {"ECG", "EKG", "EOG", "EMG", "STATUS", "STI 014"}
            ][:23]
        self.raw.pick(eeg_picks)

        nyquist = self.raw.info["sfreq"] / 2.0
        if nyquist > 60.0:
            self.raw.notch_filter(freqs=60.0, verbose=False)
        self.raw.filter(l_freq=1.0, h_freq=min(40.0, nyquist - 1.0), verbose=False)

        self.sfreq = int(self.raw.info["sfreq"])
        self.data = (self.raw.get_data() * 1e6).astype(np.float32)  # µV
        self.channel_names = self.raw.ch_names
        self.electrode_xyz = self._compute_3d_coordinates()

        # Precompute clinical frequency bands for instant switching
        self.band_data: dict[str, np.ndarray] = {"broadband": self.data}
        for band_name, (lo, hi) in FREQ_BANDS.items():
            if band_name == "broadband":
                continue
            hi_clamped = min(hi, nyquist - 1.0)
            if hi_clamped > lo:
                filtered = mne.filter.filter_data(
                    self.data.astype(np.float64),
                    sfreq=self.sfreq,
                    l_freq=lo,
                    h_freq=hi_clamped,
                    verbose=False,
                ).astype(np.float32)
                self.band_data[band_name] = filtered
            else:
                self.band_data[band_name] = self.data

        self.seizure_intervals = self._detect_seizure_intervals()

    def _compute_3d_coordinates(self) -> np.ndarray:
        montage = mne.channels.make_standard_montage("colin27_1020")
        pos_map = {k.upper(): v for k, v in montage.get_positions()["ch_pos"].items()}
        aliases = {"T7": "T3", "P7": "T5", "T8": "T4", "P8": "T6"}

        coords = []
        for ch in self.channel_names:
            clean = ch.replace("EEG ", "").replace("-REF", "").strip().upper()
            if "-" in clean:
                anode, cathode = [part.strip() for part in clean.split("-")[:2]]
                a_key = anode if anode in pos_map else aliases.get(anode, "CZ")
                c_key = cathode if cathode in pos_map else aliases.get(cathode, "CZ")
                ras = 0.5 * (pos_map[a_key] + pos_map[c_key])
            else:
                key = clean if clean in pos_map else aliases.get(clean, "CZ")
                ras = pos_map[key]

            coords.append([ras[0], ras[2], ras[1]])

        pts = np.array(coords, dtype=np.float32)
        max_norm = np.max(np.linalg.norm(pts, axis=1))
        if max_norm > 0:
            pts /= max_norm
        return pts

    def _detect_seizure_intervals(self) -> list[list[float]]:
        """Lightweight sliding-window line-length & RMS detector for timeline annotations."""
        win = self.sfreq  # 1-second windows
        n_wins = self.data.shape[1] // win
        if n_wins < 4:
            return []

        trimmed = self.data[:, : n_wins * win].reshape(len(self.channel_names), n_wins, win)
        line_len = np.sum(np.abs(np.diff(trimmed, axis=2)), axis=2)  # [ch, n_wins]
        med_ll = np.median(line_len, axis=1, keepdims=True) + 1e-6
        active_ch = np.sum((line_len / med_ll) > 3.2, axis=0) >= 3

        intervals: list[list[float]] = []
        in_event = False
        start_s = 0
        for sec in range(n_wins):
            if active_ch[sec] and not in_event:
                in_event = True
                start_s = sec
            elif not active_ch[sec] and in_event:
                in_event = False
                if sec - start_s >= 4:  # Require >= 4s sustained discharge
                    intervals.append([float(start_s), float(sec)])
        if in_event and (n_wins - start_s) >= 4:
            intervals.append([float(start_s), float(n_wins)])
        return intervals
