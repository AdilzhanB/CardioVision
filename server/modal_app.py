"""Runs the photo tracing service on Modal: one T4 GPU that exists only while photos are being traced.

    modal deploy -m server.modal_app

Callers need a workspace proxy token (`modal workspace proxy-tokens create`), sent as Modal-Key and
Modal-Secret. Modal refuses everyone else before a container starts, so strangers cannot spend credit.
The model weights are not in git: `weights/digitizer/` must exist on the machine that deploys.
"""
import modal

ROOT = "/root/cardiovision_app"
IGNORE = ["**/__pycache__/**", "**/*.pyc"]

image = (
    modal.Image.debian_slim(python_version="3.11")
    # The versions the laptop reference was traced with, except numpy, which OpenCV limits to below 2.3.
    .uv_pip_install(
        "torch==2.16.0", "torchvision==0.29.2", "timm==1.0.32", "segmentation-models-pytorch==0.6.0",
        "connected-components-3d==4.1.1", "opencv-python-headless==4.12.0.88", "numpy==2.2.6", "scipy==1.16.2",
        "pandas==2.3.2", "matplotlib==3.10.6", "fastapi==0.115.6",
    )
    .env({"MPLBACKEND": "Agg", "PYTHONPATH": ROOT})
    .add_local_dir("weights/digitizer", f"{ROOT}/weights/digitizer", copy=True, ignore=IGNORE)
    .add_local_dir("cardiovision", f"{ROOT}/cardiovision", ignore=IGNORE)
    .add_local_file("server/app.py", f"{ROOT}/server/app.py")
    .add_local_file("server/__init__.py", f"{ROOT}/server/__init__.py")
)
app = modal.App("cardiovision-tracing", image=image)


# One container and one photo at a time: more photos wait in line, and the cost can never exceed one GPU.
@app.function(gpu="T4", cpu=2.0, memory=8192, timeout=280, max_containers=1, scaledown_window=60)
@modal.concurrent(max_inputs=1)
@modal.asgi_app(requires_proxy_auth=True, label="cardiovision-tracing")
def web():
    import torch

    import cardiovision.digitize  # noqa: F401  load the slow imports before the first photo
    from server.app import app as service

    print("gpu:", torch.cuda.get_device_name() if torch.cuda.is_available() else "none")
    return service
