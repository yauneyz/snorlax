# Removal-Resistant Mode (Windows) — goal, design, and change plan

> Working plan for the "Removal-Resistant Mode" feature. Written to survive context compaction.
> Update the Status section as work proceeds.

**Status (2026-12-16): v1 implementation complete, pending Windows-box verification.**

Done (all gated behind opt-in `removalResistantMode`, default OFF; install behaviour unchanged
when off — see §10 for final decisions that supersede parts of this plan):

- `removal_resistant_mode: bool` in `Settings` (`native/common/src/model.rs`, serde default
  false) + `packages/shared/src/settings.ts`; RPC arms `getRemovalResistantMode` /
  `setRemovalResistantMode` (`platform_core.rs` dispatch + `native/protocol/schema.json` +
  TS `protocol.ts`); mock arms; store action; Windows-only Settings.tsx toggle card
  (arming confirm on enable, `KEY_REQUIRED` error mapping).
- Setter `set_removal_resistant_mode`: **disabling is key-gated** (paired USB key physically
  present); enabling is free. No LOCKED check — this hardens service *survival*, not
  enforcement.
- New `native/windows/src/harden.rs` (~690 lines): `apply` / `undo` / `is_hardened` /
  `secure_boot_status` — service DACL (programmatic, not SDDL), SafeBoot keys, start-type
  re-assert, one-time DACL backup, marker file, Secure Boot diagnostic (logged once).
- Self-heal: 60s tokio task in `service.rs::serve()` — mode on → idempotent `apply()` every
  cycle; mode off + marker lingering → `undo()`.
- svcctl: `guard-uninstall` also exits 10 when the mode is on and no key is present;
  `uninstall()` reverts the mode over IPC (as LocalSystem) *before* stop/delete; NSIS exit-10
  message updated to mention the key requirement.

Deferred / not in v1: file ACL hardening (breaks electron-updater auto-update), two-component
watchdog (partially present already), tamper detection + backend reporting, WFP-rule
self-healing.

Verification so far: `cargo check` clean for `talysman_common` (incl. engine) and
`talysman_linux`; every edited Rust file parse-checks clean (syn 2); `tsc --build` clean for
the whole workspace incl. `apps/desktop`. The `talysman` (windows) crate cannot be compiled on
this machine (no Windows target installed) — on a Windows box run
`cargo test --manifest-path native/windows/Cargo.toml` and the manual VM matrix in §9.

---

## 1. The goal (exact, as agreed across the conversation)

The conversation evolved through four refinements. The **final** goal is the last one:

1. *(initial ask)* Make Talysman "resistant to bypassing even from users with admin rights — so
   resilient you have to reinstall the OS to get rid of it."
   → **We told the user this is not achievable** on a machine the user physically controls (an
   admin can boot USB/recovery media, pull the disk, take ownership of any file, `taskkill /F` any
   non-PPL process). PPL/ELAM require Microsoft-approved signing an indie can't get;
   `RtlSetProcessIsCritical` (BSOD-on-kill) is a malware pattern we will **not** use.

2. *(refined goal — the real target)* **Make booting recovery media / safe mode the *easiest* way to
   remove Talysman.** I.e. the uninstaller, Task Manager, `sc stop`, services.msc, file Explorer, and
   plain safe mode all stop being viable single-step removal paths. Removal becomes a deliberate
   multi-step escalation campaign; for anyone not committed to that, recovery media is the easiest
   route.

3. *(scope)* **Build it for Windows.**

4. *(critical constraint)* **Gate ALL of it under a single "Removal-Resistant Mode" setting. It is
   entirely opt-in and must never be automatic.** Default OFF. The existing install behaviour must be
   byte-for-byte unchanged when the mode is off.

**The honest, defensible product claim we are building toward** (from the earlier discussion):

> Talysman can't be removed with the uninstaller, Task Manager, or standard admin commands.
> Disabling it requires booting into recovery media and wiping the disk.

## 2. Explicitly ruled out (do NOT do these)

| Technique | Why it's out |
|---|---|
| PPL / ELAM (Protected Process Light / Early-Launch AntiMalware) | Needs Microsoft-approved EV signing + attestation; unobtainable for an indie publisher. |
| `RtlSetProcessIsCritical` (kill = BSOD) | Malware pattern; AV vendors flag it; legal liability. |
| Claiming "OS reinstall required" | Unachievable (bootable media defeats everything); rejected as marketing. |
| Doing any of it automatically / always-on | Violates the opt-in requirement. Every mechanism below is gated behind the setting. |

## 3. The honest ceiling (documented for the user)

An in-OS admin with SeDebugPrivilege/root can always force-kill the process and take file
ownership. We cannot stop that. What this mode does is **raise activation energy** so that the
*casual* removal paths all fail and only the recovery-media route (or a determined multi-step
campaign) remains. This matches the architecture doc's existing threat-model stance
(`snorlax-architecture.md` §2: "an admin can win; principle: raise activation energy").

## 4. Design: what gets hardened (all gated by the mode, Windows only)

1. **Service DACL** — explicit security descriptor on the `Talysman` service denying
   `STOP`/`DELETE` (and `READ_CONTROL`-adjacent tamper rights) to everyone except SYSTEM, so a
   logged-in admin's `sc stop Talysman` / services.msc / Process Explorer get ACCESS_DENIED.
   - Insertion point: `native/windows/src/bin/svcctl.rs` `configure_service()` (~line 83); the
     existing NOTE comment at lines 116–117 already flags this as the spot.
   - Reversibility: mode-off / uninstall writes back the default DACL before stopping/deleting.
2. **SafeBoot registration** — register the service under
   `HKLM\SYSTEM\CurrentControlSet\Control\SafeBoot\Minimal\Talysman` (and `Network`), so the
     service runs even in Safe Mode with Command Prompt. This is what makes plain safe mode NOT an
     easy escape; recovery media (offline) becomes the easiest path.
   - Reversibility: mode-off deletes those keys.
3. **Self-healing loop** — a periodic task in the service that re-asserts: WFP/firewall rules,
     service config (start type), SafeBoot keys, file ACLs, and re-applies the DACL if it was
     rewritten. Runs only while the mode is on.
   - Insertion point: `native/windows/src/service.rs` `serve()` — spawn a tokio task; it checks
     `state.removal_resistant_mode` each cycle and no-ops when off.
4. **Two-component watchdog** — service and tray app restart each other (service monitors tray
     liveness; tray relaunches/repairs service via `svcctl` when needed). Already partially
     present (SCM recovery actions configured: 3 restarts, 0s/0s/1s, reset 600s); extend to cover
     tray-side restarts.
5. **File ACL hardening** — deny the interactive/admin group write+delete on the install dir and
     binary (keep SYSTEM + TrustedInstaller full); admin Explorer/`rmdir`/`del` then fail without
     an explicit `takeown`/`icacls` step.
6. **Secure Boot detection → tamper state** — detect whether Secure Boot is on
     (`GetFirmwareType` UEFI check; the EFI-variable GUID is uncertain → use the firmware-type API
     plus graceful fallback, NEVER treat "unknown" as tampered to avoid false lockout). If Secure
     Boot gets turned off while the mode is on, surface a tamper warning / report to backend.
7. **Tamper detection + reporting** — detect DACL/SafeBoot/ACL/service-config changes made by
     someone else and (a) re-heal, (b) emit an event, (c) report to backend if configured.

## 5. Reversibility (the #1 risk — must not brick the machine)

- IPC runs over a **named pipe** (`native/windows/src/ipc.rs`, NDJSON-RPC, PipeSecurity SDDL at
  line 79), NOT via service control — so `setRemovalResistantMode(false)` works even while the
  service DACL denies admin STOP/DELETE. This is the running escape hatch.
- Turning the mode off must undo, in order: DACL back to default → remove SafeBoot keys → restore
  file ACLs → stop the self-heal loop.
- The uninstall path (`svcctl uninstall`, NSIS `nsis-include.nsh` per architecture §9) must either
  (a) turn the mode off first via IPC, or (b) undo hardening before `sc delete`. The existing
  uninstall guard (`query_uninstall_guard`, exits 10 when focus active + no paired USB key) stays.
- Default state is OFF; a fresh install with the mode never enabled changes nothing.

## 6. Wiring (setting name + layers)

- Setting id: `removalResistantMode` (camelCase JSON/RPC) / `removal_resistant_mode` (Rust).
- Stored in `PersistentState` (defined in `native/common/src/platform_state.rs`, included via
  `state.rs`), default `false`.
- New IPC methods `getRemovalResistantMode` / `setRemovalResistantMode` in
  `native/common/src/platform_core.rs` `Core::dispatch` method table (windows core.rs is a 3-line
  `include!` of it), mirroring the existing `set_browser_handshake` pattern at ~line 444
  (including `persist_state()` + `emit("settingsChanged", …)`).
- `packages/shared/src/settings.ts`: add the field to the `Settings` interface (doc comment in the
  style of the existing `browserHandshakeEnabled`).
- Electron UI: `apps/desktop/src/renderer/pages/Settings.tsx` — opt-in toggle (confirmation
  dialog, same UX class as `EmergencyToggleConfirm`), wired through `apps/desktop/src/renderer/lib/bridge.ts`.
- Linux/macOS: field exists in shared `Settings` but enforcement is Windows-only; other-platform
  `Core` code must still compile (setting ignored there, or gate the dispatch arm with cfg).

## 7. Key files (map)

| File | Role |
|---|---|
| `native/windows/src/bin/svcctl.rs` | install/configure/uninstall CLI; DACL + SafeBoot insertion at `configure_service()`; NOTE at :116-117 |
| `native/windows/src/service.rs` | `serve()` runtime; self-heal + tamper tasks; :219 notes enforcement persists on clean stop |
| `native/common/src/platform_state.rs` | `PersistentState` (add field here) |
| `native/common/src/platform_core.rs` | `Core::dispatch` RPC table (add get/set mode) |
| `native/windows/src/ipc.rs` | named-pipe RPC server (escape hatch channel) |
| `native/windows/src/enforce/mod.rs` + `wfp.rs` | firewall rule apply/clear for self-heal |
| `native/windows/src/paths.rs` | `%PROGRAMDATA%\Talysman` + ACL context |
| `packages/shared/src/settings.ts` | TS `Settings` interface |
| `apps/desktop/src/renderer/pages/Settings.tsx` | toggle UI |
| `apps/desktop/src/renderer/lib/bridge.ts` | renderer↔main IPC |
| `snorlax-architecture.md` §2, §9 | threat model + uninstall protection reference |

## 8. Next steps (concrete, in order) — ALL DONE, see Status

1. Add `removal_resistant_mode: bool` (serde `#[serde(default)]`, default false) to `PersistentState`.
2. Add `getRemovalResistantMode`/`setRemovalResistantMode` RPC arms in `platform_core.rs`
   (persist + `settingsChanged` emit; enabling may be free, disabling free too — but see §5 ordering).
3. New Windows module (e.g. `native/windows/src/harden.rs` or inside `service.rs`): apply/undo
   DACL, SafeBoot keys, file ACLs; plus self-heal tick fn.
4. Wire svcctl `configure_service()` to apply hardening when mode on; uninstall to undo first.
5. Spawn self-heal + tamper tasks in `service.rs::serve()` gated on the flag.
6. Shared TS `Settings` field + Electron toggle + bridge call.
7. Typecheck: `cargo check` for common/engine; windows crate needs WinDivert SDK + native Windows
   (can't fully build here — `cargo test --manifest-path native/windows/Cargo.toml` per README, on
   a Windows box). Ensure Linux/macOS crates still compile.

## 9. Open questions / risks

- EFI-variable GUID for Secure Boot is uncertain → use `GetFirmwareType` + fallback; never treat
  unknown as tampered (false-positive lockout risk).
- DACL SDDL string must be exactly right; a bad one can lock SYSTEM out. Test on a VM first;
  keep the "restore default DACL" path independent of the hardened DACL (it runs as SYSTEM via
  the service, which keeps its own rights).
- Self-heal racing with the uninstaller: uninstall must set a flag/stop self-heal before deleting.
- Don't fight Windows servicing/updates: DACL on the *service*, not on SCM.

## 10. Implementation decisions (final — supersede the earlier wording above)

1. **Disabling is key-gated** — supersedes §8 step 2's "disabling free too" and the §5
   framing. A free toggle-off would let an admin disable + uninstall in two steps, defeating
   the mode. Disabling requires the paired USB key physically present (same gate class as
   Strict Mode), enforced in the setter via `verified_key()`; the extended uninstall guard
   mirrors it (exit 10 when mode on && no key, regardless of focus state).
2. **DACL built programmatically, not via SDDL** — supersedes §9's "SDDL string must be
   exactly right" risk. `harden.rs` builds the ACL with `InitializeAcl` /
   `AddAccessDeniedAce` / `AddAccessAllowedAce` and explicit ACCESS_MASK constants, converts
   with `MakeSelfRelativeSD`, and applies with `SetServiceObjectSecurity`. The deny ACE for
   Administrators (S-1-5-32-544) covers STOP / PAUSE-CONTINUE / CHANGE_CONFIG / DELETE /
   WRITE_DAC / WRITE_OWNER / QUERY_CONFIG (mask `0x000D0063`) and is **prepended** to a
   verbatim copy of the original DACL, so every existing allow is preserved and the deny
   sorts first. START + QUERY_STATUS stay allowed so the elevated svcctl can still
   start/observe the service.
3. **Reversibility mechanics** — the first harden backs up the original self-relative SD to
   `%PROGRAMDATA%\Talysman\service-dacl.bak` (written once, never overwritten). `undo()`
   restores it; if the backup is missing/corrupt it falls back to a constructed
   SYSTEM+Administrators-full default (the SCM's own default shape), so the service
   registration can never be bricked. SafeBoot keys removed; `harden.marker` removed.
   `undo()` is idempotent and safe when hardening was never applied.
4. **Self-heal scope** — re-asserts DACL + start type + SafeBoot keys only. NOT WFP/firewall
   rules (focus transitions already re-assert those; the harden loop must not fight them) and
   NOT file ACLs (deferred — see Status). Idempotence guard: the DACL rebuild is skipped when
   the DACL already leads with the BA deny ACE, preventing duplicate-ACE stacking across 60s
   ticks. Intent (the settings flag) vs actual (the marker file) are reconciled each tick.
5. **Hardening is applied by the service (LocalSystem) via the IPC setter**, not by svcctl —
   svcctl runs as an elevated admin and would lack WRITE_DAC under the hardened DACL; the
   named pipe (served by LocalSystem) is the escape hatch. Uninstall order: guard → IPC
   revert → stop → delete. If the service is unreachable the revert is skipped with a warning
   (a previously hardened DACL may then block the delete — the honest ceiling for a
   force-killed service).
6. **Secure Boot is diagnostic only** — `GetFirmwareType` (UEFI vs BIOS) + a one-shot
   `Confirm-SecureBootUEFI` PowerShell probe, logged once per process. Off is logged as a
   tamper signal; Unknown is never treated as tampered (no false lockouts). No backend
   reporting in v1.
7. **Setting placement** — the flag lives in `Settings` (`platform_state.rs`), so it persists
   across restarts and rides the existing `settingsChanged` emit; no separate persistence.