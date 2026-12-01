import { View, useWindowDimensions } from 'react-native';
import { Tabs } from 'expo-router';

import { ReminderSync } from '@/features/reminders/ReminderSync';
import { useTheme } from '@/theme/ThemeProvider';
import { BottomTabs } from '@/ui/BottomTabs';
import { NavRail } from '@/ui/NavRail';
import { WIDE_BREAKPOINT } from '@/ui/navItems';

// One navigator for both postures. The rail is a sibling to the left of the
// Tabs element (always child slot 1), so switching 360 <-> 752 only swaps the
// bar and never remounts the navigator or loses the selected tab.
export default function TabsLayout() {
  const { t } = useTheme();
  const wide = useWindowDimensions().width >= WIDE_BREAKPOINT;

  return (
    <View style={{ flex: 1, flexDirection: 'row', backgroundColor: t.bg }}>
      {/* Keeps the opt-in reminders scheduled while signed in (renders nothing) */}
      <ReminderSync />
      {wide ? <NavRail /> : null}
      <View style={{ flex: 1 }}>
        <Tabs
          tabBar={() => (wide ? null : <BottomTabs />)}
          screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: t.bg } }}
        >
          <Tabs.Screen name="index" />
          <Tabs.Screen name="move" />
          <Tabs.Screen name="progress" />
          <Tabs.Screen name="recipes" />
        </Tabs>
      </View>
    </View>
  );
}
