import { StudioAppShell } from '../../../features/shared/studio-app-shell';

export default async function ToolDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ toolId: string }>;
  searchParams?: Promise<{ op?: string }>;
}) {
  const { toolId } = await params;
  const resolvedSearchParams = searchParams ? await searchParams : undefined;
  const decodedToolId = decodeURIComponent(toolId);
  const toolOp = resolvedSearchParams?.op ? decodeURIComponent(resolvedSearchParams.op) : null;

  return (
    <StudioAppShell
      initialRoute={{
        screen: 'tools',
        toolId: decodedToolId,
        toolOp: toolOp,
      }}
    />
  );
}
