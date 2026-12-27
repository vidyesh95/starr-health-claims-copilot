import { BlockList, isIP } from "node:net";

const blocked4 = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8], // "this" network
  ["10.0.0.0", 8],
  ["100.64.0.0", 10], // CGNAT, includes Alibaba metadata 100.100.100.200
  ["127.0.0.0", 8],
  ["169.254.0.0", 16], // link-local, includes AWS/GCP/Azure metadata
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved and broadcast
] as const) blocked4.addSubnet(net, prefix, "ipv4");
blocked4.addAddress("168.63.129.16", "ipv4"); // Azure platform endpoint

// IPv6 is allow-listed: only global unicast. That leaves out ::, ::1, ULA (and
// fd00:ec2::254), link-local, multicast, IPv4-mapped and NAT64 addresses.
const global6 = new BlockList();
global6.addSubnet("2000::", 3, "ipv6");
const special6 = new BlockList();
for (const [net, prefix] of [
  ["2001::", 23], // Teredo and other IETF assignments
  ["2001:db8::", 32],
  ["2002::", 16], // 6to4 embeds an arbitrary IPv4 address
  ["3fff::", 20],
] as const) special6.addSubnet(net, prefix, "ipv6");

/** True for anything that is not a public unicast IP, including non-addresses. */
export function isBlockedAddress(address: string): boolean {
  switch (isIP(address)) {
    case 4:
      return blocked4.check(address, "ipv4");
    case 6:
      return address.includes("%") || !global6.check(address, "ipv6") || special6.check(address, "ipv6");
    default:
      return true;
  }
}
