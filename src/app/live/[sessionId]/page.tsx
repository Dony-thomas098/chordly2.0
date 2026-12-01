import { StudioAppShell } from '../../../features/shared/studio-app-shell';

export default async function LiveSessionPage({
  params,
}: {
  params: Promise<{ sessionId: string }>;
}) {
  const { sessionId } = await params;
  return (
    <StudioAppShell
      initialRoute={{ liveSessionId: decodeURIComponent(sessionId) }}
    />
  );
}
