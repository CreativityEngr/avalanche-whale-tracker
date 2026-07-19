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
    this.adapters.set(name, adapter);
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

  health() {
    return this.list().map((adapter) => ({
      name: adapter.name,
      capabilities: [...adapter.capabilities],
      status: adapter.health?.status || "available",
      lastSuccessAt: adapter.health?.lastSuccessAt || null,
      lastFailureAt: adapter.health?.lastFailureAt || null,
    }));
  }
}

module.exports = { ProviderAdapterRegistry };
