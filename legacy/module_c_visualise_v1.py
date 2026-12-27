import os
import ast
import torch
import wfdb
import numpy as np
import pandas as pd
import torch.nn as nn
import torch.nn.functional as F
import matplotlib.pyplot as plt
from matplotlib.collections import LineCollection
from matplotlib.gridspec import GridSpec
from scipy.signal import find_peaks, spectrogram
import warnings

warnings.filterwarnings('ignore')

SUPERCLASSES = ['NORM', 'MI', 'STTC', 'CD', 'HYP']
LEAD_NAMES = ['I', 'II', 'III', 'aVR', 'aVL', 'aVF', 'V1', 'V2', 'V3', 'V4', 'V5', 'V6']

class ResBlock1D(nn.Module):
    def __init__(self, in_channels, out_channels, stride=1):
        super().__init__()
        self.conv1 = nn.Conv1d(in_channels, out_channels, kernel_size=7, stride=stride, padding=3, bias=False)
        self.bn1 = nn.BatchNorm1d(out_channels)
        self.relu = nn.ReLU(inplace=True)
        self.conv2 = nn.Conv1d(out_channels, out_channels, kernel_size=7, padding=3, bias=False)
        self.bn2 = nn.BatchNorm1d(out_channels)
        self.downsample = nn.Sequential()
        if stride != 1 or in_channels != out_channels:
            self.downsample = nn.Sequential(
                nn.Conv1d(in_channels, out_channels, kernel_size=1, stride=stride, bias=False),
                nn.BatchNorm1d(out_channels)
            )

    def forward(self, x):
        identity = self.downsample(x)
        out = self.relu(self.bn1(self.conv1(x)))
        out = self.bn2(self.conv2(out))
        out += identity
        return self.relu(out)

class CardioVisionNet(nn.Module):
    def __init__(self, num_classes=5):
        super().__init__()
        self.stem = nn.Sequential(
            nn.Conv1d(12, 64, kernel_size=15, stride=2, padding=7, bias=False),
            nn.BatchNorm1d(64),
            nn.ReLU(inplace=True),
            nn.MaxPool1d(kernel_size=3, stride=2, padding=1)
        )
        self.layer1 = ResBlock1D(64, 128, stride=2) 
        self.layer2 = ResBlock1D(128, 256, stride=2)
        self.layer3 = ResBlock1D(256, 512, stride=2)
        self.pos_encoder = nn.Parameter(torch.randn(1, 512, 157)) 
        encoder_layer = nn.TransformerEncoderLayer(d_model=512, nhead=8, dim_feedforward=1024, dropout=0.2, batch_first=True)
        self.transformer = nn.TransformerEncoder(encoder_layer, num_layers=2)
        self.dropout = nn.Dropout(0.2)
        self.fc = nn.Linear(512, num_classes)

    def forward(self, x, return_explainability=False):
        x = self.stem(x)
        x = self.layer1(x)
        x = self.layer2(x)
        features = self.layer3(x)
        x_trans = features + self.pos_encoder
        x_trans = x_trans.transpose(1, 2)
        trans_out = self.transformer(x_trans)
        pooled = trans_out.mean(dim=1)
        pooled = self.dropout(pooled)
        logits = self.fc(pooled)
        if return_explainability:
            return logits, features, trans_out
        return logits

class ExplainabilityEngine:
    def __init__(self, model):
        self.model = model
        self.model.eval()
        self.gradients = None
        self.activations = None
        self.model.layer3.register_forward_hook(self._save_activation)
        self.model.layer3.register_full_backward_hook(self._save_gradient)

    def _save_activation(self, module, input, output):
        self.activations = output.detach()

    def _save_gradient(self, module, grad_input, grad_output):
        self.gradients = grad_output[0].detach()

    def analyze(self, x, class_idx=None):
        self.model.zero_grad()
        logits, features, trans_out = self.model(x, return_explainability=True)
        probs = torch.sigmoid(logits).squeeze().detach().cpu().numpy()
        
        if class_idx is None:
            class_idx = logits.argmax(dim=1).item()
            
        logits[0, class_idx].backward()
        weights = self.gradients.mean(dim=2, keepdim=True)
        cam = (weights * self.activations).sum(dim=1, keepdim=True)
        cam = torch.relu(cam)
        cam = F.interpolate(cam, size=x.shape[2], mode='linear', align_corners=False)
        cam = cam - cam.min()
        cam = cam / (cam.max() + 1e-8)
        
        attn_matrix = torch.bmm(trans_out, trans_out.transpose(1, 2))
        attn_matrix = torch.softmax(attn_matrix / (trans_out.size(-1)**0.5), dim=-1)
        
        return {
            'cam': cam.squeeze().cpu().numpy(),
            'probs': probs,
            'target_class': class_idx,
            'attn_matrix': attn_matrix.squeeze().detach().cpu().numpy()
        }

    def generate_report(self, signal, meta_info, analysis_data, save_path="medical_report.png"):
        plt.style.use('dark_background')
        fig = plt.figure(figsize=(24, 18), facecolor='#0B0F19')
        gs = GridSpec(4, 4, figure=fig, wspace=0.3, hspace=0.4)
        
        sig_np = signal.squeeze().cpu().numpy()
        cam = analysis_data['cam']
        probs = analysis_data['probs']
        attn = analysis_data['attn_matrix']
        t_class = analysis_data['target_class']
        
        self._plot_header(fig, meta_info, probs, t_class)
        self._plot_12lead_ecg(fig.add_subplot(gs[:, 0:2]), sig_np, cam)
        self._plot_radar(fig.add_subplot(gs[0, 2], polar=True), probs)
        self._plot_risk_bars(fig.add_subplot(gs[0, 3]), probs)
        self._plot_attention_map(fig.add_subplot(gs[1, 2:]), attn)
        self._plot_spectrogram(fig.add_subplot(gs[2, 2:]), sig_np[1])
        self._plot_poincare(fig.add_subplot(gs[3, 2]), sig_np[1])
        self._plot_zoomed_beat(fig.add_subplot(gs[3, 3]), sig_np, cam)
        
        plt.savefig(save_path, bbox_inches='tight', dpi=300, facecolor=fig.get_facecolor())
        plt.close()

    def _plot_header(self, fig, meta_info, probs, t_class):
        risk_level = "HIGH" if np.max(probs) > 0.7 else "MODERATE" if np.max(probs) > 0.4 else "LOW"
        color = '#FF3333' if risk_level == "HIGH" else '#FFA500' if risk_level == "MODERATE" else '#00FF00'
        title = (f"CardioVision-FM Digital Twin Report\n"
                 f"ID: {meta_info.name} | Age: {meta_info.age} | Sex: {'M' if meta_info.sex==0 else 'F'}\n"
                 f"Primary Finding: {SUPERCLASSES[t_class]} | Risk Level: {risk_level}")
        fig.suptitle(title, fontsize=20, fontweight='bold', color=color, y=0.96)

    def _plot_12lead_ecg(self, ax, signal, cam):
        seq_len = signal.shape[1]
        time = np.linspace(0, 10, seq_len)
        y_offset = 0
        offsets = []
        
        for i in range(12):
            y = signal[i] - np.mean(signal[i])
            y = y / (np.max(np.abs(y)) + 1e-8) * 2.5
            offsets.append(y_offset)
            points = np.array([time, y + y_offset]).T.reshape(-1, 1, 2)
            segments = np.concatenate([points[:-1], points[1:]], axis=1)
            norm = plt.Normalize(cam.min(), cam.max())
            lc = LineCollection(segments, cmap='turbo', norm=norm)
            lc.set_array(cam)
            lc.set_linewidth(1.2)
            ax.add_collection(lc)
            y_offset -= 4.0
            
        ax.set_ylim(y_offset + 2, 4)
        ax.set_xlim(0, 10)
        ax.set_yticks(offsets)
        ax.set_yticklabels(LEAD_NAMES, fontweight='bold', color='white')
        ax.set_xlabel('Time (s)', color='white', fontweight='bold')
        ax.grid(True, alpha=0.15, color='white', linestyle=':')
        ax.set_title('12-Lead ECG with Pathology Attention', color='white', pad=15)
        
        sm = plt.cm.ScalarMappable(cmap='turbo', norm=plt.Normalize(cam.min(), cam.max()))
        cbar = plt.colorbar(sm, ax=ax, orientation='horizontal', pad=0.05, aspect=50)
        cbar.set_label('Grad-CAM Activation', color='white')
        cbar.ax.xaxis.set_tick_params(color='white')
        plt.setp(plt.getp(cbar.ax.axes, 'xticklabels'), color='white')

    def _plot_radar(self, ax, probs):
        angles = np.linspace(0, 2 * np.pi, len(SUPERCLASSES), endpoint=False).tolist()
        probs_closed = np.concatenate((probs, [probs[0]]))
        angles_closed = np.concatenate((angles, [angles[0]]))
        
        ax.plot(angles_closed, probs_closed, color='#00FFCC', linewidth=2)
        ax.fill(angles_closed, probs_closed, color='#00FFCC', alpha=0.25)
        ax.set_theta_offset(np.pi / 2)
        ax.set_theta_direction(-1)
        ax.set_thetagrids(np.degrees(angles), SUPERCLASSES, color='white', fontweight='bold')
        ax.set_ylim(0, 1)
        ax.set_yticks([0.2, 0.4, 0.6, 0.8])
        ax.set_yticklabels(['0.2', '0.4', '0.6', '0.8'], color='gray', size=8)
        ax.set_title('Phenotype Probability Distribution', color='white', pad=20)
        ax.grid(color='#333333')
        ax.spines['polar'].set_color('#333333')

    def _plot_risk_bars(self, ax, probs):
        colors = ['#FF3333' if p > 0.5 else '#00FFCC' for p in probs]
        bars = ax.barh(SUPERCLASSES, probs, color=colors, height=0.5)
        ax.axvline(x=0.5, color='white', linestyle='--', alpha=0.5)
        ax.set_xlim(0, 1)
        ax.set_title('Clinical Risk Scores', color='white')
        ax.tick_params(axis='x', colors='white')
        ax.tick_params(axis='y', colors='white')
        for spine in ax.spines.values():
            spine.set_edgecolor('#333333')
        for bar in bars:
            width = bar.get_width()
            ax.text(width + 0.05, bar.get_y() + bar.get_height()/2, f'{width:.2f}', 
                    ha='left', va='center', color='white', fontweight='bold')

    def _plot_attention_map(self, ax, attn):
        im = ax.imshow(attn, cmap='magma', aspect='auto', origin='lower')
        ax.set_title('Transformer Temporal Self-Attention', color='white')
        ax.set_xlabel('Sequence Token Key', color='white')
        ax.set_ylabel('Sequence Token Query', color='white')
        ax.tick_params(colors='white')
        plt.colorbar(im, ax=ax, fraction=0.046, pad=0.04)

    def _plot_spectrogram(self, ax, lead_signal):
        f, t_spec, Sxx = spectrogram(lead_signal, fs=500, nperseg=256, noverlap=128)
        im = ax.pcolormesh(t_spec, f, 10 * np.log10(Sxx + 1e-8), shading='gouraud', cmap='viridis')
        ax.set_ylim(0, 50)
        ax.set_title('CWT / Spectrogram (Lead II)', color='white')
        ax.set_ylabel('Frequency [Hz]', color='white')
        ax.tick_params(colors='white')
        plt.colorbar(im, ax=ax, fraction=0.046, pad=0.04, label='dB')

    def _plot_poincare(self, ax, lead_signal):
        peaks, _ = find_peaks(lead_signal, distance=150, height=0.5)
        rr = np.diff(peaks) * 2.0
        if len(rr) > 1:
            ax.scatter(rr[:-1], rr[1:], color='#FF00FF', alpha=0.7, edgecolors='white', s=50)
            ax.set_title('HRV Poincaré Plot', color='white')
            ax.set_xlabel('RR_n (ms)', color='white')
            ax.set_ylabel('RR_n+1 (ms)', color='white')
            ax.grid(True, alpha=0.2, color='white')
        ax.tick_params(colors='white')
        for spine in ax.spines.values():
            spine.set_edgecolor('#333333')

    def _plot_zoomed_beat(self, ax, signal, cam):
        max_idx = np.argmax(cam)
        window = 300
        start = max(0, max_idx - window)
        end = min(signal.shape[1], max_idx + window)
        
        t_zoom = np.linspace(start/500, end/500, end-start)
        y_zoom = signal[1, start:end]
        c_zoom = cam[start:end]
        
        points = np.array([t_zoom, y_zoom]).T.reshape(-1, 1, 2)
        segments = np.concatenate([points[:-1], points[1:]], axis=1)
        norm = plt.Normalize(c_zoom.min(), c_zoom.max())
        lc = LineCollection(segments, cmap='turbo', norm=norm)
        lc.set_array(c_zoom)
        lc.set_linewidth(3.0)
        
        ax.add_collection(lc)
        ax.set_xlim(t_zoom[0], t_zoom[-1])
        ax.set_ylim(y_zoom.min() - 0.5, y_zoom.max() + 0.5)
        ax.set_title('Pathology Focus Area (Lead II)', color='white')
        ax.tick_params(colors='white')
        ax.grid(True, alpha=0.2, color='white')
        for spine in ax.spines.values():
            spine.set_edgecolor('#333333')

def load_single_sample(data_path, sample_index=0):
    df = pd.read_csv(os.path.join(data_path, 'ptbxl_database.csv'), index_col='ecg_id')
    df = df.sort_index()
    file_path = os.path.join(data_path, df.iloc[sample_index].filename_hr)
    signal, meta = wfdb.rdsamp(file_path)
    signal = torch.tensor(signal, dtype=torch.float32).transpose(0, 1)
    mean = signal.mean(dim=1, keepdim=True)
    std = signal.std(dim=1, keepdim=True) + 1e-8
    signal = (signal - mean) / std
    return signal.unsqueeze(0), df.iloc[sample_index]

if __name__ == "__main__":
    DATA_PATH = "/kaggle/input/datasets/khyeh0719/ptb-xl-dataset/ptb-xl-a-large-publicly-available-electrocardiography-dataset-1.0.1"
    WEIGHTS_PATH = "/kaggle/input/datasets/baidalinadilzhan/cardiovision-module-b/cardiovision_module_b_best.pth"
    
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    model = CardioVisionNet(num_classes=5).to(device)
    
    if os.path.exists(WEIGHTS_PATH):
        model.load_state_dict(torch.load(WEIGHTS_PATH, map_location=device))
        
    engine = ExplainabilityEngine(model)
    sample_signal, meta_info = load_single_sample(DATA_PATH, sample_index=150)
    sample_signal = sample_signal.to(device)
    
    analysis_results = engine.analyze(sample_signal)
    engine.generate_report(sample_signal, meta_info, analysis_results, save_path="cardiovision_production_report.png")