# Wi-Fi Shift Indicator

A small GNOME Shell extension for a personal Wi-Fi workflow: see the current Wi-Fi network in the top panel, track lightweight session usage, and switch between saved Wi-Fi profiles on a local schedule.

This is built for a personal use case. It may still be useful if you move between quota-based and unlimited Wi-Fi networks.

## Features

- Shows the active Wi-Fi SSID in the GNOME top panel.
- Shows total session usage beside the SSID.
- Lists saved Wi-Fi profiles as quick-switch actions.
- Supports local scheduled switching between saved NetworkManager profiles.
- Uses GNOME Shell, NetworkManager, GSettings, and kernel interface counters. No daemon or background monitoring process.

## Limits

- Usage is session-based OS accounting, not ISP billing data.
- Scheduled switching only runs while GNOME Shell and this extension are running.
- Wi-Fi profiles must already be saved in NetworkManager.
- Initial target is GNOME Shell 50.

## Install From Source

```sh
make install
make enable
```

If GNOME Shell does not load the extension immediately, log out and back in.

## Configure

Open the extension preferences from Extension Manager or run:

```sh
gnome-extensions prefs wifi-shift-indicator@dpiyumal2319.github.com
```

Add schedule entries such as:

- `00:00` -> `SLT FIBRE`
- `07:00` -> `Dialog 4G 238`

No schedule is enabled by default.

## Debug Logs

```sh
journalctl -f -o cat /usr/bin/gnome-shell
```
