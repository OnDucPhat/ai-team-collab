#!/usr/bin/env python3
"""Preserve confirmed SSH listeners before enabling UFW on a fresh VPS."""

import argparse
import os
import re
import subprocess
import sys


class FirewallError(RuntimeError):
    pass


def ssh_ports(config, listeners, connection):
    configured = {
        int(match.group(1))
        for match in re.finditer(r"^port ([0-9]+)$", config, re.MULTILINE)
    }
    listening = set()
    ports = set()
    for line in listeners.splitlines():
        fields = line.split()
        if len(fields) < 5 or fields[0] != "LISTEN":
            continue
        try:
            port = int(fields[3].rsplit(":", 1)[1])
        except (ValueError, IndexError):
            continue
        if not 1 <= port <= 65535:
            continue
        listening.add(port)
        # Ubuntu may let systemd own the SSH socket until a connection arrives.
        if '"sshd"' in line or ('"systemd"' in line and port in configured):
            ports.add(port)
    if connection:
        fields = connection.split()
        if len(fields) != 4 or not fields[3].isdigit():
            raise FirewallError("Cannot identify the current SSH server port.")
        active = int(fields[3])
        if active not in listening:
            raise FirewallError("The current SSH port is not listening; UFW unchanged.")
        ports.add(active)
    if not ports:
        raise FirewallError("No confirmed SSH listener found; UFW unchanged.")
    return ports


def apply_firewall(ports, *, runner=subprocess.run):
    if not ports or any(
        type(port) is not int or not 1 <= port <= 65535 for port in ports
    ):
        raise FirewallError("Invalid SSH ports; UFW unchanged.")
    for port in sorted(ports):
        runner(["ufw", "allow", f"{port}/tcp"], check=True)
    for port in (80, 443):
        runner(["ufw", "allow", f"{port}/tcp"], check=True)
    runner(["ufw", "--force", "enable"], check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Read-only SSH preflight.")
    args = parser.parse_args()
    if os.geteuid() != 0:
        raise FirewallError("Run as root to inspect listener ownership.")
    config = subprocess.run(
        ["/usr/sbin/sshd", "-T"], check=True, capture_output=True, text=True
    ).stdout
    listeners = subprocess.run(
        ["ss", "-H", "-lntp"], check=True, capture_output=True, text=True
    ).stdout
    ports = ssh_ports(config, listeners, os.environ.get("SSH_CONNECTION", ""))
    print("Confirmed SSH ports to preserve: " + ", ".join(map(str, sorted(ports))))
    if not args.check:
        apply_firewall(ports)


if __name__ == "__main__":
    try:
        main()
    except (FirewallError, OSError, subprocess.CalledProcessError) as error:
        print(
            "SSH/firewall preflight failed; firewall was not enabled.", file=sys.stderr
        )
        if isinstance(error, FirewallError):
            print(str(error), file=sys.stderr)
        sys.exit(1)
