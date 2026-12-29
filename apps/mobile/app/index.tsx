import { SafeAreaView, StyleSheet, Text, View } from 'react-native';

export default function HomeScreen() {
  return (
    <SafeAreaView style={styles.safe}>
      <View style={styles.container}>
        <Text style={styles.eyebrow}>KSBONE HOME</Text>
        <Text style={styles.title}>Recover Better. Live Better.</Text>
        <Text style={styles.body}>
          Layanan fisioterapi dan rehabilitasi profesional di rumah.
        </Text>
        <Text style={styles.note}>
          Foundation build · Customer and physiotherapist mobile app
        </Text>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F1F7F6' },
  container: { flex: 1, justifyContent: 'center', padding: 28 },
  eyebrow: { color: '#159B89', fontSize: 12, fontWeight: '700', letterSpacing: 2 },
  title: { color: '#102C3D', fontSize: 32, lineHeight: 39, fontWeight: '800', marginTop: 12 },
  body: { color: '#49616B', fontSize: 16, lineHeight: 24, marginTop: 14 },
  note: { color: '#71838A', fontSize: 12, marginTop: 36 }
});
