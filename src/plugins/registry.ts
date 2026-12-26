export interface RegisterOptions {
  /** Tillåt att ersätta en befintlig plugin med samma nyckel (t.ex. i test). */
  replace?: boolean;
}

export interface PluginRegistry<TKey extends string, TPlugin> {
  readonly domain: string;
  register(key: TKey, plugin: TPlugin, options?: RegisterOptions): this;
  get(key: TKey): TPlugin | undefined;
  require(key: TKey): TPlugin;
  has(key: TKey): boolean;
  keys(): TKey[];
  list(): TPlugin[];
}

/**
 * Generiskt, typsäkert plugin-register för alla utbyggnadspunkter (kopplingar, agentverktyg,
 * LLM-leverantörer, GoG-marks och GoG-transforms).
 */
export function createPluginRegistry<TKey extends string, TPlugin>(
  domain: string
): PluginRegistry<TKey, TPlugin> {
  const entries = new Map<TKey, TPlugin>();

  const registry: PluginRegistry<TKey, TPlugin> = {
    domain,
    register(key, plugin, options) {
      if (entries.has(key) && !options?.replace) {
        throw new Error(`Plugin "${key}" är redan registrerad i ${domain}.`);
      }
      entries.set(key, plugin);
      return registry;
    },
    get(key) {
      return entries.get(key);
    },
    require(key) {
      const plugin = entries.get(key);
      if (!plugin) {
        throw new Error(
          `Okänd plugin "${key}" i ${domain}. Registrerade: ${Array.from(entries.keys()).join(', ') || '(inga)'}.`
        );
      }
      return plugin;
    },
    has(key) {
      return entries.has(key);
    },
    keys() {
      return Array.from(entries.keys());
    },
    list() {
      return Array.from(entries.values());
    },
  };

  return registry;
}
