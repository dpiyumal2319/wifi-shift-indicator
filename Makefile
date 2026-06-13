UUID = wifi-shift-indicator@dpiyumal2319.github.com
EXTENSION_DIR = $(HOME)/.local/share/gnome-shell/extensions/$(UUID)

.PHONY: schemas install uninstall enable disable pack

schemas:
	glib-compile-schemas schemas

install: schemas
	rm -rf "$(EXTENSION_DIR)"
	mkdir -p "$(EXTENSION_DIR)"
	cp -r extension.js prefs.js metadata.json stylesheet.css schemas "$(EXTENSION_DIR)"

uninstall:
	rm -rf "$(EXTENSION_DIR)"

enable:
	gnome-extensions enable "$(UUID)"

disable:
	gnome-extensions disable "$(UUID)"

pack: schemas
	gnome-extensions pack --force --extra-source=stylesheet.css --schema=schemas/org.gnome.shell.extensions.wifi-shift-indicator.gschema.xml .
