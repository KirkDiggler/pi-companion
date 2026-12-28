// macOS Standalone can be sandboxed away from a Unix socket. Bind to the assigned
// tunnel IPv4 address only. No HTTP relay, forwarded identities or alternative listener.
import { execFile, execFileSync } from 'node:child_process';
import { createPrivateKey, X509Certificate } from 'node:crypto';
import { existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { isIPv4 } from 'node:net';
import { promisify } from 'node:util';
const app = '/Applications/Tailscale.app/Contents/MacOS/Tailscale';
export const cliPath = (exists = existsSync) => (exists(app) ? app : 'tailscale');
const run = promisify(execFile);
const options = () => ({
  encoding: 'utf8',
  timeout: 5000,
  maxBuffer: 8 * 1024 * 1024,
  env: {
    HOME: process.env.HOME,
    USER: process.env.USER,
    PATH: process.env.PATH,
    TAILSCALE_BE_CLI: '1',
  },
});
const tailIP = (ip) => isIPv4(ip) && /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip);
function owned(node, user) {
  return node?.UserID === user && !node.Tags?.length && !node.Expired && !node.ShareeNode;
}
export function macIdentity(status, interfaces) {
  const self = status.Self,
    user = self?.UserID,
    owner = status.User?.[user]?.LoginName,
    dns = self?.DNSName?.replace(/\.$/, '');
  if (
    status.BackendState !== 'Running' ||
    !self?.Online ||
    !Number.isSafeInteger(user) ||
    !owner ||
    !owned(self, user)
  )
    throw Error('Sign in to Tailscale on an untagged, user-owned Mac.');
  if (
    !dns ||
    !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+\.ts\.net$/.test(dns) ||
    !status.CertDomains?.includes(dns)
  )
    throw Error('Enable MagicDNS and Tailscale HTTPS certificates for this Mac.');
  const address = self.TailscaleIPs?.find(tailIP);
  if (
    !address ||
    !Object.entries(interfaces).some(
      ([name, items]) =>
        /^utun\d+$/.test(name) && items.some((i) => !i.internal && i.address === address),
    )
  )
    throw Error('No matching Tailscale tunnel IPv4 address. Check the Mac VPN connection.');
  return { address, owner, dns, user };
}
export function parseCertificate(pem, dns) {
  try {
    const cert = pem
      .match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g)
      .join('\n');
    const key = createPrivateKey(pem);
    const leaf = new X509Certificate(cert);
    if (
      !leaf.checkPrivateKey(key) ||
      leaf.checkHost(dns, { wildcards: false }) !== dns ||
      Date.parse(leaf.validFrom) > Date.now() ||
      Date.parse(leaf.validTo) <= Date.now()
    )
      throw Error();
    return {
      cert,
      key: key.export({ format: 'pem', type: 'pkcs8' }),
      expires: Date.parse(leaf.validTo),
    };
  } catch {
    throw Error('Invalid Tailscale certificate');
  }
}
export function macTransport(initial, interfaces, port, cli = cliPath()) {
  const { address, owner, dns, user } = macIdentity(initial, interfaces);
  const authority = `${dns}:${port}`;
  const peers = new Set();
  let until = 0;
  function replace(status, links) {
    peers.clear();
    const next = macIdentity(status, links);
    if (next.dns !== dns || next.owner !== owner || next.user !== user || next.address !== address)
      throw Error('Tailscale identity changed; restart Companion.');
    peers.add(address);
    for (const p of Object.values(status.Peer || {}))
      if (p.InNetworkMap === true && owned(p, user)) {
        for (const ip of p.TailscaleIPs || []) if (tailIP(ip)) peers.add(ip);
      }
    until = Date.now() + 30000;
  }
  replace(initial, interfaces);
  return {
    address,
    owner,
    dns,
    user,
    origin: 'https://' + authority,
    replace,
    accepts({ socket, headers }) {
      return (
        Date.now() < until &&
        socket.localAddress === address &&
        peers.has(socket.remoteAddress) &&
        headers.host === authority &&
        !Object.keys(headers).some((k) => /^(?:forwarded$|x-forwarded-|tailscale-)/i.test(k))
      );
    },
    async refresh() {
      const { stdout } = await run(cli, ['status', '--json'], options());
      replace(JSON.parse(stdout), networkInterfaces());
    },
    async certificate() {
      try {
        const { stdout } = await run(
          cli,
          ['cert', '--cert-file=-', '--key-file=-', '--min-validity=168h', dns],
          { ...options(), timeout: 90000, maxBuffer: 128 * 1024 },
        );
        return parseCertificate(stdout, dns);
      } catch {
        throw Error(
          'Tailscale could not issue HTTPS credentials. Check HTTPS enablement and local CLI permissions.',
        );
      }
    },
  };
}
export function macTailnet(port) {
  const cli = cliPath();
  let status;
  try {
    status = JSON.parse(
      execFileSync(cli, ['status', '--json'], { ...options(), stdio: ['ignore', 'pipe', 'pipe'] }),
    );
  } catch {
    throw Error('Cannot read Tailscale status. Start the Tailscale app and check CLI access.');
  }
  return macTransport(status, networkInterfaces(), port, cli);
}
