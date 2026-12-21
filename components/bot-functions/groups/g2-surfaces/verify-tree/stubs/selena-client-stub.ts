// TEST STUB — NOT part of the candidate. Copied from the W39
// verify-tree stub (same verified signature: src/lib/selena/client.ts
// rpc returns Promise<unknown>; candidate only uses selenaApi.rpc).
export const selenaApi = {
  rpc: async (
    _method: string,
    _params: Record<string, unknown>,
  ): Promise<unknown> => {
    throw new Error("stub: no live Hermes in G2 tests");
  },
};
