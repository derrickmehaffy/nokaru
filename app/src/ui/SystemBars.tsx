import { StatusBar } from 'expo-status-bar';
import { NavigationBar } from 'expo-navigation-bar';

import { useTheme } from '@/theme/ThemeProvider';

/** Status and navigation bar content follow the app theme, not the OS one. */
export function SystemBars() {
  const { scheme } = useTheme();
  // NavigationBar `style` is the button colour: light buttons on a dark app.
  return (
    <>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      <NavigationBar style={scheme === 'dark' ? 'light' : 'dark'} />
    </>
  );
}
