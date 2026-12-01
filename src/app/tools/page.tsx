import { StudioAppShell } from '../../features/shared/studio-app-shell';

export default function ToolsHubPage() {
  return <StudioAppShell initialRoute={{ screen: 'tools', toolId: null, toolOp: null }} />;
}
