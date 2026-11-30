import type { Metadata } from "next";
import Link from "next/link";
import { PublicPage } from "@/components/public-page";

export const metadata: Metadata = { title: "NightWave Studio", description: "The private publishing tool behind the NightWave music channel on YouTube.", robots: { index: true, follow: true } };

export default function About() {
  return (
    <PublicPage title="The tool behind NightWave">
      <p>NightWave is a YouTube channel that publishes a new original instrumental track every day: night-time, dreamy and cinematic music with calm visuals.</p>
      <p><b>NightWave Studio</b> is the channel owner&apos;s private dashboard. It composes the music, renders each video, lets the owner review it, and then uploads it to the NightWave channel through the official YouTube Data API.</p>
      <h2>Who can use it</h2>
      <p>Only the owner of the NightWave channel. There are no public accounts and no sign-ups. The only Google account ever connected is the channel owner&apos;s own.</p>
      <h2>What it does with YouTube</h2>
      <ul>
        <li>Uploads finished videos, with title, description, tags and thumbnail, to the owner&apos;s channel.</li>
        <li>Reads basic channel statistics and the status of uploaded videos, shown only to the owner.</li>
      </ul>
      <p>Read the <Link href="/privacy">Privacy Policy</Link> and <Link href="/terms">Terms</Link>.</p>
      <p><Link href="/login">Owner sign-in →</Link></p>
    </PublicPage>
  );
}
