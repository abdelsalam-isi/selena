/**
 * Main-session Screen strings. Same English wording as the Bot Screen's
 * `plugins/hermes-bots/i18n.ts` `screen` block, with "bot" reworded to the
 * main session ("Selena" / "this session") where the bot text names the bot.
 * Core code cannot import the plugin i18n module (plugin fence), so the
 * strings live here; a future i18n pass can unify them.
 */

export const MAIN_SCREEN_STRINGS = {
  title: 'Screen',
  unsupportedTitle: 'No screen on this host',
  unsupportedBody: 'Screens run on Linux gateway hosts.',
  notInstalledTitle: 'Screen packages missing',
  notInstalledBody: 'The gateway host needs TigerVNC and the Xfce core to give this session a screen. Run on the host:',
  installHint: 'Runs on the gateway host as the user Hermes runs as; sudo is asked for once, through Hermes.',
  install: 'Install on host',
  installing: 'Installing…',
  installCancelled: 'Install cancelled: no sudo password was provided.',
  installFailed: 'Install failed. Read the log above, or run the command on the host yourself.',
  noPackageManager: 'No supported package manager (apt, dnf, pacman) was found on the gateway host.',
  unavailableTitle: 'Screen needs a newer Hermes',
  unavailableBody: 'Update Hermes to use Screen.',
  statusFailedTitle: 'Screen is unavailable',
  imageSwitchTitle: 'New sandbox image available',
  imageSwitchBody: (current: string, target: string) =>
    `Your sandbox still runs ${current}, which has no desktop. Switching to ${target} recreates the container the next time Selena uses its terminal: files in /root and /workspace stay on this machine, packages installed inside the container are reinstalled on demand.`,
  imageSwitchApprove: 'Switch image',
  imageSwitchKeep: 'Keep current image',
  stoppedTitle: 'Screen is off',
  stoppedBody: 'Start this session’s desktop to watch what Selena does and take over when it needs you.',
  placementSandbox: (backend: string) => `Screen runs inside the ${backend} sandbox, with the terminal`,
  start: 'Start screen',
  attaching: 'Connecting to the screen…',
  streamLost: 'Screen stream ended',
  reconnect: 'Reconnect',
  takeOver: 'Take over',
  handBack: 'Hand back',
  handBackForce: 'Hand back (force)',
  handBackForceHint: 'Release a lease held by a viewer that is no longer here, e.g. after a reload.',
  youControl: 'You are in control',
  otherControls: 'Another viewer is in control',
  agentControls: 'Selena is in control',
  controlTaken: 'Another viewer took control. Watching only.',
  needsHttps: 'Screens need a secure connection. Open the Webapp over HTTPS, or through an SSH tunnel to 127.0.0.1, to view this one.'
} as const
