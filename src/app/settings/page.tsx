import { StudioAppShell } from '../../features/shared/studio-app-shell';

export default function SettingsPage() {
  return <StudioAppShell initialRoute={{ screen: 'settings', settingsCategory: null }} />;
}
