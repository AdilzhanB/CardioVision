import os
import ast
import wfdb
import torch
import numpy as np
import pandas as pd
import torch.nn as nn
import torch.optim as optim
from torch.utils.data import Dataset, DataLoader
from torch.utils.data.distributed import DistributedSampler
from torch.nn.parallel import DistributedDataParallel as DDP
import torch.distributed as dist
from sklearn.metrics import roc_auc_score
from copy import deepcopy
from tqdm import tqdm
import warnings

warnings.filterwarnings('ignore')

SUPERCLASSES = ['NORM', 'MI', 'STTC', 'CD', 'HYP']

def load_ptbxl_data(data_path):
    df = pd.read_csv(os.path.join(data_path, 'ptbxl_database.csv'), index_col='ecg_id')
    df.scp_codes = df.scp_codes.apply(lambda x: ast.literal_eval(x))
    df = df.sort_index()
    
    agg_df = pd.read_csv(os.path.join(data_path, 'scp_statements.csv'), index_col=0)
    agg_df = agg_df[agg_df.diagnostic == 1.0]
    
    def aggregate_diagnostic(y_dict):
        tmp = []
        for key in y_dict.keys():
            if key in agg_df.index:
                superclass = agg_df.loc[key].diagnostic_class
                if pd.notna(superclass) and superclass in SUPERCLASSES:
                    tmp.append(superclass)
        return list(set(tmp))

    df['superclasses'] = df.scp_codes.apply(aggregate_diagnostic)
    
    Y = np.zeros((len(df), len(SUPERCLASSES)))
    for i, classes in enumerate(df.superclasses):
        for cls in classes:
            Y[i, SUPERCLASSES.index(cls)] = 1
                
    return df, Y

class TimeSeriesAugmenter:
    def __init__(self, p=0.5):
        self.p = p

    def __call__(self, x):
        if torch.rand(1).item() > self.p: 
            return x
        if torch.rand(1).item() > 0.5:
            x += torch.randn_like(x) * 0.05
        if torch.rand(1).item() > 0.5:
            mask_len = torch.randint(100, 500, (1,)).item()
            start = torch.randint(0, x.shape[1] - mask_len, (1,)).item()
            x[:, start:start+mask_len] = 0.0
        if torch.rand(1).item() > 0.5:
            t = torch.linspace(0, 10, x.shape[1])
            wander = torch.sin(t * torch.rand(1).item() * 3) * 0.1
            x += wander.unsqueeze(0)
        return x

class PTBXLDataset(Dataset):
    def __init__(self, df, Y, data_path, is_train=True):
        self.df = df
        self.Y = Y
        self.data_path = data_path
        self.is_train = is_train
        self.augmenter = TimeSeriesAugmenter(p=0.5) if is_train else None

    def __len__(self):
        return len(self.df)

    def __getitem__(self, idx):
        file_path = os.path.join(self.data_path, self.df.filename_hr.iloc[idx])
        signal, meta = wfdb.rdsamp(file_path)
        signal = torch.tensor(signal, dtype=torch.float32).transpose(0, 1)
        mean = signal.mean(dim=1, keepdim=True)
        std = signal.std(dim=1, keepdim=True) + 1e-8
        signal = (signal - mean) / std
        if self.augmenter:
            signal = self.augmenter(signal)
        label = torch.tensor(self.Y[idx], dtype=torch.float32)
        return signal, label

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

class ModelEMA:
    def __init__(self, model, decay=0.999):
        self.ema = deepcopy(model)
        self.ema.eval()
        self.decay = decay
        for param in self.ema.parameters():
            param.requires_grad_(False)

    def update(self, model):
        with torch.no_grad():
            for ema_param, model_param in zip(self.ema.parameters(), model.parameters()):
                ema_param.data.mul_(self.decay).add_(model_param.data, alpha=1 - self.decay)

def setup_ddp():
    dist.init_process_group("nccl")
    local_rank = int(os.environ["LOCAL_RANK"])
    torch.cuda.set_device(local_rank)
    return local_rank

def cleanup_ddp():
    dist.destroy_process_group()

def train(data_path, epochs=30, batch_size=64, lr=1e-3):
    is_ddp = "LOCAL_RANK" in os.environ
    if is_ddp:
        local_rank = setup_ddp()
        device = torch.device(f"cuda:{local_rank}")
    else:
        device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
        local_rank = 0

    if local_rank == 0: 
        print("Loading data...")
    
    df, Y = load_ptbxl_data(data_path)
    
    split_idx = int(len(df) * 0.8)
    train_df, val_df = df.iloc[:split_idx], df.iloc[split_idx:]
    train_Y, val_Y = Y[:split_idx], Y[split_idx:]
    
    train_dataset = PTBXLDataset(train_df, train_Y, data_path, is_train=True)
    val_dataset = PTBXLDataset(val_df, val_Y, data_path, is_train=False)

    train_sampler = DistributedSampler(train_dataset) if is_ddp else None
    train_loader = DataLoader(train_dataset, batch_size=batch_size, sampler=train_sampler, shuffle=(train_sampler is None), num_workers=4, pin_memory=True)
    val_loader = DataLoader(val_dataset, batch_size=batch_size, shuffle=False, num_workers=4, pin_memory=True)

    model = CardioVisionNet().to(device)
    if is_ddp:
        model = DDP(model, device_ids=[local_rank])
        
    ema = ModelEMA(model.module if is_ddp else model)

    pos_weights = torch.tensor([1.0, 2.5, 2.0, 3.0, 4.0]).to(device)
    criterion = nn.BCEWithLogitsLoss(pos_weight=pos_weights)
    
    optimizer = optim.AdamW(model.parameters(), lr=lr, weight_decay=1e-3)
    
    steps_per_epoch = len(train_loader)
    scheduler = optim.lr_scheduler.OneCycleLR(
        optimizer, 
        max_lr=lr, 
        epochs=epochs, 
        steps_per_epoch=steps_per_epoch,
        pct_start=0.3
    )
    
    scaler = torch.cuda.amp.GradScaler()

    best_auroc = 0.0

    if local_rank == 0: 
        print("Starting training...")

    for epoch in range(epochs):
        if is_ddp: 
            train_sampler.set_epoch(epoch)
        
        model.train()
        train_loss = 0.0
        
        pbar = tqdm(train_loader, desc=f"Epoch {epoch+1}/{epochs}") if local_rank == 0 else train_loader
        
        for signals, labels in pbar:
            signals, labels = signals.to(device), labels.to(device)
            optimizer.zero_grad(set_to_none=True)
            
            with torch.cuda.amp.autocast():
                logits = model(signals)
                loss = criterion(logits, labels)
                
            scaler.scale(loss).backward()
            scaler.step(optimizer)
            scaler.update()
            scheduler.step()
            
            ema.update(model.module if is_ddp else model)
            train_loss += loss.item()
            
            if local_rank == 0:
                pbar.set_postfix({'loss': f"{loss.item():.4f}"})

        if local_rank == 0:
            ema.ema.eval()
            val_loss = 0.0
            all_preds, all_labels = [], []
            
            with torch.no_grad():
                for signals, labels in val_loader:
                    signals, labels = signals.to(device), labels.to(device)
                    with torch.cuda.amp.autocast():
                        logits = ema.ema(signals)
                        loss = criterion(logits, labels)
                        
                    val_loss += loss.item()
                    all_preds.append(torch.sigmoid(logits).cpu().numpy())
                    all_labels.append(labels.cpu().numpy())
                    
            all_preds = np.vstack(all_preds)
            all_labels = np.vstack(all_labels)
            
            try:
                auroc = roc_auc_score(all_labels, all_preds, average='macro')
            except ValueError:
                auroc = 0.0 
                
            print(f"Epoch {epoch+1} | Train Loss: {train_loss/len(train_loader):.4f} | Val Loss: {val_loss/len(val_loader):.4f} | Val AUROC: {auroc:.4f}")
            
            if auroc > best_auroc:
                best_auroc = auroc
                torch.save(ema.ema.state_dict(), "cardiovision_module_b_best.pth")

    if is_ddp: 
        cleanup_ddp()

if __name__ == "__main__":
    DATA_PATH = "/kaggle/input/datasets/khyeh0719/ptb-xl-dataset/ptb-xl-a-large-publicly-available-electrocardiography-dataset-1.0.1" 
    train(data_path=DATA_PATH, epochs=30, batch_size=64, lr=1e-3)