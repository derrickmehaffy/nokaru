// Tests run like a release build: Nokaru Cloud is the built-in server (the release guard requires
// exactly this EXPO_PUBLIC_SERVER_URL). Tests of the "no server set" case remove it themselves
// (src/state/__tests__/serverUrl.test.ts). A value already in the environment wins.
process.env.EXPO_PUBLIC_SERVER_URL ??= 'https://api.nokaru.app';
