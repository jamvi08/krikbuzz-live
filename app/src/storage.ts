import { createMMKV } from 'react-native-mmkv';

/** What this phone remembers, apart from the login. Reading it takes no time, so it can be read before the first draw. */
export const storage = createMMKV();
