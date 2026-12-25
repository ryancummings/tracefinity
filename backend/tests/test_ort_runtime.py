import sys
from types import SimpleNamespace

import pytest

from app.config import settings
from app.services import ort_runtime


def _fake_ort(providers):
    return SimpleNamespace(get_available_providers=lambda: providers)


@pytest.fixture(autouse=True)
def reset_onnx_settings(monkeypatch):
    monkeypatch.setattr(settings, "tracefinity_onnx_provider", "auto")
    monkeypatch.setattr(ort_runtime, "_add_nvidia_dll_dirs", lambda: None)
    monkeypatch.setattr(ort_runtime, "_preload_onnxruntime_cuda_dlls", lambda: None)


def test_invalid_provider_mode_raises(monkeypatch):
    monkeypatch.setattr(settings, "tracefinity_onnx_provider", "bogus")

    with pytest.raises(ValueError, match="auto, cuda, cpu"):
        ort_runtime.get_onnx_providers()


def test_cpu_mode_returns_cpu_provider_without_ort_import(monkeypatch):
    monkeypatch.setattr(settings, "tracefinity_onnx_provider", "cpu")

    assert ort_runtime.get_onnx_providers() == ["CPUExecutionProvider"]


def test_cpu_mode_rejected_for_gpu_required_tracer(monkeypatch):
    monkeypatch.setattr(settings, "tracefinity_onnx_provider", "cpu")

    with pytest.raises(RuntimeError, match="GPU-required"):
        ort_runtime.get_onnx_providers(require_gpu=True)


def test_auto_mode_uses_cpu_when_cuda_unavailable(monkeypatch):
    monkeypatch.setitem(
        sys.modules,
        "onnxruntime",
        _fake_ort(["CPUExecutionProvider"]),
    )

    assert ort_runtime.get_onnx_providers() == ["CPUExecutionProvider"]


def test_auto_mode_uses_cuda_when_available(monkeypatch):
    monkeypatch.setitem(
        sys.modules,
        "onnxruntime",
        _fake_ort(["CUDAExecutionProvider", "CPUExecutionProvider"]),
    )

    providers = ort_runtime.get_onnx_providers()

    assert providers[0][0] == "CUDAExecutionProvider"
    assert providers[1] == "CPUExecutionProvider"


def test_cuda_mode_requires_cuda_provider(monkeypatch):
    monkeypatch.setattr(settings, "tracefinity_onnx_provider", "cuda")
    monkeypatch.setitem(
        sys.modules,
        "onnxruntime",
        _fake_ort(["CPUExecutionProvider"]),
    )

    with pytest.raises(RuntimeError, match="CUDAExecutionProvider is not available"):
        ort_runtime.get_onnx_providers()


def test_session_options_turn_off_the_cpu_memory_arena():
    assert ort_runtime.get_onnx_session_options().enable_cpu_mem_arena is False


def test_local_sessions_load_without_the_memory_arena(monkeypatch):
    """with the arena on, BiRefNet Lite's second run passes 12GB"""
    from app.services import onnx_check
    from app.services.ai_tracer import AITracer
    from app.services.image_processor import ImageProcessor

    loaded = {}

    def new_session(name, sess_opts=None, **kwargs):
        loaded[name] = sess_opts
        return SimpleNamespace(inner_session=SimpleNamespace(get_providers=lambda: []))

    monkeypatch.setitem(sys.modules, "rembg", SimpleNamespace(new_session=new_session))
    monkeypatch.setattr(onnx_check, "is_onnx_available", lambda: True)
    monkeypatch.setattr(settings, "tracefinity_onnx_provider", "cpu")

    ImageProcessor()
    AITracer(saliency_tracer="birefnet-lite")
    AITracer(saliency_tracer="isnet")

    assert set(loaded) == {"u2netp", "birefnet-general-lite", "isnet-general-use"}
    assert all(opts.enable_cpu_mem_arena is False for opts in loaded.values())
