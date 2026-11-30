# NightWave worker

The render worker for the NightWave music channel. It runs on GitHub Actions every 15 minutes: it composes new tracks, renders the videos and uploads them to YouTube, all controlled from the NightWave Studio dashboard.

## Setup (once)

**Settings → Secrets and variables → Actions**

Secrets tab (the Supabase and dashboard URLs are already set in the workflow):
- `SUPABASE_SERVICE_ROLE_KEY`
- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET`
- `RESEND_API_KEY` (optional, for email alerts)

Then open **Actions → NightWave worker → Run workflow** to test it.
