import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from server import MAX_BYTES, create_app

AUTH = {"Authorization": "Bearer secret"}


class FakeDetector:
    def __init__(self):
        self.shapes = []
        self.closed = False

    def detect(self, image):
        self.shapes.append(image.shape)
        return {"detections": []}

    def close(self):
        self.closed = True


@pytest.fixture
def fake():
    return FakeDetector()


@pytest.fixture
def client(fake):
    with TestClient(create_app(lambda: fake, "secret")) as test_client:
        yield test_client
    assert fake.closed


def webp():
    return cv2.imencode(".webp", np.zeros((40, 60, 3), np.uint8))[1].tobytes()


def test_refuses_to_start_without_a_key():
    with pytest.raises(ValueError):
        create_app(FakeDetector, "")


def test_health_needs_no_key(client):
    assert client.get("/health").json() == {"ok": True}


def test_detect_runs_on_the_decoded_image(client, fake):
    response = client.post("/detect", content=webp(), headers=AUTH)
    assert response.status_code == 200
    assert response.json() == {"detections": []}
    assert fake.shapes == [(40, 60, 3)]


@pytest.mark.parametrize("headers", [{}, {"Authorization": "Bearer wrong"}])
def test_detect_rejects_a_missing_or_wrong_key(client, fake, headers):
    assert client.post("/detect", content=webp(), headers=headers).status_code == 401
    assert fake.shapes == []


@pytest.mark.parametrize("body,status", [(b"", 400), (b"not an image", 400), (b"0" * (MAX_BYTES + 1), 413)], ids=["empty", "garbage", "too-large"])
def test_detect_rejects_bad_bodies(client, fake, body, status):
    assert client.post("/detect", content=body, headers=AUTH).status_code == status
    assert fake.shapes == []
