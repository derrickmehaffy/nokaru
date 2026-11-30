/**
 * The app's entry. The important-notices background task is defined first, at module load:
 * when Android starts the app in the background for it, no screen mounts and Expo Router loads
 * route files lazily, so it can't be defined from a screen or layout (TaskManager.defineTask).
 */
import './src/features/notices/task';
import 'expo-router/entry';
