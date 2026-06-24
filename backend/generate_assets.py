"""One-time script to generate cow images via Gemini Nano Banana.
Saves images directly into /app/frontend/assets/images/ for bundling.
Run: python /app/backend/generate_assets.py
"""
import asyncio
import base64
import os
import sys
from pathlib import Path
from dotenv import load_dotenv

load_dotenv(Path(__file__).parent / ".env")

from emergentintegrations.llm.chat import LlmChat, UserMessage

ASSETS_DIR = Path("/app/frontend/assets/images")
ASSETS_DIR.mkdir(parents=True, exist_ok=True)

PROMPTS = {
    "cow_idle.png": (
        "A photorealistic full-body portrait of a beautiful sacred white Indian cow "
        "(Gau Mata) with pure snow-white silky fur and tall ornate shining golden horns. "
        "She stands peacefully facing the camera, eyes open, calm gentle expression, "
        "a small golden bell on a red sacred thread around her neck. "
        "Background: a traditional Indian temple courtyard at golden-hour sunset — "
        "ornate stone carvings, warm saffron and orange sky, soft glowing diyas (oil lamps), "
        "scattered marigold flowers on the ground, subtle rangoli patterns. "
        "Cinematic devotional lighting, soft warm tones, premium photography, "
        "cow centered in frame, ground level perspective, no grass in front of cow, "
        "full body visible from head to hooves, vertical portrait composition."
    ),
    "cow_eating.png": (
        "A photorealistic full-body portrait of the same beautiful sacred white Indian cow "
        "with pure snow-white silky fur and tall ornate shining golden horns and a small "
        "golden bell on a red sacred thread around her neck. "
        "She is now bending her head down low and eating a generous pile of fresh green grass "
        "placed in front of her hooves. Her mouth is touching the grass, eyes gently closed in contentment. "
        "Background: identical traditional Indian temple courtyard at golden-hour sunset — "
        "ornate stone carvings, warm saffron and orange sky, soft glowing diyas, "
        "marigold flowers, rangoli patterns. "
        "Cinematic devotional lighting, soft warm tones, premium photography, "
        "cow centered in frame, ground level perspective, vertical portrait composition."
    ),
    "grass.png": (
        "A photorealistic small pile of fresh bright green grass and tender hay tied loosely "
        "together, lying on the ground. Isolated subject, transparent or pure white background, "
        "soft natural daylight, vivid green color, no other objects, top-down slight angle view, "
        "premium product photography style."
    ),
}


async def gen_one(filename: str, prompt: str):
    out_path = ASSETS_DIR / filename
    if out_path.exists() and out_path.stat().st_size > 50_000:
        print(f"[skip] {filename} already exists ({out_path.stat().st_size} bytes)")
        return
    print(f"[gen] {filename} ...")
    api_key = os.environ["EMERGENT_LLM_KEY"]
    chat = (
        LlmChat(api_key=api_key, session_id=f"gen-{filename}", system_message="You are an image generator.")
        .with_model("gemini", "gemini-3.1-flash-image-preview")
        .with_params(modalities=["image", "text"])
    )
    msg = UserMessage(text=prompt)
    _text, images = await chat.send_message_multimodal_response(msg)
    if not images:
        print(f"[FAIL] No image returned for {filename}")
        return
    image_bytes = base64.b64decode(images[0]["data"])
    out_path.write_bytes(image_bytes)
    print(f"[ok] saved {filename} ({len(image_bytes)} bytes)")


async def main():
    for fname, prompt in PROMPTS.items():
        try:
            await gen_one(fname, prompt)
        except Exception as e:
            print(f"[ERROR] {fname}: {e}")
            sys.exit(1)


if __name__ == "__main__":
    asyncio.run(main())
