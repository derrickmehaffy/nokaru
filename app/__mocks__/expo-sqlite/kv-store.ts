// In-memory stand-in for expo-sqlite's key-value Storage (jest only).
const map = new Map<string, string>();

const Storage = {
  getItem: async (key: string) => map.get(key) ?? null,
  setItem: async (key: string, value: string) => {
    map.set(key, value);
  },
  removeItem: async (key: string) => {
    map.delete(key);
  },
  getItemSync: (key: string) => map.get(key) ?? null,
  setItemSync: (key: string, value: string) => {
    map.set(key, value);
  },
  removeItemSync: (key: string) => {
    map.delete(key);
  },
};

export default Storage;
export { Storage };
