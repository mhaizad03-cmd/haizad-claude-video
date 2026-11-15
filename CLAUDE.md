# Project notes for Claude

## Google Drive folders

| Purpose | Folder |
|---|---|
| Raw material (photos / videos) — source footage to edit | https://drive.google.com/drive/folders/19vtrEQO7dqPkYAnJ9UnpWCQmaKpChvzD |
| Video editing style references — match look, pacing, captions, grading to these | https://drive.google.com/drive/folders/1y0W7W30cy05_gNeu23Y_Qwrn2qQ33G1V |
| Final projects / finished videos — upload deliverables here | https://drive.google.com/drive/folders/1UxIufE6jVohGyDLXPW1LbCsvEfjDfftn |

## ElevenLabs

- The ElevenLabs MCP connector works (free tier, 10,000 credits/month). Prefer it for transcription and speech.
- `ELEVENLABS_API_KEY` in the environment currently holds a key *ID*, not a secret `sk_…` key, so CLI and direct API calls fail with HTTP 400 until it's replaced.
- Don't transcribe or generate (spends credits) unless asked.
