import { requireOwner } from "@/lib/auth";
import { PageHeader } from "@/components/ui";
import { SongForm } from "../song-form";

export default async function NewSong() {
  await requireOwner();
  return (
    <>
      <PageHeader title="Add approved song" subtitle="Only add a song if you have written permission, a proper license, or it is your own music." />
      <SongForm />
    </>
  );
}
