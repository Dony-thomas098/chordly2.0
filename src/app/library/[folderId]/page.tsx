import { StudioAppShell } from '../../../features/shared/studio-app-shell';

export default async function LibraryFolderPage({
  params,
}: {
  params: Promise<{ folderId: string }>;
}) {
  const { folderId } = await params;
  return (
    <StudioAppShell
      initialRoute={{ screen: 'library', folderId: decodeURIComponent(folderId) }}
    />
  );
}
