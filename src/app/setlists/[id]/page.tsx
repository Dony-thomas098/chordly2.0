import { StudioAppShell } from '../../../features/shared/studio-app-shell';

export default async function SetlistPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <StudioAppShell
      initialRoute={{ screen: 'setlists', setlistId: decodeURIComponent(id) }}
    />
  );
}
