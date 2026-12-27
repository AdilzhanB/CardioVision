#!/usr/bin/env bash
# Runs on the rented machine. Needs no credentials. Every stage is logged to /workspace/run.log.
set -euo pipefail
cd /workspace/cardiovision
trap 'echo "FAILED at line $LINENO"' ERR
python -c "import torch; assert torch.cuda.is_available(); print(torch.__version__, torch.cuda.get_device_name())"
pip install -q pandas scikit-learn scipy requests matplotlib pytest
# Download and GPU check do not depend on each other, so they overlap.
python -m training.data --root data/ptbxl & download=$!
python -m training.train --smoke --epochs 2 --batch-size 16 --seeds 2 --out runs/smoke | tail -1
wait $download
python -m training.train --root data/ptbxl --out runs/module_b --epochs "${EPOCHS:-20}" --max-minutes "${MAX_MINUTES:-40}"
python -m training.baseline_v1 --root data/ptbxl
echo ALL_DONE
