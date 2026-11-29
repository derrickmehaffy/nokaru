import { StyleSheet, Text, View } from 'react-native';

// Placeholder screen; replaced by the real app shell in later tasks.
export default function Index() {
  return (
    <View style={styles.container}>
      <Text style={styles.title}>Nokaru</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#0A0E0D' },
  title: { fontSize: 40, color: '#EDF2EF' },
});
