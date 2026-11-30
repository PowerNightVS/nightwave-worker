import type { Metadata } from "next";
import { PublicPage } from "@/components/public-page";

export const metadata: Metadata = { title: "Privacy Policy · NightWave Studio", robots: { index: true, follow: true } };

export default function Privacy() {
  return (
    <PublicPage title="Privacy Policy" updated="30 November 2026">
      <p>NightWave Studio (&quot;the app&quot;) is a private tool used only by the owner of the NightWave YouTube channel to publish its own videos. This policy explains what data the app accesses and how it is handled.</p>
      <h2>Google user data the app accesses</h2>
      <p>When the channel owner connects YouTube, the app asks Google for these permissions:</p>
      <ul>
        <li><b>youtube.upload</b>: to upload the channel&apos;s own videos and thumbnails.</li>
        <li><b>youtube.readonly</b>: to read the channel name, statistics and the processing or copyright status of uploaded videos.</li>
      </ul>
      <h2>How the data is used</h2>
      <ul>
        <li>Only to upload videos to the owner&apos;s channel and to show the owner their channel&apos;s status inside the dashboard.</li>
        <li>It is never sold, never shared with third parties, never used for advertising, and never used to train AI models.</li>
        <li>No data about YouTube viewers or other users is collected.</li>
      </ul>
      <h2>Storage and security</h2>
      <p>The OAuth refresh token and channel ID are stored in a private, access-controlled database that only the app&apos;s server can read. They are never sent to the browser. All connections use HTTPS. The owner&apos;s Google password is never seen or stored.</p>
      <h2>Retention and deletion</h2>
      <p>Tokens are kept only while YouTube is connected. Pressing <b>Disconnect</b> in the dashboard deletes them immediately. Access can also be removed at any time at <a href="https://myaccount.google.com/permissions">myaccount.google.com/permissions</a>.</p>
      <h2>Google API Services User Data Policy</h2>
      <p>NightWave Studio&apos;s use and transfer of information received from Google APIs adheres to the <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>, including the Limited Use requirements. The app uses YouTube API Services; see also the <a href="https://policies.google.com/privacy">Google Privacy Policy</a>.</p>
      <h2>Contact</h2>
      <p>Questions about this policy can be sent to the NightWave channel owner through the contact details on the NightWave YouTube channel&apos;s About page.</p>
    </PublicPage>
  );
}
