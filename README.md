# Benny — Groq-powered adult testing

Refresh http://127.0.0.1:8787 after an update. Open Groq settings below the chat to save your key, language model, and speech-to-text model. Start the app later with Start Benny.cmd (Windows) or sh start.sh (Pi).

## Groq services

Benny uses Groq for conversation, speech-to-text, and text-to-speech. One Groq API key covers all three unless you switch the speaking voice to Piper, Google Neural2, or the browser.

- **Conversation (LLM)**: `POST https://api.groq.com/openai/v1/chat/completions`. Model defaults to `openai/gpt-oss-20b`; change it in Groq settings or with `GROQ_MODEL`. Streaming replies are used, with low reasoning effort for quick, child-friendly answers.
- **Speech-to-text**: `POST https://api.groq.com/openai/v1/audio/transcriptions` using Whisper. Model defaults to `whisper-large-v3-turbo`; change it in Groq settings or with `GROQ_STT_MODEL`. The browser records a short WAV locally and sends it to Groq only when you press Finish.
- **Text-to-speech**: `POST https://api.groq.com/openai/v1/audio/speech` using Orpheus. Model defaults to `canopylabs/orpheus-v1-english` and voice to `autumn`; change them in Voice settings or with `GROQ_TTS_MODEL` / `GROQ_TTS_VOICE`. Orpheus accepts at most 200 characters per request, so Benny splits longer sentences before sending them.

## Voice providers

Conversation always uses Groq, but the speaking voice can be switched in Voice settings (or with environment variables). Piper stays installed, so switching back is instant.

- **Groq TTS** (default when a Groq key is present): cloud, expressive speech using the same Groq API key.
- **Piper**: offline, free, runs on the Pi. Kept intact so you can switch back at any time.
- **Google Neural2**: cloud, optional. Paste a Google Text-to-Speech API key in Voice settings (or set `GOOGLE_TTS_API_KEY`) and choose Google Neural2. The key's project needs billing enabled and the Text-to-Speech API enabled. Voice name defaults to `en-US-Neural2-F`; change it in Voice settings or with `GOOGLE_TTS_VOICE`.
- **Browser voice**: uses an installed system English voice.

Force a provider at startup with `BENNY_TTS=groq`, `BENNY_TTS=piper`, `BENNY_TTS=google` or `BENNY_TTS=browser`. Keys are stored in `.benny-settings.json` and never returned to the browser. Groq receives conversation text, recordings, and reply text when Groq TTS is active. Google receives reply text only when Google TTS is selected; Piper does not send reply text to a cloud service.

Groq is the only conversation provider. The Benny system prompt and exact opening greeting are in dialogue.mjs. Replies display and speak directly, without an approval step. There are no canned replies, local language model, provider selector or dialogue fallback. API errors are shown as errors.

Groq microphone recognition is cloud-based and can be used without local Python models. If no Groq key is saved, Vosk microphone recognition and Piper speech output remain local and independent of the conversation provider. Record, click Finish, review the transcript, then Send. Stop / mute halts playback and recording. New chat clears the session. Conversation text and recent history are sent to Groq; recordings are sent to Groq for transcription. No transcripts or recordings are deliberately saved by this app. Groq needs internet and uses your account's quotas and pricing.

Keys are saved in the local plaintext .benny-settings.json file, excluded by .gitignore and never returned in API responses. Do not share this file. Leave key blank to keep it or click Remove saved key to clear it. `GROQ_API_KEY`, `GROQ_MODEL`, `GROQ_STT_MODEL`, `GROQ_TTS_MODEL`, and `GROQ_TTS_VOICE` environment values override saved settings on startup and must be removed separately if set.

This is adult testing only. Check Groq's terms and your account eligibility before classroom use. The prompt does not guarantee safe or accurate answers.

For optional local voice, install Python 3.11 or 3.12, create a virtual environment, and download the models as described below. The launchers detect the virtual environment and models automatically. Live microphone/speaker quality needs a hands-on check. The server drives Benny's body relay (GPIO 5) and mouth relay (GPIO 6) through `motors.py` using the system Python's `gpiozero`, flapping the mouth while a reply is being spoken. Set `BENNY_MOTOR_PYTHON` to use a different Python; if `gpiozero` is unavailable the motors are skipped.

For Raspberry Pi 4, use 64-bit Raspberry Pi OS, Node.js 22+, Python, a USB microphone and speakers. Copy this folder without the key settings file or Windows runtimes. Create a fresh Pi virtual environment:

```sh
sudo apt install python3-venv
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements-voice.txt
sh start.sh
```

Open localhost:8787 in Chromium on the Pi. The launcher detects .venv and models/. For different locations, set BENNY_PYTHON, BENNY_VOSK_MODEL, BENNY_PIPER_MODEL. Pi performance and package compatibility require testing on your hardware. No local language model is needed in this version.

Run node --test for mocked integration tests of Groq routing, Whisper transcription, Groq TTS, the original prompt, errors, authorization and key handling.

Temporary Groq 500/502/503/504 responses, connection failures and timeouts are retried up to two times with increasing delays, within a 45-second request deadline. Each attempt gets an equal slice of the remaining time, so one stalled request cannot use the whole deadline and block the retries. Authentication, quota and incomplete replies are not retried. Failed questions are restored to the input for manual retry. No alternate provider or canned reply is used.

Speech latency: Piper now stays loaded in a persistent process, started with the server. Replies are revealed when playback begins rather than before synthesis. Groq/network time and synthesis time still exist; this is not zero-latency streaming. The prompt includes occasional elementary-appropriate healthy habits, inclusive movement, teamwork and fair play.

## Fresh Windows setup

Install Node.js 22+ from https://nodejs.org and Python 3.11 or 3.12 from https://www.python.org. Clone this repository, then double-click `Start Benny.cmd`. Typed chat and speech-to-text work with a Groq key; an installed local English browser voice also works without Python models. Enter your Groq key through Groq settings in the app.

For offline microphone recognition and Piper speech, open PowerShell in this repository:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-voice.txt
```

Then download voice models following [models/README.md](models/README.md). Restart the launcher after adding them. The launchers set `BENNY_PYTHON` to the virtual environment if present. No npm packages are needed. The server listens only on this device, at http://127.0.0.1:8787.

The repository contains source code and tests. API keys, Python runtimes, virtual environments, recordings, and downloaded voice models are excluded. Each machine needs its own local setup. Voice dependencies and models have their own licenses; review them before redistribution.
