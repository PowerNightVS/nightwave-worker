import type { Metadata } from "next";
import { PublicPage } from "@/components/public-page";

export const metadata: Metadata = { title: "Terms · NightWave Studio", robots: { index: true, follow: true } };

export default function Terms() {
  return (
    <PublicPage title="Terms of Service" updated="30 November 2026">
      <p>NightWave Studio is a private publishing tool operated by and for the owner of the NightWave YouTube channel. It is not offered to the public.</p>
      <ul>
        <li>Access is limited to the channel owner. Any other sign-in is refused.</li>
        <li>By using YouTube features, the owner agrees to the <a href="https://www.youtube.com/t/terms">YouTube Terms of Service</a>.</li>
        <li>All music published through the app is original or properly licensed, and AI-generated content is disclosed on YouTube.</li>
        <li>The app is provided as is, without warranty.</li>
      </ul>
      <p>See the <a href="/privacy">Privacy Policy</a> for how data is handled.</p>
    </PublicPage>
  );
}
