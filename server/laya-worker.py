"""Persistent, offline-only JSON-lines adapter for the official Laya encoder."""
import contextlib
import json
import os
from pathlib import Path
import sys
import time

os.environ.update(USE_TF="0", USE_FLAX="0", HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1",
                  HF_HUB_DISABLE_TELEMETRY="1", TOKENIZERS_PARALLELISM="false", DO_NOT_TRACK="1")
sys.stdin.reconfigure(encoding="utf-8")
sys.stdout.reconfigure(encoding="utf-8", line_buffering=True)


def emit(value):
    print(json.dumps(value, ensure_ascii=False, allow_nan=False), flush=True)


def main():
    model_path = Path(__file__).resolve().parents[1] / "runtime" / "laya-model"
    manifest = json.loads((model_path / "source-manifest.json").read_text(encoding="utf-8"))
    if manifest["model"] != "convaiinnovations/laya-multilingual":
        raise RuntimeError("Unrecognized local model")
    started = time.perf_counter()
    with contextlib.redirect_stdout(sys.stderr):
        import torch
        import laya
        runtime_root = model_path.parent / "laya-python"
        if not Path(sys.executable).resolve().is_relative_to(runtime_root.resolve()) or any(
            not Path(module.__file__).resolve().is_relative_to(runtime_root.resolve()) for module in (torch, laya)
        ):
            raise RuntimeError("Laya must use the project-owned runtime and packages")
        torch.set_num_threads(4)
        agent = laya.Agent(str(model_path), device="cuda" if torch.cuda.is_available() else "cpu",
                           backend="eager", expected_sha256={"model.safetensors": next(
                               row["sha256"] for row in manifest["files"] if row["path"] == "model.safetensors")})
        agent.predict("客户：你好，请问这款灯有现货吗？", {"ready": {"type": "noul", "instructions": "Does the customer ask a question?"}})
    device = str(agent.device)
    emit({"event": "ready", "model": manifest["model"], "revision": manifest["revision"],
          "version": laya.__version__, "device": device, "startup_ms": round((time.perf_counter() - started) * 1000),
          "gpu_allocated_bytes": torch.cuda.memory_allocated() if device.startswith("cuda") else 0,
          "gpu_reserved_bytes": torch.cuda.memory_reserved() if device.startswith("cuda") else 0})
    for line in sys.stdin:
        request_id = None
        try:
            if len(line) > 65536:
                raise ValueError("Request too large")
            request = json.loads(line)
            request_id = request["id"]
            questions = request["questions"]
            if not isinstance(questions, dict) or not 1 <= len(questions) <= 8:
                raise ValueError("Question count out of range")
            if any(question.get("type") not in ("choice", "noul", "score") for question in questions.values()):
                raise ValueError("Unsupported question type")
            started = time.perf_counter()
            with contextlib.redirect_stdout(sys.stderr):
                result = agent.predict(request["state"], questions, max_len=2048)
            emit({"id": request_id, "ok": True, "answers": result["answers"], "usage": result.get("usage", {}),
                  "model": manifest["model"], "device": device, "latency_ms": round((time.perf_counter() - started) * 1000, 2)})
        except Exception as error:
            # Never persist or echo customer input in diagnostics.
            emit({"id": request_id, "ok": False, "error": type(error).__name__})


if __name__ == "__main__":
    main()
