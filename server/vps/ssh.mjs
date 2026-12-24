export function sshOptions(config) {
  return ["-i", config.VPS_KEY, "-o", "StrictHostKeyChecking=accept-new"];
}
