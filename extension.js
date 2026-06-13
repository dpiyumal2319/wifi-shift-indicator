import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import NM from 'gi://NM';
import St from 'gi://St';

import {Extension, gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

const WIFI_CONNECTION_TYPE = '802-11-wireless';
const UNKNOWN_LABEL = _('No Wi-Fi');

function readCounter(path) {
    try {
        const [, contents] = GLib.file_get_contents(path);
        return Number.parseInt(new TextDecoder().decode(contents).trim(), 10);
    } catch (error) {
        console.debug(`Wi-Fi Shift Indicator: failed to read ${path}: ${error.message}`);
        return 0;
    }
}

function formatBytes(bytes) {
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let value = Math.max(0, bytes);
    let unit = 0;

    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit++;
    }

    if (unit === 0)
        return `${value} ${units[unit]}`;

    return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unit]}`;
}

function parseSchedules(settings) {
    const entries = [];

    for (const rawEntry of settings.get_strv('schedules')) {
        try {
            const entry = JSON.parse(rawEntry);

            if (!entry.enabled || !entry.time || !entry.connectionName)
                continue;

            if (!/^\d{2}:\d{2}$/.test(entry.time))
                continue;

            entries.push(entry);
        } catch (error) {
            console.debug(`Wi-Fi Shift Indicator: invalid schedule entry ignored: ${error.message}`);
        }
    }

    return entries;
}

const WifiShiftIndicator = GObject.registerClass(
class WifiShiftIndicator extends PanelMenu.Button {
    _init(extension) {
        super._init(0.0, _('Wi-Fi Shift Indicator'));

        this._extension = extension;
        this._settings = extension.getSettings();
        this._client = NM.Client.new(null);
        this._usageBaseline = null;
        this._currentKey = null;
        this._lastScheduleRun = null;
        this._refreshSourceId = 0;
        this._scheduleSourceId = 0;

        this._label = new St.Label({
            text: UNKNOWN_LABEL,
            y_align: Clutter.ActorAlign.CENTER,
            style_class: 'wifi-shift-panel-label',
        });
        this.add_child(this._label);

        this._settings.connectObject(
            'changed::refresh-interval', () => this._restartRefreshTimer(),
            'changed::show-usage', () => this._refresh(),
            this);

        this._client.connectObject(
            'notify::active-connections', () => this._refresh(),
            'connection-added', () => this._refresh(),
            'connection-removed', () => this._refresh(),
            this);

        this._restartRefreshTimer();
        this._scheduleSourceId = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT,
            30,
            () => {
                this._checkSchedules();
                return GLib.SOURCE_CONTINUE;
            });

        this._refresh();
        this._checkSchedules();
    }

    _onDestroy() {
        this._settings.disconnectObject(this);
        this._client.disconnectObject(this);

        if (this._refreshSourceId) {
            GLib.Source.remove(this._refreshSourceId);
            this._refreshSourceId = 0;
        }

        if (this._scheduleSourceId) {
            GLib.Source.remove(this._scheduleSourceId);
            this._scheduleSourceId = 0;
        }

        super._onDestroy();
    }

    _restartRefreshTimer() {
        if (this._refreshSourceId)
            GLib.Source.remove(this._refreshSourceId);

        const interval = this._settings.get_uint('refresh-interval');
        this._refreshSourceId = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT,
            interval,
            () => {
                this._refresh();
                return GLib.SOURCE_CONTINUE;
            });

        this._refresh();
    }

    _getWifiDevice() {
        const devices = this._client.get_devices();
        return devices.find(device =>
            device.get_device_type() === NM.DeviceType.WIFI &&
            device.get_iface() &&
            device.get_active_connection()) ?? null;
    }

    _getWifiInfo() {
        const device = this._getWifiDevice();

        if (!device)
            return null;

        const iface = device.get_iface();
        const activeConnection = device.get_active_connection();
        const connectionName = activeConnection?.get_id() ?? UNKNOWN_LABEL;
        const activeAccessPoint = device.get_active_access_point();
        const ssidBytes = activeAccessPoint?.get_ssid();
        const ssid = ssidBytes
            ? NM.utils_ssid_to_utf8(ssidBytes.get_data())
            : connectionName;
        const rx = readCounter(`/sys/class/net/${iface}/statistics/rx_bytes`);
        const tx = readCounter(`/sys/class/net/${iface}/statistics/tx_bytes`);

        return {
            device,
            iface,
            connectionName,
            ssid,
            rx,
            tx,
            key: `${iface}:${connectionName}:${ssid}`,
        };
    }

    _getUsage(info) {
        if (!info)
            return {rx: 0, tx: 0, total: 0};

        if (this._currentKey !== info.key) {
            this._currentKey = info.key;
            this._usageBaseline = {
                rx: info.rx,
                tx: info.tx,
            };
        }

        const rx = Math.max(0, info.rx - this._usageBaseline.rx);
        const tx = Math.max(0, info.tx - this._usageBaseline.tx);

        return {
            rx,
            tx,
            total: rx + tx,
        };
    }

    _getWifiConnections() {
        return this._client.get_connections()
            .filter(connection => {
                const setting = connection.get_setting_connection();
                return setting?.get_connection_type() === WIFI_CONNECTION_TYPE;
            })
            .sort((a, b) => a.get_id().localeCompare(b.get_id()));
    }

    _refresh() {
        const info = this._getWifiInfo();
        const usage = this._getUsage(info);

        if (!info) {
            this._currentKey = null;
            this._usageBaseline = null;
            this._label.text = UNKNOWN_LABEL;
        } else if (this._settings.get_boolean('show-usage')) {
            this._label.text = `${info.ssid} ${formatBytes(usage.total)}`;
        } else {
            this._label.text = info.ssid;
        }

        this._rebuildMenu(info, usage);
    }

    _rebuildMenu(info, usage) {
        this.menu.removeAll();

        if (!info) {
            const item = new PopupMenu.PopupMenuItem(_('No active Wi-Fi connection'));
            item.setSensitive(false);
            this.menu.addMenuItem(item);
        } else {
            const title = new PopupMenu.PopupMenuItem(info.ssid);
            title.setSensitive(false);
            this.menu.addMenuItem(title);

            const details = [
                [_('Profile'), info.connectionName],
                [_('Interface'), info.iface],
                [_('Download'), formatBytes(usage.rx)],
                [_('Upload'), formatBytes(usage.tx)],
                [_('Total'), formatBytes(usage.total)],
            ];

            for (const [label, value] of details) {
                const item = new PopupMenu.PopupMenuItem(`${label}: ${value}`);
                item.setSensitive(false);
                this.menu.addMenuItem(item);
            }
        }

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const refreshItem = new PopupMenu.PopupMenuItem(_('Refresh'));
        refreshItem.connect('activate', () => this._refresh());
        this.menu.addMenuItem(refreshItem);

        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const quickSwitchHeader = new PopupMenu.PopupMenuItem(_('Switch Wi-Fi Profile'));
        quickSwitchHeader.setSensitive(false);
        this.menu.addMenuItem(quickSwitchHeader);

        for (const connection of this._getWifiConnections()) {
            const item = new PopupMenu.PopupMenuItem(connection.get_id());
            item.connect('activate', () => this._activateConnection(connection));
            this.menu.addMenuItem(item);
        }
    }

    _activateConnection(connection) {
        const device = this._getWifiDevice();

        this._client.activate_connection_async(
            connection,
            device,
            null,
            null,
            (client, result) => {
                try {
                    client.activate_connection_finish(result);
                    Main.notify(
                        _('Wi-Fi Shift Indicator'),
                        `${_('Switching to')} ${connection.get_id()}`);
                } catch (error) {
                    this._activateConnectionWithNmcli(connection.get_id(), error);
                }
            });
    }

    _activateConnectionWithNmcli(connectionName, originalError) {
        const launcher = new Gio.SubprocessLauncher({
            flags: Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_PIPE,
        });

        let subprocess;
        try {
            subprocess = launcher.spawnv(['nmcli', 'connection', 'up', connectionName]);
        } catch (error) {
            Main.notifyError(
                _('Wi-Fi switch failed'),
                `${connectionName}: ${originalError.message}; ${error.message}`);
            return;
        }

        subprocess.communicate_utf8_async(null, null, (proc, result) => {
            try {
                const [, , stderr] = proc.communicate_utf8_finish(result);

                if (proc.get_successful()) {
                    Main.notify(_('Wi-Fi Shift Indicator'), `${_('Switching to')} ${connectionName}`);
                    return;
                }

                Main.notifyError(_('Wi-Fi switch failed'), stderr?.trim() || connectionName);
            } catch (error) {
                Main.notifyError(_('Wi-Fi switch failed'), error.message);
            }
        });
    }

    _checkSchedules() {
        const now = GLib.DateTime.new_now_local();
        const currentTime = now.format('%H:%M');
        const date = now.format('%Y-%m-%d');

        for (const entry of parseSchedules(this._settings)) {
            if (entry.time !== currentTime)
                continue;

            const runKey = `${date}:${entry.time}:${entry.connectionName}`;
            if (this._lastScheduleRun === runKey)
                continue;

            this._lastScheduleRun = runKey;
            const connection = this._getWifiConnections()
                .find(candidate => candidate.get_id() === entry.connectionName);

            if (!connection) {
                Main.notifyError(
                    _('Wi-Fi schedule failed'),
                    `${_('Saved profile not found:')} ${entry.connectionName}`);
                continue;
            }

            this._activateConnection(connection);
        }
    }
});

export default class WifiShiftExtension extends Extension {
    enable() {
        this._indicator = new WifiShiftIndicator(this);
        Main.panel.addToStatusArea('wifi-shift-indicator', this._indicator, 0, 'right');
    }

    disable() {
        this._indicator?.destroy();
        this._indicator = null;
    }
}
