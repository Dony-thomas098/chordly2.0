import { StudioAppShell } from '../../../features/shared/studio-app-shell';

export default async function SongPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <StudioAppShell
      initialRoute={{ screen: 'library', songId: decodeURIComponent(id) }}
    />
  );
}
