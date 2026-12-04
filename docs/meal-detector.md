# Meal detector

`services/meal-detector` finds food and drinks in a meal photo with two ONNX models. It runs on a developer
machine, published through a Cloudflare Tunnel at `https://food-api.tm-project.id.vn`.

## How the backend uses it

`POST /meals/analyze`:

- **Normal:** the detector's answer is used only when it found something and every item scores at least 0.8.
  Otherwise, or when the detector does not answer within 5 s, Gemma on Workers AI analyzes the photo.
- **Developer mode** (the app's setting): the detector's answer is returned as is. Gemma is never called, and an
  unreachable detector is an error.
- The response's `source` is `detector` or `gemma`.

Names and nutrition come from the food knowledge base (`apps/backend/data/food-knowledge-base.csv`).
`apps/backend/data/detector-labels.json` maps each model class to a row; generic classes such as "fish" point at
the nearest dish. `Con nguoi (Human)` and `Chanh (Lime)` are ignored. Portions are the row's usual serving (cans
and bottles use their printed size), so users should review them. The typed meal description only reaches Gemma.

## Run it

Put `food_model.onnx` and `drink_model.onnx` (not in git) in `services/meal-detector/`, then check them:

```bash
cd services/meal-detector
sha256sum *.onnx
# 6e8ee58d4a05ee5a785dc5377727ab0835404a3c9c8d649acc9e37403ef018e9  food_model.onnx
# c98918fd6ca50b62252293bb8e3ab4419f19bfccd951548315e2fb8636a3c5bc  drink_model.onnx
uv sync
uv run pytest -q                # model tests are skipped without the .onnx files
FOOD_API_KEY=<long random string> uv run server.py
```

The server listens on `127.0.0.1:8000` only. `GET /health` is open; `POST /detect` takes the raw image bytes and
needs `Authorization: Bearer $FOOD_API_KEY`.

Results are kept in memory for `CACHE_TTL` seconds (default 3600), keyed by the SHA-256 of the request body, so the
same image bytes are not processed twice within the hour. A re-encoded or re-taken photo is a different image.
At most `CACHE_SIZE` results are kept (default 256, least recently used goes first); `0` turns the cache off.
Restarting the server clears it.

## Run it in Docker

With the models in `services/meal-detector/`, put the key in `services/meal-detector/.env` (gitignored):

```
FOOD_API_KEY=<long random string>
```

```bash
cd services/meal-detector
docker compose up -d --build
docker compose logs -f
```

The container and image are both `food-recognition-api`, published on `127.0.0.1:8000`. It restarts with Docker.
A container of that name started some other way has to be removed first (`docker rm -f food-recognition-api`).

## Publish it

Add this ingress rule to the tunnel, before the catch-all:

```yaml
ingress:
  - hostname: food-api.tm-project.id.vn
    service: http://localhost:8000
  - service: http_status:404
```

Give the Worker the same key. Until it is set, analysis uses Gemma only.

```bash
cd apps/backend
bunx wrangler secret put FOOD_API_KEY                  # production
bunx wrangler secret put FOOD_API_KEY --env staging    # staging
```

`wrangler.json` lists the names of the required secrets under `secrets.required`, never their values, and a deploy
fails when one is not set. A new secret has to be added to that list, or `wrangler dev` will not load it.

The address is `FOOD_API_URL` in `apps/backend/wrangler.json`. For `wrangler dev`, put both values in
`apps/backend/.dev.vars`.
