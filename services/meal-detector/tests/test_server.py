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


def detect(client, shade=0, headers=AUTH):
    body = cv2.imencode(".png", np.full((40, 60, 3), shade, np.uint8))[1].tobytes()
    return client.post("/detect", content=body, headers=headers)


def test_the_same_image_is_detected_once(client, fake):
    first, second = detect(client), detect(client)
    assert second.status_code == 200 and second.json() == first.json()
    assert len(fake.shapes) == 1
    detect(client, shade=255)
    assert len(fake.shapes) == 2


def test_a_cached_image_still_needs_the_key(client):
    detect(client)
    assert detect(client, headers={}).status_code == 401


@pytest.mark.parametrize("size,shades,runs", [(0, [0, 0], 2), (1, [0, 255, 0], 3), (2, [0, 255, 0, 128, 0, 255], 4)],
                         ids=["off", "evicted", "least-recently-used"])
def test_cache_size(fake, size, shades, runs):
    with TestClient(create_app(lambda: fake, "secret", size)) as client:
        for shade in shades:
            assert detect(client, shade).status_code == 200
    assert len(fake.shapes) == runs


def test_entries_expire_after_the_ttl(fake):
    now = [0.0]
    with TestClient(create_app(lambda: fake, "secret", 10, 60, timer=lambda: now[0])) as client:
        detect(client)
        now[0] = 59
        detect(client)
        assert len(fake.shapes) == 1
        now[0] = 61
        assert detect(client).status_code == 200
    assert len(fake.shapes) == 2


def test_a_failed_detection_is_not_cached(fake):
    working = fake.detect

    def fail_once(image):
        fake.detect = working
        raise RuntimeError("model failed")

    fake.detect = fail_once
    with TestClient(create_app(lambda: fake, "secret"), raise_server_exceptions=False) as client:
        assert detect(client).status_code == 500
        assert detect(client).status_code == 200
    assert len(fake.shapes) == 1
