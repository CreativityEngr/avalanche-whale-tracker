class ProviderAdapterRegistry {
  constructor() {
    this.adapters = new Map();
  }

  register(adapter) {
    const name = String(adapter?.name || "").trim().toLowerCase();
    if (!name || !Array.isArray(adapter.capabilities) || !adapter.capabilities.length) {
      throw new TypeError("Provider adapters require a name and at least one capability");
    }
    if (this.adapters.has(name)) {
      throw new Error(`Provider adapter already registered: ${name}`);
    }
    this.adapters.set(name, Object.freeze({ ...adapter, name }));
    return this;
  }

  get(name) {
    return this.adapters.get(String(name || "").trim().toLowerCase()) || null;
  }

  forCapability(capability) {
    return [...this.adapters.values()].filter((adapter) => adapter.capabilities.includes(capability));
  }

  list() {
    return [...this.adapters.values()];
  }
}

module.exports = { ProviderAdapterRegistry };
