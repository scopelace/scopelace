# Hybrid setup: tools in a VM, ScopeLace on the host

**Optional.** This layout is for research on real, internet-facing targets.
If you only practise against local targets (ShopLab, a lab VM), the
[offline-only setup](offline-setup.md) is enough: download everything once,
then work without internet.

The recommended layout keeps the tools that send traffic apart from the place
where captured data, keys and accounts live.

```
 ┌──────────────── host (macOS, Windows or Linux) ────────────────┐
 │                                                                 │
 │  ScopeLace  ── 127.0.0.1 only ──  dashboard, data, keys        │
 │      ▲  reads (read-only API)            ▲ reads files          │
 │      │                                   │                      │
 │  Caido proxy  ◄── host-only network ──┐  drop folder (shared)   │
 │      │  (listens on the VM-facing     │  ~/ScopeLaceInbox      │
 │      │   address only)                │       ▲                 │
 └──────┼────────────────────────────────┼───────┼─────────────────┘
        │ to authorized targets           │       │ writes results
        ▼                                 │       │
     Internet                    ┌────────┴───────┴──────┐
                                 │  VM (Ubuntu)           │
                                 │  httpx, katana, ffuf,  │
                                 │  nuclei, feroxbuster…  │
                                 └────────────────────────┘
```

## The rules

1. **ScopeLace stays on loopback.** It listens on 127.0.0.1 only and is never
   reachable from the VM. The VM never needs ScopeLace's data folder, database,
   tokens or password.
2. **Share one folder: the drop folder.** Only `~/ScopeLaceInbox` (or the
   folder in `SCOPELACE_INBOX_DIR`) is shared with the VM. ScopeLace treats
   it as untrusted: links are refused, files are size-checked and imported once,
   nothing is read while the kill switch is on.
3. **Send tool traffic through Caido.** Point each tool's proxy option at Caido.
   Caido listens on the host's address on the VM network (for example the UTM
   shared-network address), not on all interfaces. ScopeLace's link to Caido
   stays on 127.0.0.1 and is read-only.
4. **Prefer a VM whose only way out is the proxy.** On the VM, allow outbound
   traffic to the Caido proxy port only (ufw or nftables), so every request is
   recorded and nothing bypasses it. Install Caido's CA certificate in the VM
   only, never on the host's system store.
5. **Scope is enforced where traffic is sent.** ScopeLace checks scope when
   results arrive, after the requests went out. Set the same scope in Caido and
   in each tool's options (hosts, rate limits) so out-of-scope requests are
   never sent. ScopeLace's kill switch stops processing, not the VM: to stop
   sending, pause the VM or stop Caido's proxy.
6. **One VM state per engagement.** Snapshot a clean VM, work, export what you
   need, revert. Different clients never share a VM state.
7. **Anything leaving the host is approved.** Claude Code escalation and ntfy
   push ask for your password first (step-up) and are written to the audit log.

## Per host

| Host | VM | Network | Shared folder |
| --- | --- | --- | --- |
| macOS (Apple Silicon) | UTM with Apple Virtualization, Ubuntu Server arm64 | "Shared Network"; Caido listens on the host's address on that network | UTM directory share of `~/ScopeLaceInbox` only |
| Windows 11 | Hyper-V (Pro/Enterprise), or VMware Workstation / VirtualBox | Internal or host-only switch; Caido on that adapter's address; Windows Firewall rule for that interface only | Shared folder of the inbox only. Prefer a full VM over WSL2: WSL2 can read the whole Windows drive under `/mnt/c` |
| Linux | KVM with virt-manager | NAT or isolated libvirt network; Caido on the bridge address (e.g. `virbr0`) | virtiofs share of the inbox only |

## Checklist before a session

- [ ] Program created in ScopeLace with the right scope and an end date.
- [ ] Same scope set in Caido; tool options limited to in-scope hosts and a sane rate.
- [ ] VM restored from its clean snapshot; only the inbox is shared.
- [ ] Caido proxy listening on the VM-facing address only.
- [ ] Drop folder watching turned on for the program (Import → Drop folder).
- [ ] Optional: ntfy push or desktop notifications, to hear when results land.
