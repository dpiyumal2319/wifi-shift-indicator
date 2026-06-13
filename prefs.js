import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';
import NM from 'gi://NM';

import {ExtensionPreferences, gettext as _} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const WIFI_CONNECTION_TYPE = '802-11-wireless';

function parseSchedules(settings) {
    const entries = [];

    for (const rawEntry of settings.get_strv('schedules')) {
        try {
            const entry = JSON.parse(rawEntry);

            if (entry.time && entry.connectionName)
                entries.push({
                    enabled: Boolean(entry.enabled),
                    time: entry.time,
                    connectionName: entry.connectionName,
                });
        } catch {
            // Ignore invalid local preference data and keep the UI usable.
        }
    }

    return entries;
}

function saveSchedules(settings, entries) {
    settings.set_strv('schedules', entries.map(entry => JSON.stringify(entry)));
}

function getWifiProfiles() {
    const client = NM.Client.new(null);

    return client.get_connections()
        .filter(connection => {
            const setting = connection.get_setting_connection();
            return setting?.get_connection_type() === WIFI_CONNECTION_TYPE;
        })
        .map(connection => connection.get_id())
        .sort((a, b) => a.localeCompare(b));
}

export default class WifiShiftPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        this._settings = this.getSettings();
        this._scheduleRows = [];

        const page = new Adw.PreferencesPage({
            title: _('Wi-Fi Shift Indicator'),
            icon_name: 'network-wireless-symbolic',
        });

        this._addDisplayGroup(page);
        this._addScheduleGroup(page);

        window.add(page);
    }

    _addDisplayGroup(page) {
        const group = new Adw.PreferencesGroup({
            title: _('Display'),
            description: _('Panel label and refresh behavior.'),
        });

        const usageRow = new Adw.ActionRow({
            title: _('Show session usage'),
            subtitle: _('Display total download + upload beside the current SSID.'),
        });
        const usageSwitch = new Gtk.Switch({
            active: this._settings.get_boolean('show-usage'),
            valign: Gtk.Align.CENTER,
        });
        usageSwitch.connect('notify::active', switchWidget => {
            this._settings.set_boolean('show-usage', switchWidget.active);
        });
        usageRow.add_suffix(usageSwitch);
        usageRow.activatable_widget = usageSwitch;
        group.add(usageRow);

        const refreshRow = new Adw.ActionRow({
            title: _('Refresh interval'),
            subtitle: _('Seconds between panel usage updates.'),
        });
        const adjustment = new Gtk.Adjustment({
            lower: 1,
            upper: 60,
            step_increment: 1,
            page_increment: 5,
            value: this._settings.get_uint('refresh-interval'),
        });
        const refreshSpin = new Gtk.SpinButton({
            adjustment,
            numeric: true,
            valign: Gtk.Align.CENTER,
        });
        refreshSpin.connect('value-changed', spin => {
            this._settings.set_uint('refresh-interval', spin.get_value_as_int());
        });
        refreshRow.add_suffix(refreshSpin);
        refreshRow.activatable_widget = refreshSpin;
        group.add(refreshRow);

        page.add(group);
    }

    _addScheduleGroup(page) {
        this._scheduleGroup = new Adw.PreferencesGroup({
            title: _('Scheduled switching'),
            description: _('Switch to saved NetworkManager Wi-Fi profiles at local times. No schedule runs while GNOME Shell is stopped.'),
        });

        page.add(this._scheduleGroup);
        this._refreshScheduleRows();

        const addGroup = new Adw.PreferencesGroup({
            title: _('Add schedule'),
        });

        const profiles = getWifiProfiles();
        const row = new Adw.ActionRow({
            title: _('New switch time'),
            subtitle: profiles.length > 0
                ? _('Choose a local time and saved Wi-Fi profile.')
                : _('No saved Wi-Fi profiles were found.'),
        });

        const hourSpin = new Gtk.SpinButton({
            adjustment: new Gtk.Adjustment({
                lower: 0,
                upper: 23,
                step_increment: 1,
                page_increment: 1,
                value: 0,
            }),
            numeric: true,
            width_chars: 2,
            valign: Gtk.Align.CENTER,
        });
        const minuteSpin = new Gtk.SpinButton({
            adjustment: new Gtk.Adjustment({
                lower: 0,
                upper: 59,
                step_increment: 1,
                page_increment: 5,
                value: 0,
            }),
            numeric: true,
            width_chars: 2,
            valign: Gtk.Align.CENTER,
        });
        const profileCombo = new Gtk.ComboBoxText({
            valign: Gtk.Align.CENTER,
        });
        profiles.forEach(profile => profileCombo.append_text(profile));
        if (profiles.length > 0)
            profileCombo.set_active(0);

        const addButton = new Gtk.Button({
            label: _('Add'),
            valign: Gtk.Align.CENTER,
            sensitive: profiles.length > 0,
        });
        addButton.connect('clicked', () => {
            const hour = hourSpin.get_value_as_int().toString().padStart(2, '0');
            const minute = minuteSpin.get_value_as_int().toString().padStart(2, '0');
            const connectionName = profileCombo.get_active_text();

            if (!connectionName)
                return;

            const entries = parseSchedules(this._settings);
            entries.push({
                enabled: true,
                time: `${hour}:${minute}`,
                connectionName,
            });
            saveSchedules(this._settings, entries);
            this._refreshScheduleRows();
        });

        row.add_suffix(hourSpin);
        row.add_suffix(new Gtk.Label({label: ':', valign: Gtk.Align.CENTER}));
        row.add_suffix(minuteSpin);
        row.add_suffix(profileCombo);
        row.add_suffix(addButton);
        addGroup.add(row);

        page.add(addGroup);
    }

    _refreshScheduleRows() {
        for (const row of this._scheduleRows)
            this._scheduleGroup.remove(row);

        this._scheduleRows = [];
        const entries = parseSchedules(this._settings);

        if (entries.length === 0) {
            const row = new Adw.ActionRow({
                title: _('No schedules configured'),
                subtitle: _('Add entries below, for example 00:00 to fiber and 07:00 to 4G.'),
            });
            row.set_sensitive(false);
            this._scheduleGroup.add(row);
            this._scheduleRows.push(row);
            return;
        }

        entries.forEach((entry, index) => {
            const row = new Adw.ActionRow({
                title: `${entry.time} -> ${entry.connectionName}`,
                subtitle: entry.enabled ? _('Enabled') : _('Disabled'),
            });

            const enabledSwitch = new Gtk.Switch({
                active: entry.enabled,
                valign: Gtk.Align.CENTER,
            });
            enabledSwitch.connect('notify::active', switchWidget => {
                const nextEntries = parseSchedules(this._settings);
                nextEntries[index].enabled = switchWidget.active;
                saveSchedules(this._settings, nextEntries);
                this._refreshScheduleRows();
            });

            const removeButton = new Gtk.Button({
                icon_name: 'user-trash-symbolic',
                valign: Gtk.Align.CENTER,
            });
            removeButton.connect('clicked', () => {
                const nextEntries = parseSchedules(this._settings);
                nextEntries.splice(index, 1);
                saveSchedules(this._settings, nextEntries);
                this._refreshScheduleRows();
            });

            row.add_suffix(enabledSwitch);
            row.add_suffix(removeButton);
            row.activatable_widget = enabledSwitch;
            this._scheduleGroup.add(row);
            this._scheduleRows.push(row);
        });
    }
}
