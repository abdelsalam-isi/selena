// Messaging — GAP (API-MAP §4): the gateway exposes NO REST/WS API for
// messaging-channel setup (Discord/Telegram/… config lives in config.yaml,
// and the Telegram QR + gateway restart have no API). This module therefore
// exposes only what exists: platform event ingress is NOT a UI surface, so
// it is deliberately absent. Channel setup must go through the BFF settings
// path (server/settingsWriter.ts) or be labelled "managed on the host".

export interface MessagingGap {
  reason: string;
  managedOn: "host";
}

export const MESSAGING_GAP: MessagingGap = {
  reason: "No gateway API for messaging-channel setup; config lives in config.yaml on the host.",
  managedOn: "host",
};

export function createMessagingApi() {
  return {
    /** Always reports the gap — no fake channel list is ever returned. */
    gap(): MessagingGap {
      return MESSAGING_GAP;
    },
  };
}

export type MessagingApi = ReturnType<typeof createMessagingApi>;
