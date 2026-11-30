# NightWave worker

The render worker for the NightWave music channel. It runs on GitHub Actions every 15 minutes: it composes new tracks, renders the videos and uploads them to YouTube, all controlled from the NightWave Studio dashboard.

## Setup (once)

**Settings → Secrets and variables → Actions**

Variables tab:
- `SUPABASE_URL`: your Supabase project URL
- `DASHBOARD_URL`: your dashboard URL

Secrets tab:
- `SUPABASE_SERVICE_ROLE_KEY`
- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET`
- `RESEND_API_KEY` (optional, for email alerts)

Then open **Actions → NightWave worker → Run workflow** to test it.
