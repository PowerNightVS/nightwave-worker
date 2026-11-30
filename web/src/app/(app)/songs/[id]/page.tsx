import { notFound } from "next/navigation";
import { requireOwner } from "@/lib/auth";
import { PageHeader } from "@/components/ui";
import { SubmitButton } from "@/components/client";
import { deleteSong } from "@/app/actions";
import { SongForm } from "../song-form";

export default async function EditSong({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase } = await requireOwner();
  const { data: song } = await supabase.from("songs").select("*").eq("id", id).single();
  if (!song) notFound();
  const [audio, proof] = await Promise.all([
    song.audio_path ? supabase.storage.from("audio").createSignedUrl(song.audio_path, 3600) : null,
    song.proof_path ? supabase.storage.from("proofs").createSignedUrl(song.proof_path, 3600) : null,
  ]);
  return (
    <>
      <PageHeader title="Edit song" subtitle={`${song.title} — ${song.singer}`}
        actions={<form action={deleteSong}><input type="hidden" name="id" value={song.id} /><SubmitButton className="btn-danger" confirm="Delete this song from the library? (The license proof file is kept.)">Delete</SubmitButton></form>} />
      <SongForm song={song} audioUrl={audio?.data?.signedUrl} proofUrl={proof?.data?.signedUrl} />
    </>
  );
}
