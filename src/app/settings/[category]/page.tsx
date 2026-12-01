import { StudioAppShell } from '../../../features/shared/studio-app-shell';
import { isValidSettingsCategory } from '../../../features/settings/user-preferences';

export default async function SettingsCategoryPage({
  params,
}: {
  params: Promise<{ category: string }>;
}) {
  const { category } = await params;
  const decoded = decodeURIComponent(category);
  return (
    <StudioAppShell
      initialRoute={{
        screen: 'settings',
        settingsCategory: isValidSettingsCategory(decoded) ? decoded : null,
      }}
    />
  );
}
